import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlayerCharacter } from './engine.js';
import { CampaignService } from './campaign-service.js';
import { defaultRules } from '../../shared/game/rules.js';
import { MemoryGameRepository } from './repository.js';

const draft = {
  name: 'Ayla',
  attributes: { potencia: 2, reflexos: 2, vigor: 2, intelecto: 3, presenca: 1 },
  skills: {
    atletismo: 1,
    luta: 1,
    acrobacia: 1,
    furtividade: 1,
    pontaria: 1,
    percepcao: 1,
    sobrevivencia: 0,
    investigacao: 0,
    medicina: 0,
    conhecimento: 0,
    persuasao: 0,
    enganacao: 0,
    intimidacao: 0,
  },
};

async function createCampaign(): Promise<MemoryGameRepository> {
  const repository = new MemoryGameRepository();
  const created = createPlayerCharacter(defaultRules, draft, 'campaign-hero');
  assert.ok(created.character);
  await repository.createCombatant(created.character, defaultRules, 'leader-user');
  await repository.createAdventure({
    ownerId: 'leader-user',
    campaignId: 'campaign-1',
    sessionId: 'session-1',
    campaignName: 'As Cinzas de Valedouro',
    theme: 'Fantasia medieval',
    characterId: created.character.id,
    characterIds: [created.character.id],
    mode: 'group',
    rules: defaultRules,
    playerMessage: 'Tema escolhido: fantasia medieval',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });
  return repository;
}

test('creates one-time invites, joins players, and enforces leader permissions', async () => {
  const repository = await createCampaign();
  const service = new CampaignService(repository);
  const created = await service.createInvite('campaign-1', 'leader-user');

  assert.equal(created.invite.status, 'PENDING');
  assert.equal(created.token.length, 43);
  assert.equal(Object.hasOwn(created.invite, 'tokenHash'), false);

  const joined = await service.acceptInvite(created.token, 'player-user');
  assert.equal(joined.campaignId, 'campaign-1');
  assert.equal(joined.participant.role, 'PLAYER');
  assert.deepEqual(
    (await service.listParticipants('campaign-1', 'leader-user')).map(({ role }) => role),
    ['LEADER', 'PLAYER'],
  );

  await assert.rejects(
    service.acceptInvite(created.token, 'another-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );
  await assert.rejects(
    service.createInvite('campaign-1', 'player-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 403,
  );
});

test('only leaders can remove active players and the leader cannot be removed', async () => {
  const repository = await createCampaign();
  const service = new CampaignService(repository);
  const invite = await service.createInvite('campaign-1', 'leader-user');
  const { participant } = await service.acceptInvite(invite.token, 'player-user');

  const removed = await service.removeParticipant('campaign-1', participant.id, 'leader-user');
  assert.equal(removed.status, 'REMOVED');
  await assert.rejects(
    service.listParticipants('campaign-1', 'player-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 404,
  );

  const leader = (await service.listParticipants('campaign-1', 'leader-user'))[0];
  await assert.rejects(
    service.removeParticipant('campaign-1', leader.id, 'leader-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );

  const rejoinInvite = await service.createInvite('campaign-1', 'leader-user');
  const rejoined = await service.acceptInvite(rejoinInvite.token, 'player-user');
  assert.equal(rejoined.participant.id, participant.id);
  assert.equal(rejoined.participant.status, 'ACTIVE');
});

test('cancels pending invitations and does not consume an invite for an existing member', async () => {
  const repository = await createCampaign();
  const service = new CampaignService(repository);
  const invite = await service.createInvite('campaign-1', 'leader-user');

  await service.cancelInvite('campaign-1', invite.invite.id, 'leader-user');
  await assert.rejects(
    service.acceptInvite(invite.token, 'player-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );

  const firstInvite = await service.createInvite('campaign-1', 'leader-user');
  await service.acceptInvite(firstInvite.token, 'player-user');
  const duplicateInvite = await service.createInvite('campaign-1', 'leader-user');
  await assert.rejects(
    service.acceptInvite(duplicateInvite.token, 'player-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );
  assert.equal((await service.listInvites('campaign-1', 'leader-user'))
    .find((item) => item.id === duplicateInvite.invite.id)?.status, 'PENDING');
});

test('creates a solo campaign with multiple player characters', async () => {
  const repository = new MemoryGameRepository();
  const first = createPlayerCharacter(defaultRules, draft, 'campaign-hero');
  assert.ok(first.character);
  await repository.createCombatant(first.character, defaultRules, 'leader-user');
  const secondDraft = {
    ...draft,
    name: 'Bram',
  };
  const second = createPlayerCharacter(defaultRules, secondDraft, 'campaign-hero-2');
  assert.ok(second.character);
  await repository.createCombatant(second.character, defaultRules, 'leader-user');

  const result = await repository.createAdventure({
    ownerId: 'leader-user',
    campaignId: 'campaign-multi',
    sessionId: 'session-multi',
    campaignName: 'Grupo solo',
    theme: 'Fantasia',
    characterId: 'campaign-hero',
    characterIds: ['campaign-hero', 'campaign-hero-2'],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Tema escolhido: Fantasia',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });

  assert.equal(result.state.combatants.length, 2);
  assert.equal(result.state.character.id, 'campaign-hero');
  assert.deepEqual(Object.keys(result.state.wallets).sort(), [
    'campaign-hero',
    'campaign-hero-2',
  ]);
  assert.deepEqual(await repository.listAvailableCharacters('leader-user'), []);
});

test('rejects expired invitation tokens', async () => {
  const repository = await createCampaign();
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  const service = new CampaignService(repository, () => createdAt);
  const invite = await service.createInvite('campaign-1', 'leader-user');
  const afterExpiry = new CampaignService(
    repository,
    () => new Date(createdAt.getTime() + 8 * 24 * 60 * 60 * 1000),
  );

  await assert.rejects(
    afterExpiry.acceptInvite(invite.token, 'player-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 410,
  );
});

test('finalizes a complete roster once and gates character actions by controller', async () => {
  const repository = await createCampaign();
  const service = new CampaignService(repository);
  const invite = await service.createInvite('campaign-1', 'leader-user');
  await service.acceptInvite(invite.token, 'player-user');

  const secondCharacter = createPlayerCharacter(
    defaultRules,
    { ...draft, name: 'Borin' },
    'campaign-hero-borin',
  );
  assert.ok(secondCharacter.character);
  await repository.createCombatant(secondCharacter.character, defaultRules, 'player-user');
  await service.attachCharacter('campaign-1', secondCharacter.character.id, 'player-user');
  const roster = await service.getRoster('campaign-1', 'leader-user');
  const leader = roster.participants.find((participant) => participant.userId === 'leader-user');
  const player = roster.participants.find((participant) => participant.userId === 'player-user');
  assert.ok(leader);
  assert.ok(player);

  await assert.rejects(
    repository.assertCanControlCampaignCharacter('session-1', 'player-user', roster.characters[0].character.id),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 403,
  );
  await assert.rejects(
    service.configureRoster('campaign-1', 'leader-user', [{
      combatantId: roster.characters[0].character.id,
      participantId: player.id,
    }]),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 400,
  );

  const finalized = await service.configureRoster('campaign-1', 'leader-user', [
    { combatantId: roster.characters[0].character.id, participantId: leader.id },
    { combatantId: roster.characters[1].character.id, participantId: player.id },
  ]);
  assert.ok(finalized.finalizedAt);
  await repository.assertCanControlCampaignCharacter(
    'session-1',
    'player-user',
    secondCharacter.character.id,
  );
  await assert.rejects(
    repository.assertCanControlCampaignCharacter(
      'session-1',
      'player-user',
      roster.characters[0].character.id,
    ),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 403,
  );
  await repository.assertCanControlCampaignCharacter(
    'session-1',
    'leader-user',
    roster.characters[1].character.id,
  );
  await assert.rejects(
    service.configureRoster('campaign-1', 'leader-user', [
      { combatantId: roster.characters[0].character.id, participantId: leader.id },
      { combatantId: roster.characters[1].character.id, participantId: player.id },
    ]),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );
});

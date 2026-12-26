import assert from 'node:assert/strict';
import test from 'node:test';
import { CombatService } from './combat-service.js';
import { createPlayerCharacter } from './engine.js';
import { defaultRules } from '../../shared/game/rules.js';
import { MemoryGameRepository } from './repository.js';

const draft = {
  name: 'Ayla',
  attributes: { potencia: 2, reflexos: 2, vigor: 2, intelecto: 3, presenca: 1 },
  skills: {
    atletismo: 1, luta: 1, acrobacia: 1, furtividade: 1, pontaria: 1,
    percepcao: 1, sobrevivencia: 0, investigacao: 0, medicina: 0,
    conhecimento: 0, persuasao: 0, enganacao: 0, intimidacao: 0,
  },
};

async function createCombatFixture(): Promise<MemoryGameRepository> {
  const repository = new MemoryGameRepository();
  const created = createPlayerCharacter(defaultRules, draft, 'combat-hero');
  assert.ok(created.character);
  await repository.createCombatant(created.character, defaultRules, 'leader-user');
  await repository.createAdventure({
    ownerId: 'leader-user',
    campaignId: 'combat-campaign',
    sessionId: 'combat-session',
    campaignName: 'Combate de teste',
    theme: 'Arena',
    characterId: created.character.id,
    characterIds: [created.character.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Tema escolhido: Arena',
    openingNarration: 'A arena se fecha.',
    summary: 'Começa o combate.',
    events: [],
  });
  return repository;
}

test('starts a combat with manual initiative and advances a turn', async () => {
  const repository = await createCombatFixture();
  const service = new CombatService(repository);

  const combat = await service.startCombat(
    'combat-session',
    'leader-user',
    { 'combat-hero': 12 },
  );
  assert.equal(combat.status, 'ACTIVE');
  assert.equal(combat.round, 1);
  assert.equal(combat.activeCombatantId, 'combat-hero');
  assert.equal(combat.combatants[0].initiative, 12);
  assert.equal(combat.combatants[0].position, 1);

  await assert.rejects(
    service.startCombat('combat-session', 'leader-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );
});

test('advances rounds and prevents non-leaders from starting combat', async () => {
  const repository = await createCombatFixture();
  const service = new CombatService(repository);
  await service.startCombat('combat-session', 'leader-user');

  await assert.rejects(
    service.startCombat('combat-session', 'player-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 404,
  );

  const advanced = await service.advanceTurn('combat-session', 'leader-user');
  assert.equal(advanced.round, 2);
  assert.equal(advanced.activeCombatantId, 'combat-hero');
  assert.equal(advanced.combatants[0].participated, false);
});

test('records combat actions and rejects actions outside the active turn', async () => {
  const repository = await createCombatFixture();
  const service = new CombatService(repository);
  await service.startCombat('combat-session', 'leader-user');

  const recorded = await service.recordAction(
    'combat-session',
    'leader-user',
    'combat-hero',
    'Examino a arena.',
  );
  assert.equal(recorded.history.length, 1);
  assert.equal(recorded.history[0].action, 'Examino a arena.');
  await assert.rejects(
    service.recordAction('combat-session', 'leader-user', 'another-hero', 'Ação inválida'),
    (error: unknown) => error instanceof Error && 'statusCode' in error,
  );

  const ended = await service.endCombat('combat-session', 'leader-user');
  assert.equal(ended.status, 'ENDED');
  assert.equal(ended.activeCombatantId, undefined);
  await assert.rejects(
    service.advanceTurn('combat-session', 'leader-user'),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );
});

test('deduplicates repeated combat requests and serializes concurrent reservations', async () => {
  const repository = await createCombatFixture();
  const service = new CombatService(repository);
  await service.startCombat('combat-session', 'leader-user');

  const first = await service.reserveTurn(
    'combat-session',
    'leader-user',
    'combat-hero',
    'request-1',
  );
  assert.equal(first.reservedRequestId, 'request-1');
  await assert.rejects(
    service.reserveTurn(
      'combat-session',
      'leader-user',
      'combat-hero',
      'request-2',
    ),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );
  await service.releaseTurn('combat-session', 'leader-user', 'request-1');

  const recorded = await service.recordAction(
    'combat-session',
    'leader-user',
    'combat-hero',
    'Ato administrativo.',
    {},
    'request-repeat',
  );
  const repeated = await service.recordAction(
    'combat-session',
    'leader-user',
    'combat-hero',
    'Ato administrativo.',
    {},
    'request-repeat',
  );
  assert.equal(recorded.history.length, repeated.history.length);
});

test('preserves an ended combat and allows a new combat to start', async () => {
  const repository = await createCombatFixture();
  const service = new CombatService(repository);
  const active = await service.startCombat('combat-session', 'leader-user');
  const ended = await service.endCombat('combat-session', 'leader-user');
  assert.equal(ended.status, 'ENDED');
  const preserved = await repository.getCombat('combat-session', 'leader-user');
  assert.equal(preserved?.status, 'ENDED');
  await assert.rejects(
    repository.saveCombat(
      { ...active, version: active.version + 1, status: 'ACTIVE' },
      'leader-user',
      active.version,
    ),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );

  const restarted = await service.startCombat('combat-session', 'leader-user');
  assert.equal(restarted.status, 'ACTIVE');
  assert.notEqual(restarted.id, ended.id);
});

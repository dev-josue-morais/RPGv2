import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDerivedStats, type CombatantSheet } from '../../shared/game/characters.js';
import { defaultRules } from '../../shared/game/rules.js';
import { attributeLimitForLevel, levelForExperience, normalizeProgressionRules } from '../../shared/game/progression.js';
import { MemoryGameRepository } from './repository.js';
import { CombatService } from './combat-service.js';

function makeCharacter(id: string): CombatantSheet {
  const attributes = { vigor: 2, reflexos: 2, potencia: 2, intelecto: 2, presenca: 2 };
  const derived = calculateDerivedStats(defaultRules, attributes);
  return {
    id,
    name: 'Expedicionário',
    kind: 'PLAYER',
    level: 1,
    attributes,
    skills: {},
    armorBonus: 0,
    shieldBonus: 0,
    currentHp: derived.maxHp,
    maxHp: derived.maxHp,
    defense: derived.defense,
    experience: 0,
    attributePoints: 0,
    skillPoints: 0,
    advantagePoints: 0,
  };
}

test('progression reaches multiple levels and caps at level 30', () => {
  const rules = normalizeProgressionRules(undefined);
  assert.equal(levelForExperience(43500, rules), 30);
  assert.equal(levelForExperience(100000, rules), 30);
  assert.equal(attributeLimitForLevel(1, rules), 3);
  assert.equal(attributeLimitForLevel(8, rules), 5);
  assert.equal(attributeLimitForLevel(30, rules), 10);
});

async function createProgressionFixture(): Promise<{
  repository: MemoryGameRepository;
  characterId: string;
}> {
  const repository = new MemoryGameRepository(defaultRules);
  const character = await repository.createCombatant(makeCharacter('progression-character'), defaultRules, 'progression-user');
  await repository.createAdventure({
    ownerId: 'progression-user',
    campaignId: 'progression-campaign',
    sessionId: 'progression-session',
    campaignName: 'Progressão',
    theme: 'Mistério',
    characterId: character.id,
    characterIds: [character.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começar',
    openingNarration: 'A jornada começa.',
    summary: '',
    events: [],
  });
  return { repository, characterId: character.id };
}

test('manual experience awards are authorized, validated and idempotent by request and origin', async () => {
  const { repository, characterId } = await createProgressionFixture();
  await assert.rejects(
    repository.awardManualExperience(
      'progression-campaign',
      'progression-session',
      'untrusted-player',
      characterId,
      50000,
      'Forged award',
      'operation-forged',
      'request-forged',
    ),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 403,
  );
  await assert.rejects(
    repository.awardManualExperience(
      'progression-campaign',
      'progression-session',
      'progression-user',
      characterId,
      100001,
      'Invalid quantity',
      'operation-invalid',
      'request-invalid',
    ),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 400,
  );
  const first = await repository.awardManualExperience(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    100,
    'Objetivo concluído',
    'operation-1',
    'request-1',
  );
  const sameRequest = await repository.awardManualExperience(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    100,
    'Objetivo concluído',
    'operation-1',
    'request-1',
  );
  const differentRequestSameOrigin = await repository.awardManualExperience(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    100,
    'Objetivo concluído',
    'operation-1',
    'request-2',
  );
  assert.equal(first.character.experience, 100);
  assert.equal(sameRequest.character.experience, 100);
  assert.equal(differentRequestSameOrigin.character.experience, 100);
  assert.equal(differentRequestSameOrigin.character.level, 2);
  assert.equal(differentRequestSameOrigin.character.attributePoints, 1);
});

test('concurrent manual requests for one operation only award experience once', async () => {
  const { repository, characterId } = await createProgressionFixture();
  const awards = await Promise.all([
    repository.awardManualExperience(
      'progression-campaign', 'progression-session', 'progression-user',
      characterId, 75, 'Recompensa única', 'operation-race', 'request-race-a',
    ),
    repository.awardManualExperience(
      'progression-campaign', 'progression-session', 'progression-user',
      characterId, 75, 'Recompensa única', 'operation-race', 'request-race-b',
    ),
  ]);
  assert.equal(awards[0].character.experience, 75);
  assert.equal(awards[1].character.experience, 75);
});

test('manual progression preserves the level 30 cap and existing thresholds', async () => {
  const { repository, characterId } = await createProgressionFixture();
  const result = await repository.awardManualExperience(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    43500,
    'Progressão máxima',
    'operation-max',
    'request-max',
  );
  assert.equal(result.character.level, 30);
  assert.equal(result.character.attributePoints, 29);
});

test('combat experience is granted only on persisted end and only to participants', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const hero = await repository.createCombatant(makeCharacter('combat-participant'), defaultRules, 'combat-leader');
  const absent = await repository.createCombatant(makeCharacter('combat-absent'), defaultRules, 'combat-leader');
  await repository.createAdventure({
    ownerId: 'combat-leader',
    campaignId: 'combat-reward-campaign',
    sessionId: 'combat-reward-session',
    campaignName: 'Combate',
    theme: 'Arena',
    characterId: hero.id,
    characterIds: [hero.id, absent.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Início',
    openingNarration: 'A luta começa.',
    summary: '',
    events: [],
  });
  await repository.updateProgressionRules('combat-reward-campaign', 'combat-leader', {
    combatExperience: { amount: 100, distribution: 'EACH_ELIGIBLE' },
  });
  const service = new CombatService(repository);
  await service.startCombat('combat-reward-session', 'combat-leader', {
    [hero.id]: 20,
    [absent.id]: 10,
  });
  await service.recordAction('combat-reward-session', 'combat-leader', hero.id, 'Participa do combate.');
  const inProgress = await repository.getAdventure('combat-reward-session', 'combat-leader');
  assert.equal(inProgress?.state.combatants.find((entry) => entry.id === hero.id)?.experience, 0);

  const ended = await service.endCombat('combat-reward-session', 'combat-leader');
  const repeatedEnd = await service.endCombat('combat-reward-session', 'combat-leader');
  const saved = await repository.getAdventure('combat-reward-session', 'combat-leader');
  assert.equal(ended.status, 'ENDED');
  assert.equal(repeatedEnd.version, ended.version);
  assert.equal(saved?.state.combatants.find((entry) => entry.id === hero.id)?.experience, 100);
  assert.equal(saved?.state.combatants.find((entry) => entry.id === absent.id)?.experience, 0);
});

test('combat reward follows the configured equal-split distribution', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const first = await repository.createCombatant(makeCharacter('split-a'), defaultRules, 'split-leader');
  const second = await repository.createCombatant(makeCharacter('split-b'), defaultRules, 'split-leader');
  await repository.createAdventure({
    ownerId: 'split-leader',
    campaignId: 'split-campaign',
    sessionId: 'split-session',
    campaignName: 'Combate',
    theme: 'Arena',
    characterId: first.id,
    characterIds: [first.id, second.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Início',
    openingNarration: 'A luta começa.',
    summary: '',
    events: [],
  });
  await repository.updateProgressionRules('split-campaign', 'split-leader', {
    combatExperience: { amount: 101, distribution: 'SPLIT_EQUALLY' },
  });
  const service = new CombatService(repository);
  await service.startCombat('split-session', 'split-leader', { [first.id]: 20, [second.id]: 10 });
  await service.recordAction('split-session', 'split-leader', first.id, 'Primeiro participante.');
  await service.advanceTurn('split-session', 'split-leader');
  await service.recordAction('split-session', 'split-leader', second.id, 'Segundo participante.');
  await service.endCombat('split-session', 'split-leader');
  const saved = await repository.getAdventure('split-session', 'split-leader');
  assert.equal(saved?.state.combatants.find((entry) => entry.id === first.id)?.experience, 51);
  assert.equal(saved?.state.combatants.find((entry) => entry.id === second.id)?.experience, 50);
});

test('combat closure failure leaves combat active and grants no experience', async () => {
  class FailedFinishRepository extends MemoryGameRepository {
    override async finishCombat(): Promise<never> {
      throw new Error('Falha ao persistir encerramento.');
    }
  }
  const repository = new FailedFinishRepository(defaultRules);
  const character = await repository.createCombatant(makeCharacter('failed-finish-hero'), defaultRules, 'failed-finish-leader');
  await repository.createAdventure({
    ownerId: 'failed-finish-leader',
    campaignId: 'failed-finish-campaign',
    sessionId: 'failed-finish-session',
    campaignName: 'Combate',
    theme: 'Arena',
    characterId: character.id,
    characterIds: [character.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Início',
    openingNarration: 'A luta começa.',
    summary: '',
    events: [],
  });
  await repository.updateProgressionRules('failed-finish-campaign', 'failed-finish-leader', {
    combatExperience: { amount: 100, distribution: 'EACH_ELIGIBLE' },
  });
  const service = new CombatService(repository);
  await service.startCombat('failed-finish-session', 'failed-finish-leader');
  await service.recordAction('failed-finish-session', 'failed-finish-leader', character.id, 'Participa.');
  await assert.rejects(service.endCombat('failed-finish-session', 'failed-finish-leader'));
  assert.equal((await repository.getCombat('failed-finish-session', 'failed-finish-leader'))?.status, 'ACTIVE');
  assert.equal((await repository.getAdventure('failed-finish-session', 'failed-finish-leader'))
    ?.state.combatants[0].experience, 0);
});

test('invalid combat reward configuration is rejected', () => {
  assert.throws(
    () => normalizeProgressionRules({
      combatExperience: { amount: -5, distribution: 'EACH_ELIGIBLE' },
    }),
    /configuração de EXP de combate é inválida/,
  );
});

test('global catalog requires global administrator', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  await assert.rejects(
    repository.listGlobalCatalog('ordinary-user'),
    (error: unknown) => error instanceof Error && error.message.includes('administrativo global'),
  );
});

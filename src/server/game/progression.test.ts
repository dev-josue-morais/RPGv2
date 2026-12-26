import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDerivedStats, type CombatantSheet } from '../../shared/game/characters.js';
import { defaultRules } from '../../shared/game/rules.js';
import { attributeLimitForLevel, defaultProgressionRules, levelForExperience, normalizeProgressionRules } from '../../shared/game/progression.js';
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
    advancementPoints: 0,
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

test('global progression catalog supplies campaign defaults and can be deleted', async () => {
  const previousAdministrators = process.env.GLOBAL_ADMIN_USER_IDS;
  process.env.GLOBAL_ADMIN_USER_IDS = 'progression-admin';
  try {
    const repository = new MemoryGameRepository(defaultRules);
    await repository.upsertGlobalCatalogEntry('progression-admin', {
      category: 'EXP e progressão',
      slug: 'limites-exp-acumulados',
      name: 'Limites acumulados de EXP',
      description: 'Limites acumulados.',
      payload: { experienceThresholds: [...defaultProgressionRules.experienceThresholds] },
      version: 1,
      isActive: true,
    });
    await repository.upsertGlobalCatalogEntry('progression-admin', {
      category: 'EXP e progressão',
      slug: 'limite-niveis-1-3',
      name: 'Limite dos níveis 1–3',
      description: 'Limite de atributos.',
      payload: { levelFrom: 1, levelTo: 3, limit: 4, pointsPerLevel: 2, skillPurchaseCost: 2 },
      version: 1,
      isActive: true,
    });
    const character = await repository.createCombatant(makeCharacter('global-progression-character'), defaultRules, 'progression-admin');
    await repository.createAdventure({
      ownerId: 'progression-admin',
      campaignId: 'global-progression-campaign',
      sessionId: 'global-progression-session',
      campaignName: 'Progressão global',
      theme: 'Teste',
      characterId: character.id,
      characterIds: [character.id],
      mode: 'solo',
      rules: defaultRules,
      playerMessage: 'Começar',
      openingNarration: 'Começo.',
      summary: '',
      events: [],
    });
    const rules = await repository.getProgressionRules('global-progression-campaign', 'progression-admin');
    assert.equal(rules.attributeLimits[0].limit, 4);
    assert.equal(rules.attributeLimits[0].pointsPerLevel, 2);
    assert.equal(rules.attributeLimits[0].skillPurchaseCost, 2);
  } finally {
    if (previousAdministrators === undefined) delete process.env.GLOBAL_ADMIN_USER_IDS;
    else process.env.GLOBAL_ADMIN_USER_IDS = previousAdministrators;
  }
});

test('memory campaign progression snapshots ignore later global changes and remain independent', async () => {
  const previousAdministrators = process.env.GLOBAL_ADMIN_USER_IDS;
  process.env.GLOBAL_ADMIN_USER_IDS = 'progression-admin';
  try {
    const repository = new MemoryGameRepository(defaultRules);
    await repository.upsertGlobalCatalogEntry('progression-admin', {
      category: 'EXP e progressão',
      slug: 'limites-exp-acumulados',
      name: 'Limites acumulados de EXP',
      description: 'Limites acumulados.',
      payload: { experienceThresholds: [...defaultProgressionRules.experienceThresholds] },
      version: 1,
      isActive: true,
    });
    const range = await repository.upsertGlobalCatalogEntry('progression-admin', {
      category: 'EXP e progressão',
      slug: 'limite-niveis-1-3',
      name: 'Limite dos níveis 1–3',
      description: 'Limite de atributos.',
      payload: { levelFrom: 1, levelTo: 3, limit: 4, pointsPerLevel: 2, skillPurchaseCost: 2 },
      version: 1,
      isActive: true,
    });
    const character = await repository.createCombatant(
      makeCharacter('snapshot-character'),
      defaultRules,
      'progression-admin',
    );
    await repository.createAdventure({
      ownerId: 'progression-admin',
      campaignId: 'snapshot-campaign',
      sessionId: 'snapshot-session',
      campaignName: 'Snapshot',
      theme: 'Teste',
      characterId: character.id,
      characterIds: [character.id],
      mode: 'solo',
      rules: defaultRules,
      playerMessage: 'Começar',
      openingNarration: 'Começo.',
      summary: '',
      events: [],
    });
    const snapshot = await repository.getProgressionRules('snapshot-campaign', 'progression-admin');

    await repository.upsertGlobalCatalogEntry('progression-admin', {
      category: 'EXP e progressão',
      slug: 'limite-niveis-1-3',
      name: 'Limite dos níveis 1–3',
      description: 'Limite alterado.',
      payload: { levelFrom: 1, levelTo: 3, limit: 20, pointsPerLevel: 9, skillPurchaseCost: 3 },
      version: 1,
      isActive: true,
    });
    await repository.deleteProgressionCatalogEntry('progression-admin', range.id);

    assert.deepEqual(
      await repository.getProgressionRules('snapshot-campaign', 'progression-admin'),
      snapshot,
    );
    assert.equal(snapshot.attributeLimits[0].limit, 4);
    assert.equal(snapshot.attributeLimits[0].pointsPerLevel, 2);

    await repository.updateProgressionRules('snapshot-campaign', 'progression-admin', {
      attributeLimits: [{ levelFrom: 1, levelTo: 30, limit: 10, pointsPerLevel: 7, skillPurchaseCost: 2 }],
    });
    assert.equal((await repository.getProgressionRules('snapshot-campaign', 'progression-admin'))
      .attributeLimits[0].pointsPerLevel, 7);
  } finally {
    if (previousAdministrators === undefined) delete process.env.GLOBAL_ADMIN_USER_IDS;
    else process.env.GLOBAL_ADMIN_USER_IDS = previousAdministrators;
  }
});

test('legacy separate balances convert deterministically to one advancement balance', async () => {
  const legacy = {
    ...makeCharacter('legacy-shared-points'),
    advancementPoints: undefined,
    attributePoints: 3,
    skillPoints: 5,
  };
  const converted = legacy.advancementPoints ??
    ((legacy.attributePoints ?? 0) + (legacy.skillPoints ?? 0));
  assert.equal(converted, 8);

  const repository = new MemoryGameRepository(defaultRules);
  const character = await repository.createCombatant(
    { ...legacy, advancementPoints: converted },
    defaultRules,
    'legacy-user',
  );
  assert.equal(character.advancementPoints, 8);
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
  assert.equal(differentRequestSameOrigin.character.advancementPoints, 1);
});

test('attribute improvements spend one point, preserve authorization, and replay idempotently', async () => {
  const { repository, characterId } = await createProgressionFixture();
  await repository.awardManualExperience(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    300,
    'Progressão para nível 3',
    'attribute-levelup',
    'attribute-levelup-request',
  );
  const before = await repository.getAdventure('progression-session', 'progression-user');
  assert.ok(before);

  await assert.rejects(
    repository.improveCharacterAttribute(
      'progression-campaign',
      'progression-session',
      'untrusted-player',
      characterId,
      'potencia',
      'attribute-forged',
    ),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 404,
  );
  const improved = await repository.improveCharacterAttribute(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    'potencia',
    'attribute-request-1',
  );
  const replay = await repository.improveCharacterAttribute(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    'potencia',
    'attribute-request-1',
  );
  assert.equal(improved.combatants.find((item) => item.id === characterId)?.attributes.potencia, 3);
  assert.equal(improved.combatants.find((item) => item.id === characterId)?.advancementPoints, 1);
  assert.equal(
    improved.combatants.find((item) => item.id === characterId)?.currentHp,
    before.state.combatants.find((item) => item.id === characterId)?.currentHp,
  );
  assert.deepEqual(replay, improved);

  await assert.rejects(
    repository.improveCharacterAttribute(
      'progression-campaign',
      'progression-session',
      'progression-user',
      characterId,
      'vigor',
      'attribute-request-1',
    ),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 409,
  );
});

test('concurrent attribute improvements cannot exceed the current level limit', async () => {
  const { repository, characterId } = await createProgressionFixture();
  await repository.awardManualExperience(
    'progression-campaign',
    'progression-session',
    'progression-user',
    characterId,
    300,
    'Progressão para nível 3',
    'attribute-race-levelup',
    'attribute-race-levelup-request',
  );
  const results = await Promise.allSettled([
    repository.improveCharacterAttribute(
      'progression-campaign', 'progression-session', 'progression-user',
      characterId, 'potencia', 'attribute-race-first',
    ),
    repository.improveCharacterAttribute(
      'progression-campaign', 'progression-session', 'progression-user',
      characterId, 'potencia', 'attribute-race-second',
    ),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  const saved = await repository.getAdventure('progression-session', 'progression-user');
  assert.equal(saved?.state.combatants.find((item) => item.id === characterId)?.attributes.potencia, 3);
  assert.equal(saved?.state.combatants.find((item) => item.id === characterId)?.advancementPoints, 1);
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
  assert.equal(result.character.advancementPoints, 29);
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

test('memory global catalog edits retain identity and deactivation can be reversed', async () => {
  const previousAdministrators = process.env.GLOBAL_ADMIN_USER_IDS;
  process.env.GLOBAL_ADMIN_USER_IDS = 'catalog-admin';
  try {
    const repository = new MemoryGameRepository(defaultRules);
    const created = await repository.upsertGlobalCatalogEntry('catalog-admin', {
      category: 'Itens',
      slug: 'Pocao / Cura',
      name: 'Poção de cura',
      description: 'Restaura vida.',
      payload: { kind: 'POTION', healing: 10, legacyTag: 'old-format' },
      version: 1,
      isActive: true,
    });
    assert.equal(created.slug, 'pocao-cura');

    await repository.removeGlobalCatalogEntry('catalog-admin', created.id);
    const deactivated = await repository.listGlobalCatalog('catalog-admin', 'Itens');
    assert.equal(deactivated.length, 1);
    assert.equal(deactivated[0].isActive, false);

    const edited = await repository.upsertGlobalCatalogEntry('catalog-admin', {
      ...deactivated[0],
      category: 'Alimentos e bebidas',
      slug: 'pocao restaurada',
      name: 'Poção revisada',
      isActive: true,
    });
    assert.equal(edited.id, created.id);
    assert.equal(edited.category, 'Alimentos e bebidas');
    assert.equal(edited.slug, 'pocao-restaurada');
    assert.equal(edited.version, 2);
    assert.deepEqual(edited.payload, created.payload);
    assert.deepEqual(
      await repository.listGlobalCatalog('catalog-admin', 'Alimentos e bebidas'),
      [edited],
    );
  } finally {
    if (previousAdministrators === undefined) delete process.env.GLOBAL_ADMIN_USER_IDS;
    else process.env.GLOBAL_ADMIN_USER_IDS = previousAdministrators;
  }
});

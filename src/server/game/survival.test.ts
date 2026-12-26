import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDerivedStats, type CombatantSheet } from '../../shared/game/characters.js';
import { defaultRules } from '../../shared/game/rules.js';
import { defaultSurvivalRules, normalizeSurvivalRules } from '../../shared/game/survival.js';
import { MemoryGameRepository, PrismaGameRepository } from './repository.js';

function makeCharacter(
  id = 'survival-character',
  overrides: Partial<CombatantSheet> = {},
): CombatantSheet {
  const attributes = { vigor: 2, reflexos: 2, potencia: 2, intelecto: 2, presenca: 2 };
  const derived = calculateDerivedStats(defaultRules, attributes);
  return {
    id,
    name: id,
    kind: 'PLAYER',
    level: 1,
    attributes,
    skills: {},
    armorBonus: 0,
    shieldBonus: 0,
    currentHp: derived.maxHp,
    maxHp: derived.maxHp,
    defense: derived.defense,
    hunger: 100,
    thirst: 100,
    ...overrides,
  };
}

async function createAdventure(
  repository: MemoryGameRepository,
  campaignId: string,
  sessionId: string,
  characterIds: string[],
  ownerId: string,
) {
  return repository.createAdventure({
    ownerId,
    campaignId,
    sessionId,
    campaignName: 'Sobrevivência',
    theme: 'Deserto',
    characterId: characterIds[0],
    characterIds,
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começar',
    openingNarration: 'A jornada começa.',
    summary: '',
    events: [],
  });
}

function hasStatusCode(error: unknown, statusCode: number): boolean {
  return Boolean(error && typeof error === 'object' && 'statusCode' in error && error.statusCode === statusCode);
}

test('survival rules default and normalization are centralized', () => {
  const rules = normalizeSurvivalRules({ hungerPerHour: -20, attentionThreshold: 40, criticalThreshold: 70 });
  assert.equal(rules.hungerPerHour, 0);
  assert.equal(rules.attentionThreshold, 40);
  assert.equal(rules.criticalThreshold, 39);
  assert.equal(defaultSurvivalRules.initialKit.length, 2);
});

test('memory clock advances hunger and thirst once per request', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const character = await repository.createCombatant(makeCharacter(), defaultRules, 'user-survival');
  const created = await createAdventure(repository, 'campaign-survival', 'session-survival', [character.id], 'user-survival');
  const first = await repository.advanceClock(created.state.session.id, 'user-survival', character.id, 60, 'survival-request-1');
  const retry = await repository.advanceClock(created.state.session.id, 'user-survival', character.id, 60, 'survival-request-1');
  assert.equal(first.clock.gameMinutes, 60);
  assert.equal(retry.clock.gameMinutes, 60);
  assert.equal(first.character.hunger, 96);
  assert.equal(first.character.thirst, 92);
});

test('clock replay authorizes first and rejects request ID reuse across sessions', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const firstCharacter = await repository.createCombatant(makeCharacter('clock-character-one'), defaultRules, 'clock-leader');
  const secondCharacter = await repository.createCombatant(makeCharacter('clock-character-two'), defaultRules, 'clock-leader');
  const first = await createAdventure(repository, 'clock-campaign', 'clock-session-one', [firstCharacter.id], 'clock-leader');
  const recorded = await repository.advanceClock(first.state.session.id, 'clock-leader', firstCharacter.id, 60, 'clock-replay-id');

  await assert.rejects(
    repository.advanceClock(first.state.session.id, 'unauthorized-user', firstCharacter.id, 60, 'clock-replay-id'),
    (error: unknown) => hasStatusCode(error, 404),
  );
  const legitimateReplay = await repository.advanceClock(
    first.state.session.id,
    'clock-leader',
    firstCharacter.id,
    60,
    'clock-replay-id',
  );
  assert.equal(legitimateReplay.clock.gameMinutes, recorded.clock.gameMinutes);

  await createAdventure(repository, 'clock-campaign', 'clock-session-two', [secondCharacter.id], 'clock-leader');
  await assert.rejects(
    repository.advanceClock('clock-session-two', 'clock-leader', secondCharacter.id, 60, 'clock-replay-id'),
    (error: unknown) => hasStatusCode(error, 409),
  );
});

test('disabled survival preserves hunger, thirst, and health while advancing the clock', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const character = await repository.createCombatant(
    makeCharacter('disabled-survival-character', { hunger: 0, thirst: 0, currentHp: 5 }),
    defaultRules,
    'disabled-survival-user',
  );
  const created = await createAdventure(
    repository,
    'disabled-survival-campaign',
    'disabled-survival-session',
    [character.id],
    'disabled-survival-user',
  );
  await repository.updateSurvivalRules('disabled-survival-campaign', 'disabled-survival-user', {
    enabled: false,
  });

  const result = await repository.advanceClock(
    created.state.session.id,
    'disabled-survival-user',
    character.id,
    60,
    'disabled-survival-request',
  );

  assert.equal(result.clock.gameMinutes, 60);
  assert.equal(result.character.hunger, 0);
  assert.equal(result.character.thirst, 0);
  assert.equal(result.character.currentHp, 5);
});

test('persisted clock skips survival stat writes when survival is disabled', async () => {
  const sessionId = 'persisted-disabled-session';
  const campaignId = 'persisted-disabled-campaign';
  const combatantId = 'persisted-disabled-character';
  const counters = { statReads: 0, statWrites: 0, clockWrites: 0 };
  const transaction = {
    adventureSession: {
      findUnique: async () => ({
        id: sessionId,
        campaignId,
        campaign: {
          survivalRules: { enabled: false, hungerPerHour: 10, thirstPerHour: 10 },
          survivalRulesVersion: 1,
        },
      }),
      update: async () => { counters.clockWrites += 1; },
    },
    campaignParticipant: {
      findFirst: async () => ({ id: 'leader', role: 'LEADER', campaignId }),
    },
    combatant: {
      findFirst: async () => ({ id: combatantId }),
      findMany: async () => { counters.statReads += 1; return [{ id: combatantId, hunger: 0, thirst: 0 }]; },
      update: async () => { counters.statWrites += 1; },
    },
  };
  const repository = Object.create(PrismaGameRepository.prototype) as PrismaGameRepository;
  Object.defineProperty(repository, 'prisma', {
    value: { $transaction: async (operation: (client: typeof transaction) => Promise<unknown>) => operation(transaction) },
  });
  Object.defineProperty(repository, 'loadAdventure', { value: async () => undefined });

  await assert.rejects(
    repository.advanceClock(sessionId, 'persisted-leader', combatantId, 60),
    /A aventura não pôde ser recarregada/,
  );

  assert.equal(counters.clockWrites, 1);
  assert.equal(counters.statReads, 0);
  assert.equal(counters.statWrites, 0);
});

test('persisted clock retains survival stat updates when survival is enabled', async () => {
  const sessionId = 'persisted-enabled-session';
  const campaignId = 'persisted-enabled-campaign';
  const combatantId = 'persisted-enabled-character';
  const counters = { statReads: 0, statWrites: 0 };
  const transaction = {
    adventureSession: {
      findUnique: async () => ({
        id: sessionId,
        campaignId,
        campaign: {
          survivalRules: { enabled: true, hungerPerHour: 10, thirstPerHour: 10 },
          survivalRulesVersion: 1,
        },
      }),
      update: async () => undefined,
    },
    campaignParticipant: {
      findFirst: async () => ({ id: 'leader', role: 'LEADER', campaignId }),
    },
    combatant: {
      findFirst: async () => ({ id: combatantId }),
      findMany: async () => {
        counters.statReads += 1;
        return [{ id: combatantId, hunger: 100, thirst: 100 }];
      },
      update: async () => { counters.statWrites += 1; },
    },
  };
  const repository = Object.create(PrismaGameRepository.prototype) as PrismaGameRepository;
  Object.defineProperty(repository, 'prisma', {
    value: { $transaction: async (operation: (client: typeof transaction) => Promise<unknown>) => operation(transaction) },
  });
  Object.defineProperty(repository, 'loadAdventure', { value: async () => undefined });

  await assert.rejects(
    repository.advanceClock(sessionId, 'persisted-leader', combatantId, 60),
    /A aventura não pôde ser recarregada/,
  );

  assert.equal(counters.statReads, 1);
  assert.equal(counters.statWrites, 1);
});

test('food consumption restores hunger and refuses absent inventory', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const character = await repository.createCombatant(makeCharacter('food-character'), defaultRules, 'user-food');
  const created = await createAdventure(repository, 'campaign-food', 'session-food', [character.id], 'user-food');
  const item = await repository.upsertCampaignItem('campaign-food', 'user-food', {
    name: 'Pão',
    description: 'Pão',
    category: 'ALIMENTO',
    maxStack: 99,
    itemType: 'FOOD',
    basePriceBronze: '1',
    availableQuantity: 10,
    properties: { kind: 'FOOD', satiety: 20 },
    isActive: true,
  });
  await repository.updateCharacterWallet(
    'campaign-food',
    created.state.session.id,
    'user-food',
    character.id,
    '10',
    'RECEIVE',
    'Saldo de teste',
    'food-funds-1',
  );
  await repository.purchaseItem(
    'campaign-food',
    created.state.session.id,
    'user-food',
    character.id,
    item.id,
    2,
    'food-purchase-1',
  );
  const hungerBefore = created.state.character.hunger ?? 100;
  const result = await repository.consumeFood('campaign-food', created.state.session.id, 'user-food', character.id, item.id, 1, 'eat-request-1');
  assert.equal(result.character.hunger, Math.min(100, hungerBefore + 20));
});

test('food consumption replay is parameter-bound and concurrent retries consume once', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const firstCharacter = await repository.createCombatant(makeCharacter('food-primary'), defaultRules, 'food-leader');
  const secondCharacter = await repository.createCombatant(makeCharacter('food-secondary'), defaultRules, 'food-leader');
  const created = await createAdventure(
    repository,
    'food-replay-campaign',
    'food-replay-session',
    [firstCharacter.id, secondCharacter.id],
    'food-leader',
  );
  const food = await repository.upsertCampaignItem('food-replay-campaign', 'food-leader', {
    name: 'Ração',
    description: 'Ração',
    category: 'ALIMENTO',
    maxStack: 99,
    itemType: 'FOOD',
    basePriceBronze: '1',
    availableQuantity: 10,
    properties: { kind: 'FOOD', satiety: 20 },
    isActive: true,
  });
  const otherFood = await repository.upsertCampaignItem('food-replay-campaign', 'food-leader', {
    name: 'Fruta',
    description: 'Fruta',
    category: 'ALIMENTO',
    maxStack: 99,
    itemType: 'FOOD',
    availableQuantity: 10,
    properties: { kind: 'FOOD', satiety: 10 },
    isActive: true,
  });
  await repository.updateCharacterWallet(
    'food-replay-campaign',
    created.state.session.id,
    'food-leader',
    firstCharacter.id,
    '10',
    'RECEIVE',
    'Saldo de teste',
    'food-funds-2',
  );
  await repository.purchaseItem(
    'food-replay-campaign',
    created.state.session.id,
    'food-leader',
    firstCharacter.id,
    food.id,
    2,
    'food-purchase-2',
  );

  const [first, concurrentRetry] = await Promise.all([
    repository.consumeFood(
      'food-replay-campaign',
      created.state.session.id,
      'food-leader',
      firstCharacter.id,
      food.id,
      1,
      'food-idempotent-request',
    ),
    repository.consumeFood(
      'food-replay-campaign',
      created.state.session.id,
      'food-leader',
      firstCharacter.id,
      food.id,
      1,
      'food-idempotent-request',
    ),
  ]);
  assert.equal(first.combatantInventories[firstCharacter.id][0].quantity, 1);
  assert.equal(concurrentRetry.combatantInventories[firstCharacter.id][0].quantity, 1);
  await assert.rejects(
    repository.consumeFood(
      'food-replay-campaign',
      created.state.session.id,
      'food-leader',
      firstCharacter.id,
      food.id,
      2,
      'food-idempotent-request',
    ),
    (error: unknown) => hasStatusCode(error, 409),
  );
  await assert.rejects(
    repository.consumeFood(
      'food-replay-campaign',
      created.state.session.id,
      'food-leader',
      firstCharacter.id,
      otherFood.id,
      1,
      'food-idempotent-request',
    ),
    (error: unknown) => hasStatusCode(error, 409),
  );
  await assert.rejects(
    repository.consumeFood(
      'food-replay-campaign',
      created.state.session.id,
      'food-leader',
      secondCharacter.id,
      food.id,
      1,
      'food-idempotent-request',
    ),
    (error: unknown) => hasStatusCode(error, 409),
  );
});

test('container refill requires a request ID and replays without adding liquid twice', async () => {
  const repository = new MemoryGameRepository(defaultRules);
  const bootstrapCharacter = await repository.createCombatant(makeCharacter('refill-bootstrap'), defaultRules, 'refill-leader');
  await createAdventure(repository, 'refill-campaign', 'refill-bootstrap-session', [bootstrapCharacter.id], 'refill-leader');
  const container = await repository.upsertCampaignItem('refill-campaign', 'refill-leader', {
    name: 'Cantil de teste',
    description: 'Recipiente',
    category: 'CANTIL',
    maxStack: 1,
    itemType: 'GENERAL',
    availableQuantity: 1,
    properties: { kind: 'CONTAINER', capacity: 2 },
    isActive: true,
  });
  await repository.updateSurvivalRules('refill-campaign', 'refill-leader', {
    initialKit: [{ catalogItemName: container.name, quantity: 1 }],
  });
  const character = await repository.createCombatant(makeCharacter('refill-character'), defaultRules, 'refill-leader');
  const created = await createAdventure(repository, 'refill-campaign', 'refill-session', [character.id], 'refill-leader');

  const partiallyEmptied = await repository.consumeDrink(
    'refill-campaign',
    created.state.session.id,
    'refill-leader',
    character.id,
    container.id,
    1.25,
    'drink-request-1',
  );
  const drinkReplay = await repository.consumeDrink(
    'refill-campaign',
    created.state.session.id,
    'refill-leader',
    character.id,
    container.id,
    1.25,
    'drink-request-1',
  );
  assert.equal(partiallyEmptied.combatantInventories[character.id][0].liquidQuantity, 0.75);
  assert.equal(drinkReplay.combatantInventories[character.id][0].liquidQuantity, 0.75);
  await assert.rejects(
    repository.consumeDrink(
      'refill-campaign',
      created.state.session.id,
      'refill-leader',
      character.id,
      container.id,
      0.5,
      'drink-request-1',
    ),
    (error: unknown) => hasStatusCode(error, 409),
  );

  const first = await repository.refillContainer(
    'refill-campaign',
    created.state.session.id,
    'refill-leader',
    character.id,
    container.id,
    0.5,
    'Água',
    'refill-request-1',
  );
  const replay = await repository.refillContainer(
    'refill-campaign',
    created.state.session.id,
    'refill-leader',
    character.id,
    container.id,
    0.5,
    'Água',
    'refill-request-1',
  );
  assert.equal(first.combatantInventories[character.id][0].liquidQuantity, 1.25);
  assert.equal(replay.combatantInventories[character.id][0].liquidQuantity, 1.25);
  await assert.rejects(
    repository.refillContainer(
      'refill-campaign',
      created.state.session.id,
      'refill-leader',
      character.id,
      container.id,
      1,
      'Água',
      'refill-request-1',
    ),
    (error: unknown) => hasStatusCode(error, 409),
  );
});

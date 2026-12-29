import assert from 'node:assert/strict';
import test from 'node:test';
import { pendingItemMechanics, type ItemMechanics } from '../../shared/game/items.js';
import { defaultRules } from '../../shared/game/rules.js';
import { createPlayerCharacter } from './engine.js';
import { CampaignAccessError, MemoryGameRepository } from './repository.js';
import {
  assertLoadoutSlotsCompatible,
  ItemMechanicsValidationError,
  parseCampaignCombatRules,
  parseDiceExpression,
  parseItemMechanics,
  validateEquipmentSlots,
} from './item-validation.js';
import { initialWeaponCatalog } from '../../shared/game/initial-weapons.js';
import { initialBasicCatalog } from '../../shared/game/initial-basic-items.js';
import { initialAbilityCatalog, initialPowerCatalog, initialSpellCatalog } from '../../shared/game/initial-abilities.js';

test('initial weapon catalog contains 28 valid weapon entries', () => {
  assert.equal(initialWeaponCatalog.length, 28);
  const names = new Set<string>();
  for (const entry of initialWeaponCatalog) {
    assert.equal(entry.itemType, 'WEAPON');
    assert.ok(entry.description.trim());
    assert.ok(!names.has(entry.name));
    names.add(entry.name);
    assert.deepEqual(parseItemMechanics(entry.mechanics), entry.mechanics);
    assert.equal(entry.mechanics.kind.status, 'CONFIGURED');
    assert.equal(entry.mechanics.category.status, 'CONFIGURED');
  }
});

test('initial basic catalog contains 60 valid entries and compatible ammunition', () => {
  assert.equal(initialBasicCatalog.length, 60);
  const names = new Set<string>();
  for (const entry of initialBasicCatalog) {
    assert.ok(entry.description.trim());
    assert.ok(!names.has(entry.name));
    names.add(entry.name);
    assert.deepEqual(parseItemMechanics(entry.mechanics), entry.mechanics);
  }
  const arrows = initialBasicCatalog.find((entry) => entry.name === 'Flechas');
  const bolts = initialBasicCatalog.find((entry) => entry.name === 'Virotes');
  assert.equal(arrows?.mechanics.ammunition.status, 'CONFIGURED');
  assert.equal(bolts?.mechanics.ammunition.status, 'CONFIGURED');
  const canteen = initialBasicCatalog.find((entry) => entry.name === 'Cantil');
  assert.deepEqual(canteen?.payload, { kind: 'CONTAINER', capacity: 1, liquidType: 'Água' });
  assert.equal(canteen?.mechanics.kind.status, 'CONFIGURED');
  assert.equal(canteen?.mechanics.storage.status, 'CONFIGURED');
  const ration = initialBasicCatalog.find((entry) => entry.name === 'Ração de viagem');
  assert.equal(ration?.mechanics.kind.status, 'CONFIGURED');
  assert.equal(ration?.mechanics.effects.status, 'NOT_APPLICABLE');
  const foodNames = ['Pão', 'Carne', 'Peixe', 'Fruta', 'Legumes', 'Ovos', 'Queijo', 'Mel', 'Nozes e castanhas', 'Sopa'];
  for (const name of foodNames) {
    const entry = initialBasicCatalog.find((candidate) => candidate.name === name);
    assert.equal(entry?.itemType, 'FOOD');
  }
  const drinkNames = ['Água', 'Água contaminada', 'Leite', 'Suco', 'Chá', 'Vinho', 'Cerveja', 'Hidromel'];
  for (const name of drinkNames) {
    const entry = initialBasicCatalog.find((candidate) => candidate.name === name);
    assert.equal(entry?.itemType, 'DRINK');
  }
});

test('parses bounded dice expressions without evaluating input', () => {
  assert.deepEqual(parseDiceExpression('2d8'), {
    count: 2,
    sides: 8,
    minimum: 2,
    maximum: 16,
  });
  assert.deepEqual(parseDiceExpression('1d100'), {
    count: 1,
    sides: 100,
    minimum: 1,
    maximum: 100,
  });
  for (const input of ['d6', '0d6', '11d6', '1d101', '1d6+2', '1d6;process.exit()']) {
    assert.throws(() => parseDiceExpression(input), ItemMechanicsValidationError);
  }
});

test('requires explicit pending, not-applicable, or configured property states', () => {
  assert.deepEqual(parseItemMechanics(pendingItemMechanics), pendingItemMechanics);
  assert.throws(() => parseItemMechanics({ ...pendingItemMechanics, weapon: undefined }));
  assert.throws(() => parseItemMechanics({
    ...pendingItemMechanics,
    protection: {
      status: 'CONFIGURED',
      value: {
        defenseExpression: '1d6+1',
        protectionType: 'ARMOR',
        protectedRegions: { status: 'PENDING' },
      },
    },
  }));
});

test('validates hand requirements and prevents overlapping equipment slots', () => {
  assert.doesNotThrow(() => validateEquipmentSlots(['TWO_HANDS'], 2));
  assert.throws(() => validateEquipmentSlots(['MAIN_HAND'], 2), ItemMechanicsValidationError);
  assert.throws(() => validateEquipmentSlots(['TWO_HANDS', 'OFF_HAND'], 2), ItemMechanicsValidationError);
  assert.throws(() => validateEquipmentSlots(['HEAD'], 1), ItemMechanicsValidationError);
  assert.throws(() => assertLoadoutSlotsCompatible([['TWO_HANDS']], ['OFF_HAND']));
  assert.doesNotThrow(() => assertLoadoutSlotsCompatible([['MAIN_HAND']], ['HEAD']));
});

test('configured empty protection coverage remains distinct from unknown coverage', () => {
  const mechanics: ItemMechanics = {
    ...pendingItemMechanics,
    kind: { status: 'CONFIGURED', value: 'ARMOR' },
    protection: {
      status: 'CONFIGURED',
      value: {
        defenseExpression: '1d2',
        protectionType: 'ARMOR',
        protectedRegions: { status: 'CONFIGURED', value: [] },
      },
    },
  };
  assert.deepEqual(
    parseItemMechanics(mechanics).protection,
    mechanics.protection,
  );
  assert.deepEqual(parseItemMechanics(pendingItemMechanics).protection, { status: 'PENDING' });
});

test('campaign combat rules keep old campaigns in explicit static mode', () => {
  const rules = {
    version: 1,
    mode: 'STATIC',
    protectedRegions: { status: 'PENDING' },
    protectionCombination: { status: 'PENDING' },
    movement: { status: 'PENDING' },
  };
  assert.deepEqual(parseCampaignCombatRules(rules), rules);
  assert.throws(() => parseCampaignCombatRules({ ...rules, mode: 'BODY_REGION', surprise: true }));
});

test('initial ability catalog separates spells and powers without claiming execution support', () => {
  assert.equal(initialSpellCatalog.length, 8);
  assert.equal(initialPowerCatalog.length, 8);
  assert.equal(initialAbilityCatalog.length, 16);
  const names = new Set<string>();
  for (const ability of initialAbilityCatalog) {
    assert.ok(ability.name.trim());
    assert.ok(ability.description.trim());
    assert.ok(!names.has(ability.name));
    names.add(ability.name);
    assert.equal(ability.serverExecution, 'NOT_IMPLEMENTED');
    assert.deepEqual(ability.cost, { status: 'PENDING' });
    assert.deepEqual(ability.requirements, { status: 'PENDING' });
  }
});

test('catalog persistence initializes unknown mechanics as pending and rejects invalid mechanics', async () => {
  process.env.GLOBAL_ADMIN_USER_IDS = 'item-validation-leader';
  const repository = new MemoryGameRepository();
  const characterResult = createPlayerCharacter(defaultRules, {
    name: 'Teste',
    attributes: { potencia: 2, reflexos: 2, vigor: 2, intelecto: 3, presenca: 1 },
    skills: {
      atletismo: 1, luta: 1, acrobacia: 1, furtividade: 1, pontaria: 1, percepcao: 1,
      sobrevivencia: 0, investigacao: 0, medicina: 0, conhecimento: 0, persuasao: 0,
      enganacao: 0, intimidacao: 0,
    },
  }, 'item-validation-character');
  assert.ok(characterResult.character);
  await repository.createCombatant(characterResult.character, defaultRules, 'item-validation-leader');
  const adventure = await repository.createAdventure({
    ownerId: 'item-validation-leader',
    campaignId: 'item-validation-campaign',
    sessionId: 'item-validation-session',
    campaignName: 'Itens de teste',
    theme: 'Fundação',
    characterId: characterResult.character.id,
    characterIds: [characterResult.character.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Iniciar',
    openingNarration: 'A aventura começa.',
    summary: '',
    events: [],
  });
  const baseItem = {
    name: 'Lâmina',
    description: '',
    category: 'ARMAS',
    maxStack: 1,
    itemType: 'WEAPON',
    isActive: true,
  };
  const pending = await repository.upsertCampaignItem(
    adventure.state.campaign.id,
    'item-validation-leader',
    baseItem,
  );
  assert.deepEqual(pending.mechanics, pendingItemMechanics);
  const configuredWeapon: ItemMechanics = {
    ...pendingItemMechanics,
    kind: { status: 'CONFIGURED', value: 'WEAPON' },
    category: { status: 'CONFIGURED', value: 'MELEE_WEAPONS' },
    subcategory: { status: 'CONFIGURED', value: 'Lâmina' },
    equipment: { status: 'CONFIGURED', value: { slots: ['MAIN_HAND'], handsRequired: 1 } },
    weapon: {
      status: 'CONFIGURED',
      value: {
        damageExpression: '1d6',
        damageType: 'CORTANTE',
        range: 'ENGAGED',
        ammunitionType: { status: 'NOT_APPLICABLE' },
      },
    },
  };
  const configured = await repository.upsertCampaignItem(
    adventure.state.campaign.id,
    'item-validation-leader',
    { ...pending, mechanics: configuredWeapon },
  );
  const { mechanics: _configuredMechanics, ...withoutMechanics } = configured;
  const preserved = await repository.upsertCampaignItem(
    adventure.state.campaign.id,
    'item-validation-leader',
    withoutMechanics,
  );
  assert.deepEqual(preserved.mechanics, configuredWeapon);
  await assert.rejects(
    repository.upsertCampaignItem(
      adventure.state.campaign.id,
      'item-validation-leader',
      { ...baseItem, name: 'Inválido', mechanics: { ...pendingItemMechanics, weapon: { status: 'CONFIGURED' } } },
    ),
    (error: unknown) => error instanceof CampaignAccessError && error.statusCode === 400,
  );

  await repository.upsertGlobalCatalogEntry('item-validation-leader', {
    category: 'AMMUNITION',
    slug: 'flechas-instantaneas',
    name: 'Flechas instantâneas',
    description: 'Flechas disponibilizadas automaticamente em todas as campanhas.',
    payload: {},
    version: 1,
    isActive: true,
    weightGrams: 20,
    basePriceBronze: '1',
    sellPercent: 50,
    maxStack: 50,
    itemType: 'AMMUNITION',
    mechanics: {
      ...pendingItemMechanics,
      kind: { status: 'CONFIGURED', value: 'AMMUNITION' },
      category: { status: 'CONFIGURED', value: 'AMMUNITION' },
      subcategory: { status: 'CONFIGURED', value: 'Flechas' },
      stackLimit: { status: 'CONFIGURED', value: 50 },
      consumable: { status: 'CONFIGURED', value: true },
      ammunition: {
        status: 'CONFIGURED',
        value: { ammunitionType: 'FLECHAS', capacity: 50 },
      },
    },
  });
  const campaignItems = await repository.listCampaignItems(
    adventure.state.campaign.id,
    'item-validation-leader',
  );
  assert.ok(campaignItems.some((item) => item.name === 'Flechas instantâneas'));
});

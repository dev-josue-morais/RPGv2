import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogFieldsForSave, preservedCatalogFields } from '../../client/catalog-entry-form.js';
import { pendingItemMechanics, type ItemMechanics } from '../../shared/game/items.js';
import { ItemMechanicsValidationError } from './item-validation.js';

const examples = [
  {
    label: 'food',
    payload: { kind: 'FOOD', satiety: 35, legacyNutrition: { calories: 120 } },
    mechanics: pendingItemMechanics,
  },
  {
    label: 'drink',
    payload: { kind: 'DRINK', hydration: 40, legacyFlavor: 'citrus' },
    mechanics: pendingItemMechanics,
  },
  {
    label: 'container',
    payload: { kind: 'CONTAINER', capacity: 2, liquidType: 'Água' },
    mechanics: pendingItemMechanics,
  },
  {
    label: 'mechanical item',
    payload: { kind: 'WEAPON', legacyDamage: '1d6' },
    mechanics: { weapon: { status: 'CONFIGURED', damage: '1d8' } },
  },
] as const;

for (const example of examples) {
  test(`editing a ${example.label} preserves payload and mechanics`, () => {
    const savedFields = preservedCatalogFields(example);

    assert.deepEqual(savedFields.payload, example.payload);
    assert.deepEqual(savedFields.mechanics, example.mechanics);
    assert.notEqual(savedFields.payload, example.payload);
  });
}

test('creating and reopening an item retains configured mechanics and legacy properties', () => {
  const mechanics: ItemMechanics = {
    ...pendingItemMechanics,
    kind: { status: 'CONFIGURED', value: 'FOOD' },
    effects: {
      status: 'CONFIGURED',
      value: [{ kind: 'RESTORE_HUNGER', amount: 25 }],
    },
  };
  const payload = {
    kind: 'FOOD',
    satiety: 30,
    legacyNutrition: { calories: 120 },
  };
  const created = catalogFieldsForSave(payload, mechanics);
  const reopened = preservedCatalogFields(created);
  const edited = catalogFieldsForSave(reopened.payload, created.mechanics);

  assert.deepEqual(edited.payload, payload);
  assert.deepEqual(edited.mechanics, mechanics);
});

test('form serialization keeps the backend-supported weapon and equipment fields', () => {
  const mechanics: ItemMechanics = {
    ...pendingItemMechanics,
    kind: { status: 'CONFIGURED', value: 'WEAPON' },
    category: { status: 'CONFIGURED', value: 'MELEE_WEAPONS' },
    subcategory: { status: 'CONFIGURED', value: 'Espada curta' },
    stackLimit: { status: 'CONFIGURED', value: 1 },
    consumable: { status: 'NOT_APPLICABLE' },
    equipment: {
      status: 'CONFIGURED',
      value: { slots: ['MAIN_HAND'], handsRequired: 1 },
    },
    requirements: {
      status: 'CONFIGURED',
      value: [{ kind: 'ATTRIBUTE', code: 'potencia', comparator: 'MIN', value: 2 }],
    },
    weapon: {
      status: 'CONFIGURED',
      value: {
        damageExpression: '2d6',
        damageType: 'CORTANTE',
        range: 'ENGAGED',
        ammunitionType: { status: 'NOT_APPLICABLE' },
      },
    },
    durability: {
      status: 'CONFIGURED',
      value: { maximum: 12, lossPerUse: 1 },
    },
    effects: {
      status: 'CONFIGURED',
      value: [{ kind: 'TEMPORARY_MODIFIER', target: 'potencia', amount: 1, durationMinutes: 5 }],
    },
    storage: {
      status: 'CONFIGURED',
      value: {
        maximumWeightGrams: 0,
        maximumVolumeMilliliters: 0,
        liquidCapacityMilliliters: 0,
      },
    },
  };

  assert.deepEqual(catalogFieldsForSave({}, mechanics).mechanics, mechanics);
});

test('catalog form validation returns the existing validator error for unsupported mechanics', () => {
  const invalidMechanics = {
    ...pendingItemMechanics,
    kind: { status: 'CONFIGURED', value: 'WEAPON' },
    weapon: {
      status: 'CONFIGURED',
      value: {
        damageExpression: '1d6+3',
        damageType: 'SLASHING',
        range: 'ENGAGED',
        ammunitionType: { status: 'NOT_APPLICABLE' },
      },
    },
  };

  assert.throws(
    () => catalogFieldsForSave({}, invalidMechanics),
    ItemMechanicsValidationError,
  );
});

import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampaignItem } from '../../shared/game/adventure.js';
import type {
  CreatureRole,
  CreatureSnapshot,
} from '../../shared/game/creatures.js';
import { defaultProgressionRules } from '../../shared/game/progression.js';
import { defaultRules } from '../../shared/game/rules.js';
import {
  pendingItemMechanics,
  type EquipmentSlot,
  type ItemMechanics,
} from '../../shared/game/items.js';
import { validateCreatureProposal } from './creature-validation.js';
import { ItemMechanicsValidationError } from './item-validation.js';

function proposal(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'Sentinela',
    kind: 'NPC',
    description: 'Guarda a passagem.',
    personality: 'Atento.',
    objective: 'Proteger a passagem.',
    level: 1,
    attributes: {
      potencia: 2,
      reflexos: 2,
      vigor: 2,
      intelecto: 1,
      presenca: 1,
    },
    skills: {
      atletismo: 1,
      luta: 1,
      acrobacia: 0,
      furtividade: 0,
      pontaria: 0,
      percepcao: 1,
      sobrevivencia: 0,
      investigacao: 0,
      medicina: 0,
      conhecimento: 0,
      persuasao: 0,
      enganacao: 0,
      intimidacao: 0,
    },
    armorBonus: 0,
    shieldBonus: 0,
    ...overrides,
  };
}

function item(
  id: string,
  mechanics: ItemMechanics,
  isActive = true,
  weightGrams?: number,
): CampaignItem {
  return {
    id,
    name: id,
    description: '',
    category: 'Equipamento',
    ...(weightGrams !== undefined ? { weightGrams } : {}),
    maxStack: 99,
    itemType: 'GENERAL',
    mechanics,
    isActive,
  };
}

function equipmentMechanics(
  slots: EquipmentSlot[],
  handsRequired: 0 | 1 | 2,
): ItemMechanics {
  return {
    ...pendingItemMechanics,
    equipment: { status: 'CONFIGURED', value: { slots, handsRequired } },
    ...(slots.includes('MAIN_HAND') || slots.includes('OFF_HAND') || slots.includes('TWO_HANDS')
      ? {
          weapon: {
            status: 'CONFIGURED' as const,
            value: {
              damageExpression: '1d6',
              damageType: 'cortante',
              range: 'ENGAGED' as const,
              ammunitionType: { status: 'NOT_APPLICABLE' as const },
            },
          },
        }
      : {}),
  };
}

function configured<T>(value: T) {
  return { status: 'CONFIGURED' as const, value };
}

function creature(
  input: Record<string, unknown>,
  campaignItems: CampaignItem[] = [],
): CreatureSnapshot {
  return validateCreatureProposal(
    input,
    defaultRules,
    defaultProgressionRules,
    campaignItems,
    'creature-test-id',
  ).snapshot;
}

test('stores absent creature properties explicitly as pending', () => {
  const snapshot = creature(proposal());

  assert.deepEqual(snapshot.identity.species, { status: 'PENDING' });
  assert.deepEqual(snapshot.identity.size, { status: 'PENDING' });
  assert.deepEqual(snapshot.mechanics.attacks, { status: 'PENDING' });
  assert.deepEqual(snapshot.mechanics.movement, { status: 'PENDING' });
  assert.deepEqual(snapshot.rewards.experience, { status: 'PENDING' });
  assert.deepEqual(snapshot.evolution, { status: 'PENDING' });
  assert.equal(snapshot.sheet.experience, 0);
});

test('validates natural attack expressions with the safe dice parser', () => {
  const valid = proposal({
    details: {
      mechanics: {
        attacks: configured([{
          kind: 'NATURAL',
          name: 'Garra',
          damageExpression: '2d6',
          damageType: 'cortante',
          range: 'ENGAGED',
        }]),
      },
    },
  });
  assert.deepEqual(creature(valid).mechanics.attacks, configured([{
    kind: 'NATURAL',
    name: 'Garra',
    damageExpression: '2d6',
    damageType: 'cortante',
    range: 'ENGAGED',
  }]));

  const invalid = proposal({
    details: {
      mechanics: {
        attacks: configured([{
          kind: 'NATURAL',
          name: 'Garra',
          damageExpression: '1d6; process.exit()',
          damageType: 'cortante',
          range: 'ENGAGED',
        }]),
      },
    },
  });
  assert.throws(() => creature(invalid), ItemMechanicsValidationError);
});

test('rejects attributes above the configured level progression limit', () => {
  const invalid = proposal({
    attributes: {
      potencia: 4,
      reflexos: 2,
      vigor: 2,
      intelecto: 1,
      presenca: 1,
    },
  });

  assert.throws(() => creature(invalid), /limite 3 do nível 1/);
});

test('checks creature classification and fixed versus evolving progression', () => {
  const importantNpc = proposal({
    details: {
      classification: configured('IMPORTANT_NPC' satisfies CreatureRole),
      evolution: configured({ enabled: true }),
    },
  });
  assert.deepEqual(creature(importantNpc).evolution, configured({ enabled: true }));

  const invalidImportantNpc = proposal({
    details: {
      classification: configured('IMPORTANT_NPC' satisfies CreatureRole),
      evolution: configured({ enabled: false }),
    },
  });
  assert.throws(() => creature(invalidImportantNpc), /NPCs importantes devem ter evolução habilitada/);

  const commonMonster = proposal({
    kind: 'MONSTER',
    details: {
      classification: configured('COMMON_MONSTER' satisfies CreatureRole),
      evolution: configured({ enabled: false }),
    },
  });
  assert.equal(creature(commonMonster).evolution.status, 'CONFIGURED');

  const evolvingCommonMonster = proposal({
    kind: 'MONSTER',
    details: {
      classification: configured('COMMON_MONSTER' satisfies CreatureRole),
      evolution: configured({ enabled: true }),
    },
  });
  assert.throws(() => creature(evolvingCommonMonster), /Monstros comuns não podem ter evolução automática/);
});

test('binds weapons and loot to active campaign catalog items', () => {
  const weapon = item('campaign-sword', equipmentMechanics(['MAIN_HAND', 'OFF_HAND'], 1));
  const valid = proposal({
    details: {
      mechanics: {
        attacks: configured([{ kind: 'WEAPON', campaignItemId: weapon.id }]),
      },
      rewards: {
        experience: configured(125),
        loot: configured([{
          campaignItemId: weapon.id,
          kind: 'GUARANTEED',
          quantityMin: 1,
          quantityMax: 1,
        }]),
      },
    },
  });
  const snapshot = creature(valid, [weapon]);
  assert.deepEqual(snapshot.mechanics.attacks, configured([{ kind: 'WEAPON', campaignItemId: weapon.id }]));
  assert.deepEqual(snapshot.rewards.experience, configured(125));

  const unauthorized = proposal({
    details: {
      mechanics: {
        inventory: configured([{ campaignItemId: 'other-campaign-item', quantity: 1 }]),
      },
    },
  });
  assert.throws(() => creature(unauthorized, [weapon]), /fora do catálogo da campanha/);

  const inactive = item('inactive-sword', equipmentMechanics(['MAIN_HAND'], 1), false);
  assert.throws(
    () => creature(unauthorized, [weapon, inactive]),
    /fora do catálogo da campanha/,
  );
});

test('rejects incompatible equipment slots and hand requirements', () => {
  const firstHand = item('sword-a', equipmentMechanics(['MAIN_HAND'], 1));
  const secondHand = item('sword-b', equipmentMechanics(['MAIN_HAND'], 1));
  const duplicateSlot = proposal({
    details: {
      mechanics: {
        equipment: configured([
          { campaignItemId: firstHand.id, slot: 'MAIN_HAND' },
          { campaignItemId: secondHand.id, slot: 'MAIN_HAND' },
        ]),
      },
    },
  });
  assert.throws(() => creature(duplicateSlot, [firstHand, secondHand]), /incompatibilidade/);

  const twoHanded = item('greatsword', equipmentMechanics(['TWO_HANDS'], 2));
  const oneHanded = item('shield', equipmentMechanics(['OFF_HAND'], 1));
  const conflictingHands = proposal({
    details: {
      mechanics: {
        equipment: configured([
          { campaignItemId: twoHanded.id, slot: 'TWO_HANDS' },
          { campaignItemId: oneHanded.id, slot: 'OFF_HAND' },
        ]),
      },
    },
  });
  assert.throws(() => creature(conflictingHands, [twoHanded, oneHanded]), /incompatibilidade/);
});

test('does not treat unknown item weight as zero when checking creature capacity', () => {
  const bagContents = item('unknown-weight-item', pendingItemMechanics);
  const invalid = proposal({
    details: {
      mechanics: {
        inventory: configured([{ campaignItemId: bagContents.id, quantity: 1 }]),
        capacity: configured({ maximumWeightGrams: 1000 }),
      },
    },
  });

  assert.throws(() => creature(invalid, [bagContents]), /peso de um item está pendente/);
});

test('derives starting experience and unspent points from campaign progression', () => {
  const progressionRules = {
    ...defaultProgressionRules,
    attributePointsPerLevel: 2,
    skillPointsPerLevel: 3,
    advantagePointsPerLevel: 1,
  };
  const details = {
    classification: configured('IMPORTANT_NPC' satisfies CreatureRole),
    evolution: configured({ enabled: true }),
  };
  const levelFour = proposal({
    level: 4,
    attributes: {
      potencia: 3,
      reflexos: 3,
      vigor: 3,
      intelecto: 1,
      presenca: 1,
    },
    details,
  });
  const snapshot = validateCreatureProposal(
    levelFour,
    defaultRules,
    progressionRules,
    [],
    'creature-level-four',
  ).snapshot;
  assert.equal(snapshot.sheet.experience, 600);
  assert.equal(snapshot.sheet.attributePoints, 6);
  assert.equal(snapshot.sheet.skillPoints, 9);
  assert.equal(snapshot.sheet.advantagePoints, 3);
});


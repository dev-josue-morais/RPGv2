import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDerivedStats, validateCharacterDraft } from '../../shared/game/characters.js';
import { defaultRules } from '../../shared/game/rules.js';
import {
  beginCombatTurn,
  consumeTurnAction,
  createNonPlayerCombatant,
  createPlayerCharacter,
  moveCombatant,
  resolveAttack,
  resolveCheck,
  resolveInitiative,
  resolveTurnAttack,
} from './engine.js';
import type { RandomInt } from './dice.js';

const validDraft = {
  name: 'Ayla',
  attributes: {
    potencia: 2,
    reflexos: 2,
    vigor: 2,
    intelecto: 3,
    presenca: 1,
  },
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

function sequenceRandom(...values: number[]): RandomInt {
  let index = 0;
  return (minimum, maximumExclusive) => {
    const value = values[index];
    index += 1;
    if (value === undefined || value < minimum || value >= maximumExclusive) {
      throw new RangeError('A sequência de teste não contém um resultado válido.');
    }
    return value;
  };
}

test('valida a distribuição exata de atributos e habilidades', () => {
  assert.deepEqual(validateCharacterDraft(defaultRules, validDraft), []);

  const invalidAttributes = {
    ...validDraft,
    attributes: { ...validDraft.attributes, potencia: 4 },
  };
  assert.ok(validateCharacterDraft(defaultRules, invalidAttributes).some((issue) => issue.field === 'attributes.potencia'));

  const invalidSkills = {
    ...validDraft,
    skills: { ...validDraft.skills, atletismo: 2 },
  };
  assert.ok(validateCharacterDraft(defaultRules, invalidSkills).some((issue) => issue.field === 'skills'));
});

test('calcula HP máximo e Defesa usando as fórmulas do conjunto de regras', () => {
  assert.deepEqual(calculateDerivedStats(defaultRules, validDraft.attributes), {
    level: 1,
    maxHp: 14,
    defense: 12,
  });
  assert.equal(
    calculateDerivedStats(defaultRules, validDraft.attributes, 2, 1, 1).maxHp,
    16,
  );
  assert.equal(
    calculateDerivedStats(defaultRules, validDraft.attributes, 1, 1, 1).defense,
    14,
  );
});

test('cria uma ficha válida e rejeita uma ficha inválida', () => {
  const created = createPlayerCharacter(defaultRules, validDraft, 'character-1');
  assert.equal(created.character?.name, 'Ayla');
  assert.equal(created.character?.maxHp, 14);
  assert.equal(created.character?.defense, 12);
  assert.deepEqual(created.issues, []);

  const rejected = createPlayerCharacter(
    defaultRules,
    { ...validDraft, name: '' },
    'character-2',
  );
  assert.equal(rejected.character, undefined);
  assert.ok(rejected.issues.some((issue) => issue.field === 'name'));
});

test('resolve testes normais, críticos e falhas com rolagens controladas', () => {
  const input = {
    attributeCode: 'potencia',
    skillCode: 'luta',
    targetNumber: 14,
    attributes: validDraft.attributes,
    skills: validDraft.skills,
  };

  assert.equal(resolveCheck(defaultRules, input, sequenceRandom(11)).outcome, 'SUCCESS');
  assert.equal(resolveCheck(defaultRules, input, sequenceRandom(8)).outcome, 'FAILURE');
  assert.equal(resolveCheck(defaultRules, input, sequenceRandom(6)).outcome, 'CRITICAL_FAILURE');
  assert.equal(resolveCheck(defaultRules, input, sequenceRandom(16)).outcome, 'CRITICAL_SUCCESS');

  const naturalTwenty = resolveCheck(
    defaultRules,
    { ...input, targetNumber: 23 },
    sequenceRandom(20),
  );
  assert.equal(naturalTwenty.outcome, 'CRITICAL_SUCCESS');

  const naturalOne = resolveCheck(
    defaultRules,
    {
      ...input,
      targetNumber: 8,
      attributes: { ...validDraft.attributes, potencia: 5 },
      skills: { ...validDraft.skills, luta: 4 },
    },
    sequenceRandom(1),
  );
  assert.equal(naturalOne.total, 10);
  assert.equal(naturalOne.outcome, 'CRITICAL_FAILURE');
});

test('calcula iniciativa no servidor a partir de Reflexos e Percepção', () => {
  const initiative = resolveInitiative(
    defaultRules,
    { attributes: validDraft.attributes, skills: validDraft.skills },
    sequenceRandom(20),
  );
  assert.equal(initiative.total, 23);
});

test('limita ações e movimento a uma vez por turno', () => {
  const turn = beginCombatTurn('hero-1');
  const moved = moveCombatant(turn, 'FAR', 'TOWARD');

  assert.equal(moved.distance, 'NEAR');
  assert.throws(() => moveCombatant(moved.turn, 'NEAR', 'TOWARD'), /já foi usada/);
  assert.throws(
    () => consumeTurnAction(consumeTurnAction(turn, 'MAIN_ACTION'), 'MAIN_ACTION'),
    /já foi usada/,
  );
  assert.equal(consumeTurnAction(turn, 'INTERACTION').interactionUsed, true);
});

test('resolve ataque, dobra dados em crítico e limita HP a zero', () => {
  const attacker = createPlayerCharacter(defaultRules, validDraft, 'attacker').character;
  assert.ok(attacker);
  const weapon = defaultRules.weapons.find((item) => item.code === 'short_blade');
  assert.ok(weapon);

  const normalHit = resolveAttack(
    defaultRules,
    {
      attacker,
      target: { defense: 12, currentHp: 10 },
      weapon,
      distance: 'ENGAGED',
    },
    sequenceRandom(13, 4),
  );
  assert.equal(normalHit.hit, true);
  assert.equal(normalHit.damage, 4);
  assert.equal(normalHit.targetHpAfter, 6);
  assert.equal(normalHit.damageDice.length, 1);

  const criticalHit = resolveAttack(
    defaultRules,
    {
      attacker,
      target: { defense: 12, currentHp: 4 },
      weapon,
      distance: 'ENGAGED',
    },
    sequenceRandom(20, 2, 3),
  );
  assert.equal(criticalHit.critical, true);
  assert.equal(criticalHit.damageDice.length, 2);
  assert.equal(criticalHit.targetHpAfter, 0);

  const miss = resolveAttack(
    defaultRules,
    {
      attacker,
      target: { defense: 12, currentHp: 10 },
      weapon,
      distance: 'ENGAGED',
    },
    sequenceRandom(1),
  );
  assert.equal(miss.hit, false);
  assert.equal(miss.damage, 0);
  assert.deepEqual(miss.damageDice, []);
});

test('ataque no turno consome a ação principal', () => {
  const attacker = createPlayerCharacter(defaultRules, validDraft, 'attacker').character;
  assert.ok(attacker);
  const weapon = defaultRules.weapons.find((item) => item.code === 'short_blade');
  assert.ok(weapon);
  const turn = beginCombatTurn(attacker.id);

  const result = resolveTurnAttack(
    defaultRules,
    turn,
    {
      attacker,
      target: { defense: 12, currentHp: 10 },
      weapon,
      distance: 'ENGAGED',
    },
    sequenceRandom(13, 4),
  );

  assert.equal(result.turn.mainActionUsed, true);
  assert.throws(
    () =>
      resolveTurnAttack(
        defaultRules,
        result.turn,
        {
          attacker,
          target: { defense: 12, currentHp: 10 },
          weapon,
          distance: 'ENGAGED',
        },
        sequenceRandom(13, 4),
      ),
    /já foi usada/,
  );
});

test('ataque à distância usa Reflexos e Pontaria e respeita a distância', () => {
  const attacker = createPlayerCharacter(defaultRules, validDraft, 'attacker').character;
  assert.ok(attacker);
  const weapon = defaultRules.weapons.find((item) => item.code === 'bow');
  assert.ok(weapon);

  const attack = resolveAttack(
    defaultRules,
    {
      attacker,
      target: { defense: 12, currentHp: 10 },
      weapon,
      distance: 'FAR',
    },
    sequenceRandom(10, 4),
  );

  assert.equal(attack.check.modifier, 3);
  assert.equal(attack.damage, 4);
  assert.throws(
    () =>
      resolveAttack(
        defaultRules,
        {
          attacker,
          target: { defense: 12, currentHp: 10 },
          weapon,
          distance: 'ENGAGED',
        },
        sequenceRandom(10),
      ),
    /fora do alcance/,
  );
});

test('impede ataques corpo a corpo fora de Engajado', () => {
  const attacker = createPlayerCharacter(defaultRules, validDraft, 'attacker').character;
  assert.ok(attacker);
  const weapon = defaultRules.weapons.find((item) => item.code === 'short_blade');
  assert.ok(weapon);

  assert.throws(
    () =>
      resolveAttack(
        defaultRules,
        {
          attacker,
          target: { defense: 12, currentHp: 10 },
          weapon,
          distance: 'NEAR',
        },
        sequenceRandom(10),
      ),
    /fora do alcance/,
  );
});

test('NPCs e monstros usam o mesmo cálculo de HP e Defesa', () => {
  const attributes = { ...validDraft.attributes };
  const skills = { ...validDraft.skills };
  const monster = createNonPlayerCombatant(defaultRules, {
    id: 'monster-1',
    name: 'Lobo das Brumas',
    kind: 'MONSTER',
    attributes,
    skills,
    armorBonus: 1,
  });

  assert.equal(monster.kind, 'MONSTER');
  assert.equal(monster.maxHp, 14);
  assert.equal(monster.defense, 13);
});

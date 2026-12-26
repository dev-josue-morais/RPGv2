import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateDerivedStats, validateCharacterDraft } from '../../shared/game/characters.js';
import { defaultRules } from '../../shared/game/rules.js';
import { defaultProgressionRules } from '../../shared/game/progression.js';
import { validateGameRules } from './rules-validation.js';
import {
  beginCombatTurn,
  consumeTurnAction,
  createNonPlayerCombatant,
  createPlayerCharacter,
  improveCharacterAttribute,
  improveCharacterSkill,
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

test('a criação usa maxAtCreation sem tratar maxValue como limite de personagem jogador', () => {
  const rules = structuredClone(defaultRules);
  const potency = rules.attributes.find((attribute) => attribute.code === 'potencia');
  assert.ok(potency);
  potency.maxValue = 2;
  potency.maxAtCreation = 3;
  validateGameRules(rules);

  const draft = {
    ...validDraft,
    attributes: { ...validDraft.attributes, potencia: 3, intelecto: 2 },
  };
  assert.deepEqual(validateCharacterDraft(rules, draft), []);
  assert.equal(createPlayerCharacter(rules, draft, 'creation-max').character?.attributes.potencia, 3);

  const overLimit = {
    ...draft,
    attributes: { ...draft.attributes, potencia: 4, intelecto: 1 },
  };
  assert.ok(validateCharacterDraft(rules, overLimit)
    .some((issue) => issue.field === 'attributes.potencia'));
});

test('a evolução pode ultrapassar maxAtCreation e respeita o limite de progressão por nível', () => {
  const atCreationLimit = createPlayerCharacter(
    defaultRules,
    { ...validDraft, attributes: { ...validDraft.attributes, potencia: 3, intelecto: 2 } },
    'evolution-character',
  ).character;
  assert.ok(atCreationLimit);

  const atLevelFour = improveCharacterAttribute(
    defaultRules,
    defaultProgressionRules,
    { ...atCreationLimit, level: 4, advancementPoints: 1 },
    'potencia',
  );
  assert.equal(atLevelFour.attributes.potencia, 4);
  assert.equal(atLevelFour.advancementPoints, 0);

  const beyondLegacyMaximum = improveCharacterAttribute(
    defaultRules,
    defaultProgressionRules,
    {
      ...atCreationLimit,
      level: 12,
      attributes: { ...atCreationLimit.attributes, potencia: 5 },
      advancementPoints: 1,
    },
    'potencia',
  );
  assert.equal(beyondLegacyMaximum.attributes.potencia, 6);

  assert.throws(
    () => improveCharacterAttribute(
      defaultRules,
      defaultProgressionRules,
      {
        ...atCreationLimit,
        level: 4,
        attributes: { ...atCreationLimit.attributes, potencia: 4 },
        advancementPoints: 1,
      },
      'potencia',
    ),
    /limite 4 do nível 4/,
  );
  assert.throws(
    () => improveCharacterAttribute(
      defaultRules,
      defaultProgressionRules,
      { ...atCreationLimit, level: 4, advancementPoints: 0 },
      'potencia',
    ),
    /pontos de atributo suficientes/,
  );
});

test('compra perícias gastando o custo configurado pela faixa', () => {
  const character = createPlayerCharacter(defaultRules, validDraft, 'skill-character').character;
  assert.ok(character);
  const progression = {
    ...defaultProgressionRules,
    attributeLimits: defaultProgressionRules.attributeLimits.map((range) => ({
      ...range,
      skillPurchaseCost: 2,
    })),
  };
  const withPoints = { ...character, advancementPoints: 2 };
  const upgraded = improveCharacterSkill(defaultRules, progression, withPoints, 'atletismo');
  assert.equal(upgraded.skills.atletismo, 2);
  assert.equal(upgraded.advancementPoints, 0);
  assert.throws(
    () => improveCharacterSkill(defaultRules, progression, { ...upgraded, advancementPoints: 1 }, 'atletismo'),
    /São necessários 2 pontos/,
  );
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

test('NPCs continuam limitados por maxValue, independentemente do limite de progressão', () => {
  const validNpc = createNonPlayerCombatant(defaultRules, {
    id: 'npc-at-maximum',
    name: 'Sentinela',
    kind: 'NPC',
    attributes: { ...validDraft.attributes, potencia: 5 },
    skills: { ...validDraft.skills },
  });
  assert.equal(validNpc.attributes.potencia, 5);

  assert.throws(
    () => createNonPlayerCombatant(defaultRules, {
      id: 'npc-over-maximum',
      name: 'Sentinela inválida',
      kind: 'NPC',
      attributes: { ...validDraft.attributes, potencia: 6 },
      skills: { ...validDraft.skills },
    }),
    /Valor inválido para atributo potencia/,
  );
});

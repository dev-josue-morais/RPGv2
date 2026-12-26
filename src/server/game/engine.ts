import {
  calculateDerivedStats,
  validateCharacterDraft,
  type CharacterDraft,
  type CombatantSheet,
  type DerivedStats,
  type ValidationIssue,
} from '../../shared/game/characters.js';
import {
  getAttributeValue,
  getSkillRank,
  type GameRules,
  type RuleWeapon,
} from '../../shared/game/rules.js';
import { attributeLimitForLevel, skillPurchaseCostForLevel, type ProgressionRules } from '../../shared/game/progression.js';
import { rollDie, type RandomInt, secureRandomInt } from './dice.js';

export type CheckOutcome = 'CRITICAL_FAILURE' | 'FAILURE' | 'SUCCESS' | 'CRITICAL_SUCCESS';

export interface CheckResult {
  dieResult: number;
  modifier: number;
  targetNumber: number;
  total: number;
  margin: number;
  outcome: CheckOutcome;
}

export interface CharacterCreationResult {
  character?: CombatantSheet;
  issues: ValidationIssue[];
}

export interface AttackResult {
  check: CheckResult;
  hit: boolean;
  critical: boolean;
  damageDice: number[];
  damage: number;
  targetHpAfter: number;
}

export interface InitiativeResult {
  dieResult: number;
  modifier: number;
  total: number;
}

export type CombatAction = 'MAIN_ACTION' | 'MOVEMENT' | 'INTERACTION';
export type CombatDistance = 'ENGAGED' | 'NEAR' | 'FAR';
export type MovementDirection = 'TOWARD' | 'AWAY';

export interface CombatTurnState {
  combatantId: string;
  mainActionUsed: boolean;
  movementUsed: boolean;
  interactionUsed: boolean;
}

export function beginCombatTurn(combatantId: string): CombatTurnState {
  if (!combatantId) {
    throw new RangeError('O turno precisa pertencer a um combatente.');
  }

  return {
    combatantId,
    mainActionUsed: false,
    movementUsed: false,
    interactionUsed: false,
  };
}

export function consumeTurnAction(
  turn: CombatTurnState,
  action: CombatAction,
): CombatTurnState {
  const usedProperty =
    action === 'MAIN_ACTION'
      ? 'mainActionUsed'
      : action === 'MOVEMENT'
        ? 'movementUsed'
        : 'interactionUsed';

  if (turn[usedProperty]) {
    throw new RangeError(`A ação ${action.toLowerCase()} já foi usada neste turno.`);
  }

  return { ...turn, [usedProperty]: true };
}

export function moveCombatant(
  turn: CombatTurnState,
  distance: CombatDistance,
  direction: MovementDirection,
): { turn: CombatTurnState; distance: CombatDistance } {
  const distances: CombatDistance[] = ['ENGAGED', 'NEAR', 'FAR'];
  const currentIndex = distances.indexOf(distance);
  if (currentIndex < 0) {
    throw new RangeError('A distância atual é inválida.');
  }

  const nextIndex = currentIndex + (direction === 'TOWARD' ? -1 : 1);
  if (nextIndex < 0 || nextIndex >= distances.length) {
    throw new RangeError('O combatente já está no limite dessa faixa de distância.');
  }

  return {
    turn: consumeTurnAction(turn, 'MOVEMENT'),
    distance: distances[nextIndex],
  };
}

export function createPlayerCharacter(
  rules: GameRules,
  draft: CharacterDraft,
  id: string,
): CharacterCreationResult {
  const issues = validateCharacterDraft(rules, draft);
  if (issues.length > 0) {
    return { issues };
  }

  const attributes = { ...draft.attributes };
  const derived = calculateDerivedStats(rules, attributes);

  return {
    issues: [],
    character: {
      id,
      name: draft.name.trim(),
      kind: 'PLAYER',
      level: rules.startingLevel,
      attributes,
      skills: { ...draft.skills },
      armorBonus: 0,
      shieldBonus: 0,
      currentHp: derived.maxHp,
      maxHp: derived.maxHp,
      defense: derived.defense,
    },
  };
}

export function improveCharacterAttribute(
  rules: GameRules,
  progressionRules: ProgressionRules,
  character: CombatantSheet,
  attributeCode: string,
): CombatantSheet {
  if (character.kind !== 'PLAYER') {
    throw new RangeError('Somente personagens jogadores podem evoluir atributos desta forma.');
  }
  if (!progressionRules.enabled) {
    throw new RangeError('A progressão está desativada nesta campanha.');
  }
  if (!Number.isInteger(character.level) ||
    character.level < rules.startingLevel ||
    character.level > progressionRules.maxLevel) {
    throw new RangeError('O nível do personagem é inválido para evolução.');
  }

  const definition = rules.attributes.find((attribute) => attribute.code === attributeCode);
  if (!definition) {
    throw new RangeError('O atributo não faz parte deste conjunto de regras.');
  }
  const pointBalance = character.advancementPoints ?? (
    (character.attributePoints ?? 0) + (character.skillPoints ?? 0)
  );
  if (!Number.isSafeInteger(pointBalance) || pointBalance < 1) {
    throw new RangeError('O personagem não possui pontos de atributo suficientes.');
  }

  const levelLimit = attributeLimitForLevel(character.level, progressionRules);
  for (const [code, value] of Object.entries(character.attributes)) {
    const attribute = rules.attributes.find((candidate) => candidate.code === code);
    if (!attribute) {
      throw new RangeError(`Atributo desconhecido na ficha: ${code}.`);
    }
    if (!Number.isInteger(value) || value < attribute.minValue || value > levelLimit) {
      throw new RangeError(`O valor atual de ${attribute.name} excede os limites do nível ${character.level}.`);
    }
  }
  for (const attribute of rules.attributes) {
    if (!Number.isInteger(character.attributes[attribute.code])) {
      throw new RangeError(`Valor ausente ou inválido para o atributo ${attribute.name}.`);
    }
  }

  const currentValue = character.attributes[attributeCode];
  if (currentValue >= levelLimit) {
    throw new RangeError(`${definition.name} já atingiu o limite ${levelLimit} do nível ${character.level}.`);
  }

  const attributes = { ...character.attributes, [attributeCode]: currentValue + 1 };
  const derived = calculateDerivedStats(
    rules,
    attributes,
    character.level,
    character.armorBonus,
    character.shieldBonus,
  );
  return {
    ...character,
    attributes,
    advancementPoints: pointBalance - 1,
    maxHp: derived.maxHp,
    defense: derived.defense,
  };
}

export function improveCharacterSkill(
  rules: GameRules,
  progressionRules: ProgressionRules,
  character: CombatantSheet,
  skillCode: string,
): CombatantSheet {
  if (character.kind !== 'PLAYER') throw new RangeError('Somente personagens jogadores podem evoluir perícias desta forma.');
  if (!progressionRules.enabled) throw new RangeError('A progressão está desativada nesta campanha.');
  const definition = rules.skills.find((skill) => skill.code === skillCode);
  if (!definition) throw new RangeError('A perícia não faz parte deste conjunto de regras.');
  const cost = skillPurchaseCostForLevel(character.level, progressionRules);
  const points = character.advancementPoints ?? (
    (character.attributePoints ?? 0) + (character.skillPoints ?? 0)
  );
  if (!Number.isSafeInteger(points) || points < cost) {
    throw new RangeError(`São necessários ${cost} pontos de perícia.`);
  }
  const current = character.skills[skillCode] ?? 0;
  if (!Number.isSafeInteger(current) || current < definition.minRank || current >= definition.maxRank) {
    throw new RangeError(`${definition.name} já atingiu o limite permitido.`);
  }
  return {
    ...character,
    skills: { ...character.skills, [skillCode]: current + 1 },
    advancementPoints: points - cost,
  };
}

export function createNonPlayerCombatant(
  rules: GameRules,
  input: {
    id: string;
    name: string;
    kind: 'NPC' | 'MONSTER';
    level?: number;
    attributes: Record<string, number>;
    skills: Record<string, number>;
    armorBonus?: number;
    shieldBonus?: number;
  },
): CombatantSheet {
  const level = input.level ?? rules.startingLevel;
  validateCombatantValues(rules, input.attributes, input.skills, level);

  const armorBonus = input.armorBonus ?? 0;
  const shieldBonus = input.shieldBonus ?? 0;
  if (!Number.isInteger(armorBonus) || armorBonus < 0 || armorBonus > 3) {
    throw new RangeError('O bônus de armadura deve ficar entre 0 e 3.');
  }
  if (!Number.isInteger(shieldBonus) || shieldBonus < 0 || shieldBonus > 1) {
    throw new RangeError('O bônus de escudo deve ficar entre 0 e 1.');
  }
  if (input.name.trim().length < 2 || input.name.trim().length > 60) {
    throw new RangeError('O nome do combatente deve ter entre 2 e 60 caracteres.');
  }

  const derived = calculateDerivedStats(
    rules,
    input.attributes,
    level,
    armorBonus,
    shieldBonus,
  );

  return {
    id: input.id,
    name: input.name.trim(),
    kind: input.kind,
    level,
    attributes: { ...input.attributes },
    skills: { ...input.skills },
    armorBonus,
    shieldBonus,
    currentHp: derived.maxHp,
    maxHp: derived.maxHp,
    defense: derived.defense,
  };
}

export function validateCombatantValues(
  rules: GameRules,
  attributes: Record<string, number>,
  skills: Record<string, number>,
  level: number,
): void {
  if (!Number.isInteger(level) || level < rules.startingLevel) {
    throw new RangeError('O nível do combatente é inválido.');
  }

  validateValues(
    rules.attributes.map((item) => ({
      code: item.code,
      minValue: item.minValue,
      maxValue: item.maxValue,
    })),
    attributes,
    'Atributo',
  );
  validateValues(
    rules.skills.map((item) => ({
      code: item.code,
      minValue: item.minRank,
      maxValue: item.maxRank,
    })),
    skills,
    'Habilidade',
  );

  for (const skill of rules.skills) {
    if (!rules.attributes.some((attribute) => attribute.code === skill.defaultAttributeCode)) {
      throw new Error(`A habilidade ${skill.code} referencia um atributo inexistente.`);
    }
  }
}

function validateValues(
  definitions: Array<{ code: string; minValue: number; maxValue: number }>,
  values: Record<string, number>,
  label: string,
): void {
  for (const [code, value] of Object.entries(values)) {
    if (!definitions.some((definition) => definition.code === code)) {
      throw new RangeError(`${label} desconhecido: ${code}.`);
    }
    const definition = definitions.find((item) => item.code === code);
    if (!definition || !Number.isInteger(value) || value < definition.minValue || value > definition.maxValue) {
      throw new RangeError(`Valor inválido para ${label.toLowerCase()} ${code}.`);
    }
  }

  for (const definition of definitions) {
    if (!Number.isInteger(values[definition.code])) {
      throw new RangeError(`Valor ausente para ${label.toLowerCase()} ${definition.code}.`);
    }
  }
}

export function resolveCheck(
  rules: GameRules,
  input: {
    attributeCode: string;
    skillCode: string;
    targetNumber: number;
    attributes: Record<string, number>;
    skills: Record<string, number>;
    situationalModifier?: number;
  },
  source: RandomInt = secureRandomInt,
): CheckResult {
  const attribute = rules.attributes.find((item) => item.code === input.attributeCode);
  const skill = rules.skills.find((item) => item.code === input.skillCode);

  if (!attribute || !skill) {
    throw new RangeError('Atributo ou habilidade não faz parte deste conjunto de regras.');
  }
  if (!Number.isInteger(input.targetNumber) || input.targetNumber < 1) {
    throw new RangeError('A dificuldade do teste é inválida.');
  }

  const situationalModifier = input.situationalModifier ?? 0;
  if (!Number.isInteger(situationalModifier) || situationalModifier < -2 || situationalModifier > 2) {
    throw new RangeError('O modificador situacional deve ficar entre -2 e +2.');
  }

  const dieResult = rollDie(20, source);
  const modifier =
    getAttributeValue(input.attributes, input.attributeCode) +
    getSkillRank(input.skills, input.skillCode) +
    situationalModifier;
  const total = dieResult + modifier;
  const margin = total - input.targetNumber;

  let outcome: CheckOutcome;
  if (dieResult === 1) {
    outcome = 'CRITICAL_FAILURE';
  } else if (dieResult === 20) {
    outcome = 'CRITICAL_SUCCESS';
  } else if (margin <= -rules.criticalMargin) {
    outcome = 'CRITICAL_FAILURE';
  } else if (margin >= rules.criticalMargin) {
    outcome = 'CRITICAL_SUCCESS';
  } else if (margin >= 0) {
    outcome = 'SUCCESS';
  } else {
    outcome = 'FAILURE';
  }

  return { dieResult, modifier, targetNumber: input.targetNumber, total, margin, outcome };
}

export function resolveInitiative(
  rules: GameRules,
  combatant: Pick<CombatantSheet, 'attributes' | 'skills'>,
  source: RandomInt = secureRandomInt,
): InitiativeResult {
  const dieResult = rollDie(20, source);
  const modifier =
    getAttributeValue(combatant.attributes, rules.initiativeAttributeCode) +
    getSkillRank(combatant.skills, rules.initiativeSkillCode);

  return {
    dieResult,
    modifier,
    total: dieResult + modifier,
  };
}

export function resolveAttack(
  rules: GameRules,
  input: {
    attacker: CombatantSheet;
    target: Pick<CombatantSheet, 'defense' | 'currentHp'>;
    weapon: RuleWeapon;
    distance: 'ENGAGED' | 'NEAR' | 'FAR';
  },
  source: RandomInt = secureRandomInt,
): AttackResult {
  const weapon = rules.weapons.find((item) => item.code === input.weapon.code);
  if (!weapon) {
    throw new RangeError('A arma não faz parte deste conjunto de regras.');
  }
  if (
    !Number.isInteger(weapon.damageDice) ||
    weapon.damageDice < 1 ||
    weapon.damageDice > 10 ||
    ![4, 6, 8, 10, 12, 20].includes(weapon.damageDieSides)
  ) {
    throw new RangeError('A configuração de dano da arma é inválida.');
  }

  const attackerAttribute = input.attacker.attributes[weapon.attackAttributeCode];
  const attackerSkill = input.attacker.skills[weapon.attackSkillCode];

  if (attackerAttribute === undefined || attackerSkill === undefined) {
    throw new RangeError('A ficha do atacante não possui os valores exigidos pela arma.');
  }
  if (!isInWeaponRange(weapon, input.distance)) {
    throw new RangeError('O alvo está fora do alcance da arma.');
  }

  const check = resolveCheck(
    rules,
    {
      attributeCode: weapon.attackAttributeCode,
      skillCode: weapon.attackSkillCode,
      targetNumber: input.target.defense,
      attributes: input.attacker.attributes,
      skills: input.attacker.skills,
    },
    source,
  );
  const hit = check.outcome === 'SUCCESS' || check.outcome === 'CRITICAL_SUCCESS';
  const critical = check.outcome === 'CRITICAL_SUCCESS';
  const damageDice: number[] = [];

  if (hit) {
    const diceCount = weapon.damageDice * (critical ? 2 : 1);
    for (let index = 0; index < diceCount; index += 1) {
      damageDice.push(rollDie(weapon.damageDieSides, source));
    }
  }

  const damage = hit ? damageDice.reduce((sum, result) => sum + result, 0) : 0;

  return {
    check,
    hit,
    critical,
    damageDice,
    damage,
    targetHpAfter: Math.max(0, input.target.currentHp - damage),
  };
}

export function resolveTurnAttack(
  rules: GameRules,
  turn: CombatTurnState,
  input: {
    attacker: CombatantSheet;
    target: Pick<CombatantSheet, 'defense' | 'currentHp'>;
    weapon: RuleWeapon;
    distance: CombatDistance;
  },
  source: RandomInt = secureRandomInt,
): { turn: CombatTurnState; attack: AttackResult } {
  const nextTurn = consumeTurnAction(turn, 'MAIN_ACTION');
  const attack = resolveAttack(rules, input, source);
  return { turn: nextTurn, attack };
}

export function isInWeaponRange(weapon: RuleWeapon, distance: string): boolean {
  if (weapon.attackStyle === 'MELEE') {
    return weapon.rangeBand === 'ENGAGED' && distance === 'ENGAGED';
  }

  return (
    (weapon.rangeBand === 'NEAR' && distance === 'NEAR') ||
    (weapon.rangeBand === 'FAR' && (distance === 'NEAR' || distance === 'FAR'))
  );
}

export function calculateCombatantStats(
  rules: GameRules,
  attributes: Record<string, number>,
  level: number,
  armorBonus: number,
  shieldBonus: number,
): DerivedStats {
  return calculateDerivedStats(rules, attributes, level, armorBonus, shieldBonus);
}

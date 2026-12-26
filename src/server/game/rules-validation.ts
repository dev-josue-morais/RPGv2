import type { GameRules } from '../../shared/game/rules.js';

const validDieSides = new Set([4, 6, 8, 10, 12, 20]);
const validRangeBands = new Set(['ENGAGED', 'NEAR', 'FAR']);
const validCode = /^[a-z][a-z0-9_]*$/;

export function validateGameRules(rules: GameRules): void {
  if (
    !rules.id ||
    !rules.slug ||
    !rules.name ||
    !Number.isInteger(rules.version) ||
    !Number.isInteger(rules.creationAttributePoints) ||
    !Number.isInteger(rules.creationSkillPoints) ||
    rules.creationAttributePoints < 0 ||
    rules.creationSkillPoints < 0 ||
    !Number.isInteger(rules.criticalMargin) ||
    rules.criticalMargin < 1
  ) {
    throw new Error('O conjunto de regras contém configurações inválidas.');
  }

  if (rules.attributes.length === 0 || rules.skills.length === 0 || rules.weapons.length === 0) {
    throw new Error('O conjunto de regras precisa ter atributos, habilidades e armas ativos.');
  }

  validateDefinitions(
    rules.attributes,
    rules.creationAttributePoints,
    (definition) => definition.minValue,
    (definition) => definition.maxValue,
    (definition) => definition.maxAtCreation,
    'atributo',
    false,
  );
  validateDefinitions(
    rules.skills,
    rules.creationSkillPoints,
    (definition) => definition.minRank,
    (definition) => definition.maxRank,
    (definition) => definition.maxAtCreation,
    'habilidade',
  );

  const attributes = new Set(rules.attributes.map((attribute) => attribute.code));
  const skills = new Set(rules.skills.map((skill) => skill.code));
  if ([...attributes].some((code) => skills.has(code))) {
    throw new Error('Os códigos de atributos e habilidades devem ser distintos.');
  }

  if (
    !attributes.has(rules.hpAttributeCode) ||
    !attributes.has(rules.defenseAttributeCode) ||
    !attributes.has(rules.initiativeAttributeCode) ||
    !skills.has(rules.initiativeSkillCode)
  ) {
    throw new Error('Uma fórmula referencia atributo ou habilidade inexistente.');
  }

  for (const skill of rules.skills) {
    if (!attributes.has(skill.defaultAttributeCode)) {
      throw new Error(`A habilidade ${skill.code} referencia um atributo inexistente.`);
    }
  }

  for (const weapon of rules.weapons) {
    if (
      !validCode.test(weapon.code) ||
      !weapon.name ||
      !attributes.has(weapon.attackAttributeCode) ||
      !skills.has(weapon.attackSkillCode) ||
      !validRangeBands.has(weapon.rangeBand) ||
      (weapon.attackStyle !== 'MELEE' && weapon.attackStyle !== 'RANGED') ||
      (weapon.attackStyle === 'MELEE' && weapon.rangeBand !== 'ENGAGED') ||
      (weapon.attackStyle === 'RANGED' && weapon.rangeBand === 'ENGAGED') ||
      !Number.isInteger(weapon.damageDice) ||
      weapon.damageDice < 1 ||
      weapon.damageDice > 10 ||
      !validDieSides.has(weapon.damageDieSides)
    ) {
      throw new Error(`A configuração da arma ${weapon.code} é inválida.`);
    }
  }

  for (const difficulty of rules.difficulties) {
    if (
      !validCode.test(difficulty.code) ||
      !difficulty.name ||
      !Number.isInteger(difficulty.targetNumber) ||
      difficulty.targetNumber < 1 ||
      difficulty.targetNumber > 100
    ) {
      throw new Error('O conjunto de regras contém uma dificuldade inválida.');
    }
  }

  if (
    new Set(rules.difficulties.map((difficulty) => difficulty.code)).size !==
    rules.difficulties.length
  ) {
    throw new Error('Os códigos das dificuldades devem ser únicos.');
  }

  if (
    rules.difficulties.length === 0 ||
    !Number.isInteger(rules.startingLevel) ||
    rules.startingLevel < 1 ||
    !Number.isInteger(rules.hpBase) ||
    rules.hpBase < 1 ||
    !Number.isInteger(rules.hpPerAttribute) ||
    rules.hpPerAttribute < 0 ||
    !Number.isInteger(rules.hpPerLevel) ||
    rules.hpPerLevel < 0 ||
    !Number.isInteger(rules.defenseBase) ||
    rules.defenseBase < 0
  ) {
    throw new Error('As fórmulas de HP, Defesa ou dificuldades são inválidas.');
  }
}

function validateDefinitions<T extends { code: string }>(
  definitions: T[],
  pointBudget: number,
  getMinimum: (definition: T) => number,
  getMaximum: (definition: T) => number,
  getCreationMaximum: (definition: T) => number,
  label: string,
  requireCreationMaximumBelowMaximum = true,
): void {
  const codes = new Set<string>();
  let minimumTotal = 0;
  let maximumTotal = 0;

  for (const definition of definitions) {
    const minimum = getMinimum(definition);
    const maximum = getMaximum(definition);
    const creationMaximum = getCreationMaximum(definition);

    if (
      !validCode.test(definition.code) ||
      codes.has(definition.code) ||
      !Number.isInteger(minimum) ||
      !Number.isInteger(maximum) ||
      !Number.isInteger(creationMaximum) ||
      minimum < 0 ||
      minimum > maximum ||
      minimum > creationMaximum ||
      (requireCreationMaximumBelowMaximum && creationMaximum > maximum)
    ) {
      throw new Error(`A definição de ${label} ${definition.code} é inválida.`);
    }

    codes.add(definition.code);
    minimumTotal += minimum;
    maximumTotal += creationMaximum;
  }

  if (pointBudget < minimumTotal || pointBudget > maximumTotal) {
    throw new Error(`O orçamento de pontos não pode ser distribuído entre os ${label}s ativos.`);
  }
}

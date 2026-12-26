import type { CampaignItem } from '../../shared/game/adventure.js';
import type { CombatantSheet } from '../../shared/game/characters.js';
import type {
  CreatureAttack,
  CreatureBehavior,
  CreatureEquipmentReference,
  CreatureItemStack,
  CreatureLootKind,
  CreatureRole,
  CreatureStatBlock,
  CreatureSnapshot,
} from '../../shared/game/creatures.js';
import type { ProgressionRules } from '../../shared/game/progression.js';
import { attributeLimitForLevel } from '../../shared/game/progression.js';
import type { GameRules } from '../../shared/game/rules.js';
import type {
  BodyRegion,
  EquipmentSlot,
  MechanicalProperty,
} from '../../shared/game/items.js';
import { createNonPlayerCombatant } from './engine.js';
import { parseDiceExpression } from './item-validation.js';

const roles = [
  'IMPORTANT_NPC',
  'SECONDARY_NPC',
  'COMMON_MONSTER',
  'SPECIAL_MONSTER',
  'BOSS',
] as const satisfies readonly CreatureRole[];
const regions = ['HEAD', 'TORSO', 'LEFT_ARM', 'RIGHT_ARM', 'LEFT_LEG', 'RIGHT_LEG'] as const satisfies readonly BodyRegion[];
const slots = [
  'HEAD', 'TORSO', 'SHOULDERS', 'HANDS', 'ARMS', 'LEGS', 'FEET',
  'MAIN_HAND', 'OFF_HAND', 'TWO_HANDS', 'BACK', 'WAIST', 'NECK', 'RING', 'ACCESSORY',
] as const satisfies readonly EquipmentSlot[];
const lootKinds = ['GUARANTEED', 'PROBABILISTIC', 'MATERIAL'] as const satisfies readonly CreatureLootKind[];

export class CreatureValidationError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = 'CreatureValidationError';
  }
}

export interface ValidatedCreature {
  sheet: CombatantSheet;
  snapshot: CreatureSnapshot;
}

export function validateCreatureProposal(
  input: unknown,
  rules: GameRules,
  progressionRules: ProgressionRules,
  campaignItems: CampaignItem[],
  id: string,
): ValidatedCreature {
  const proposal = record(input, 'A proposta da criatura é inválida.');
  exactKeys(proposal, [
    'name', 'kind', 'description', 'personality', 'objective', 'level',
    'attributes', 'skills', 'armorBonus', 'shieldBonus', 'details',
  ]);
  if (proposal.kind !== 'NPC' && proposal.kind !== 'MONSTER') {
    invalid('O tipo da criatura precisa ser NPC ou MONSTER.');
  }
  const kind: 'NPC' | 'MONSTER' = proposal.kind;
  const name = text(proposal.name, 'nome', 2, 60);
  const description = text(proposal.description, 'descrição', 0, 1000);
  const level = integer(proposal.level, 'nível', rules.startingLevel, progressionRules.maxLevel);
  const attributes = numberRecord(proposal.attributes, 'atributos');
  const skills = numberRecord(proposal.skills, 'perícias');
  const armorBonus = integer(proposal.armorBonus, 'bônus de armadura', 0, 3);
  const shieldBonus = integer(proposal.shieldBonus, 'bônus de escudo', 0, 1);
  let sheet: CombatantSheet;
  try {
    sheet = createNonPlayerCombatant(rules, {
      id,
      name,
      kind,
      level,
      attributes,
      skills,
      armorBonus,
      shieldBonus,
    });
  } catch (error) {
    invalid(error instanceof Error ? error.message : 'A ficha mecânica da criatura é inválida.');
  }
  const attributeLimit = attributeLimitForLevel(level, progressionRules);
  if (Object.entries(attributes).some(([, value]) => value > attributeLimit)) {
    invalid(`Os atributos da criatura excedem o limite ${attributeLimit} do nível ${level}.`);
  }

  const details = optionalRecord(proposal.details, 'Os dados complementares da criatura são inválidos.');
  exactKeys(details, [
    'species', 'size', 'classification', 'mechanics', 'behavior',
    'evolution', 'rewards', 'information',
  ]);
  const mechanics = optionalRecord(details.mechanics, 'As propriedades mecânicas da criatura são inválidas.');
  exactKeys(mechanics, [
    'initiative', 'movement', 'proficiencies', 'resistances', 'vulnerabilities',
    'immunities', 'attacks', 'abilities', 'inventory', 'equipment', 'ammunition',
    'capacity', 'protectedRegions',
  ]);
  const identity = {
    name,
    description,
    kind,
    species: property(details.species, (value) => text(value, 'espécie', 1, 80)),
    size: property(details.size, (value) => text(value, 'tamanho', 1, 40)),
    classification: property(details.classification, (value) =>
      enumValue(value, roles, 'classificação da criatura')),
  };
  const behavior = parseBehavior(kind, proposal, details.behavior);
  const evolution = property(details.evolution, (value) => {
    const config = record(value, 'A configuração de evolução é inválida.');
    exactKeys(config, ['enabled']);
    if (typeof config.enabled !== 'boolean') invalid('Informe se a evolução está habilitada.');
    return { enabled: config.enabled };
  });
  validateEvolution(kind, identity.classification, evolution);
  if (evolution.status === 'CONFIGURED' && evolution.value.enabled && !progressionRules.enabled) {
    invalid('A evolução da criatura está habilitada, mas a progressão da campanha está desativada.');
  }

  const catalog = new Map(
    campaignItems.filter((item) => item.isActive).map((item) => [item.id, item]),
  );
  const parsedMechanics = {
    initiative: property(mechanics.initiative, (value) => safeInteger(value, 'iniciativa')),
    movement: property(mechanics.movement, parseMovement),
    proficiencies: property(mechanics.proficiencies, (value) =>
      stringList(value, 'proficiências', 50, 100).map((code) => {
        if (!rules.skills.some((skill) => skill.code === code)) {
          invalid(`A proficiência ${code} não existe nas regras da campanha.`);
        }
        return code;
      })),
    resistances: property(mechanics.resistances, (value) => stringList(value, 'resistências', 50, 80)),
    vulnerabilities: property(mechanics.vulnerabilities, (value) => stringList(value, 'vulnerabilidades', 50, 80)),
    immunities: property(mechanics.immunities, (value) => stringList(value, 'imunidades', 50, 80)),
    attacks: property(mechanics.attacks, (value) => parseAttacks(value, catalog)),
    abilities: property(mechanics.abilities, parseAbilities),
    inventory: property(mechanics.inventory, (value) => parseItemStacks(value, catalog, 'inventário')),
    equipment: property(mechanics.equipment, (value) => parseEquipment(value, catalog)),
    ammunition: property(mechanics.ammunition, (value) => parseAmmunition(value, catalog)),
    capacity: property(mechanics.capacity, parseCapacity),
    protectedRegions: property(mechanics.protectedRegions, (value) =>
      enumList(value, regions, 'regiões protegidas')),
  };
  validateCreatureLoad(parsedMechanics, catalog);
  const rewards = optionalRecord(details.rewards, 'As recompensas da criatura são inválidas.');
  exactKeys(rewards, ['experience', 'loot', 'moneyBronze']);
  if (details.information !== undefined) {
    exactKeys(record(details.information, 'Os dados informativos da criatura são inválidos.'), [
      'public', 'masterPrivate', 'aiContext',
    ]);
  }
  const parsedRewards = {
    experience: property(rewards.experience, (value) =>
      integer(value, 'EXP de recompensa', 0, 100000)),
    loot: property(rewards.loot, (value) => parseLoot(value, catalog)),
    moneyBronze: property(rewards.moneyBronze, parseMoney),
  };
  const experience = experienceAtLevel(level, progressionRules);
  const attributePoints = pendingCreaturePoints(
    level,
    rules.startingLevel,
    progressionRules,
    evolution,
    'attributePointsPerLevel',
  );
  const skillPoints = pendingCreaturePoints(
    level,
    rules.startingLevel,
    progressionRules,
    evolution,
    'skillPointsPerLevel',
  );
  const advantagePoints = pendingCreaturePoints(
    level,
    rules.startingLevel,
    progressionRules,
    evolution,
    'advantagePointsPerLevel',
  );
  const statBlock: CreatureStatBlock = {
    name: sheet.name,
    kind,
    level: sheet.level,
    attributes: { ...sheet.attributes },
    skills: { ...sheet.skills },
    armorBonus: sheet.armorBonus,
    shieldBonus: sheet.shieldBonus,
    maxHp: sheet.maxHp,
    defense: sheet.defense,
    experience,
    attributePoints,
    skillPoints,
    advantagePoints,
  };

  return {
    sheet: {
      ...sheet,
      experience,
      attributePoints,
      skillPoints,
      advantagePoints,
    },
    snapshot: {
      schemaVersion: 1,
      identity,
      sheet: statBlock,
      mechanics: parsedMechanics,
      behavior,
      evolution,
      rewards: parsedRewards,
      information: {
        public: optionalText(details.information, 'public', 2000),
        masterPrivate: optionalText(details.information, 'masterPrivate', 2000),
        aiContext: optionalText(details.information, 'aiContext', 2000),
      },
      progressionRules: structuredClone(progressionRules),
    },
  };
}

function experienceAtLevel(level: number, rules: ProgressionRules): number {
  const value = rules.experienceThresholds[level - 1];
  if (!Number.isSafeInteger(value) || value < 0) {
    invalid('As regras de progressão não possuem um limite de EXP para o nível da criatura.');
  }
  return value;
}

function pendingCreaturePoints(
  level: number,
  startingLevel: number,
  rules: ProgressionRules,
  evolution: MechanicalProperty<{ enabled: boolean }>,
  propertyName: 'attributePointsPerLevel' | 'skillPointsPerLevel' | 'advantagePointsPerLevel',
): number {
  if (evolution.status !== 'CONFIGURED' || !evolution.value.enabled || !rules.enabled) return 0;
  const levelUps = Math.max(0, level - startingLevel);
  const points = levelUps * rules[propertyName];
  if (!Number.isSafeInteger(points)) invalid('A quantidade inicial de pontos de progressão é inválida.');
  return points;
}

function parseBehavior(
  kind: 'NPC' | 'MONSTER',
  proposal: Record<string, unknown>,
  input: unknown,
): CreatureBehavior {
  const behavior = optionalRecord(input, 'O perfil comportamental da criatura é inválido.');
  if (kind === 'NPC') {
    exactKeys(behavior, [
      'objectives', 'knowledge', 'relations', 'traits', 'intelligence',
    ]);
    return {
      kind,
      personality: text(proposal.personality, 'personalidade', 1, 500),
      objectives: behavior.objectives === undefined
        ? {
            status: 'CONFIGURED',
            value: [text(proposal.objective, 'objetivo', 1, 500)],
          }
        : property(behavior.objectives, (value) => stringList(value, 'objetivos', 20, 300)),
      knowledge: property(behavior.knowledge, (value) => stringList(value, 'conhecimentos', 50, 300)),
      relations: property(behavior.relations, parseRelations),
      traits: property(behavior.traits, (value) => stringList(value, 'características', 30, 80)),
      intelligence: property(behavior.intelligence, (value) =>
        enumValue(value, ['LOW', 'AVERAGE', 'HIGH', 'EXCEPTIONAL'] as const, 'inteligência')),
    };
  }
  exactKeys(behavior, [
    'instincts', 'territorial', 'groupBehavior', 'strategies', 'traits', 'intelligence',
  ]);
  return {
    kind,
    instincts: property(behavior.instincts, (value) => stringList(value, 'instintos', 30, 300)),
    territorial: property(behavior.territorial, (value) => booleanValue(value, 'territorialidade')),
    groupBehavior: property(behavior.groupBehavior, (value) => text(value, 'comportamento em grupo', 1, 500)),
    strategies: property(behavior.strategies, (value) => stringList(value, 'estratégias', 30, 300)),
    traits: property(behavior.traits, (value) => stringList(value, 'características', 30, 80)),
    intelligence: property(behavior.intelligence, (value) =>
      enumValue(value, ['LOW', 'AVERAGE', 'HIGH', 'EXCEPTIONAL'] as const, 'inteligência')),
  };
}

function parseAttacks(
  input: unknown,
  catalog: Map<string, CampaignItem>,
): CreatureAttack[] {
  if (!Array.isArray(input) || input.length > 30) invalid('Os ataques da criatura são inválidos.');
  return input.map((entry) => {
    const attack = record(entry, 'Um ataque da criatura é inválido.');
    if (attack.kind === 'WEAPON') {
      exactKeys(attack, ['kind', 'campaignItemId']);
      const campaignItemId = text(attack.campaignItemId, 'item de arma', 1, 100);
      const item = requireCatalogItem(catalog, campaignItemId);
      if (item.mechanics.weapon.status !== 'CONFIGURED') {
        invalid('O item de arma não possui propriedades de arma configuradas.');
      }
      return { kind: 'WEAPON', campaignItemId };
    }
    if (attack.kind === 'NATURAL') {
      exactKeys(attack, ['kind', 'name', 'damageExpression', 'damageType', 'range']);
      const range = enumValue(attack.range, ['ENGAGED', 'NEAR', 'FAR'] as const, 'alcance do ataque');
      const damageExpression = text(attack.damageExpression, 'expressão de dano', 1, 20);
      parseDiceExpression(damageExpression);
      return {
        kind: 'NATURAL',
        name: text(attack.name, 'ataque natural', 1, 80),
        damageExpression,
        damageType: text(attack.damageType, 'tipo de dano', 1, 80),
        range,
      };
    }
    invalid('O tipo de ataque da criatura não é suportado.');
  });
}

function parseAbilities(input: unknown): Array<{ name: string; description: string }> {
  if (!Array.isArray(input) || input.length > 30) invalid('As habilidades da criatura são inválidas.');
  return input.map((entry) => {
    const ability = record(entry, 'Uma habilidade da criatura é inválida.');
    exactKeys(ability, ['name', 'description']);
    return {
      name: text(ability.name, 'nome da habilidade', 1, 80),
      description: text(ability.description, 'descrição da habilidade', 1, 500),
    };
  });
}

function parseItemStacks(
  input: unknown,
  catalog: Map<string, CampaignItem>,
  label: string,
): CreatureItemStack[] {
  if (!Array.isArray(input) || input.length > 50) invalid(`O ${label} da criatura é inválido.`);
  const ids = new Set<string>();
  return input.map((entry) => {
    const stack = record(entry, `Uma pilha do ${label} é inválida.`);
    exactKeys(stack, ['campaignItemId', 'quantity']);
    const campaignItemId = text(stack.campaignItemId, 'item do catálogo', 1, 100);
    if (ids.has(campaignItemId)) invalid(`O ${label} contém o mesmo item mais de uma vez.`);
    ids.add(campaignItemId);
    requireCatalogItem(catalog, campaignItemId);
    return {
      campaignItemId,
      quantity: integer(stack.quantity, 'quantidade do item', 1, 1000),
    };
  });
}

function parseEquipment(
  input: unknown,
  catalog: Map<string, CampaignItem>,
): CreatureEquipmentReference[] {
  if (!Array.isArray(input) || input.length > 30) invalid('O equipamento da criatura é inválido.');
  const occupiedSlots = new Set<string>();
  const itemIds = new Set<string>();
  return input.map((entry) => {
    const equipment = record(entry, 'Uma peça de equipamento é inválida.');
    exactKeys(equipment, ['campaignItemId', 'slot']);
    const campaignItemId = text(equipment.campaignItemId, 'item equipado', 1, 100);
    if (itemIds.has(campaignItemId)) invalid('O mesmo item não pode ocupar vários slots.');
    itemIds.add(campaignItemId);
    const item = requireCatalogItem(catalog, campaignItemId);
    const properties = item.mechanics.equipment;
    if (properties.status !== 'CONFIGURED') {
      invalid('A propriedade de slots do equipamento ainda não está configurada.');
    }
    const slot = enumValue(equipment.slot, slots, 'slot de equipamento');
    if (!properties.value.slots.includes(slot)) {
      invalid('O item não pode ser equipado no slot selecionado.');
    }
    const handSlots = ['MAIN_HAND', 'OFF_HAND', 'TWO_HANDS'];
    if (properties.value.handsRequired === 2 && slot !== 'TWO_HANDS') {
      invalid('Um item que exige duas mãos deve ocupar o slot de duas mãos.');
    }
    if (properties.value.handsRequired === 1 && !['MAIN_HAND', 'OFF_HAND'].includes(slot)) {
      invalid('Um item que exige uma mão precisa ocupar a mão principal ou secundária.');
    }
    if (properties.value.handsRequired === 0 && handSlots.includes(slot)) {
      invalid('Um item sem requisito de mãos não pode ocupar um slot de mão.');
    }
    const claims = slot === 'TWO_HANDS' ? ['MAIN_HAND', 'OFF_HAND'] : [slot];
    if (claims.some((claim) => occupiedSlots.has(claim))) {
      invalid('Há incompatibilidade entre os slots ou a quantidade de mãos.');
    }
    claims.forEach((claim) => occupiedSlots.add(claim));
    return { campaignItemId, slot };
  });
}

function parseAmmunition(
  input: unknown,
  catalog: Map<string, CampaignItem>,
): CreatureItemStack[] {
  const stacks = parseItemStacks(input, catalog, 'munição');
  for (const stack of stacks) {
    const item = requireCatalogItem(catalog, stack.campaignItemId);
    if (item.mechanics.ammunition.status !== 'CONFIGURED') {
      invalid('O item de munição ainda não possui tipo e capacidade configurados.');
    }
  }
  return stacks;
}

function parseLoot(
  input: unknown,
  catalog: Map<string, CampaignItem>,
): Array<{
  campaignItemId: string;
  kind: 'GUARANTEED' | 'PROBABILISTIC' | 'MATERIAL';
  quantityMin: number;
  quantityMax: number;
  chanceBasisPoints?: number;
}> {
  if (!Array.isArray(input) || input.length > 100) invalid('A tabela de loot é inválida.');
  const rewardKeys = new Set<string>();
  return input.map((entry) => {
    const loot = record(entry, 'Uma recompensa da tabela de loot é inválida.');
    const kind = enumValue(loot.kind, lootKinds, 'tipo de recompensa');
    exactKeys(loot, [
      'campaignItemId',
      'kind',
      'quantityMin',
      'quantityMax',
      ...(kind === 'PROBABILISTIC' ? ['chanceBasisPoints'] : []),
    ]);
    const campaignItemId = text(loot.campaignItemId, 'item da recompensa', 1, 100);
    requireCatalogItem(catalog, campaignItemId);
    const key = `${campaignItemId}:${kind}`;
    if (rewardKeys.has(key)) invalid('A tabela de loot contém uma recompensa duplicada.');
    rewardKeys.add(key);
    const quantityMin = integer(loot.quantityMin, 'quantidade mínima', 1, 1000);
    const quantityMax = integer(loot.quantityMax, 'quantidade máxima', quantityMin, 1000);
    if (kind !== 'PROBABILISTIC') {
      return { campaignItemId, kind, quantityMin, quantityMax };
    }
    return {
      campaignItemId,
      kind,
      quantityMin,
      quantityMax,
      chanceBasisPoints: integer(loot.chanceBasisPoints, 'chance da recompensa', 0, 10000),
    };
  });
}

function parseRelations(input: unknown): Array<{ target: string; description: string }> {
  if (!Array.isArray(input) || input.length > 50) invalid('As relações da criatura são inválidas.');
  return input.map((entry) => {
    const relation = record(entry, 'Uma relação da criatura é inválida.');
    exactKeys(relation, ['target', 'description']);
    return {
      target: text(relation.target, 'alvo da relação', 1, 100),
      description: text(relation.description, 'descrição da relação', 1, 300),
    };
  });
}

function parseMovement(input: unknown): { value: number; unit: string } {
  const movement = record(input, 'O deslocamento da criatura é inválido.');
  exactKeys(movement, ['value', 'unit']);
  return {
    value: integer(movement.value, 'deslocamento', 1, 100000),
    unit: text(movement.unit, 'unidade do deslocamento', 1, 20),
  };
}

function parseCapacity(input: unknown): { maximumWeightGrams: number } {
  const capacity = record(input, 'A capacidade de carga da criatura é inválida.');
  exactKeys(capacity, ['maximumWeightGrams']);
  return {
    maximumWeightGrams: integer(
      capacity.maximumWeightGrams,
      'capacidade de carga em gramas',
      0,
      Number.MAX_SAFE_INTEGER,
    ),
  };
}

function validateCreatureLoad(
  mechanics: {
    inventory: MechanicalProperty<CreatureItemStack[]>;
    equipment: MechanicalProperty<CreatureEquipmentReference[]>;
    ammunition: MechanicalProperty<CreatureItemStack[]>;
    capacity: MechanicalProperty<{ maximumWeightGrams: number }>;
  },
  catalog: Map<string, CampaignItem>,
): void {
  const quantities = new Map<string, number>();
  for (const propertyValue of [mechanics.inventory, mechanics.ammunition]) {
    if (propertyValue.status === 'CONFIGURED') {
      for (const stack of propertyValue.value) {
        quantities.set(
          stack.campaignItemId,
          (quantities.get(stack.campaignItemId) ?? 0) + stack.quantity,
        );
      }
    }
  }
  if (mechanics.equipment.status === 'CONFIGURED') {
    for (const equipment of mechanics.equipment.value) {
      quantities.set(
        equipment.campaignItemId,
        (quantities.get(equipment.campaignItemId) ?? 0) + 1,
      );
    }
  }
  let totalWeightGrams = 0;
  for (const [campaignItemId, quantity] of quantities) {
    const item = requireCatalogItem(catalog, campaignItemId);
    if (quantity > item.maxStack) invalid('A quantidade total do item excede o limite de pilha.');
    if (mechanics.capacity.status !== 'CONFIGURED') continue;
    if (item.weightGrams === undefined || item.weightGrams === null) {
      invalid('O peso de um item está pendente; não é possível validar a capacidade de carga.');
    }
    totalWeightGrams += item.weightGrams * quantity;
    if (!Number.isSafeInteger(totalWeightGrams)) invalid('O peso total do inventário não é um inteiro seguro.');
  }
  if (
    mechanics.capacity.status === 'CONFIGURED' &&
    totalWeightGrams > mechanics.capacity.value.maximumWeightGrams
  ) {
    invalid('O inventário excede a capacidade de carga configurada.');
  }
}

function parseMoney(input: unknown): string {
  if (typeof input !== 'string' || !/^(0|[1-9]\d{0,17})$/.test(input)) {
    invalid('O valor monetário precisa ser uma quantidade inteira válida em bronzes.');
  }
  return input;
}

function validateEvolution(
  kind: 'NPC' | 'MONSTER',
  classification: MechanicalProperty<CreatureRole>,
  evolution: MechanicalProperty<{ enabled: boolean }>,
): void {
  if (classification.status !== 'CONFIGURED') {
    if (evolution.status !== 'PENDING') {
      invalid('Configure a classificação antes de definir a evolução da criatura.');
    }
    return;
  }
  const role = classification.value;
  if ((kind === 'NPC' && !['IMPORTANT_NPC', 'SECONDARY_NPC'].includes(role)) ||
      (kind === 'MONSTER' && !['COMMON_MONSTER', 'SPECIAL_MONSTER', 'BOSS'].includes(role))) {
    invalid('A classificação não corresponde ao tipo da criatura.');
  }
  if (evolution.status !== 'CONFIGURED') {
    if (role === 'IMPORTANT_NPC' || role === 'COMMON_MONSTER') {
      invalid('A classificação exige uma configuração explícita de evolução.');
    }
    return;
  }
  if (role === 'IMPORTANT_NPC' && !evolution.value.enabled) {
    invalid('NPCs importantes devem ter evolução habilitada.');
  }
  if (role === 'COMMON_MONSTER' && evolution.value.enabled) {
    invalid('Monstros comuns não podem ter evolução automática.');
  }
}

function property<T>(
  input: unknown,
  parse: (value: unknown) => T,
): MechanicalProperty<T> {
  if (input === undefined) return { status: 'PENDING' };
  const value = record(input, 'O estado de uma propriedade mecânica é inválido.');
  if (value.status === 'PENDING' || value.status === 'NOT_APPLICABLE') {
    exactKeys(value, ['status']);
    return { status: value.status };
  }
  if (value.status !== 'CONFIGURED') invalid('O estado de uma propriedade mecânica é inválido.');
  exactKeys(value, ['status', 'value']);
  return { status: 'CONFIGURED', value: parse(value.value) };
}

function requireCatalogItem(
  catalog: Map<string, CampaignItem>,
  campaignItemId: string,
): CampaignItem {
  const item = catalog.get(campaignItemId);
  if (!item) invalid('A criatura referencia um item inativo ou fora do catálogo da campanha.');
  return item;
}

function enumList<const T extends readonly string[]>(
  input: unknown,
  allowed: T,
  label: string,
): T[number][] {
  if (!Array.isArray(input) || input.length > allowed.length) invalid(`A lista de ${label} é inválida.`);
  return input.map((value) => enumValue(value, allowed, label));
}

function stringList(input: unknown, label: string, maximumCount: number, maximumLength: number): string[] {
  if (!Array.isArray(input) || input.length > maximumCount) invalid(`A lista de ${label} é inválida.`);
  const values = input.map((value) => text(value, label, 1, maximumLength));
  if (new Set(values).size !== values.length) invalid(`A lista de ${label} contém duplicatas.`);
  return values;
}

function numberRecord(input: unknown, label: string): Record<string, number> {
  const value = record(input, `Os ${label} da criatura são inválidos.`);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    text(key, `código de ${label}`, 1, 100),
    safeInteger(item, label),
  ]));
}

function optionalText(input: unknown, key: string, maximumLength: number): string {
  if (input === undefined) return '';
  const details = record(input, 'Os dados informativos da criatura são inválidos.');
  return text(details[key] === undefined ? '' : details[key], key, 0, maximumLength);
}

function optionalRecord(input: unknown, message: string): Record<string, unknown> {
  if (input === undefined) return {};
  return record(input, message);
}

function record(input: unknown, message: string): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) invalid(message);
  return input as Record<string, unknown>;
}

function text(input: unknown, label: string, minimum: number, maximum: number): string {
  if (typeof input !== 'string') invalid(`O campo ${label} precisa ser texto.`);
  const value = input.trim();
  if (value.length < minimum || value.length > maximum) {
    invalid(`O campo ${label} deve ter entre ${minimum} e ${maximum} caracteres.`);
  }
  return value;
}

function integer(input: unknown, label: string, minimum: number, maximum: number): number {
  const value = safeInteger(input, label);
  if (value < minimum || value > maximum) {
    invalid(`O campo ${label} deve ficar entre ${minimum} e ${maximum}.`);
  }
  return value;
}

function safeInteger(input: unknown, label: string): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input)) {
    invalid(`O campo ${label} precisa ser um inteiro seguro.`);
  }
  return input;
}

function booleanValue(input: unknown, label: string): boolean {
  if (typeof input !== 'boolean') invalid(`O campo ${label} precisa ser booleano.`);
  return input;
}

function enumValue<const T extends readonly string[]>(
  input: unknown,
  allowed: T,
  label: string,
): T[number] {
  if (typeof input !== 'string' || !(allowed as readonly string[]).includes(input)) {
    invalid(`O campo ${label} possui um valor não suportado.`);
  }
  return input as T[number];
}

function exactKeys(value: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(value).some((key) => !keys.includes(key))) {
    invalid('A proposta contém propriedades não suportadas.');
  }
}

function invalid(message: string): never {
  throw new CreatureValidationError(message);
}

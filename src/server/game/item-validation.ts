import {
  getPhysicalSlotClaims,
  type BodyRegion,
  type CampaignCombatRules,
  type DurabilityMechanics,
  type EquipmentSlot,
  type ItemCategory,
  type ItemEffect,
  type ItemKind,
  type ItemMechanics,
  type ItemRequirement,
  type MechanicalProperty,
  type ProtectionMechanics,
  type StorageMechanics,
  type WeaponMechanics,
} from '../../shared/game/items.js';

const itemKinds: readonly ItemKind[] = [
  'WEAPON', 'ARMOR', 'SHIELD', 'AMMUNITION', 'FOOD', 'DRINK', 'CONSUMABLE',
  'CONTAINER', 'BAG', 'TOOL', 'MATERIAL', 'ACCESSORY', 'MAGIC', 'TREASURE',
  'CLOTHING', 'GENERAL',
];
const categories: readonly ItemCategory[] = [
  'FOOD_AND_DRINK', 'CONTAINERS', 'TRAVEL', 'EXPLORATION', 'MELEE_WEAPONS',
  'RANGED_WEAPONS', 'AMMUNITION', 'ARMOR', 'CLOTHING_AND_ACCESSORIES',
  'POTIONS_AND_MEDICINE', 'TOOLS_AND_PROFESSIONS', 'MATERIALS',
  'MAGIC_AND_SPECIAL', 'TREASURE_AND_CURRENCY', 'OTHER',
];
const slots: readonly EquipmentSlot[] = [
  'HEAD', 'TORSO', 'SHOULDERS', 'HANDS', 'ARMS', 'LEGS', 'FEET',
  'MAIN_HAND', 'OFF_HAND', 'TWO_HANDS', 'BACK', 'WAIST', 'NECK', 'RING',
  'ACCESSORY',
];
const regions: readonly BodyRegion[] = [
  'HEAD', 'TORSO', 'LEFT_ARM', 'RIGHT_ARM', 'LEFT_LEG', 'RIGHT_LEG',
];

export class ItemMechanicsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ItemMechanicsValidationError';
  }
}

export interface ParsedDiceExpression {
  count: number;
  sides: number;
  minimum: number;
  maximum: number;
}

export function parseDiceExpression(input: unknown): ParsedDiceExpression {
  if (typeof input !== 'string') invalid('A expressão de dados deve ser texto.');
  const match = /^([1-9]\d*)d([1-9]\d*)$/i.exec(input);
  if (!match) invalid('Use uma expressão simples no formato NdM, sem operadores ou código.');
  const count = Number(match[1]);
  const sides = Number(match[2]);
  if (!Number.isSafeInteger(count) || count > 10 || !Number.isSafeInteger(sides) || sides < 2 || sides > 100) {
    invalid('A expressão excede os limites de dados aceitos pelo motor.');
  }
  return { count, sides, minimum: count, maximum: count * sides };
}

export function parseItemMechanics(input: unknown): ItemMechanics {
  const value = record(input, 'As propriedades mecânicas precisam ser um objeto.');
  exactKeys(value, [
    'version', 'kind', 'category', 'subcategory', 'stackLimit', 'consumable',
    'equipment', 'requirements', 'weapon', 'protection', 'ammunition',
    'durability', 'effects', 'storage',
  ]);
  if (value.version !== 1) invalid('A versão das propriedades mecânicas não é suportada.');

  const kind = property(value.kind, (entry) => enumValue(entry, itemKinds, 'tipo de item'), false);
  const category = property(value.category, (entry) => enumValue(entry, categories, 'categoria'), false);
  const subcategory = property(value.subcategory, (entry) => boundedText(entry, 'subcategoria', 80), false);
  const stackLimit = property(value.stackLimit, (entry) => positiveInteger(entry, 'limite de pilha'), true);
  const consumable = property(value.consumable, (entry) => booleanValue(entry, 'consumível'), true);
  const equipment = property(value.equipment, parseEquipment, true);
  const requirements = property(value.requirements, parseRequirements, true);
  const weapon = property(value.weapon, parseWeapon, true);
  const protection = property(value.protection, parseProtection, true);
  const ammunition = property(value.ammunition, parseAmmunition, true);
  const durability = property(value.durability, parseDurability, true);
  const effects = property(value.effects, parseEffects, true);
  const storage = property(value.storage, parseStorage, true);

  if (kind.status === 'CONFIGURED') {
    if (kind.value === 'WEAPON' && (weapon.status === 'NOT_APPLICABLE' || equipment.status === 'NOT_APPLICABLE')) {
      invalid('Uma arma não pode declarar equipamento ou propriedades de arma como não aplicáveis.');
    }
    if ((kind.value === 'ARMOR' || kind.value === 'SHIELD') &&
      (protection.status === 'NOT_APPLICABLE' || equipment.status === 'NOT_APPLICABLE')) {
      invalid('Uma proteção não pode declarar equipamento ou defesa como não aplicáveis.');
    }
    if (kind.value === 'AMMUNITION' && ammunition.status === 'NOT_APPLICABLE') {
      invalid('Munição não pode declarar suas propriedades como não aplicáveis.');
    }
    if (weapon.status === 'CONFIGURED' && kind.value !== 'WEAPON') {
      invalid('Propriedades de arma exigem tipo WEAPON.');
    }
    if (protection.status === 'CONFIGURED' && kind.value !== 'ARMOR' && kind.value !== 'SHIELD') {
      invalid('Propriedades defensivas exigem tipo ARMOR ou SHIELD.');
    }
    if (ammunition.status === 'CONFIGURED' && kind.value !== 'AMMUNITION') {
      invalid('Propriedades de munição exigem tipo AMMUNITION.');
    }
  }
  if (equipment.status === 'CONFIGURED') {
    validateEquipmentSlots(equipment.value.slots, equipment.value.handsRequired);
  }

  return {
    version: 1,
    kind,
    category,
    subcategory,
    stackLimit,
    consumable,
    equipment,
    requirements,
    weapon,
    protection,
    ammunition,
    durability,
    effects,
    storage,
  };
}

export function parseCampaignCombatRules(input: unknown): CampaignCombatRules {
  const value = record(input, 'As regras de combate precisam ser um objeto.');
  exactKeys(value, ['version', 'mode', 'protectedRegions', 'protectionCombination', 'movement']);
  if (value.version !== 1 || (value.mode !== 'STATIC' && value.mode !== 'BODY_REGION')) {
    invalid('Modo ou versão das regras de combate inválidos.');
  }
  const protectedRegions = property(value.protectedRegions, parseRegions, true);
  const protectionCombination = property(value.protectionCombination,
    (entry) => enumValue(entry, ['SINGLE_ONLY', 'SUM', 'HIGHEST'] as const, 'regra de combinação'), true);
  const movement = property(value.movement, (entry) => {
    const movementValue = record(entry, 'Configuração de movimento inválida.');
    exactKeys(movementValue, ['actionCost', 'maximumBandChanges']);
    return {
      actionCost: positiveInteger(movementValue.actionCost, 'custo de ação'),
      maximumBandChanges: positiveInteger(movementValue.maximumBandChanges, 'limite de mudanças de distância'),
    };
  }, true);
  return { version: 1, mode: value.mode, protectedRegions, protectionCombination, movement };
}

export function validateEquipmentSlots(
  equipmentSlots: readonly EquipmentSlot[],
  handsRequired: 0 | 1 | 2,
): void {
  if (equipmentSlots.length === 0 || equipmentSlots.some((slot) => !slots.includes(slot))) {
    invalid('Configure ao menos um slot válido para o equipamento.');
  }
  if (new Set(equipmentSlots).size !== equipmentSlots.length) {
    invalid('Um equipamento não pode declarar o mesmo slot mais de uma vez.');
  }
  const handSlots = equipmentSlots.filter((slot) =>
    slot === 'MAIN_HAND' || slot === 'OFF_HAND' || slot === 'TWO_HANDS',
  );
  if (handsRequired === 2) {
    if (equipmentSlots.length !== 1 || handSlots[0] !== 'TWO_HANDS') {
      invalid('Um item que exige duas mãos deve ocupar exclusivamente TWO_HANDS.');
    }
  } else if (handsRequired === 1) {
    if (handSlots.length !== 1 || handSlots[0] === 'TWO_HANDS') {
      invalid('Um item de uma mão deve ocupar exatamente MAIN_HAND ou OFF_HAND.');
    }
  } else if (handSlots.length > 0) {
    invalid('Um item sem requisito de mãos não pode ocupar slots de mão.');
  }
  const physicalClaims = equipmentSlots.flatMap((slot) =>
    slot === 'TWO_HANDS' ? ['MAIN_HAND', 'OFF_HAND'] : [slot],
  );
  if (new Set(physicalClaims).size !== physicalClaims.length) {
    invalid('Os slots declarados se sobrepõem.');
  }
}

export function assertLoadoutSlotsCompatible(
  equippedSlots: readonly (readonly EquipmentSlot[])[],
  incomingSlots: readonly EquipmentSlot[],
): void {
  const occupied = new Set(equippedSlots.flatMap(getPhysicalSlotClaims));
  const requested = getPhysicalSlotClaims(incomingSlots);
  if (requested.some((slot) => occupied.has(slot))) {
    invalid('O equipamento conflita com um slot já ocupado.');
  }
}

function parseEquipment(input: unknown): { slots: EquipmentSlot[]; handsRequired: 0 | 1 | 2 } {
  const value = record(input, 'Configuração de equipamento inválida.');
  exactKeys(value, ['slots', 'handsRequired']);
  if (!Array.isArray(value.slots)) invalid('Slots precisam ser uma lista.');
  const equipmentSlots = value.slots.map((slot) => enumValue(slot, slots, 'slot'));
  const handsRequired = value.handsRequired;
  if (handsRequired !== 0 && handsRequired !== 1 && handsRequired !== 2) {
    invalid('A quantidade de mãos deve ser 0, 1 ou 2.');
  }
  validateEquipmentSlots(equipmentSlots, handsRequired);
  return { slots: equipmentSlots, handsRequired };
}

function parseWeapon(input: unknown): WeaponMechanics {
  const value = record(input, 'Propriedades de arma inválidas.');
  exactKeys(value, ['damageExpression', 'damageType', 'range', 'ammunitionType']);
  parseDiceExpression(value.damageExpression);
  return {
    damageExpression: value.damageExpression as string,
    damageType: boundedText(value.damageType, 'tipo de dano', 80),
    range: enumValue(value.range, ['ENGAGED', 'NEAR', 'FAR'] as const, 'alcance'),
    ammunitionType: property(value.ammunitionType, (entry) =>
      boundedText(entry, 'tipo de munição', 80), true),
  };
}

function parseProtection(input: unknown): ProtectionMechanics {
  const value = record(input, 'Propriedades de proteção inválidas.');
  exactKeys(value, ['defenseExpression', 'protectionType', 'protectedRegions']);
  parseDiceExpression(value.defenseExpression);
  return {
    defenseExpression: value.defenseExpression as string,
    protectionType: boundedText(value.protectionType, 'tipo de proteção', 80),
    protectedRegions: property(value.protectedRegions, parseRegions, true),
  };
}

function parseRequirements(input: unknown): ItemRequirement[] {
  if (!Array.isArray(input)) invalid('Requisitos precisam ser uma lista.');
  return input.map((entry) => {
    const value = record(entry, 'Requisito inválido.');
    exactKeys(value, ['kind', 'code', 'comparator', 'value']);
    return {
      kind: enumValue(value.kind, ['ATTRIBUTE', 'SKILL', 'LEVEL', 'OTHER'] as const, 'tipo de requisito'),
      code: boundedText(value.code, 'identificador do requisito', 80),
      comparator: enumValue(value.comparator, ['MIN', 'MAX', 'EQUALS'] as const, 'comparador'),
      value: integer(value.value, 'valor do requisito'),
    };
  });
}

function parseAmmunition(input: unknown): { ammunitionType: string; capacity: number } {
  const value = record(input, 'Propriedades de munição inválidas.');
  exactKeys(value, ['ammunitionType', 'capacity']);
  return {
    ammunitionType: boundedText(value.ammunitionType, 'tipo de munição', 80),
    capacity: positiveInteger(value.capacity, 'capacidade de munição'),
  };
}

function parseDurability(input: unknown): DurabilityMechanics {
  const value = record(input, 'Propriedades de durabilidade inválidas.');
  exactKeys(value, ['maximum', 'lossPerUse']);
  const maximum = positiveInteger(value.maximum, 'durabilidade máxima');
  const lossPerUse = positiveInteger(value.lossPerUse, 'perda por uso');
  if (lossPerUse > maximum) invalid('A perda por uso não pode superar a durabilidade máxima.');
  return { maximum, lossPerUse };
}

function parseEffects(input: unknown): ItemEffect[] {
  if (!Array.isArray(input)) invalid('Efeitos precisam ser uma lista.');
  return input.map((entry) => {
    const value = record(entry, 'Efeito consumível inválido.');
    if (value.kind === 'RESTORE_HP' || value.kind === 'RESTORE_HUNGER' || value.kind === 'RESTORE_THIRST') {
      exactKeys(value, ['kind', 'amount']);
      return {
        kind: value.kind,
        amount: positiveInteger(value.amount, 'quantidade do efeito'),
      };
    }
    if (value.kind === 'TEMPORARY_MODIFIER') {
      exactKeys(value, ['kind', 'target', 'amount', 'durationMinutes']);
      return {
        kind: value.kind,
        target: boundedText(value.target, 'alvo do modificador', 80),
        amount: integer(value.amount, 'valor do modificador'),
        durationMinutes: positiveInteger(value.durationMinutes, 'duração do efeito'),
      };
    }
    invalid('Tipo de efeito consumível desconhecido.');
  });
}

function parseStorage(input: unknown): StorageMechanics {
  const value = record(input, 'Propriedades de capacidade inválidas.');
  exactKeys(value, ['maximumWeightGrams', 'maximumVolumeMilliliters', 'liquidCapacityMilliliters']);
  return {
    maximumWeightGrams: nonNegativeInteger(value.maximumWeightGrams, 'peso máximo'),
    maximumVolumeMilliliters: nonNegativeInteger(value.maximumVolumeMilliliters, 'volume máximo'),
    liquidCapacityMilliliters: nonNegativeInteger(value.liquidCapacityMilliliters, 'capacidade de líquido'),
  };
}

function parseRegions(input: unknown): BodyRegion[] {
  if (!Array.isArray(input)) invalid('As regiões protegidas precisam ser uma lista.');
  const parsed = input.map((region) => enumValue(region, regions, 'região corporal'));
  if (new Set(parsed).size !== parsed.length) invalid('Uma região corporal não pode ser repetida.');
  return parsed;
}

function property<T>(
  input: unknown,
  parseValue: (value: unknown) => T,
  allowNotApplicable: boolean,
): MechanicalProperty<T> {
  const value = record(input, 'Cada propriedade mecânica precisa declarar seu estado.');
  if (value.status === 'PENDING') {
    exactKeys(value, ['status']);
    return { status: 'PENDING' };
  }
  if (value.status === 'NOT_APPLICABLE') {
    exactKeys(value, ['status']);
    if (!allowNotApplicable) invalid('Esta propriedade não pode ser marcada como não aplicável.');
    return { status: 'NOT_APPLICABLE' };
  }
  if (value.status === 'CONFIGURED') {
    exactKeys(value, ['status', 'value']);
    return { status: 'CONFIGURED', value: parseValue(value.value) };
  }
  invalid('Estado de configuração desconhecido.');
}

function record(input: unknown, message: string): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) invalid(message);
  return input as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): void {
  if (Object.keys(value).length !== expected.length || expected.some((key) => !(key in value))) {
    invalid('O objeto contém campos ausentes ou não reconhecidos.');
  }
}

function enumValue<const T extends readonly string[]>(input: unknown, values: T, label: string): T[number] {
  if (typeof input !== 'string' || !values.includes(input)) invalid(`Valor de ${label} inválido.`);
  return input as T[number];
}

function boundedText(input: unknown, label: string, maximumLength: number): string {
  if (typeof input !== 'string' || input.trim().length === 0 || input.trim().length > maximumLength) {
    invalid(`Informe ${label} válido.`);
  }
  return input.trim();
}

function booleanValue(input: unknown, label: string): boolean {
  if (typeof input !== 'boolean') invalid(`O valor de ${label} deve ser booleano.`);
  return input;
}

function integer(input: unknown, label: string): number {
  if (!Number.isSafeInteger(input)) invalid(`${label} precisa ser um inteiro seguro.`);
  return input as number;
}

function positiveInteger(input: unknown, label: string): number {
  const parsed = integer(input, label);
  if (parsed < 1) invalid(`${label} precisa ser positivo.`);
  return parsed;
}

function nonNegativeInteger(input: unknown, label: string): number {
  const parsed = integer(input, label);
  if (parsed < 0) invalid(`${label} não pode ser negativo.`);
  return parsed;
}

function invalid(message: string): never {
  throw new ItemMechanicsValidationError(message);
}

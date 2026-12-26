export type MechanicalProperty<T> =
  | { status: 'PENDING' }
  | { status: 'NOT_APPLICABLE' }
  | { status: 'CONFIGURED'; value: T };

export type ItemKind =
  | 'WEAPON'
  | 'ARMOR'
  | 'SHIELD'
  | 'AMMUNITION'
  | 'FOOD'
  | 'DRINK'
  | 'CONSUMABLE'
  | 'CONTAINER'
  | 'BAG'
  | 'TOOL'
  | 'MATERIAL'
  | 'ACCESSORY'
  | 'MAGIC'
  | 'TREASURE'
  | 'CLOTHING'
  | 'GENERAL';

export type ItemCategory =
  | 'FOOD_AND_DRINK'
  | 'CONTAINERS'
  | 'TRAVEL'
  | 'EXPLORATION'
  | 'MELEE_WEAPONS'
  | 'RANGED_WEAPONS'
  | 'AMMUNITION'
  | 'ARMOR'
  | 'CLOTHING_AND_ACCESSORIES'
  | 'POTIONS_AND_MEDICINE'
  | 'TOOLS_AND_PROFESSIONS'
  | 'MATERIALS'
  | 'MAGIC_AND_SPECIAL'
  | 'TREASURE_AND_CURRENCY'
  | 'OTHER';

export type EquipmentSlot =
  | 'HEAD'
  | 'TORSO'
  | 'SHOULDERS'
  | 'HANDS'
  | 'ARMS'
  | 'LEGS'
  | 'FEET'
  | 'MAIN_HAND'
  | 'OFF_HAND'
  | 'TWO_HANDS'
  | 'BACK'
  | 'WAIST'
  | 'NECK'
  | 'RING'
  | 'ACCESSORY';

export type BodyRegion =
  | 'HEAD'
  | 'TORSO'
  | 'LEFT_ARM'
  | 'RIGHT_ARM'
  | 'LEFT_LEG'
  | 'RIGHT_LEG';

export interface ItemRequirement {
  kind: 'ATTRIBUTE' | 'SKILL' | 'LEVEL' | 'OTHER';
  code: string;
  comparator: 'MIN' | 'MAX' | 'EQUALS';
  value: number;
}

export interface WeaponMechanics {
  damageExpression: string;
  damageType: string;
  range: 'ENGAGED' | 'NEAR' | 'FAR';
  ammunitionType: MechanicalProperty<string>;
}

export interface ProtectionMechanics {
  defenseExpression: string;
  protectionType: string;
  protectedRegions: MechanicalProperty<BodyRegion[]>;
}

export interface DurabilityMechanics {
  maximum: number;
  lossPerUse: number;
}

export type ItemEffect =
  | { kind: 'RESTORE_HP'; amount: number }
  | { kind: 'RESTORE_HUNGER'; amount: number }
  | { kind: 'RESTORE_THIRST'; amount: number }
  | { kind: 'TEMPORARY_MODIFIER'; target: string; amount: number; durationMinutes: number };

export interface StorageMechanics {
  maximumWeightGrams: number;
  maximumVolumeMilliliters: number;
  liquidCapacityMilliliters: number;
}

export interface ItemMechanics {
  version: 1;
  kind: MechanicalProperty<ItemKind>;
  category: MechanicalProperty<ItemCategory>;
  subcategory: MechanicalProperty<string>;
  stackLimit: MechanicalProperty<number>;
  consumable: MechanicalProperty<boolean>;
  equipment: MechanicalProperty<{
    slots: EquipmentSlot[];
    handsRequired: 0 | 1 | 2;
  }>;
  requirements: MechanicalProperty<ItemRequirement[]>;
  weapon: MechanicalProperty<WeaponMechanics>;
  protection: MechanicalProperty<ProtectionMechanics>;
  ammunition: MechanicalProperty<{
    ammunitionType: string;
    capacity: number;
  }>;
  durability: MechanicalProperty<DurabilityMechanics>;
  effects: MechanicalProperty<ItemEffect[]>;
  storage: MechanicalProperty<StorageMechanics>;
}

export type CampaignCombatRules = {
  version: 1;
  mode: 'STATIC' | 'BODY_REGION';
  protectedRegions: MechanicalProperty<BodyRegion[]>;
  protectionCombination: MechanicalProperty<'SINGLE_ONLY' | 'SUM' | 'HIGHEST'>;
  movement: MechanicalProperty<{
    actionCost: number;
    maximumBandChanges: number;
  }>;
};

export const pendingItemMechanics: ItemMechanics = {
  version: 1,
  kind: { status: 'PENDING' },
  category: { status: 'PENDING' },
  subcategory: { status: 'PENDING' },
  stackLimit: { status: 'PENDING' },
  consumable: { status: 'PENDING' },
  equipment: { status: 'PENDING' },
  requirements: { status: 'PENDING' },
  weapon: { status: 'PENDING' },
  protection: { status: 'PENDING' },
  ammunition: { status: 'PENDING' },
  durability: { status: 'PENDING' },
  effects: { status: 'PENDING' },
  storage: { status: 'PENDING' },
};

export const staticCampaignCombatRules: CampaignCombatRules = {
  version: 1,
  mode: 'STATIC',
  protectedRegions: { status: 'PENDING' },
  protectionCombination: { status: 'PENDING' },
  movement: { status: 'PENDING' },
};

export function getPhysicalSlotClaims(slots: readonly EquipmentSlot[]): EquipmentSlot[] {
  return [...new Set(slots.flatMap((slot) =>
    slot === 'TWO_HANDS' ? ['MAIN_HAND', 'OFF_HAND'] as const : [slot],
  ))];
}

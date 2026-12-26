import type { ProgressionRules } from './progression.js';
import type { BodyRegion, EquipmentSlot, MechanicalProperty } from './items.js';

export type CreatureKind = 'NPC' | 'MONSTER';
export type CreatureLootKind = 'GUARANTEED' | 'PROBABILISTIC' | 'MATERIAL';

export type CreatureRole =
  | 'IMPORTANT_NPC'
  | 'SECONDARY_NPC'
  | 'COMMON_MONSTER'
  | 'SPECIAL_MONSTER'
  | 'BOSS';

export interface CreatureEquipmentReference {
  campaignItemId: string;
  slot: EquipmentSlot;
}

export interface CreatureItemStack {
  campaignItemId: string;
  quantity: number;
}

export type CreatureAttack =
  | { kind: 'WEAPON'; campaignItemId: string }
  | {
      kind: 'NATURAL';
      name: string;
      damageExpression: string;
      damageType: string;
      range: 'ENGAGED' | 'NEAR' | 'FAR';
    };

export interface CreatureAbility {
  name: string;
  description: string;
}

export interface CreatureStatBlock {
  name: string;
  kind: CreatureKind;
  level: number;
  attributes: Record<string, number>;
  skills: Record<string, number>;
  armorBonus: number;
  shieldBonus: number;
  maxHp: number;
  defense: number;
  experience: number;
  advancementPoints: number;
  /** Legacy snapshots may contain separate balances. */
  attributePoints?: number;
  /** Legacy snapshots may contain separate balances. */
  skillPoints?: number;
}

export type CreatureBehavior =
  | {
      kind: 'NPC';
      personality: string;
      objectives: MechanicalProperty<string[]>;
      knowledge: MechanicalProperty<string[]>;
      relations: MechanicalProperty<Array<{ target: string; description: string }>>;
      traits: MechanicalProperty<string[]>;
      intelligence: MechanicalProperty<'LOW' | 'AVERAGE' | 'HIGH' | 'EXCEPTIONAL'>;
    }
  | {
      kind: 'MONSTER';
      instincts: MechanicalProperty<string[]>;
      territorial: MechanicalProperty<boolean>;
      groupBehavior: MechanicalProperty<string>;
      strategies: MechanicalProperty<string[]>;
      traits: MechanicalProperty<string[]>;
      intelligence: MechanicalProperty<'LOW' | 'AVERAGE' | 'HIGH' | 'EXCEPTIONAL'>;
    };

export interface CreatureSnapshot {
  schemaVersion: 1;
  identity: {
    name: string;
    description: string;
    kind: CreatureKind;
    species: MechanicalProperty<string>;
    size: MechanicalProperty<string>;
    classification: MechanicalProperty<CreatureRole>;
  };
  sheet: CreatureStatBlock;
  mechanics: {
    initiative: MechanicalProperty<number>;
    movement: MechanicalProperty<{ value: number; unit: string }>;
    proficiencies: MechanicalProperty<string[]>;
    resistances: MechanicalProperty<string[]>;
    vulnerabilities: MechanicalProperty<string[]>;
    immunities: MechanicalProperty<string[]>;
    attacks: MechanicalProperty<CreatureAttack[]>;
    abilities: MechanicalProperty<CreatureAbility[]>;
    inventory: MechanicalProperty<CreatureItemStack[]>;
    equipment: MechanicalProperty<CreatureEquipmentReference[]>;
    ammunition: MechanicalProperty<CreatureItemStack[]>;
    capacity: MechanicalProperty<{ maximumWeightGrams: number }>;
    protectedRegions: MechanicalProperty<BodyRegion[]>;
  };
  behavior: CreatureBehavior;
  evolution: MechanicalProperty<{ enabled: boolean }>;
  rewards: {
    experience: MechanicalProperty<number>;
    loot: MechanicalProperty<Array<{
      campaignItemId: string;
      kind: 'GUARANTEED' | 'PROBABILISTIC' | 'MATERIAL';
      quantityMin: number;
      quantityMax: number;
      chanceBasisPoints?: number;
    }>>;
    moneyBronze: MechanicalProperty<string>;
  };
  information: {
    public: string;
    masterPrivate: string;
    aiContext: string;
  };
  progressionRules: ProgressionRules;
}

export type CreaturePublicSnapshot = Omit<
  CreatureSnapshot,
  'information' | 'behavior' | 'rewards' | 'evolution' | 'progressionRules'
> & {
  information: Pick<CreatureSnapshot['information'], 'public'>;
  behavior: { kind: CreatureKind };
};

export interface CreatureInstanceRuntimeState {
  schemaVersion: 1;
  conditions: string[];
  effects: string[];
  memories: Array<{
    content: string;
    visibility: 'PUBLIC' | 'MASTER' | 'AI_CONTEXT';
    createdAt: string;
  }>;
}

export interface CreatureInstanceView {
  id: string;
  creatureId: string;
  creatureVersionId: string;
  combatantId: string;
  requestId: string;
  createdAt: string;
  snapshot: CreaturePublicSnapshot;
  state: CreatureInstanceRuntimeState;
}

export interface CreatureInstanceContext {
  instanceId: string;
  name: string;
  aiContext: string;
  memories: string[];
}

export interface CampaignCreatureLibraryEntry {
  id: string;
  campaignId: string;
  kind: CreatureKind;
  name: string;
  currentVersion: number;
  source: 'AI' | 'MANUAL';
  createdByUserId?: string;
  createdAt: string;
  snapshot: CreaturePublicSnapshot;
}

export function createEmptyCreatureInstanceState(): CreatureInstanceRuntimeState {
  return {
    schemaVersion: 1,
    conditions: [],
    effects: [],
    memories: [],
  };
}

export function toPublicCreatureSnapshot(
  snapshot: CreatureSnapshot,
): CreaturePublicSnapshot {
  const { information, behavior, rewards: _rewards, evolution: _evolution,
    progressionRules: _progressionRules, ...publicSnapshot } = snapshot;
  return {
    ...publicSnapshot,
    information: { public: information.public },
    behavior: { kind: behavior.kind },
  };
}

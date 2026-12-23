import type { CombatantSheet } from './characters.js';
import type { GameRules } from './rules.js';

export type AdventureMessageRole = 'PLAYER' | 'GM';
export type AdventureStatus = 'ACTIVE' | 'ENDED';

export interface InventoryItem {
  id: string;
  name: string;
  quantity: number;
  description?: string;
  category?: string;
  weight?: number;
  state?: string;
  catalogItemId?: string;
}

export interface CheckDisplay {
  type: 'CHECK';
  reason: string;
  attributeName: string;
  skillName: string;
  difficultyName: string;
  dieResult: number;
  modifier: number;
  total: number;
  targetNumber: number;
  outcome: 'CRITICAL_FAILURE' | 'FAILURE' | 'SUCCESS' | 'CRITICAL_SUCCESS';
}

export interface AttackDisplay {
  type: 'ATTACK';
  attackerName: string;
  targetName: string;
  weaponName: string;
  dieResult: number;
  modifier: number;
  total: number;
  targetNumber: number;
  outcome: 'CRITICAL_FAILURE' | 'FAILURE' | 'SUCCESS' | 'CRITICAL_SUCCESS';
  hit: boolean;
  damageDice: number[];
  damage: number;
  targetHpAfter: number;
}

export interface InventoryDisplay {
  type: 'INVENTORY';
  operation: 'ADD' | 'REMOVE';
  name: string;
  quantity: number;
  reason: string;
}

export type AdventureMechanicDisplay =
  | CheckDisplay
  | AttackDisplay
  | InventoryDisplay;

export interface AdventureMessage {
  id: string;
  role: AdventureMessageRole;
  content: string;
  createdAt: string;
  actorCombatantId?: string;
  mechanics: AdventureMechanicDisplay[];
}

export interface AdventureEvent {
  id: string;
  type: string;
  title: string;
  description: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface AdventureState {
  campaign: {
    id: string;
    name: string;
  };
  session: {
    id: string;
    theme: string;
    summary: string;
    currentScene: string;
    status: AdventureStatus;
    updatedAt: string;
  };
  character: CombatantSheet;
  combatants: CombatantSheet[];
  inventory: InventoryItem[];
  combatantInventories: Record<string, InventoryItem[]>;
  messages: AdventureMessage[];
  events: AdventureEvent[];
  rules: GameRules;
  storageMode: 'memory' | 'supabase';
  combat?: CombatState;
  campaignItems: CampaignItem[];
  currencyName: string;
  wallets: Record<string, CharacterWallet>;
}

export interface CampaignItem {
  id: string;
  name: string;
  description: string;
  category: string;
  weight?: number;
  availableQuantity?: number;
  properties?: Record<string, unknown>;
  isActive: boolean;
}

export interface CharacterWallet {
  combatantId: string;
  balance: number;
  currencyName: string;
  movements: MoneyMovement[];
}

export interface MoneyMovement {
  id: string;
  amount: number;
  kind: 'RECEIVE' | 'SPEND' | 'TRANSFER';
  reason: string;
  actorUserId: string;
  createdAt: string;
}

export interface AdventureListItem {
  sessionId: string;
  campaignName: string;
  theme: string;
  characterName: string;
  status: AdventureStatus;
  updatedAt: string;
}

export type CombatStatus = 'ACTIVE' | 'ENDED';
export type CombatantCombatStatus = 'ACTIVE' | 'INCAPACITATED' | 'DEAD';

export interface CombatantTurnState {
  id: string;
  kind: 'PLAYER' | 'NPC' | 'MONSTER';
  name: string;
  controllerUserId?: string;
  initiative: number;
  position: number;
  status: CombatantCombatStatus;
  participated: boolean;
  currentHp: number;
  maxHp: number;
  defense: number;
}

export interface CombatHistoryEntry {
  id: string;
  round: number;
  combatantId: string;
  combatantName: string;
  actorUserId: string;
  action: string;
  createdAt: string;
}

export interface CombatState {
  id: string;
  campaignId: string;
  adventureId: string;
  status: CombatStatus;
  round: number;
  activeCombatantId?: string;
  initiativeOrder: string[];
  combatants: CombatantTurnState[];
  history: CombatHistoryEntry[];
  updatedAt: string;
  endedAt?: string;
  version: number;
  reservedByUserId?: string;
  reservedCombatantId?: string;
  reservedRequestId?: string;
  reservedVersion?: number;
  reservedAt?: string;
}

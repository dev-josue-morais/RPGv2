import type { CombatantSheet } from './characters.js';
import type { GameRules } from './rules.js';

export type AdventureMessageRole = 'PLAYER' | 'GM';
export type AdventureStatus = 'ACTIVE' | 'ENDED';

export interface InventoryItem {
  id: string;
  name: string;
  quantity: number;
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
  messages: AdventureMessage[];
  events: AdventureEvent[];
  rules: GameRules;
  storageMode: 'memory' | 'supabase';
}

export interface AdventureListItem {
  sessionId: string;
  campaignName: string;
  theme: string;
  characterName: string;
  status: AdventureStatus;
  updatedAt: string;
}

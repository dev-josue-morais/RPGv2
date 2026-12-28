import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  calculateDerivedStats,
  type CombatantSheet,
} from '../../shared/game/characters.js';
import { improveCharacterAttribute, improveCharacterSkill } from './engine.js';
import type {
  AdventureEvent,
  CombatState,
  CombatHistoryEntry,
  AdventureListItem,
  AdventureMechanicDisplay,
  AdventureState,
  InventoryItem,
  CampaignItem,
} from '../../shared/game/adventure.js';
import {
  calculateCarryLoad,
  defaultCoinWeightsGrams,
  normalizeCampaignEconomyRules,
  normalizeCarryCapacityRules,
  normalizeGlobalEconomySettings,
  parseBronzeAmount,
  type CampaignEconomyRules,
  type GlobalEconomySettings,
} from '../../shared/game/economy.js';
import {
  defaultRules,
  type AttackStyle,
  type RuleAttribute,
  type RuleSkill,
  type GameRules,
  type RangeBand,
} from '../../shared/game/rules.js';
import { validateGameRules } from './rules-validation.js';
import { defaultSurvivalRules, normalizeSurvivalRules, type SurvivalRules } from '../../shared/game/survival.js';
import { defaultProgressionRules, normalizeProgressionRules, levelForExperience, progressionPointsBetween, type ProgressionRules } from '../../shared/game/progression.js';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  getPhysicalSlotClaims,
  pendingItemMechanics,
  type EquipmentSlot,
  type ItemMechanics,
} from '../../shared/game/items.js';
import { ItemMechanicsValidationError, parseItemMechanics } from './item-validation.js';
import {
  createEmptyCreatureInstanceState,
  toPublicCreatureSnapshot,
  type CampaignCreatureLibraryEntry,
  type CreatureInstanceContext,
  type CreatureInstanceRuntimeState,
  type CreatureInstanceView,
  type CreatureSnapshot,
} from '../../shared/game/creatures.js';

export type StorageMode = 'memory' | 'supabase';

export interface StoryEventInput {
  type: string;
  title: string;
  description: string;
  data?: Record<string, unknown>;
}

export interface AdventureCombatantInput {
  sheet: CombatantSheet;
  description: string;
  personality: string;
  objective: string;
  requestId: string;
  snapshot: CreatureSnapshot;
}

export interface AdventureRollInput {
  kind: 'ABILITY_CHECK' | 'ATTACK';
  combatantId: string;
  purpose: string;
  dice: Record<string, unknown>;
  modifier: number;
  targetNumber: number;
  total: number;
  outcome: string;
  payload: Record<string, unknown>;
}

export interface AdventureInventoryChange {
  operation: 'ADD' | 'REMOVE';
  catalogItemId: string | null;
  inventoryItemId?: string;
  quantity: number;
}

export interface CreateAdventureInput {
  ownerId: string;
  campaignId: string;
  sessionId: string;
  campaignName: string;
  theme: string;
  characterId: string;
  characterIds: string[];
  mode: 'solo' | 'group';
  rules: GameRules;
  playerMessage: string;
  openingNarration: string;
  summary: string;
  events: StoryEventInput[];
  combatant?: AdventureCombatantInput;
}

export interface AppendAdventureTurnInput {
  ownerId: string;
  sessionId: string;
  activeCombatantId: string;
  rules: GameRules;
  playerAction: string;
  narration: string;
  summary: string;
  events: StoryEventInput[];
  mechanics: AdventureMechanicDisplay[];
  inventoryChanges: AdventureInventoryChange[];
  combatantUpdates: Array<{ id: string; currentHp: number }>;
  newCombatant?: AdventureCombatantInput;
  roll?: AdventureRollInput;
  requestId?: string;
  durationMinutes?: number;
  combatExpectedVersion?: number;
  combatEntry?: CombatHistoryEntry;
}

export type CampaignRole = 'LEADER' | 'PLAYER';
export type ParticipantStatus = 'ACTIVE' | 'REMOVED';
export type CampaignInviteState = 'PENDING' | 'USED' | 'EXPIRED' | 'CANCELLED';

export interface CampaignParticipantView {
  id: string;
  userId: string;
  role: CampaignRole;
  status: ParticipantStatus;
  joinedAt: string;
}

export interface CampaignCharacterView {
  character: CombatantSheet;
  controller?: {
    participantId: string;
    userId: string;
  };
}

export interface CampaignRosterView {
  finalizedAt?: string;
  participants: CampaignParticipantView[];
  characters: CampaignCharacterView[];
}

export interface GlobalCatalogEntryView {
  id: string;
  category: string;
  slug: string;
  name: string;
  description: string;
  payload: Record<string, unknown>;
  version: number;
  isActive: boolean;
  weightGrams?: number | null;
  basePriceBronze?: string | null;
  sellPercent?: number | null;
  maxStack?: number | null;
  itemType?: string | null;
  liquidDensityGramsPerLiter?: number | null;
  mechanics: ItemMechanics;
}

export type GlobalCatalogEntryInput =
  Omit<GlobalCatalogEntryView, 'id' | 'mechanics'> & {
    id?: string;
    mechanics?: unknown;
  };

export type CampaignItemInput =
  Omit<CampaignItem, 'id' | 'mechanics'> & {
    id?: string;
    mechanics?: unknown;
  };

type IdempotentSurvivalActionKind =
  | 'CLOCK_ADVANCE'
  | 'CONSUME_FOOD'
  | 'CONSUME_DRINK'
  | 'REFILL_CONTAINER';

interface SurvivalActionFingerprint {
  campaignId: string;
  sessionId: string;
  actorUserId: string;
  combatantId: string;
  kind: IdempotentSurvivalActionKind;
  durationMinutes?: number;
  itemId?: string;
  quantity?: number;
  liquidType?: string;
  contaminated?: boolean;
}

interface MemorySurvivalActionRecord {
  fingerprint: SurvivalActionFingerprint;
  result: AdventureState;
}

interface MemoryCampaignCreatureRecord {
  entry: CampaignCreatureLibraryEntry;
  snapshot: CreatureSnapshot;
  versionId: string;
  requestId: string;
  instanceId: string;
}

interface MemoryActionRequestOwner {
  campaignId: string;
  actorUserId: string;
  kind: 'COMBAT_ACTION' | 'NARRATIVE_ACTION' | 'ATTRIBUTE_IMPROVEMENT';
}

interface MemoryAttributeImprovementRequest {
  sessionId: string;
  actorUserId: string;
  combatantId: string;
  attributeCode: string;
  state: AdventureState;
}

export interface CampaignCharacterAssignmentInput {
  combatantId: string;
  participantId: string;
}

export interface CampaignInviteView {
  id: string;
  campaignId: string;
  status: CampaignInviteState;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
  cancelledAt?: string;
}

export type AcceptInviteResult =
  | { status: 'JOINED'; campaignId: string; campaignName: string; participant: CampaignParticipantView }
  | { status: 'ALREADY_MEMBER'; campaignId: string; campaignName: string }
  | { status: 'NOT_FOUND' | 'EXPIRED' | 'USED' | 'CANCELLED' };

export class CampaignAccessError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = 'CampaignAccessError';
  }
}

function applyAdventureInventoryChanges(
  current: InventoryItem[],
  changes: AdventureInventoryChange[],
  catalog: CampaignItem[],
): { inventory: InventoryItem[]; additions: Map<string, number> } {
  if (changes.length > 5 || changes.some((change) =>
    (change.operation !== 'ADD' && change.operation !== 'REMOVE') ||
    !Number.isSafeInteger(change.quantity) || change.quantity < 1 || change.quantity > 10,
  )) {
    throw new CampaignAccessError('As alterações de inventário são inválidas.', 400);
  }

  const inventory = structuredClone(current);
  const additions = new Map<string, number>();
  for (const change of changes) {
    if (change.operation === 'ADD') {
      if (!change.catalogItemId) {
        throw new CampaignAccessError('O item concedido não pertence ao catálogo da campanha.', 409);
      }
      const catalogItem = catalog.find((item) =>
        item.id === change.catalogItemId && item.isActive,
      );
      if (!catalogItem) {
        throw new CampaignAccessError('O item concedido não está disponível no catálogo da campanha.', 409);
      }
      const currentItem = inventory.find((item) =>
        item.catalogItemId === catalogItem.id,
      );
      if (currentItem) {
        if (currentItem.quantity + change.quantity > catalogItem.maxStack) {
          throw new CampaignAccessError('A quantidade excede o limite por pilha do item.', 409);
        }
        currentItem.quantity += change.quantity;
      } else {
        if (inventory.length >= 30 || change.quantity > catalogItem.maxStack) {
          throw new CampaignAccessError('A quantidade excede os limites do inventário.', 409);
        }
        inventory.push({
          id: randomUUID(),
          name: catalogItem.name,
          quantity: change.quantity,
          description: catalogItem.description,
          category: catalogItem.category,
          weight: catalogItem.weight,
          weightGrams: catalogItem.weightGrams,
          liquidDensityGramsPerLiter: catalogItem.liquidDensityGramsPerLiter,
          state: 'NORMAL',
          catalogItemId: catalogItem.id,
        });
      }
      additions.set(
        catalogItem.id,
        (additions.get(catalogItem.id) ?? 0) + change.quantity,
      );
      continue;
    }

    const index = inventory.findIndex((item) =>
      item.id === change.inventoryItemId &&
      (change.catalogItemId === null || item.catalogItemId === change.catalogItemId),
    );
    if (index < 0 || inventory[index].quantity < change.quantity) {
      throw new CampaignAccessError('O personagem não possui quantidade suficiente do item.', 409);
    }
    inventory[index].quantity -= change.quantity;
    if (inventory[index].quantity === 0) inventory.splice(index, 1);
  }

  for (const [catalogItemId, quantity] of additions) {
    const catalogItem = catalog.find((item) => item.id === catalogItemId);
    if (
      catalogItem?.availableQuantity !== undefined &&
      quantity > catalogItem.availableQuantity
    ) {
      throw new CampaignAccessError('Estoque insuficiente para conceder o item.', 409);
    }
  }

  return { inventory, additions };
}

export interface AdventureRepositoryResult {
  state: AdventureState;
  rules: GameRules;
  creatureContexts: CreatureInstanceContext[];
}

const ruleSetInclude = {
  attributes: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
  skills: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
  difficulties: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
  weapons: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.RuleSetInclude;

const adventureInclude = {
  campaign: {
    include: {
      ruleSet: { include: ruleSetInclude },
      economySettings: true,
      combatants: {
        include: { attributes: true, skills: true, inventory: true },
        orderBy: { createdAt: 'asc' },
      },
      items: { where: { isActive: true }, orderBy: { name: 'asc' } },
      wallets: { include: { movements: { orderBy: { createdAt: 'desc' } } } },
    },
  },
  messages: { orderBy: { createdAt: 'asc' } },
  events: { orderBy: { createdAt: 'asc' } },
  creatureInstances: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.AdventureSessionInclude;

interface AdventureCombatantRecord {
  id: string;
  name: string;
  kind: 'PLAYER' | 'NPC' | 'MONSTER';
  level: number;
  currentHp: number;
  maxHp: number;
  armorBonus: number;
  shieldBonus: number;
  attributes: Array<{ code: string; value: number }>;
  skills: Array<{ code: string; rank: number }>;
  inventory: Array<{ id: string; name: string; quantity: number; state: string; catalogItemId: string | null; weightGrams: number | null; liquidDensityGramsPerLiter: number | null; liquidQuantity: number | null; liquidCapacity: number | null; liquidType: string | null; contaminated: boolean }>;
  hunger: number;
  thirst: number;
  survivalDamageMinutes: number;
  experience: number;
  advancementPoints: number;
  attributePoints: number;
  skillPoints: number;
}

interface AdventureRecord {
  id: string;
  theme: string;
  summary: string;
  currentScene: string;
  status: 'ACTIVE' | 'ENDED';
  updatedAt: Date;
  gameMinutes: number;
  clockVersion: number;
  campaign: {
    id: string;
    name: string;
    currencyName: string;
    ruleSet: RuleSetRecord;
    combatants: AdventureCombatantRecord[];
    items: Array<{
      id: string;
      name: string;
      description: string;
      category: string;
      weight: number | null;
      weightGrams: number | null;
      basePriceBronze: bigint | null;
      sellPercent: number | null;
      maxStack: number;
      itemType: string;
      liquidDensityGramsPerLiter: number | null;
      globalEntryId: string | null;
      globalSourceVersion: number | null;
      catalogCopyId: string | null;
      mechanics: Prisma.JsonValue;
      availableQuantity: number | null;
      properties: Prisma.JsonValue | null;
      isActive: boolean;
    }>;
    wallets: Array<{
      combatantId: string;
      balanceBronze: bigint;
      movements: Array<{
        id: string;
        amountBronze: bigint;
        kind: string;
        source: string;
        reason: string;
        actorUserId: string;
        requestId: string | null;
        balanceBeforeBronze: bigint | null;
        balanceAfterBronze: bigint | null;
        itemId: string | null;
        quantity: number | null;
        createdAt: Date;
      }>;
    }>;
    economyRules: Prisma.JsonValue | null;
    economySettings: {
      diamondWeightGrams: number;
      goldWeightGrams: number;
      silverWeightGrams: number;
      bronzeWeightGrams: number;
      defaultSalePercent: number;
      carryCapacityRules: Prisma.JsonValue | null;
      version: number;
    };
    survivalRules: Prisma.JsonValue | null;
    survivalRulesVersion: number;
    progressionRules: Prisma.JsonValue | null;
    progressionRulesVersion: number;
  };
  messages: Array<{
    id: string;
    role: 'PLAYER' | 'GM';
    actorCombatantId: string | null;
    content: string;
    createdAt: Date;
    mechanics: Prisma.JsonValue | null;
  }>;
  events: Array<{
    id: string;
    type: string;
    title: string;
    description: string;
    data: Prisma.JsonValue | null;
    createdAt: Date;
  }>;
  creatureInstances: Array<{
    id: string;
    campaignId: string;
    adventureId: string;
    creatureId: string;
    creatureVersionId: string;
    combatantId: string;
    requestId: string;
    snapshot: Prisma.JsonValue;
    runtimeState: Prisma.JsonValue;
    createdAt: Date;
  }>;
}

interface AvailableCharacterRecord extends AdventureCombatantRecord {
  ruleSet: RuleSetRecord;
}

interface AdventureListRecord {
  id: string;
  campaignId: string;
  theme: string;
  status: 'ACTIVE' | 'ENDED';
  updatedAt: Date;
  campaign: {
    name: string;
    combatants: Array<{ name: string }>;
  };
}

interface CampaignRosterRecord {
  characterAssignmentsLockedAt: Date | null;
  participants: Array<{
    id: string;
    userId: string;
    role: CampaignRole;
    status: ParticipantStatus;
    joinedAt: Date;
  }>;
  combatants: Array<AdventureCombatantRecord & { ruleSet: RuleSetRecord }>;
  characterAssignments: Array<{
    combatantId: string;
    participant: { id: string; userId: string };
  }>;
}

export interface GameRepository {
  readonly storageMode: StorageMode;
  getDefaultRules(): Promise<GameRules>;
  updateDefaultRuleAttributes(userId: string, attributes: unknown): Promise<GameRules>;
  updateDefaultRuleSkills(userId: string, skills: unknown): Promise<GameRules>;
  updateDefaultRuleConfiguration(userId: string, configuration: unknown): Promise<GameRules>;
  createCombatant(combatant: CombatantSheet, rules: GameRules, ownerId: string): Promise<CombatantSheet>;
  getCombatant(id: string, ownerId: string): Promise<CombatantSheet | undefined>;
  listAvailableCharacters(ownerId: string): Promise<CombatantSheet[]>;
  listOwnedCharacters(ownerId: string): Promise<CombatantSheet[]>;
  deleteOwnedCharacter(characterId: string, ownerId: string): Promise<boolean>;
  deleteCampaign(campaignId: string, ownerId: string): Promise<void>;
  listAdventures(ownerId: string): Promise<AdventureListItem[]>;
  getAdventure(sessionId: string, ownerId: string): Promise<AdventureRepositoryResult | undefined>;
  createAdventure(input: CreateAdventureInput): Promise<AdventureRepositoryResult>;
  listCampaignCreatures(campaignId: string, ownerId: string): Promise<CampaignCreatureLibraryEntry[]>;
  instantiateCampaignCreature(
    sessionId: string,
    ownerId: string,
    creatureId: string,
    requestId: string,
  ): Promise<AdventureRepositoryResult>;
  appendAdventureTurn(input: AppendAdventureTurnInput): Promise<AdventureRepositoryResult>;
  endAdventure(sessionId: string, ownerId: string): Promise<void>;
  getCombat(sessionId: string, ownerId: string): Promise<CombatState | undefined>;
  saveCombat(combat: CombatState, ownerId: string, expectedVersion?: number): Promise<CombatState>;
  finishCombat(sessionId: string, ownerId: string, expectedVersion: number, endedAt: string): Promise<CombatState>;
  deleteCombat(sessionId: string, ownerId: string): Promise<void>;
  reserveCombatTurn(
    sessionId: string,
    ownerId: string,
    combatantId: string,
    requestId: string,
  ): Promise<CombatState>;
  releaseCombatTurn(sessionId: string, ownerId: string, requestId: string): Promise<void>;
  getActionRequest(adventureId: string, campaignId: string, requestId: string, actorUserId: string): Promise<AdventureState | undefined>;
  consumeAiQuota(ownerId: string, dailyLimit: number): Promise<boolean>;
  getCampaignParticipant(campaignId: string, userId: string): Promise<CampaignParticipantView | undefined>;
  listCampaignParticipants(campaignId: string): Promise<CampaignParticipantView[]>;
  createCampaignInvite(
    campaignId: string,
    createdByUserId: string,
    tokenHash: string,
    expiresAt: Date,
    now: Date,
  ): Promise<CampaignInviteView>;
  listCampaignInvites(campaignId: string, now: Date): Promise<CampaignInviteView[]>;
  cancelCampaignInvite(
    campaignId: string,
    inviteId: string,
    actorUserId: string,
    now: Date,
  ): Promise<CampaignInviteState | undefined>;
  acceptCampaignInvite(tokenHash: string, userId: string, now: Date): Promise<AcceptInviteResult>;
  removeCampaignParticipant(
    campaignId: string,
    participantId: string,
    actorUserId: string,
    now: Date,
  ): Promise<CampaignParticipantView | undefined>;
  getCampaignRoster(campaignId: string, userId: string): Promise<CampaignRosterView | undefined>;
  attachCharacterToCampaign(campaignId: string, characterId: string, userId: string): Promise<CombatantSheet>;
  configureCampaignRoster(
    campaignId: string,
    leaderUserId: string,
    assignments: CampaignCharacterAssignmentInput[],
    now: Date,
  ): Promise<CampaignRosterView>;
  assertCanControlCampaignCharacter(sessionId: string, userId: string, combatantId: string): Promise<void>;
  listCampaignItems(campaignId: string, userId: string): Promise<CampaignItem[]>;
  upsertCampaignItem(campaignId: string, userId: string, item: CampaignItemInput): Promise<CampaignItem>;
  removeCampaignItem(campaignId: string, userId: string, itemId: string): Promise<void>;
  updateCharacterInventory(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity: number, state: string, reason: string): Promise<AdventureState>;
  updateCharacterWallet(campaignId: string, sessionId: string, userId: string, combatantId: string, amountBronze: string, kind: 'RECEIVE' | 'SPEND', reason: string, requestId: string): Promise<AdventureState>;
  getSurvivalRules(campaignId: string, userId: string): Promise<SurvivalRules>;
  updateSurvivalRules(campaignId: string, userId: string, rules: Partial<SurvivalRules>): Promise<SurvivalRules>;
  consumeFood(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity?: number, requestId?: string): Promise<AdventureState>;
  consumeDrink(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity: number, requestId?: string): Promise<AdventureState>;
  refillContainer(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity: number, liquidType: string, requestId: string, contaminated?: boolean): Promise<AdventureState>;
  advanceClock(sessionId: string, userId: string, combatantId: string, durationMinutes: number, requestId?: string): Promise<AdventureState>;
  purchaseItem(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity: number, requestId: string): Promise<AdventureState>;
  getEconomySettings(campaignId: string, userId: string): Promise<{ settings: GlobalEconomySettings; rules: CampaignEconomyRules }>;
  getGlobalEconomySettings(userId: string): Promise<GlobalEconomySettings>;
  updateEconomySettings(userId: string, settings: unknown): Promise<GlobalEconomySettings>;
  updateCampaignEconomyRules(campaignId: string, userId: string, rules: CampaignEconomyRules): Promise<CampaignEconomyRules>;
  listCopyableGlobalCatalog(campaignId: string, userId: string, category?: string): Promise<GlobalCatalogEntryView[]>;
  copyGlobalCatalogEntry(campaignId: string, userId: string, entryId: string): Promise<CampaignItem>;
  isGlobalAdministrator(userId: string): Promise<boolean>;
  listGlobalCatalog(userId: string, category?: string): Promise<GlobalCatalogEntryView[]>;
  upsertGlobalCatalogEntry(userId: string, entry: GlobalCatalogEntryInput): Promise<GlobalCatalogEntryView>;
  removeGlobalCatalogEntry(userId: string, entryId: string): Promise<void>;
  deleteProgressionCatalogEntry(userId: string, entryId: string): Promise<void>;
  getProgressionRules(campaignId: string, userId: string): Promise<ProgressionRules>;
  updateProgressionRules(campaignId: string, userId: string, rules: Partial<ProgressionRules>): Promise<ProgressionRules>;
  awardManualExperience(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    amount: number,
    reason: string,
    operationId: string,
    requestId: string,
  ): Promise<AdventureState>;
  improveCharacterAttribute(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    attributeCode: string,
    requestId: string,
  ): Promise<AdventureState>;
  improveCharacterSkill(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    skillCode: string,
    requestId: string,
  ): Promise<AdventureState>;
}

interface ExperienceAwardRecord {
  campaignId: string;
  combatantId: string;
  amount: number;
  source: 'MANUAL' | 'COMBAT';
  sourceId: string;
  reason: string;
  requestId: string;
  actorUserId: string;
}

export class MissingDefaultRulesError extends Error {
  constructor() {
    super('Nenhum conjunto de regras está marcado como padrão no Supabase. Execute npm run db:seed.');
    this.name = 'MissingDefaultRulesError';
  }
}

export class MemoryGameRepository implements GameRepository {
  readonly storageMode = 'memory' as const;
  private readonly combatants = new Map<string, CombatantSheet>();
  private readonly combatantOwners = new Map<string, string>();
  private readonly combatantRules = new Map<string, string>();
  private readonly characterCampaigns = new Set<string>();
  private readonly adventures = new Map<string, AdventureRepositoryResult>();
  private readonly adventureOwners = new Map<string, string>();
  private readonly campaignParticipants = new Map<string, Map<string, CampaignParticipantView>>();
  private readonly campaignNames = new Map<string, string>();
  private readonly campaignCharacterAssignments = new Map<string, Map<string, string>>();
  private readonly campaignRosterLocks = new Map<string, string>();
  private readonly combats = new Map<string, CombatState>();
  private readonly actionRequests = new Map<string, AdventureState>();
  private readonly actionRequestOwners = new Map<string, MemoryActionRequestOwner>();
  private readonly actionRequestLocks = new Map<string, Promise<void>>();
  private readonly survivalActionRequests = new Map<string, MemorySurvivalActionRecord>();
  private readonly purchaseRequests = new Map<string, {
    userId: string;
    combatantId: string;
    itemId: string;
    quantity: number;
  }>();
  private readonly campaignItems = new Map<string, CampaignItem[]>();
  private readonly campaignCreatures = new Map<string, MemoryCampaignCreatureRecord[]>();
  private readonly creatureInstanceRequests = new Map<string, {
    sessionId: string;
    creatureId: string;
    ownerId: string;
    instanceId: string;
  }>();
  private readonly experienceAwards = new Map<string, ExperienceAwardRecord>();
  private readonly attributeImprovementRequests = new Map<string, MemoryAttributeImprovementRequest>();
  private readonly skillImprovementRequests = new Map<string, MemoryAttributeImprovementRequest>();
  private readonly campaignInvites = new Map<string, {
    view: CampaignInviteView;
    tokenHash: string;
    usedByUserId?: string;
  }>();
  private readonly aiUsage = new Map<string, number>();
  private readonly campaignSurvivalRules = new Map<string, SurvivalRules>();
  private readonly globalAdministrators = new Map<string, true>();
  private readonly globalCatalog = new Map<string, GlobalCatalogEntryView[]>();
  private readonly campaignProgressionRules = new Map<string, ProgressionRules>();
  private readonly campaignEconomyRules = new Map<string, CampaignEconomyRules>();
  private economySettings: GlobalEconomySettings = {
    coinWeightsGrams: { ...defaultCoinWeightsGrams },
    defaultSalePercent: 80,
    version: 1,
  };

  constructor(private rules: GameRules = defaultRules) {
    for (const userId of (process.env.GLOBAL_ADMIN_USER_IDS ?? '').split(',').map((value) => value.trim()).filter(Boolean)) {
      this.globalAdministrators.set(userId, true);
    }
  }

  async getDefaultRules(): Promise<GameRules> {
    return structuredClone(this.rules);
  }

  async updateDefaultRuleAttributes(userId: string, input: unknown): Promise<GameRules> {
    if (!await this.isGlobalAdministrator(userId)) {
      throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    }

    const attributes = parseRuleAttributes(input);
    const existingCodes = new Set(this.rules.attributes.map((attribute) => attribute.code));
    if ([...existingCodes].some((code) => !attributes.some((attribute) => attribute.code === code))) {
      throw new RangeError('A remoção de atributos existentes não é permitida.');
    }

    const nextRules: GameRules = {
      ...this.rules,
      id: `${this.rules.id}-v${this.rules.version + 1}`,
      slug: `${this.rules.slug}-v${this.rules.version + 1}`,
      version: this.rules.version + 1,
      attributes,
    };
    validateEditableRules(nextRules);
    this.rules = nextRules;
    return structuredClone(nextRules);
  }

  async updateDefaultRuleSkills(userId: string, input: unknown): Promise<GameRules> {
    if (!await this.isGlobalAdministrator(userId)) {
      throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    }

    const skills = parseRuleSkills(input);
    const existingCodes = new Set(this.rules.skills.map((skill) => skill.code));
    if ([...existingCodes].some((code) => !skills.some((skill) => skill.code === code))) {
      throw new RangeError('A remoção de perícias existentes não é permitida.');
    }

    const nextRules: GameRules = {
      ...this.rules,
      id: `${this.rules.id}-v${this.rules.version + 1}`,
      slug: `${this.rules.slug}-v${this.rules.version + 1}`,
      version: this.rules.version + 1,
      skills,
    };
    validateEditableRules(nextRules);
    this.rules = nextRules;
    return structuredClone(nextRules);
  }

  async updateDefaultRuleConfiguration(userId: string, input: unknown): Promise<GameRules> {
    if (!await this.isGlobalAdministrator(userId)) {
      throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    }
    const configuration = parseRuleConfiguration(input);
    const nextRules: GameRules = {
      ...this.rules,
      id: `${this.rules.id}-v${this.rules.version + 1}`,
      slug: `${this.rules.slug}-v${this.rules.version + 1}`,
      version: this.rules.version + 1,
      ...configuration,
    };
    validateEditableRules(nextRules);
    this.rules = nextRules;
    return structuredClone(nextRules);
  }

  async createCombatant(
    combatant: CombatantSheet,
    rules: GameRules,
    ownerId: string,
  ): Promise<CombatantSheet> {
    const saved = structuredClone(combatant);
    this.combatants.set(saved.id, saved);
    this.combatantOwners.set(saved.id, ownerId);
    this.combatantRules.set(saved.id, rules.id);
    return structuredClone(saved);
  }

  async getCombatant(id: string, ownerId: string): Promise<CombatantSheet | undefined> {
    const combatant = this.combatants.get(id);
    return combatant && this.combatantOwners.get(id) === ownerId
      ? structuredClone(combatant)
      : undefined;
  }

  async listAvailableCharacters(ownerId: string): Promise<CombatantSheet[]> {
    return [...this.combatants.values()]
      .filter((combatant) =>
        combatant.kind === 'PLAYER' &&
        this.combatantOwners.get(combatant.id) === ownerId &&
        !this.characterCampaigns.has(combatant.id))
      .map((combatant) => structuredClone(combatant));
  }

  async listOwnedCharacters(ownerId: string): Promise<CombatantSheet[]> {
    return [...this.combatants.values()]
      .filter((combatant) =>
        combatant.kind === 'PLAYER' &&
        this.combatantOwners.get(combatant.id) === ownerId)
      .map((combatant) => structuredClone(combatant));
  }

  async deleteOwnedCharacter(characterId: string, ownerId: string): Promise<boolean> {
    if (this.combatantOwners.get(characterId) !== ownerId) return false;
    if (this.characterCampaigns.has(characterId)) {
      throw new CampaignAccessError('Esta ficha está sendo usada em uma campanha e não pode ser excluída.', 409);
    }
    this.combatants.delete(characterId);
    this.combatantOwners.delete(characterId);
    this.combatantRules.delete(characterId);
    this.characterCampaigns.delete(characterId);
    return true;
  }

  async deleteCampaign(campaignId: string, ownerId: string): Promise<void> {
    const participant = this.campaignParticipants.get(campaignId)?.get(ownerId);
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode excluir esta campanha.', 403);
    }
    const campaignAdventures = [...this.adventures.values()].filter(
      ({ state }) => state.campaign.id === campaignId,
    );
    if (campaignAdventures.length === 0 || campaignAdventures.some(
      ({ state }) => state.session.status === 'ACTIVE',
    )) {
      throw new CampaignAccessError('Somente campanhas encerradas podem ser excluídas.', 409);
    }
    const campaignCharacterIds = new Set(
      campaignAdventures.flatMap(({ state }) =>
        state.combatants
          .filter((combatant) => combatant.kind === 'PLAYER')
          .map((combatant) => combatant.id)),
    );
    for (const characterId of campaignCharacterIds) {
      this.combatants.delete(characterId);
      this.combatantOwners.delete(characterId);
      this.combatantRules.delete(characterId);
      this.characterCampaigns.delete(characterId);
    }
    for (const [sessionId] of [...this.adventures].filter(([, adventure]) =>
      adventure.state.campaign.id === campaignId)) {
      this.adventures.delete(sessionId);
    }
    this.campaignParticipants.delete(campaignId);
    this.campaignNames.delete(campaignId);
    this.campaignCharacterAssignments.delete(campaignId);
    this.campaignRosterLocks.delete(campaignId);
  }

  async listAdventures(ownerId: string): Promise<AdventureListItem[]> {
    return [...this.adventures.values()]
      .filter(({ state }) => this.hasActiveParticipant(state.campaign.id, ownerId))
      .map(({ state }) => ({
        campaignId: state.campaign.id,
        sessionId: state.session.id,
        campaignName: state.campaign.name,
        theme: state.session.theme,
        characterName: state.character.name,
        status: state.session.status,
        updatedAt: state.session.updatedAt,
      }))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async getAdventure(sessionId: string, ownerId: string): Promise<AdventureRepositoryResult | undefined> {
    const result = this.adventures.get(sessionId);
    return result && this.hasActiveParticipant(result.state.campaign.id, ownerId)
      ? structuredClone(result)
      : undefined;
  }

  async listCampaignCreatures(
    campaignId: string,
    ownerId: string,
  ): Promise<CampaignCreatureLibraryEntry[]> {
    const participant = await this.getCampaignParticipant(campaignId, ownerId);
    if (!participant || participant.status !== 'ACTIVE') {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    return structuredClone((this.campaignCreatures.get(campaignId) ?? []).map((record) => record.entry));
  }

  async instantiateCampaignCreature(
    sessionId: string,
    ownerId: string,
    creatureId: string,
    requestId: string,
  ): Promise<AdventureRepositoryResult> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure || !this.hasActiveParticipant(adventure.state.campaign.id, ownerId)) {
      throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    }
    this.requireMemoryLeader(adventure.state.campaign.id, ownerId);
    if (adventure.state.session.status !== 'ACTIVE') {
      throw new CampaignAccessError('A aventura já foi encerrada.', 409);
    }
    validateRequestId(requestId);

    const lockKey = `creature-instance:${adventure.state.campaign.id}:${requestId}`;
    const previous = this.actionRequestLocks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const lock = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => lock);
    this.actionRequestLocks.set(lockKey, tail);
    await previous;
    try {
      const existingRequest = this.creatureInstanceRequests.get(
        `${adventure.state.campaign.id}:${requestId}`,
      );
      if (existingRequest) {
        if (
          existingRequest.sessionId !== sessionId ||
          existingRequest.creatureId !== creatureId ||
          existingRequest.ownerId !== ownerId
        ) {
          throw new CampaignAccessError('O requestId já foi usado por outra operação de criatura.', 409);
        }
        const replay = this.adventures.get(sessionId);
        if (!replay) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        return structuredClone(replay);
      }
      const definition = (this.campaignCreatures.get(adventure.state.campaign.id) ?? [])
        .find((item) => item.entry.id === creatureId);
      if (!definition) {
        throw new CampaignAccessError('A criatura não existe na biblioteca desta campanha.', 404);
      }
      const next = structuredClone(this.adventures.get(sessionId)!);
      const input = makeCreatureCombatantInput(definition.snapshot, requestId);
      assertAdventureCreatureInput(input);
      next.state.combatants.push(structuredClone(input.sheet));
      const instanceId = createMemoryCreatureInstance(
        next,
        input,
        definition.entry.id,
        definition.versionId,
      );
      refreshCarryLoads(next.state);
      next.state.events.push(createMemoryEvent({
        type: input.sheet.kind,
        title: input.sheet.name,
        description: input.description,
        data: { combatantId: input.sheet.id },
      }));
      next.state.session.updatedAt = new Date().toISOString();
      this.combatants.set(input.sheet.id, structuredClone(input.sheet));
      this.combatantOwners.set(input.sheet.id, ownerId);
      this.combatantRules.set(input.sheet.id, next.rules.id);
      this.adventures.set(sessionId, structuredClone(next));
      this.creatureInstanceRequests.set(`${next.state.campaign.id}:${requestId}`, {
        sessionId,
        creatureId,
        ownerId,
        instanceId,
      });
      return structuredClone(next);
    } finally {
      release();
      if (this.actionRequestLocks.get(lockKey) === tail) this.actionRequestLocks.delete(lockKey);
    }
  }

  async createAdventure(input: CreateAdventureInput): Promise<AdventureRepositoryResult> {
    const ids = input.characterIds?.length ? input.characterIds : [input.characterId];
    if (
      new Set(ids).size !== ids.length ||
      !ids.includes(input.characterId)
    ) {
      throw new CampaignAccessError('A lista de personagens selecionados é inválida.', 400);
    }
    const characters = ids.map((id) => this.combatants.get(id));
    if (
      ids.length === 0 ||
      characters.some((character) =>
        !character ||
        character.kind !== 'PLAYER' ||
        this.combatantOwners.get(character.id) !== input.ownerId ||
        this.characterCampaigns.has(character.id) ||
        this.combatantRules.get(character.id) !== input.rules.id)
    ) {
      throw new Error('Uma das fichas selecionadas não está disponível para uma nova aventura.');
    }
    const selectedCharacters = characters.filter(
      (character): character is CombatantSheet => character !== undefined,
    );
    const character =
      selectedCharacters.find((item) => item.id === input.characterId) ?? selectedCharacters[0];
    const effectiveProgression = resolveMemoryCampaignProgression(
      this.campaignProgressionRules.get(input.campaignId),
      readMemoryGlobalProgressionRules(this.globalCatalog),
    );
    this.campaignProgressionRules.set(input.campaignId, structuredClone(effectiveProgression));

    const now = new Date().toISOString();
    const events = input.events.map((event) => createMemoryEvent(event, now));
    const combatants = selectedCharacters.map((item) => structuredClone(item));
    if (input.combatant) {
      assertAdventureCreatureInput(input.combatant);
      combatants.push(structuredClone(input.combatant.sheet));
      events.push(
        createMemoryEvent({
          type: input.combatant.sheet.kind,
          title: input.combatant.sheet.name,
          description: input.combatant.description,
          data: { combatantId: input.combatant.sheet.id },
        }, now),
      );
    }

    const state: AdventureState = {
      campaign: { id: input.campaignId, name: input.campaignName },
      session: {
        id: input.sessionId,
        theme: input.theme,
        summary: input.summary,
        currentScene: input.openingNarration,
        status: 'ACTIVE',
        updatedAt: now,
      },
      character: structuredClone(character),
      combatants,
      inventory: [],
      combatantInventories: Object.fromEntries(selectedCharacters.map((item) => [item.id, []])),
      creatureInstances: [],
      messages: [
        createMemoryMessage('PLAYER', input.playerMessage, [], now, character.id),
        createMemoryMessage('GM', input.openingNarration, [], now),
      ],
      events,
      rules: structuredClone(input.rules),
      storageMode: this.storageMode,
      campaignItems: structuredClone(this.campaignItems.get(input.campaignId) ?? []),
      currencyName: 'Moedas',
      wallets: Object.fromEntries(selectedCharacters.map((item) => [item.id, {
        combatantId: item.id,
        balanceBronze: '0',
        currencyName: 'Moedas',
        movements: [],
      }])),
      clock: { gameMinutes: 0, version: 1, updatedAt: now },
      survivalRules: structuredClone(this.campaignSurvivalRules.get(input.campaignId) ?? defaultSurvivalRules),
      progressionRules: structuredClone(effectiveProgression),
      economySettings: structuredClone(this.economySettings),
      economyRules: structuredClone(this.campaignEconomyRules.get(input.campaignId) ?? {}),
      carryLoads: {},
    };
    refreshCarryLoads(state);
    const kitRules = state.survivalRules;
    const kitStockUsage = new Map<string, number>();
    if (kitRules.initialKitEnabled) {
      for (const selected of selectedCharacters) {
        const inventory = state.combatantInventories[selected.id];
        for (const kitItem of kitRules.initialKit) {
          const catalog = state.campaignItems.find((item) =>
            item.isActive &&
            item.name.toLocaleLowerCase() === kitItem.catalogItemName.toLocaleLowerCase(),
          );
          if (!catalog) continue;
          const currentItem = inventory.find((item) => item.catalogItemId === catalog.id);
          const currentQuantity = currentItem?.quantity ?? 0;
          if (
            !Number.isSafeInteger(kitItem.quantity) ||
            kitItem.quantity < 1 ||
            currentQuantity + kitItem.quantity > catalog.maxStack
          ) {
            throw new CampaignAccessError('O kit inicial excede a quantidade permitida para um item.', 409);
          }
          const container = catalog.category.toLocaleUpperCase().includes('CANTIL') ||
            catalog.properties?.kind === 'CONTAINER';
          if (currentItem) {
            currentItem.quantity += kitItem.quantity;
          } else {
            inventory.push({
              id: randomUUID(),
              name: catalog.name,
              quantity: kitItem.quantity,
              description: catalog.description,
              category: catalog.category,
              weight: catalog.weight,
              weightGrams: catalog.weightGrams,
              liquidDensityGramsPerLiter: catalog.liquidDensityGramsPerLiter,
              state: 'NORMAL',
              catalogItemId: catalog.id,
              ...(container
                ? {
                    liquidCapacity: typeof catalog.properties?.capacity === 'number' ? catalog.properties.capacity : 1,
                    liquidQuantity: typeof catalog.properties?.capacity === 'number' ? catalog.properties.capacity : 1,
                    liquidType: 'Água',
                    contaminated: false,
                  }
                : {}),
            });
          }
          kitStockUsage.set(
            catalog.id,
            (kitStockUsage.get(catalog.id) ?? 0) + kitItem.quantity,
          );
        }
      }
    }
    for (const [itemId, quantity] of kitStockUsage) {
      const catalog = state.campaignItems.find((item) => item.id === itemId);
      if (catalog?.availableQuantity !== undefined && quantity > catalog.availableQuantity) {
        throw new CampaignAccessError('Estoque insuficiente para conceder o kit inicial.', 409);
      }
    }
    const updatedCampaignItems = state.campaignItems.map((item) => {
      const used = kitStockUsage.get(item.id);
      return used !== undefined && item.availableQuantity !== undefined
        ? { ...item, availableQuantity: item.availableQuantity - used }
        : item;
    });
    state.campaignItems = structuredClone(updatedCampaignItems);
    state.inventory = structuredClone(state.combatantInventories[character.id]);
    refreshCarryLoads(state);

    const result: AdventureRepositoryResult = {
      state,
      rules: structuredClone(input.rules),
      creatureContexts: [],
    };
    let creatureLibraryUpdate: MemoryCampaignCreatureRecord[] | undefined;
    let creatureInstanceRequestUpdate: {
      key: string;
      sessionId: string;
      creatureId: string;
      ownerId: string;
      instanceId: string;
    } | undefined;
    if (input.combatant) {
      const library = structuredClone(this.campaignCreatures.get(input.campaignId) ?? []);
      if (library.some((item) => item.requestId === input.combatant?.requestId)) {
        throw new CampaignAccessError('O requestId já criou uma criatura nesta campanha.', 409);
      }
      const created = createMemoryCreatureRecord(
        result,
        input.combatant,
        input.campaignId,
        input.ownerId,
      );
      library.push(created);
      creatureLibraryUpdate = library;
      creatureInstanceRequestUpdate = {
        key: `${input.campaignId}:${input.combatant.requestId}`,
        sessionId: input.sessionId,
        creatureId: created.entry.id,
        ownerId: input.ownerId,
        instanceId: created.instanceId,
      };
    }
    for (const selected of selectedCharacters) {
      this.characterCampaigns.add(selected.id);
    }
    if (input.combatant) {
      this.combatants.set(input.combatant.sheet.id, structuredClone(input.combatant.sheet));
      this.combatantOwners.set(input.combatant.sheet.id, input.ownerId);
      this.combatantRules.set(input.combatant.sheet.id, input.rules.id);
    }
    if (kitStockUsage.size > 0) {
      this.campaignItems.set(input.campaignId, structuredClone(updatedCampaignItems));
    }
    if (creatureLibraryUpdate) {
      this.campaignCreatures.set(input.campaignId, creatureLibraryUpdate);
    }
    if (creatureInstanceRequestUpdate) {
      const { key, ...record } = creatureInstanceRequestUpdate;
      this.creatureInstanceRequests.set(key, record);
    }
    this.characterCampaigns.add(character.id);
    this.adventures.set(input.sessionId, structuredClone(result));
    this.adventureOwners.set(input.sessionId, input.ownerId);
    this.campaignNames.set(input.campaignId, input.campaignName);
    this.campaignParticipants.set(input.campaignId, new Map([[
      input.ownerId,
      {
        id: randomUUID(),
        userId: input.ownerId,
        role: 'LEADER',
        status: 'ACTIVE',
        joinedAt: now,
      },
    ]]));
    return structuredClone(result);
  }

  async appendAdventureTurn(
    input: AppendAdventureTurnInput,
  ): Promise<AdventureRepositoryResult> {
    if (!input.requestId) return this.appendAdventureTurnUnlocked(input);
    const key = `${input.sessionId}:${input.requestId}`;
    const previous = this.actionRequestLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const lock = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => lock);
    this.actionRequestLocks.set(key, tail);
    await previous;
    try {
      return await this.appendAdventureTurnUnlocked(input);
    } finally {
      release();
      if (this.actionRequestLocks.get(key) === tail) this.actionRequestLocks.delete(key);
    }
  }

  private async appendAdventureTurnUnlocked(
    input: AppendAdventureTurnInput,
  ): Promise<AdventureRepositoryResult> {
    const initial = this.adventures.get(input.sessionId);
    if (!initial || !this.hasActiveParticipant(initial.state.campaign.id, input.ownerId)) {
      throw new Error('A aventura não está disponível para continuar.');
    }
    await this.assertCanControlCampaignCharacter(
      input.sessionId,
      input.ownerId,
      input.activeCombatantId,
    );
    if (input.requestId) {
      const existing = await this.getActionRequest(
        input.sessionId,
        initial.state.campaign.id,
        input.requestId,
        input.ownerId,
      );
      if (existing) return {
        state: existing,
        rules: this.adventures.get(input.sessionId)?.rules ?? defaultRules,
        creatureContexts: structuredClone(this.adventures.get(input.sessionId)?.creatureContexts ?? []),
      };
    }
    const requestKey = input.requestId
      ? `${input.sessionId}:${input.requestId}`
      : undefined;
    if (requestKey && this.actionRequests.has(requestKey)) {
      const owner = this.actionRequestOwners.get(requestKey);
      const expectedKind = input.combatEntry ? 'COMBAT_ACTION' : 'NARRATIVE_ACTION';
      if (
        !owner ||
        owner.campaignId !== initial.state.campaign.id ||
        owner.actorUserId !== input.ownerId ||
        owner.kind !== expectedKind
      ) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }
      const existing = this.actionRequests.get(requestKey);
      if (existing) return {
        state: structuredClone(existing),
        rules: this.adventures.get(input.sessionId)?.rules ?? defaultRules,
        creatureContexts: structuredClone(this.adventures.get(input.sessionId)?.creatureContexts ?? []),
      };
    }
    const result = this.adventures.get(input.sessionId);
    if (!result || !this.hasActiveParticipant(result.state.campaign.id, input.ownerId)) {
      throw new Error('A aventura não está disponível para continuar.');
    }
    if (
      result.state.session.status !== 'ACTIVE'
    ) {
      throw new Error('A aventura não está disponível para continuar.');
    }

    const next = structuredClone(result);
    let creatureLibraryUpdate: MemoryCampaignCreatureRecord[] | undefined;
    let creatureInstanceRequestUpdate: {
      key: string;
      sessionId: string;
      creatureId: string;
      ownerId: string;
      instanceId: string;
    } | undefined;
    for (const update of input.combatantUpdates) {
      const combatant = next.state.combatants.find((item) => item.id === update.id);
      if (!combatant) {
        throw new Error('O combatente a ser atualizado não pertence a esta aventura.');
      }
      combatant.currentHp = update.currentHp;
    }
    const updatedCharacter = next.state.combatants.find(
      (combatant) => combatant.id === input.activeCombatantId,
    );
    if (updatedCharacter) {
      next.state.character = structuredClone(updatedCharacter);
    }
    if (input.newCombatant) {
      assertAdventureCreatureInput(input.newCombatant, input.requestId);
      next.state.combatants.push(structuredClone(input.newCombatant.sheet));
      next.state.combatantInventories[input.newCombatant.sheet.id] = [];
      const library = structuredClone(this.campaignCreatures.get(next.state.campaign.id) ?? []);
      if (library.some((item) => item.requestId === input.newCombatant?.requestId)) {
        throw new CampaignAccessError('O requestId já criou uma criatura nesta campanha.', 409);
      }
      const created = createMemoryCreatureRecord(
        next,
        input.newCombatant,
        next.state.campaign.id,
        input.ownerId,
      );
      library.push(created);
      creatureLibraryUpdate = library;
      creatureInstanceRequestUpdate = {
        key: `${next.state.campaign.id}:${input.newCombatant.requestId}`,
        sessionId: input.sessionId,
        creatureId: created.entry.id,
        ownerId: input.ownerId,
        instanceId: created.instanceId,
      };
      next.state.events.push(
        createMemoryEvent({
          type: input.newCombatant.sheet.kind,
          title: input.newCombatant.sheet.name,
          description: input.newCombatant.description,
          data: { combatantId: input.newCombatant.sheet.id },
        }),
      );
    }

    if (input.requestId && input.combatExpectedVersion !== undefined && input.combatEntry) {
      const combat = this.combats.get(input.sessionId);
      if (
        !combat ||
        combat.status !== 'ACTIVE' ||
        combat.version !== input.combatExpectedVersion ||
        combat.reservedRequestId !== input.requestId ||
        combat.reservedByUserId !== input.ownerId ||
        combat.reservedCombatantId !== input.activeCombatantId
      ) {
        throw new CampaignAccessError('O turno mudou enquanto a ação era processada.', 409);
      }
      const updatedCombat = structuredClone(combat);
      for (const update of input.combatantUpdates) {
        const combatant = updatedCombat.combatants.find((item) => item.id === update.id);
        if (combatant) {
          const hp = Math.max(0, Math.min(combatant.maxHp, update.currentHp));
          combatant.currentHp = hp;
          combatant.status = hp <= 0 ? 'DEAD' : 'ACTIVE';
        }
      }
      updatedCombat.history.push(input.combatEntry);
      updatedCombat.version += 1;
      updatedCombat.updatedAt = input.combatEntry.createdAt;
      updatedCombat.reservedByUserId = undefined;
      updatedCombat.reservedCombatantId = undefined;
      updatedCombat.reservedRequestId = undefined;
      updatedCombat.reservedVersion = undefined;
      updatedCombat.reservedAt = undefined;
      next.state.combat = structuredClone(updatedCombat);
    }

    const rules = next.state.survivalRules ?? defaultSurvivalRules;
    if (rules.enabled) {
      const duration = Math.max(
        0,
        Math.min(rules.maxActionMinutes, input.durationMinutes ?? rules.defaultActionMinutes),
      );
      advanceMemorySurvival(next.state, rules, duration);
    }

    const now = new Date().toISOString();
    const campaignItems = this.campaignItems.get(next.state.campaign.id) ?? next.state.campaignItems;
    const inventoryResult = applyAdventureInventoryChanges(
      next.state.combatantInventories[input.activeCombatantId] ?? [],
      input.inventoryChanges,
      campaignItems,
    );
    const updatedCampaignItems = campaignItems.map((item) => {
      const addedQuantity = inventoryResult.additions.get(item.id);
      return addedQuantity !== undefined && item.availableQuantity !== undefined
        ? { ...item, availableQuantity: item.availableQuantity - addedQuantity }
        : item;
    });
    next.state.inventory = structuredClone(inventoryResult.inventory);
    next.state.combatantInventories[input.activeCombatantId] =
      structuredClone(inventoryResult.inventory);
    next.state.campaignItems = structuredClone(updatedCampaignItems);
    refreshCarryLoads(next.state);
    assertCarryLoadAllowed(next.state, input.activeCombatantId);
    next.state.messages.push(
      createMemoryMessage('PLAYER', input.playerAction, [], now, input.activeCombatantId),
      createMemoryMessage('GM', input.narration, input.mechanics, now),
    );
    next.state.events.push(...input.events.map((event) => createMemoryEvent(event, now)));
    next.state.session.summary = input.summary;
    next.state.session.currentScene = input.narration;
    next.state.session.updatedAt = now;

    for (const update of input.combatantUpdates) {
      const combatant = next.state.combatants.find((item) => item.id === update.id);
      if (combatant) this.combatants.set(combatant.id, structuredClone(combatant));
    }
    if (input.newCombatant) {
      this.combatants.set(input.newCombatant.sheet.id, structuredClone(input.newCombatant.sheet));
      this.combatantOwners.set(input.newCombatant.sheet.id, input.ownerId);
      this.combatantRules.set(input.newCombatant.sheet.id, next.rules.id);
    }
    if (input.combatEntry && next.state.combat) {
      this.combats.set(input.sessionId, structuredClone(next.state.combat));
    }
    if (inventoryResult.additions.size > 0) {
      this.campaignItems.set(next.state.campaign.id, structuredClone(updatedCampaignItems));
      for (const adventure of this.adventures.values()) {
        if (adventure.state.campaign.id === next.state.campaign.id) {
          adventure.state.campaignItems = structuredClone(updatedCampaignItems);
        }
      }
    }
    if (creatureLibraryUpdate) {
      this.campaignCreatures.set(next.state.campaign.id, creatureLibraryUpdate);
    }
    if (creatureInstanceRequestUpdate) {
      const { key, ...record } = creatureInstanceRequestUpdate;
      this.creatureInstanceRequests.set(key, record);
    }
    this.adventures.set(input.sessionId, structuredClone(next));
    if (input.requestId) {
      const savedRequestKey = `${input.sessionId}:${input.requestId}`;
      this.actionRequests.set(savedRequestKey, structuredClone(next.state));
      this.actionRequestOwners.set(savedRequestKey, {
        campaignId: next.state.campaign.id,
        actorUserId: input.ownerId,
        kind: input.combatEntry ? 'COMBAT_ACTION' : 'NARRATIVE_ACTION',
      });
    }
    return structuredClone(next);
  }

  async getSurvivalRules(campaignId: string, userId: string): Promise<SurvivalRules> {
    this.requireMemoryLeader(campaignId, userId);
    return structuredClone(this.campaignSurvivalRules.get(campaignId) ?? defaultSurvivalRules);
  }

  async updateSurvivalRules(campaignId: string, userId: string, rules: Partial<SurvivalRules>): Promise<SurvivalRules> {
    this.requireMemoryLeader(campaignId, userId);
    const current = this.campaignSurvivalRules.get(campaignId) ?? defaultSurvivalRules;
    const next = normalizeSurvivalRules({ ...current, ...rules, survivalRulesVersion: current.survivalRulesVersion + 1 });
    this.campaignSurvivalRules.set(campaignId, next);
    for (const result of this.adventures.values()) {
      if (result.state.campaign.id === campaignId) result.state.survivalRules = structuredClone(next);
    }
    return structuredClone(next);
  }

  async advanceClock(
    sessionId: string,
    userId: string,
    combatantId: string,
    durationMinutes: number,
    requestId?: string,
  ): Promise<AdventureState> {
    const result = this.adventures.get(sessionId);
    if (!result) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    if (requestId) {
      validateRequestId(requestId);
      const replay = this.getMemorySurvivalReplay(
        requestId,
        {
          campaignId: result.state.campaign.id,
          sessionId,
          actorUserId: userId,
          combatantId,
          kind: 'CLOCK_ADVANCE',
          durationMinutes,
        },
      );
      if (replay) return replay;
    }
    const rules = result.state.survivalRules ?? defaultSurvivalRules;
    advanceMemorySurvival(
      result.state,
      rules,
      Math.max(0, Math.min(rules.maxActionMinutes, durationMinutes)),
      rules.enabled,
    );
    this.adventures.set(sessionId, structuredClone(result));
    if (requestId) {
      this.saveMemorySurvivalAction(requestId, {
        campaignId: result.state.campaign.id,
        sessionId,
        actorUserId: userId,
        combatantId,
        kind: 'CLOCK_ADVANCE',
        durationMinutes,
      }, result.state);
    }
    return structuredClone(result.state);
  }

  async consumeFood(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity = 1,
    requestId?: string,
  ): Promise<AdventureState> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    if (requestId) {
      validateRequestId(requestId);
      const replay = this.getMemorySurvivalReplay(requestId, {
        campaignId,
        sessionId,
        actorUserId: userId,
        combatantId,
        itemId,
        quantity,
        kind: 'CONSUME_FOOD',
      });
      if (replay) return replay;
    }
    const item = (adventure.state.combatantInventories[combatantId] ?? []).find((entry) => entry.catalogItemId === itemId);
    const catalog = (this.campaignItems.get(campaignId) ?? []).find((entry) => entry.id === itemId);
    const amount = Math.max(1, Math.min(99, Math.trunc(quantity)));
    if (!item || item.quantity < amount || !catalog) throw new CampaignAccessError('Alimento ou quantidade insuficiente.', 409);
    const satiety = typeof catalog.properties?.satiety === 'number' ? catalog.properties.satiety : 20;
    item.quantity -= amount;
    if (item.quantity === 0) {
      adventure.state.combatantInventories[combatantId] =
        (adventure.state.combatantInventories[combatantId] ?? []).filter((entry) => entry.catalogItemId !== itemId);
    }
    const character = adventure.state.combatants.find((entry) => entry.id === combatantId);
    if (character) character.hunger = Math.max(0, Math.min(100, (character.hunger ?? 100) + satiety * amount));
    if (adventure.state.character.id === combatantId) adventure.state.character.hunger = character?.hunger;
    this.adventures.set(sessionId, structuredClone(adventure));
    if (requestId) {
      this.saveMemorySurvivalAction(requestId, {
        campaignId,
        sessionId,
        actorUserId: userId,
        combatantId,
        itemId,
        quantity,
        kind: 'CONSUME_FOOD',
      }, adventure.state);
    }
    return structuredClone(adventure.state);
  }

  async consumeDrink(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity: number,
    requestId?: string,
  ): Promise<AdventureState> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    if (requestId) {
      validateRequestId(requestId);
      const replay = this.getMemorySurvivalReplay(requestId, {
        campaignId,
        sessionId,
        actorUserId: userId,
        combatantId,
        itemId,
        quantity,
        kind: 'CONSUME_DRINK',
      });
      if (replay) return replay;
    }
    const item = (adventure.state.combatantInventories[combatantId] ?? []).find((entry) => entry.catalogItemId === itemId);
    if (!item || (item.liquidQuantity ?? 0) <= 0 || (item.liquidCapacity ?? 0) <= 0) throw new CampaignAccessError('O recipiente está vazio ou não é válido.', 409);
    const drink = Math.max(0.1, Math.min(item.liquidQuantity ?? 0, quantity));
    item.liquidQuantity = (item.liquidQuantity ?? 0) - drink;
    const catalog = (this.campaignItems.get(campaignId) ?? []).find((entry) => entry.id === itemId);
    const hydration = typeof catalog?.properties?.hydration === 'number' ? catalog.properties.hydration : 25;
    const character = adventure.state.combatants.find((entry) => entry.id === combatantId);
    if (character) character.thirst = Math.max(0, Math.min(100, (character.thirst ?? 100) + hydration * (drink / (item.liquidCapacity ?? drink))));
    if (adventure.state.character.id === combatantId) adventure.state.character.thirst = character?.thirst;
    this.adventures.set(sessionId, structuredClone(adventure));
    if (requestId) {
      this.saveMemorySurvivalAction(requestId, {
        campaignId,
        sessionId,
        actorUserId: userId,
        combatantId,
        itemId,
        quantity,
        kind: 'CONSUME_DRINK',
      }, adventure.state);
    }
    return structuredClone(adventure.state);
  }

  async refillContainer(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity: number,
    liquidType: string,
    requestId: string,
    contaminated = false,
  ): Promise<AdventureState> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    validateRequestId(requestId);
    const fingerprint: SurvivalActionFingerprint = {
      campaignId,
      sessionId,
      actorUserId: userId,
      combatantId,
      itemId,
      quantity,
      liquidType,
      contaminated,
      kind: 'REFILL_CONTAINER',
    };
    const replay = this.getMemorySurvivalReplay(requestId, fingerprint);
    if (replay) return replay;
    const item = (adventure.state.combatantInventories[combatantId] ?? []).find((entry) => entry.catalogItemId === itemId);
    if (!item || !item.liquidCapacity) throw new CampaignAccessError('Este item não é um recipiente válido.', 404);
    item.liquidQuantity = Math.min(item.liquidCapacity, Math.max(0, (item.liquidQuantity ?? 0) + quantity));
    item.liquidType = liquidType.trim().slice(0, 40);
    item.contaminated = contaminated;
    this.adventures.set(sessionId, structuredClone(adventure));
    this.saveMemorySurvivalAction(requestId, fingerprint, adventure.state);
    return structuredClone(adventure.state);
  }

  async purchaseItem(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity: number,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    const requestKey = `${sessionId}:${requestId}`;
    const previous = this.actionRequests.get(requestKey);
    if (previous) {
      const original = this.purchaseRequests.get(requestKey);
      if (!original || original.userId !== userId || original.combatantId !== combatantId ||
        original.itemId !== itemId || original.quantity !== quantity) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }
      return structuredClone(previous);
    }
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    const concurrentReplay = this.actionRequests.get(requestKey);
    if (concurrentReplay) {
      const original = this.purchaseRequests.get(requestKey);
      if (!original || original.userId !== userId || original.combatantId !== combatantId ||
        original.itemId !== itemId || original.quantity !== quantity) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }
      return structuredClone(concurrentReplay);
    }
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId ||
      adventure.state.session.status !== 'ACTIVE') {
      throw new CampaignAccessError('A aventura não está ativa para compras.', 409);
    }
    const catalog = (this.campaignItems.get(campaignId) ?? []).find((entry) => entry.id === itemId && entry.isActive);
    if (!catalog) throw new CampaignAccessError('O item não está disponível.', 404);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > catalog.maxStack) {
      throw new CampaignAccessError(`A quantidade deve estar entre 1 e ${catalog.maxStack}.`, 400);
    }
    const amount = quantity;
    if (catalog.availableQuantity !== undefined && amount > catalog.availableQuantity) throw new CampaignAccessError('Estoque insuficiente.', 409);
    if (catalog.basePriceBronze === undefined) throw new CampaignAccessError('O preço deste item ainda não foi configurado em bronzes.', 409);
    const price = parseBronzeAmount(catalog.basePriceBronze);
    const total = parseBronzeAmount(price * BigInt(amount));
    const wallet = adventure.state.wallets[combatantId];
    if (!wallet || BigInt(wallet.balanceBronze) < total) throw new CampaignAccessError('Saldo insuficiente.', 409);
    const nextAdventure = structuredClone(adventure);
    const nextWallet = nextAdventure.state.wallets[combatantId];
    const balanceBefore = BigInt(nextWallet.balanceBronze);
    nextWallet.balanceBronze = (balanceBefore - total).toString();
    nextWallet.movements.unshift({
      id: randomUUID(),
      amountBronze: total.toString(),
      kind: 'SPEND',
      source: 'PURCHASE',
      reason: `Compra: ${catalog.name}`,
      actorUserId: userId,
      requestId,
      balanceBeforeBronze: balanceBefore.toString(),
      balanceAfterBronze: nextWallet.balanceBronze,
      itemId,
      quantity: amount,
      createdAt: new Date().toISOString(),
    });
    const inventory = nextAdventure.state.combatantInventories[combatantId] ?? [];
    const existing = inventory.find((entry) => entry.catalogItemId === itemId);
    if ((existing?.quantity ?? 0) + amount > catalog.maxStack) {
      throw new CampaignAccessError(`O limite por pilha é ${catalog.maxStack}.`, 409);
    }
    if (existing) existing.quantity += amount;
    else inventory.push({
      id: randomUUID(),
      name: catalog.name,
      description: catalog.description,
      category: catalog.category,
      weight: catalog.weight,
      weightGrams: catalog.weightGrams,
      liquidDensityGramsPerLiter: catalog.liquidDensityGramsPerLiter,
      quantity: amount,
      state: 'NORMAL',
      catalogItemId: itemId,
    });
    refreshCarryLoads(nextAdventure.state);
    assertCarryLoadAllowed(nextAdventure.state, combatantId);
    if (catalog.availableQuantity !== undefined) {
      catalog.availableQuantity -= amount;
      nextAdventure.state.campaignItems = structuredClone(this.campaignItems.get(campaignId) ?? []);
    }
    this.adventures.set(sessionId, nextAdventure);
    this.actionRequests.set(requestKey, structuredClone(nextAdventure.state));
    this.purchaseRequests.set(requestKey, { userId, combatantId, itemId, quantity });
    return structuredClone(nextAdventure.state);
  }

  async getEconomySettings(campaignId: string, userId: string): Promise<{ settings: GlobalEconomySettings; rules: CampaignEconomyRules }> {
    this.requireMemoryMember(campaignId, userId);
    return {
      settings: structuredClone(this.economySettings),
      rules: structuredClone(this.campaignEconomyRules.get(campaignId) ?? {}),
    };
  }

  async getGlobalEconomySettings(userId: string): Promise<GlobalEconomySettings> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    return structuredClone(this.economySettings);
  }

  async updateEconomySettings(userId: string, settings: unknown): Promise<GlobalEconomySettings> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const normalized = normalizeGlobalEconomySettings(isRecord(settings)
      ? { ...settings, version: this.economySettings.version + 1 }
      : settings);
    this.economySettings = normalized;
    for (const adventure of this.adventures.values()) {
      adventure.state.economySettings = structuredClone(normalized);
      refreshCarryLoads(adventure.state);
    }
    return structuredClone(normalized);
  }

  async updateCampaignEconomyRules(campaignId: string, userId: string, rules: CampaignEconomyRules): Promise<CampaignEconomyRules> {
    this.requireMemoryLeader(campaignId, userId);
    const normalized = normalizeCampaignEconomyRules(rules);
    this.campaignEconomyRules.set(campaignId, normalized);
    for (const adventure of this.adventures.values()) {
      if (adventure.state.campaign.id === campaignId) {
        adventure.state.economyRules = structuredClone(normalized);
        refreshCarryLoads(adventure.state);
      }
    }
    return structuredClone(normalized);
  }

  async listCopyableGlobalCatalog(campaignId: string, userId: string, category?: string): Promise<GlobalCatalogEntryView[]> {
    this.requireMemoryMember(campaignId, userId);
    const entries = [...this.globalCatalog.values()].flat().filter((entry) =>
      entry.isActive &&
      entry.category !== 'EXP e progressão' &&
      (!category || entry.category === category),
    );
    return structuredClone(entries);
  }

  async copyGlobalCatalogEntry(campaignId: string, userId: string, entryId: string): Promise<CampaignItem> {
    this.requireMemoryLeader(campaignId, userId);
    const entry = [...this.globalCatalog.values()].flat().find((candidate) => candidate.id === entryId && candidate.isActive);
    if (!entry) throw new CampaignAccessError('O conteúdo global não está disponível.', 404);
    if (entry.category === 'EXP e progressão') {
      throw new CampaignAccessError('As regras de progressão são aplicadas automaticamente à campanha.', 409);
    }
    const items = this.campaignItems.get(campaignId) ?? [];
    if (items.some((item) => item.name === entry.name)) throw new CampaignAccessError('Já existe um item com este nome na campanha.', 409);
    const copyId = randomUUID();
    const item: CampaignItem = {
      id: randomUUID(),
      name: entry.name,
      description: entry.description,
      category: entry.category,
      weightGrams: entry.weightGrams ?? undefined,
      basePriceBronze: entry.basePriceBronze ?? undefined,
      sellPercent: entry.sellPercent ?? undefined,
      maxStack: entry.maxStack ?? 99,
      itemType: entry.itemType ?? 'GENERAL',
      liquidDensityGramsPerLiter: entry.liquidDensityGramsPerLiter ?? undefined,
      globalEntryId: entry.id,
      globalSourceVersion: entry.version,
      catalogCopyId: copyId,
      mechanics: structuredClone(entry.mechanics),
      properties: structuredClone(entry.payload),
      isActive: true,
    };
    this.campaignItems.set(campaignId, [...items, item]);
    for (const adventure of this.adventures.values()) {
      if (adventure.state.campaign.id === campaignId) {
        adventure.state.campaignItems = structuredClone(this.campaignItems.get(campaignId) ?? []);
      }
    }
    return structuredClone(item);
  }

  async isGlobalAdministrator(userId: string): Promise<boolean> {
    return this.globalAdministrators.has(userId);
  }

  async listGlobalCatalog(userId: string, category?: string): Promise<GlobalCatalogEntryView[]> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const entries = [...this.globalCatalog.values()].flat();
    return structuredClone(category ? entries.filter((entry) => entry.category === category) : entries);
  }

  async upsertGlobalCatalogEntry(
    userId: string,
    entry: GlobalCatalogEntryInput,
  ): Promise<GlobalCatalogEntryView> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const mechanics = validateGlobalCatalogEntry(entry);
    const existing = entry.id
      ? [...this.globalCatalog.values()].flat().find((item) => item.id === entry.id)
      : undefined;
    if (entry.id && !existing) throw new CampaignAccessError('O conteúdo não foi encontrado.', 404);
    const slug = entry.slug.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
    if (!slug || entry.name.trim().length < 2) throw new CampaignAccessError('Informe categoria, nome e identificador válidos.', 400);
    const saved: GlobalCatalogEntryView = {
      id: existing?.id ?? randomUUID(),
      category: entry.category,
      slug,
      name: entry.name.trim().slice(0, 80),
      description: entry.description.trim().slice(0, 5000),
      payload: structuredClone(entry.payload),
      version: (existing?.version ?? 0) + 1,
      isActive: entry.isActive,
      weightGrams: entry.weightGrams,
      basePriceBronze: entry.basePriceBronze,
      sellPercent: entry.sellPercent,
      maxStack: entry.maxStack,
      itemType: entry.itemType,
      liquidDensityGramsPerLiter: entry.liquidDensityGramsPerLiter,
      mechanics: entry.mechanics === undefined
        ? structuredClone(existing?.mechanics ?? pendingItemMechanics)
        : mechanics,
    };
    for (const [category, entries] of this.globalCatalog) {
      this.globalCatalog.set(category, entries.filter((item) => item.id !== saved.id));
    }
    this.globalCatalog.set(entry.category, [
      ...(this.globalCatalog.get(entry.category) ?? []),
      saved,
    ]);
    return structuredClone(saved);
  }

  async removeGlobalCatalogEntry(userId: string, entryId: string): Promise<void> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    if (![...this.globalCatalog.values()].flat().some((entry) => entry.id === entryId)) {
      throw new CampaignAccessError('O conteúdo não foi encontrado.', 404);
    }
    for (const [category, entries] of this.globalCatalog) {
      this.globalCatalog.set(category, entries.map((entry) =>
        entry.id === entryId ? { ...entry, isActive: false } : entry,
      ));
    }
  }

  async deleteProgressionCatalogEntry(userId: string, entryId: string): Promise<void> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    for (const [category, entries] of this.globalCatalog) {
      if (category !== 'EXP e progressão') continue;
      if (!entries.some((entry) => entry.id === entryId)) continue;
      this.globalCatalog.set(category, entries.filter((entry) => entry.id !== entryId));
      return;
    }
    throw new CampaignAccessError('O registro de progressão não foi encontrado.', 404);
  }

  async getProgressionRules(campaignId: string, userId: string): Promise<ProgressionRules> {
    await this.requireMemoryMember(campaignId, userId);
    const stored = this.campaignProgressionRules.get(campaignId);
    if (stored) return structuredClone(stored);
    const resolved = resolveMemoryCampaignProgression(
      undefined,
      readMemoryGlobalProgressionRules(this.globalCatalog),
    );
    this.campaignProgressionRules.set(campaignId, structuredClone(resolved));
    return structuredClone(resolved);
  }

  async updateProgressionRules(campaignId: string, userId: string, rules: Partial<ProgressionRules>): Promise<ProgressionRules> {
    this.requireMemoryLeader(campaignId, userId);
    const next = normalizeProgressionRulesForUpdate({ ...this.campaignProgressionRules.get(campaignId), ...rules });
    this.campaignProgressionRules.set(campaignId, next);
    for (const result of this.adventures.values()) {
      if (result.state.campaign.id === campaignId) result.state.progressionRules = structuredClone(next);
    }
    return structuredClone(next);
  }

  async awardManualExperience(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    amount: number,
    reason: string,
    operationId: string,
    requestId: string,
  ): Promise<AdventureState> {
    reason = reason.trim();
    operationId = operationId.trim();
    requestId = requestId.trim();
    this.requireMemoryLeader(campaignId, userId);
    validateExperienceAward(amount, reason, operationId, requestId);
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    const requestKey = experienceRequestKey(campaignId, requestId);
    const originKey = experienceOriginKey(campaignId, combatantId, 'MANUAL', operationId);
    const requestAward = this.experienceAwards.get(requestKey);
    if (requestAward) {
      if (!matchesManualAward(requestAward, combatantId, amount, reason, operationId)) {
        throw new CampaignAccessError('O requestId já foi usado por outra concessão de EXP.', 409);
      }
      return structuredClone(adventure.state);
    }
    const originAward = this.experienceAwards.get(originKey);
    if (originAward) {
      if (!matchesManualAward(originAward, combatantId, amount, reason, operationId)) {
        throw new CampaignAccessError('A operação manual já foi registrada com outros dados.', 409);
      }
      return structuredClone(adventure.state);
    }
    const rules = adventure.state.progressionRules ?? defaultProgressionRules;
    if (!rules.enabled) throw new CampaignAccessError('A progressão está desativada nesta campanha.', 409);
    const character = adventure.state.combatants.find((item) => item.id === combatantId);
    if (!character || character.kind !== 'PLAYER') throw new CampaignAccessError('O personagem não foi encontrado nesta campanha.', 404);
    const updatedCharacter = progressCharacter(character, amount, rules);
    const award: ExperienceAwardRecord = {
      campaignId,
      combatantId,
      amount,
      source: 'MANUAL',
      sourceId: operationId,
      reason,
      requestId,
      actorUserId: userId,
    };
    const updatedAdventure = structuredClone(adventure);
    updatedAdventure.state.combatants = updatedAdventure.state.combatants.map((item) =>
      item.id === combatantId ? updatedCharacter : item);
    if (updatedAdventure.state.character.id === combatantId) {
      updatedAdventure.state.character = structuredClone(updatedCharacter);
    }
    this.experienceAwards.set(requestKey, award);
    this.experienceAwards.set(originKey, award);
    this.adventures.set(sessionId, updatedAdventure);
    return structuredClone(updatedAdventure.state);
  }

  async improveCharacterAttribute(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    attributeCode: string,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    const initial = this.adventures.get(sessionId);
    if (!initial || initial.state.campaign.id !== campaignId) {
      throw new CampaignAccessError('A aventura não foi encontrada nesta campanha.', 404);
    }
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);

    const requestKey = actionRequestKey(campaignId, requestId);
    const progressionLockKey = `progression:${campaignId}:${combatantId}`;
    const previous = this.actionRequestLocks.get(progressionLockKey) ?? Promise.resolve();
    let release!: () => void;
    const lock = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => lock);
    this.actionRequestLocks.set(progressionLockKey, tail);
    await previous;
    try {
      const saved = this.attributeImprovementRequests.get(requestKey);
      if (saved) {
        if (
          saved.sessionId !== sessionId ||
          saved.actorUserId !== userId ||
          saved.combatantId !== combatantId ||
          saved.attributeCode !== attributeCode
        ) {
          throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
        }
        return structuredClone(saved.state);
      }
      if (
        this.experienceAwards.has(experienceRequestKey(campaignId, requestId)) ||
        this.survivalActionRequests.has(requestKey) ||
        this.actionRequests.has(`${sessionId}:${requestId}`)
      ) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }

      const current = this.adventures.get(sessionId);
      if (!current || current.state.campaign.id !== campaignId) {
        throw new CampaignAccessError('A aventura não foi encontrada nesta campanha.', 404);
      }
      const character = current.state.combatants.find((item) => item.id === combatantId);
      if (!character) throw new CampaignAccessError('O personagem não foi encontrado nesta aventura.', 404);
      const updatedCharacter = improveCharacterAttribute(
        current.rules,
        current.state.progressionRules ?? defaultProgressionRules,
        character,
        attributeCode,
      );
      const updated = structuredClone(current);
      updated.state.combatants = updated.state.combatants.map((item) =>
        item.id === combatantId ? structuredClone(updatedCharacter) : item);
      if (updated.state.character.id === combatantId) {
        updated.state.character = structuredClone(updatedCharacter);
      }
      this.combatants.set(combatantId, structuredClone(updatedCharacter));
      this.adventures.set(sessionId, structuredClone(updated));
      this.attributeImprovementRequests.set(requestKey, {
        sessionId,
        actorUserId: userId,
        combatantId,
        attributeCode,
        state: structuredClone(updated.state),
      });
      this.actionRequests.set(`${sessionId}:${requestId}`, structuredClone(updated.state));
      this.actionRequestOwners.set(`${sessionId}:${requestId}`, {
        campaignId,
        actorUserId: userId,
        kind: 'ATTRIBUTE_IMPROVEMENT',
      });
      return structuredClone(updated.state);
    } finally {
      release();
      if (this.actionRequestLocks.get(progressionLockKey) === tail) this.actionRequestLocks.delete(progressionLockKey);
    }
  }

  async improveCharacterSkill(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    skillCode: string,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    const initial = this.adventures.get(sessionId);
    if (!initial || initial.state.campaign.id !== campaignId) {
      throw new CampaignAccessError('A aventura não foi encontrada nesta campanha.', 404);
    }
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    const requestKey = actionRequestKey(campaignId, requestId);
    const progressionLockKey = `progression:${campaignId}:${combatantId}`;
    const previous = this.actionRequestLocks.get(progressionLockKey) ?? Promise.resolve();
    let release!: () => void;
    const lock = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => lock);
    this.actionRequestLocks.set(progressionLockKey, tail);
    await previous;
    try {
      const saved = this.skillImprovementRequests.get(requestKey);
      if (saved) {
        if (saved.sessionId !== sessionId || saved.actorUserId !== userId ||
          saved.combatantId !== combatantId || saved.attributeCode !== skillCode) {
          throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
        }
        return structuredClone(saved.state);
      }
      const current = this.adventures.get(sessionId);
      if (!current || current.state.campaign.id !== campaignId) {
        throw new CampaignAccessError('A aventura não foi encontrada nesta campanha.', 404);
      }
      const character = current.state.combatants.find((item) => item.id === combatantId);
      if (!character) throw new CampaignAccessError('O personagem não foi encontrado nesta aventura.', 404);
      const updatedCharacter = improveCharacterSkill(
        current.rules,
        current.state.progressionRules ?? defaultProgressionRules,
        character,
        skillCode,
      );
      const updated = structuredClone(current);
      updated.state.combatants = updated.state.combatants.map((item) =>
        item.id === combatantId ? structuredClone(updatedCharacter) : item);
      if (updated.state.character.id === combatantId) {
        updated.state.character = structuredClone(updatedCharacter);
      }
      this.combatants.set(combatantId, structuredClone(updatedCharacter));
      this.adventures.set(sessionId, structuredClone(updated));
      this.skillImprovementRequests.set(requestKey, {
        sessionId,
        actorUserId: userId,
        combatantId,
        attributeCode: skillCode,
        state: structuredClone(updated.state),
      });
      return structuredClone(updated.state);
    } finally {
      release();
      if (this.actionRequestLocks.get(progressionLockKey) === tail) this.actionRequestLocks.delete(progressionLockKey);
    }
  }

  async finishCombat(
    sessionId: string,
    ownerId: string,
    expectedVersion: number,
    endedAt: string,
  ): Promise<CombatState> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    this.requireMemoryLeader(adventure.state.campaign.id, ownerId);
    const existing = this.combats.get(sessionId);
    if (!existing) throw new CampaignAccessError('Não existe combate nesta aventura.', 404);
    if (existing.status === 'ENDED') return structuredClone(existing);
    if (existing.status !== 'ACTIVE' || existing.version !== expectedVersion) {
      throw new CampaignAccessError('O combate mudou durante a operação.', 409);
    }

    const next: CombatState = {
      ...structuredClone(existing),
      status: 'ENDED',
      activeCombatantId: undefined,
      updatedAt: endedAt,
      endedAt,
      version: existing.version + 1,
    };
    const rules = this.campaignProgressionRules.get(adventure.state.campaign.id) ?? defaultProgressionRules;
    const participantIds = eligibleCombatantIds(existing);
    const participants = adventure.state.combatants
      .filter((character) => participantIds.includes(character.id))
      .sort((left, right) => left.id.localeCompare(right.id));
    const amounts = configuredCombatAwards(participants.map((character) => character.id), rules);
    const updates: Array<{ character: CombatantSheet; award: ExperienceAwardRecord }> = [];
    for (const participant of participants) {
      const amount = amounts.get(participant.id) ?? 0;
      if (amount === 0) continue;
      const requestId = combatExperienceRequestId(existing.id, participant.id);
      const award: ExperienceAwardRecord = {
        campaignId: existing.campaignId,
        combatantId: participant.id,
        amount,
        source: 'COMBAT',
        sourceId: existing.id,
        reason: 'Recompensa automática por combate encerrado.',
        requestId,
        actorUserId: ownerId,
      };
      const existingOrigin = this.experienceAwards.get(
        experienceOriginKey(existing.campaignId, participant.id, 'COMBAT', existing.id),
      );
      if (existingOrigin) {
        if (existingOrigin.amount !== amount || existingOrigin.requestId !== requestId) {
          throw new CampaignAccessError('A recompensa deste combate já existe com outros dados.', 409);
        }
        continue;
      }
      const existingRequest = this.experienceAwards.get(experienceRequestKey(existing.campaignId, requestId));
      if (existingRequest) {
        throw new CampaignAccessError('O identificador automático da recompensa já foi usado.', 409);
      }
      updates.push({ character: progressCharacter(participant, amount, rules), award });
    }

    const updatedAdventure = structuredClone(adventure);
    for (const { character, award } of updates) {
      updatedAdventure.state.combatants = updatedAdventure.state.combatants.map((item) =>
        item.id === character.id ? character : item);
      if (updatedAdventure.state.character.id === character.id) {
        updatedAdventure.state.character = structuredClone(character);
      }
      this.experienceAwards.set(
        experienceRequestKey(award.campaignId, award.requestId),
        award,
      );
      this.experienceAwards.set(
        experienceOriginKey(award.campaignId, award.combatantId, award.source, award.sourceId),
        award,
      );
    }
    updatedAdventure.state.combat = structuredClone(next);
    this.combats.set(sessionId, structuredClone(next));
    this.adventures.set(sessionId, updatedAdventure);
    return structuredClone(next);
  }

  async endAdventure(sessionId: string, ownerId: string): Promise<void> {
    const result = this.adventures.get(sessionId);
    const membership = result
      ? this.campaignParticipants.get(result.state.campaign.id)?.get(ownerId)
      : undefined;
    if (!result || !membership || membership.status !== 'ACTIVE') {
      throw new CampaignAccessError('A aventura solicitada não foi encontrada.', 404);
    }
    if (membership.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode encerrar a aventura.', 403);
    }
    result.state.session.status = 'ENDED';
    result.state.session.updatedAt = new Date().toISOString();
    await this.deleteCampaign(result.state.campaign.id, ownerId);
  }

  async getActionRequest(
    adventureId: string,
    campaignId: string,
    requestId: string,
    actorUserId: string,
  ): Promise<AdventureState | undefined> {
    const adventure = this.adventures.get(adventureId);
    const actualCampaignId = campaignId || adventure?.state.campaign.id;
    if (!actualCampaignId) return undefined;
    const operation = this.survivalActionRequests.get(actionRequestKey(actualCampaignId, requestId));
    if (operation) {
      throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
    }
    const requestKey = `${adventureId}:${requestId}`;
    const state = this.actionRequests.get(requestKey);
    if (!state) return undefined;
    const owner = this.actionRequestOwners.get(requestKey);
    if (
      !owner ||
      owner.campaignId !== actualCampaignId ||
      owner.actorUserId !== actorUserId ||
      (owner.kind !== 'COMBAT_ACTION' && owner.kind !== 'NARRATIVE_ACTION')
    ) {
      throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
    }
    return structuredClone(state);
  }

  async getCombat(sessionId: string, ownerId: string): Promise<CombatState | undefined> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure) return undefined;
    const participant = this.campaignParticipants
      .get(adventure.state.campaign.id)?.get(ownerId);
    if (!participant || participant.status !== 'ACTIVE') return undefined;
    return this.combats.get(sessionId) ? structuredClone(this.combats.get(sessionId)) : undefined;
  }

  async saveCombat(combat: CombatState, ownerId: string, expectedVersion?: number): Promise<CombatState> {
    const adventure = this.adventures.get(combat.adventureId);
    if (!adventure) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    const participant = this.campaignParticipants
      .get(adventure.state.campaign.id)?.get(ownerId);
    if (!participant || participant.status !== 'ACTIVE') {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    const existing = this.combats.get(combat.adventureId);
    if (expectedVersion !== undefined && existing && existing.version !== expectedVersion) {
      throw new CampaignAccessError('O combate mudou durante a operação.', 409);
    }
    if (existing?.status === 'ACTIVE' && existing.id !== combat.id) {
      throw new CampaignAccessError('Já existe um combate ativo nesta aventura.', 409);
    }
    if (existing?.status === 'ENDED' && existing.id === combat.id && combat.status === 'ACTIVE') {
      throw new CampaignAccessError('Não é possível reativar um combate encerrado.', 409);
    }
    this.combats.set(combat.adventureId, structuredClone(combat));
    adventure.state.combat = structuredClone(combat);
    this.adventures.set(combat.adventureId, structuredClone(adventure));
    return structuredClone(combat);
  }

  async deleteCombat(sessionId: string, ownerId: string): Promise<void> {
    void sessionId;
    void ownerId;
  }

  async listCampaignItems(campaignId: string, userId: string): Promise<CampaignItem[]> {
    if (!this.hasActiveParticipant(campaignId, userId)) {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    return structuredClone(this.campaignItems.get(campaignId) ?? []);
  }

  async upsertCampaignItem(
    campaignId: string,
    userId: string,
    item: CampaignItemInput,
  ): Promise<CampaignItem> {
    this.requireMemoryLeader(campaignId, userId);
    validateCampaignCatalogItem(item);
    const items = this.campaignItems.get(campaignId) ?? [];
    const existing = item.id ? items.find((entry) => entry.id === item.id) : undefined;
    if (item.id && !existing) {
      throw new CampaignAccessError('O item não pertence a esta campanha.', 404);
    }
    const mechanics = item.mechanics === undefined
      ? structuredClone(existing?.mechanics ?? pendingItemMechanics)
      : parseItemMechanics(item.mechanics);
    const saved: CampaignItem = {
      id: item.id ?? randomUUID(),
      name: item.name.trim().slice(0, 80),
      description: item.description.trim().slice(0, 5000),
      category: item.category.trim().slice(0, 80),
      weight: item.weight,
      weightGrams: item.weightGrams,
      basePriceBronze: item.basePriceBronze,
      sellPercent: item.sellPercent,
      maxStack: item.maxStack,
      itemType: item.itemType,
      liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter,
      globalEntryId: item.globalEntryId,
      globalSourceVersion: item.globalSourceVersion,
      catalogCopyId: item.catalogCopyId,
      mechanics,
      availableQuantity: item.availableQuantity,
      properties: item.properties === undefined ? existing?.properties : item.properties,
      isActive: item.isActive,
    };
    const oversizedStack = existing && [...this.adventures.values()].some(({ state }) =>
      state.campaign.id === campaignId &&
      Object.values(state.combatantInventories).some((inventory) =>
        inventory.some((inventoryItem) =>
          inventoryItem.catalogItemId === existing.id && inventoryItem.quantity > saved.maxStack,
        ),
      ),
    );
    if (oversizedStack) {
      throw new CampaignAccessError('O novo limite de pilha é menor que uma quantidade já carregada.', 409);
    }
    this.campaignItems.set(
      campaignId,
      item.id
        ? items.map((entry) => entry.id === item.id ? saved : entry)
        : [...items, saved],
    );
    for (const adventure of this.adventures.values()) {
      if (adventure.state.campaign.id === campaignId) {
        for (const inventory of Object.values(adventure.state.combatantInventories)) {
          for (const inventoryItem of inventory) {
            if (inventoryItem.catalogItemId === saved.id) {
              inventoryItem.weightGrams = saved.weightGrams;
              inventoryItem.liquidDensityGramsPerLiter = saved.liquidDensityGramsPerLiter;
            }
          }
        }
        adventure.state.campaignItems = structuredClone(this.campaignItems.get(campaignId) ?? []);
        refreshCarryLoads(adventure.state);
        this.adventures.set(adventure.state.session.id, structuredClone(adventure));
      }
    }
    return structuredClone(saved);
  }

  async removeCampaignItem(campaignId: string, userId: string, itemId: string): Promise<void> {
    this.requireMemoryLeader(campaignId, userId);
    if ([...this.adventures.values()].some(({ state }) =>
      state.campaign.id === campaignId &&
      (
        Object.values(state.combatantInventories).some((inventory) =>
          inventory.some((item) => item.catalogItemId === itemId),
        ) ||
        Object.values(state.wallets).some((wallet) =>
          wallet.movements.some((movement) => movement.itemId === itemId),
        )
      ),
    )) {
      throw new CampaignAccessError('O item não pode ser removido enquanto estiver em uma mochila.', 409);
    }
    this.campaignItems.set(
      campaignId,
      (this.campaignItems.get(campaignId) ?? []).filter((item) => item.id !== itemId),
    );
    for (const adventure of this.adventures.values()) {
      if (adventure.state.campaign.id === campaignId) {
        adventure.state.campaignItems = structuredClone(this.campaignItems.get(campaignId) ?? []);
      }
    }
  }

  async updateCharacterInventory(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity: number,
    state: string,
    reason: string,
  ): Promise<AdventureState> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) {
      throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    }
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new CampaignAccessError('A quantidade deve ser um inteiro não negativo.', 400);
    }
    const item = (this.campaignItems.get(campaignId) ?? []).find((entry) => entry.id === itemId && entry.isActive);
    if (!item) throw new CampaignAccessError('O item não está disponível nesta campanha.', 404);
    if (quantity > item.maxStack) throw new CampaignAccessError(`O limite por pilha é ${item.maxStack}.`, 409);
    const currentQuantity = adventure.state.combatantInventories[combatantId]
      ?.find((entry) => entry.catalogItemId === itemId)?.quantity ?? 0;
    if (quantity > currentQuantity) {
      throw new CampaignAccessError('Aumentar a quantidade exige uma aquisição válida pelo estoque disponível.', 409);
    }
    const nextAdventure = structuredClone(adventure);
    const inventory = nextAdventure.state.combatantInventories[combatantId] ?? [];
    const existing = inventory.find((entry) => entry.catalogItemId === itemId);
    if (quantity === 0) {
      nextAdventure.state.combatantInventories[combatantId] =
        inventory.filter((entry) => entry.catalogItemId !== itemId);
    } else if (existing) {
      existing.quantity = quantity;
      existing.state = state;
    } else {
      inventory.push({
        id: randomUUID(),
        name: item.name,
        quantity,
        description: item.description,
        category: item.category,
        weight: item.weight,
        weightGrams: item.weightGrams,
        liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter,
        state,
        catalogItemId: itemId,
      });
    }
    if (nextAdventure.state.character.id === combatantId) {
      nextAdventure.state.inventory = structuredClone(
        nextAdventure.state.combatantInventories[combatantId] ?? [],
      );
    }
    refreshCarryLoads(nextAdventure.state);
    assertCarryLoadAllowed(nextAdventure.state, combatantId);
    if (reason.trim()) {
      nextAdventure.state.events.push({
        id: randomUUID(),
        type: 'ITEM_MOVEMENT',
        title: quantity === 0 ? 'Item removido' : 'Inventário atualizado',
        description: reason.trim().slice(0, 500),
        data: { combatantId, itemId, quantity },
        createdAt: new Date().toISOString(),
      });
    }
    this.adventures.set(sessionId, nextAdventure);
    return structuredClone(nextAdventure.state);
  }

  async updateCharacterWallet(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    amountBronze: string,
    kind: 'RECEIVE' | 'SPEND',
    reason: string,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    if (this.actionRequests.has(`${sessionId}:${requestId}`)) {
      throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
    }
    const amount = parseBronzeAmount(amountBronze);
    if (amount <= 0n || reason.trim().length < 2 || reason.trim().length > 500) {
      throw new CampaignAccessError('Informe um valor positivo e um motivo válido.', 400);
    }
    this.requireMemoryLeader(campaignId, userId);
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) {
      throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    }
    const existing = Object.values(adventure.state.wallets)
      .flatMap((wallet) => wallet.movements.map((movement) => ({ wallet, movement })))
      .find(({ movement }) => movement.requestId === requestId);
    if (existing) {
      const movement = existing.movement;
      if (existing.wallet.combatantId !== combatantId || movement.actorUserId !== userId ||
        movement.itemId !== undefined || movement.amountBronze !== amount.toString() ||
        movement.kind !== kind || movement.reason !== reason.trim()) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }
      return structuredClone(adventure.state);
    }
    const wallet = adventure.state.wallets[combatantId];
    if (!wallet) throw new CampaignAccessError('A carteira da ficha não foi encontrada.', 404);
    const before = BigInt(wallet.balanceBronze);
    if (kind === 'SPEND' && before < amount) {
      throw new CampaignAccessError('Saldo insuficiente.', 409);
    }
    const nextAdventure = structuredClone(adventure);
    const nextWallet = nextAdventure.state.wallets[combatantId];
    const after = kind === 'RECEIVE' ? before + amount : before - amount;
    nextWallet.balanceBronze = after.toString();
    nextWallet.movements.unshift({
      id: randomUUID(),
      amountBronze: amount.toString(),
      kind,
      source: 'MANUAL',
      reason: reason.trim(),
      actorUserId: userId,
      requestId,
      balanceBeforeBronze: before.toString(),
      balanceAfterBronze: after.toString(),
      createdAt: new Date().toISOString(),
    });
    refreshCarryLoads(nextAdventure.state);
    assertCarryLoadAllowed(nextAdventure.state, combatantId);
    this.adventures.set(sessionId, nextAdventure);
    return structuredClone(nextAdventure.state);
  }

  async reserveCombatTurn(
    sessionId: string,
    ownerId: string,
    combatantId: string,
    requestId: string,
  ): Promise<CombatState> {
    const combat = this.combats.get(sessionId);
    if (!combat || combat.status !== 'ACTIVE') {
      throw new CampaignAccessError('Não existe um combate ativo.', 409);
    }
    if (combat.reservedRequestId) {
      throw new CampaignAccessError('Este turno já está reservado por outra ação.', 409);
    }
    const updated = structuredClone(combat);
    updated.reservedByUserId = ownerId;
    updated.reservedCombatantId = combatantId;
    updated.reservedRequestId = requestId;
    updated.reservedVersion = updated.version;
    updated.reservedAt = new Date().toISOString();
    this.combats.set(sessionId, updated);
    return structuredClone(updated);
  }

  async releaseCombatTurn(sessionId: string, ownerId: string, requestId: string): Promise<void> {
    void ownerId;
    const combat = this.combats.get(sessionId);
    if (!combat || combat.reservedRequestId !== requestId) return;
    const updated = structuredClone(combat);
    updated.reservedByUserId = undefined;
    updated.reservedCombatantId = undefined;
    updated.reservedRequestId = undefined;
    updated.reservedVersion = undefined;
    updated.reservedAt = undefined;
    this.combats.set(sessionId, updated);
  }

  async consumeAiQuota(ownerId: string, dailyLimit: number): Promise<boolean> {
    const usageDate = new Date().toISOString().slice(0, 10);
    const key = `${ownerId}:${usageDate}`;
    const used = this.aiUsage.get(key) ?? 0;
    if (used >= dailyLimit) {
      return false;
    }
    this.aiUsage.set(key, used + 1);
    return true;
  }

  async getCampaignParticipant(
    campaignId: string,
    userId: string,
  ): Promise<CampaignParticipantView | undefined> {
    const participant = this.campaignParticipants.get(campaignId)?.get(userId);
    return participant ? structuredClone(participant) : undefined;
  }

  async listCampaignParticipants(campaignId: string): Promise<CampaignParticipantView[]> {
    return [...(this.campaignParticipants.get(campaignId)?.values() ?? [])]
      .filter((participant) => participant.status === 'ACTIVE')
      .sort((left, right) => left.role === right.role
        ? left.joinedAt.localeCompare(right.joinedAt)
        : left.role === 'LEADER' ? -1 : 1)
      .map((participant) => structuredClone(participant));
  }

  async createCampaignInvite(
    campaignId: string,
    createdByUserId: string,
    tokenHash: string,
    expiresAt: Date,
    now: Date,
  ): Promise<CampaignInviteView> {
    this.requireMemoryLeader(campaignId, createdByUserId);
    const invite: CampaignInviteView = {
      id: randomUUID(),
      campaignId,
      status: 'PENDING',
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
    this.campaignInvites.set(invite.id, { view: invite, tokenHash });
    return structuredClone(invite);
  }

  async listCampaignInvites(campaignId: string, now: Date): Promise<CampaignInviteView[]> {
    for (const invite of this.campaignInvites.values()) {
      if (
        invite.view.campaignId === campaignId &&
        invite.view.status === 'PENDING' &&
        Date.parse(invite.view.expiresAt) <= now.getTime()
      ) {
        invite.view.status = 'EXPIRED';
      }
    }
    return [...this.campaignInvites.values()]
      .filter((invite) => invite.view.campaignId === campaignId)
      .map((invite) => structuredClone(invite.view))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async cancelCampaignInvite(
    campaignId: string,
    inviteId: string,
    actorUserId: string,
    now: Date,
  ): Promise<CampaignInviteState | undefined> {
    this.requireMemoryLeader(campaignId, actorUserId);
    const invite = this.campaignInvites.get(inviteId);
    if (!invite || invite.view.campaignId !== campaignId) {
      return undefined;
    }
    if (invite.view.status === 'PENDING') {
      invite.view.status = Date.parse(invite.view.expiresAt) <= now.getTime()
        ? 'EXPIRED'
        : 'CANCELLED';
      if (invite.view.status === 'CANCELLED') {
        invite.view.cancelledAt = now.toISOString();
      }
    }
    return invite.view.status;
  }

  async acceptCampaignInvite(
    tokenHash: string,
    userId: string,
    now: Date,
  ): Promise<AcceptInviteResult> {
    const invite = [...this.campaignInvites.values()].find((item) => item.tokenHash === tokenHash);
    if (!invite) {
      return { status: 'NOT_FOUND' };
    }

    const campaignId = invite.view.campaignId;
    const campaignName = this.campaignNames.get(campaignId);
    if (!campaignName) {
      return { status: 'NOT_FOUND' };
    }
    if (invite.view.status === 'PENDING' && Date.parse(invite.view.expiresAt) <= now.getTime()) {
      invite.view.status = 'EXPIRED';
    }
    if (invite.view.status !== 'PENDING') {
      return { status: invite.view.status };
    }

    const participants = this.campaignParticipants.get(campaignId);
    if (!participants) {
      return { status: 'NOT_FOUND' };
    }
    const existing = participants.get(userId);
    if (existing?.status === 'ACTIVE') {
      return { status: 'ALREADY_MEMBER', campaignId, campaignName };
    }

    const joinedAt = now.toISOString();
    const participant: CampaignParticipantView = existing
      ? { ...existing, role: 'PLAYER', status: 'ACTIVE', joinedAt }
      : {
          id: randomUUID(),
          userId,
          role: 'PLAYER',
          status: 'ACTIVE',
          joinedAt,
        };
    participants.set(userId, participant);
    invite.view.status = 'USED';
    invite.view.usedAt = joinedAt;
    invite.usedByUserId = userId;
    return {
      status: 'JOINED',
      campaignId,
      campaignName,
      participant: structuredClone(participant),
    };
  }

  async removeCampaignParticipant(
    campaignId: string,
    participantId: string,
    actorUserId: string,
    now: Date,
  ): Promise<CampaignParticipantView | undefined> {
    this.requireMemoryLeader(campaignId, actorUserId);
    const participants = this.campaignParticipants.get(campaignId);
    const target = [...(participants?.values() ?? [])]
      .find((participant) => participant.id === participantId);
    if (!target || target.status !== 'ACTIVE') {
      return undefined;
    }
    if (target.role === 'LEADER') {
      throw new CampaignAccessError('O líder não pode ser removido da campanha.', 409);
    }
    const removed = { ...target, status: 'REMOVED' as const };
    participants?.set(target.userId, removed);
    return structuredClone(removed);
  }

  async getCampaignRoster(
    campaignId: string,
    userId: string,
  ): Promise<CampaignRosterView | undefined> {
    const participants = this.campaignParticipants.get(campaignId);
    if (!participants || !this.hasActiveParticipant(campaignId, userId)) {
      return undefined;
    }
    const adventure = [...this.adventures.values()].find(
      ({ state }) => state.campaign.id === campaignId,
    );
    if (!adventure) {
      return undefined;
    }
    const assignments = this.campaignCharacterAssignments.get(campaignId);
    const byId = new Map([...participants.values()].map((participant) => [
      participant.id,
      participant,
    ]));
    return {
      ...(this.campaignRosterLocks.has(campaignId)
        ? { finalizedAt: this.campaignRosterLocks.get(campaignId) }
        : {}),
      participants: await this.listCampaignParticipants(campaignId),
      characters: adventure.state.combatants
        .filter((character) => character.kind === 'PLAYER')
        .map((character) => {
          const participant = byId.get(assignments?.get(character.id) ?? '');
          return {
            character: structuredClone(character),
            ...(participant
              ? { controller: { participantId: participant.id, userId: participant.userId } }
              : {}),
          };
        }),
    };
  }

  async attachCharacterToCampaign(
    campaignId: string,
    characterId: string,
    userId: string,
  ): Promise<CombatantSheet> {
    if (!this.hasActiveParticipant(campaignId, userId)) {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    if (this.campaignRosterLocks.has(campaignId)) {
      throw new CampaignAccessError('A distribuição de fichas desta campanha já foi confirmada.', 409);
    }
    const adventure = [...this.adventures.values()].find(
      ({ state }) => state.campaign.id === campaignId,
    );
    const character = this.combatants.get(characterId);
    if (
      !adventure ||
      !character ||
      character.kind !== 'PLAYER' ||
      this.combatantOwners.get(characterId) !== userId ||
      this.characterCampaigns.has(characterId) ||
      this.combatantRules.get(characterId) !== adventure.rules.id
    ) {
      throw new CampaignAccessError('A ficha não está disponível para esta campanha.', 409);
    }

    adventure.state.combatants.push(structuredClone(character));
    adventure.state.combatantInventories[characterId] = [];
    this.characterCampaigns.add(characterId);
    this.adventures.set(adventure.state.session.id, structuredClone(adventure));
    return structuredClone(character);
  }

  async configureCampaignRoster(
    campaignId: string,
    leaderUserId: string,
    assignments: CampaignCharacterAssignmentInput[],
    now: Date,
  ): Promise<CampaignRosterView> {
    this.requireMemoryLeader(campaignId, leaderUserId);
    if (this.campaignRosterLocks.has(campaignId)) {
      throw new CampaignAccessError('A distribuição de fichas já foi confirmada e não pode ser alterada.', 409);
    }
    const adventure = [...this.adventures.values()].find(
      ({ state }) => state.campaign.id === campaignId,
    );
    const participants = this.campaignParticipants.get(campaignId);
    if (!adventure || !participants) {
      throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    }

    const characters = adventure.state.combatants.filter((item) => item.kind === 'PLAYER');
    const characterIds = new Set(characters.map((character) => character.id));
    const participantIds = new Set(
      [...participants.values()]
        .filter((participant) => participant.status === 'ACTIVE')
        .map((participant) => participant.id),
    );
    if (
      characters.length === 0 ||
      assignments.length !== characters.length ||
      new Set(assignments.map((item) => item.combatantId)).size !== assignments.length ||
      assignments.some((item) =>
        !characterIds.has(item.combatantId) || !participantIds.has(item.participantId),
      )
    ) {
      throw new CampaignAccessError('Atribua cada ficha a um participante ativo, sem duplicidades.', 400);
    }

    this.campaignCharacterAssignments.set(
      campaignId,
      new Map(assignments.map((item) => [item.combatantId, item.participantId])),
    );
    this.campaignRosterLocks.set(campaignId, now.toISOString());
    const roster = await this.getCampaignRoster(campaignId, leaderUserId);
    if (!roster) {
      throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    }
    return roster;
  }

  async assertCanControlCampaignCharacter(
    sessionId: string,
    userId: string,
    combatantId: string,
  ): Promise<void> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure || !this.hasActiveParticipant(adventure.state.campaign.id, userId)) {
      throw new CampaignAccessError('A aventura solicitada não foi encontrada.', 404);
    }
    const character = adventure.state.combatants.find(
      (combatant) => combatant.id === combatantId && combatant.kind === 'PLAYER',
    );
    if (!character) {
      throw new CampaignAccessError('A ficha não pertence a esta campanha.', 404);
    }

    const participant = this.campaignParticipants.get(adventure.state.campaign.id)?.get(userId);
    if (participant?.role === 'LEADER') {
      return;
    }
    const assignedParticipantId = this.campaignCharacterAssignments
      .get(adventure.state.campaign.id)
      ?.get(combatantId);
    if (
      !this.campaignRosterLocks.has(adventure.state.campaign.id) ||
      assignedParticipantId !== participant?.id
    ) {
      throw new CampaignAccessError('Você não controla esta ficha.', 403);
    }
  }

  private getMemorySurvivalReplay(
    requestId: string,
    fingerprint: SurvivalActionFingerprint,
  ): AdventureState | undefined {
    const key = actionRequestKey(fingerprint.campaignId, requestId);
    const previous = this.survivalActionRequests.get(key);
    if (previous) {
      assertSameSurvivalFingerprint(previous.fingerprint, fingerprint);
      return structuredClone(previous.result);
    }
    for (const [requestKey, state] of this.actionRequests) {
      if (
        state.campaign.id === fingerprint.campaignId &&
        requestKey.endsWith(`:${requestId}`)
      ) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }
    }
    return undefined;
  }

  private saveMemorySurvivalAction(
    requestId: string,
    fingerprint: SurvivalActionFingerprint,
    result: AdventureState,
  ): void {
    const requestKey = actionRequestKey(fingerprint.campaignId, requestId);
    this.survivalActionRequests.set(requestKey, {
      fingerprint: structuredClone(fingerprint),
      result: structuredClone(result),
    });
    this.actionRequests.set(`${fingerprint.sessionId}:${requestId}`, structuredClone(result));
  }

  private hasActiveParticipant(campaignId: string, userId: string): boolean {
    return this.campaignParticipants.get(campaignId)?.get(userId)?.status === 'ACTIVE';
  }

  private requireMemoryMember(campaignId: string, userId: string): void {
    const participant = this.campaignParticipants.get(campaignId)?.get(userId);
    if (participant?.status !== 'ACTIVE') {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
  }

  private requireMemoryLeader(campaignId: string, userId: string): void {
    const participant = this.campaignParticipants.get(campaignId)?.get(userId);
    if (participant?.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Apenas o líder pode administrar esta campanha.', 403);
    }
  }
}

export class PrismaGameRepository implements GameRepository {
  readonly storageMode = 'supabase' as const;
  private readonly prisma: PrismaClient;

  constructor(connectionString: string) {
    this.prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString }),
    });
  }

  async isGlobalAdministrator(userId: string): Promise<boolean> {
    if ((process.env.GLOBAL_ADMIN_USER_IDS ?? '').split(',').map((value) => value.trim()).includes(userId)) return true;
    return Boolean(await this.prisma.globalAdministrator.findUnique({ where: { userId }, select: { userId: true } }));
  }

  async getGlobalEconomySettings(userId: string): Promise<GlobalEconomySettings> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const settings = await this.prisma.globalEconomySettings.findUnique({ where: { id: 'global' } });
    if (!settings) throw new Error('A configuração global da economia não foi inicializada.');
    return normalizeGlobalEconomySettings({
      coinWeightsGrams: {
        diamond: settings.diamondWeightGrams,
        gold: settings.goldWeightGrams,
        silver: settings.silverWeightGrams,
        bronze: settings.bronzeWeightGrams,
      },
      defaultSalePercent: settings.defaultSalePercent,
      carryCapacityRules: settings.carryCapacityRules,
      version: settings.version,
    });
  }

  async getEconomySettings(campaignId: string, userId: string): Promise<{ settings: GlobalEconomySettings; rules: CampaignEconomyRules }> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, participants: { some: { userId, status: 'ACTIVE' } } },
      select: {
        economyRules: true,
        economySettings: {
          select: {
            diamondWeightGrams: true,
            goldWeightGrams: true,
            silverWeightGrams: true,
            bronzeWeightGrams: true,
            defaultSalePercent: true,
            carryCapacityRules: true,
            version: true,
          },
        },
      },
    });
    if (!campaign) throw new CampaignAccessError('Você não participa desta campanha.', 404);
    return {
      settings: normalizeGlobalEconomySettings({
        coinWeightsGrams: {
          diamond: campaign.economySettings.diamondWeightGrams,
          gold: campaign.economySettings.goldWeightGrams,
          silver: campaign.economySettings.silverWeightGrams,
          bronze: campaign.economySettings.bronzeWeightGrams,
        },
        defaultSalePercent: campaign.economySettings.defaultSalePercent,
        carryCapacityRules: campaign.economySettings.carryCapacityRules,
        version: campaign.economySettings.version,
      }),
      rules: normalizeCampaignEconomyRules(campaign.economyRules),
    };
  }

  async updateEconomySettings(
    userId: string,
    settings: unknown,
  ): Promise<GlobalEconomySettings> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const current = await this.prisma.globalEconomySettings.findUnique({ where: { id: 'global' } });
    if (!current) throw new Error('A configuração global da economia não foi inicializada.');
    const next = normalizeGlobalEconomySettings(isRecord(settings)
      ? { ...settings, version: current.version + 1 }
      : settings);
    await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const updated = await transaction.globalEconomySettings.updateMany({
        where: { id: 'global', version: current.version },
        data: {
          diamondWeightGrams: next.coinWeightsGrams.diamond,
          goldWeightGrams: next.coinWeightsGrams.gold,
          silverWeightGrams: next.coinWeightsGrams.silver,
          bronzeWeightGrams: next.coinWeightsGrams.bronze,
          defaultSalePercent: next.defaultSalePercent,
          carryCapacityRules: next.carryCapacityRules ? jsonInput(next.carryCapacityRules) : Prisma.JsonNull,
          version: next.version,
        },
      });
      if (updated.count !== 1) {
        throw new CampaignAccessError('As configurações mudaram durante a atualização. Recarregue e tente novamente.', 409);
      }
      await transaction.administrativeAudit.create({
        data: {
          administratorUserId: userId,
          operation: 'UPDATE',
          targetType: 'GLOBAL_ECONOMY',
          targetId: 'global',
          previousValue: jsonInput({
            coinWeightsGrams: {
              diamond: current.diamondWeightGrams,
              gold: current.goldWeightGrams,
              silver: current.silverWeightGrams,
              bronze: current.bronzeWeightGrams,
            },
            defaultSalePercent: current.defaultSalePercent,
            carryCapacityRules: current.carryCapacityRules,
            version: current.version,
          }),
          newValue: jsonInput(next),
        },
      });
    });
    return next;
  }

  async updateCampaignEconomyRules(
    campaignId: string,
    userId: string,
    rules: CampaignEconomyRules,
  ): Promise<CampaignEconomyRules> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
      select: { role: true, status: true },
    });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode configurar a economia da campanha.', 403);
    }
    const normalized = normalizeCampaignEconomyRules(rules);
    const result = await this.prisma.campaign.updateMany({
      where: { id: campaignId },
      data: { economyRules: jsonInput(normalized), economyRulesVersion: { increment: 1 } },
    });
    if (result.count !== 1) throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    return normalized;
  }

  async listCopyableGlobalCatalog(
    campaignId: string,
    userId: string,
    category?: string,
  ): Promise<GlobalCatalogEntryView[]> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
      select: { status: true },
    });
    if (participant?.status !== 'ACTIVE') throw new CampaignAccessError('Você não participa desta campanha.', 404);
    const entries = await this.prisma.globalCatalogEntry.findMany({
      where: category
        ? category === 'EXP e progressão'
          ? { isActive: true, id: '__NO_PROGRESSION_CATEGORY__' }
          : { isActive: true, category }
        : { isActive: true, category: { not: 'EXP e progressão' } },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    return entries.map((entry: Parameters<typeof mapGlobalCatalogEntry>[0]) =>
      mapGlobalCatalogEntry(entry),
    );
  }

  async copyGlobalCatalogEntry(campaignId: string, userId: string, entryId: string): Promise<CampaignItem> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
      select: { role: true, status: true },
    });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode copiar itens para a campanha.', 403);
    }
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const source = await transaction.globalCatalogEntry.findFirst({
        where: { id: entryId, isActive: true },
      });
      if (!source) throw new CampaignAccessError('O conteúdo global não está disponível.', 404);
      if (source.category === 'EXP e progressão') {
        throw new CampaignAccessError('As regras de progressão são aplicadas automaticamente à campanha.', 409);
      }
      const existing = await transaction.campaignItem.findFirst({
        where: { campaignId, globalEntryId: source.id },
      });
      if (existing) return mapCampaignItem(existing);
      const copy = await transaction.campaignCatalogCopy.create({
        data: {
          campaignId,
          globalEntryId: source.id,
          category: source.category,
          name: source.name,
          description: source.description,
          payload: jsonInput(source.payload),
          mechanics: jsonInput(source.mechanics),
          sourceVersion: source.version,
        },
      });
      const item = await transaction.campaignItem.create({
        data: {
          campaignId,
          name: source.name,
          description: source.description,
          category: source.category,
          weightGrams: source.weightGrams,
          basePriceBronze: source.basePriceBronze,
          sellPercent: source.sellPercent,
          maxStack: source.maxStack ?? 99,
          itemType: source.itemType ?? 'GENERAL',
          liquidDensityGramsPerLiter: source.liquidDensityGramsPerLiter,
          globalEntryId: source.id,
          globalSourceVersion: source.version,
          catalogCopyId: copy.id,
          mechanics: jsonInput(source.mechanics),
          properties: jsonInput(source.payload),
        },
      });
      return mapCampaignItem(item);
    });
  }

  async listGlobalCatalog(userId: string, category?: string): Promise<GlobalCatalogEntryView[]> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const entries = await this.prisma.globalCatalogEntry.findMany({
      where: category ? { category } : undefined,
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
    return entries.map((entry: Parameters<typeof mapGlobalCatalogEntry>[0]) =>
      mapGlobalCatalogEntry(entry),
    );
  }

  async upsertGlobalCatalogEntry(
    userId: string,
    entry: GlobalCatalogEntryInput,
  ): Promise<GlobalCatalogEntryView> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const slug = entry.slug.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
    if (!slug || entry.name.trim().length < 2) throw new CampaignAccessError('Informe categoria, nome e identificador válidos.', 400);
    const validatedMechanics = validateGlobalCatalogEntry(entry);
    const previous = entry.id
      ? await this.prisma.globalCatalogEntry.findUnique({ where: { id: entry.id } })
      : null;
    if (entry.id && !previous) throw new CampaignAccessError('O conteúdo não foi encontrado.', 404);
    const saved = entry.id
      ? await this.prisma.globalCatalogEntry.update({
          where: { id: entry.id },
          data: {
            category: entry.category,
            slug,
            name: entry.name.trim().slice(0, 80),
            description: entry.description.trim().slice(0, 5000),
            payload: jsonInput(entry.payload),
            isActive: entry.isActive,
            weightGrams: entry.weightGrams ?? null,
            basePriceBronze: entry.basePriceBronze == null ? null : parseBronzeAmount(entry.basePriceBronze),
            sellPercent: entry.sellPercent ?? null,
            maxStack: entry.maxStack ?? null,
            itemType: entry.itemType ?? null,
            liquidDensityGramsPerLiter: entry.liquidDensityGramsPerLiter ?? null,
            mechanics: jsonInput(entry.mechanics === undefined
              ? (previous?.mechanics ?? {})
              : validatedMechanics),
            version: { increment: 1 },
          },
        })
      : await this.prisma.globalCatalogEntry.create({
          data: {
            category: entry.category,
            slug,
            name: entry.name.trim().slice(0, 80),
            description: entry.description.trim().slice(0, 5000),
            payload: jsonInput(entry.payload),
            isActive: entry.isActive,
            weightGrams: entry.weightGrams ?? null,
            basePriceBronze: entry.basePriceBronze == null ? null : parseBronzeAmount(entry.basePriceBronze),
            sellPercent: entry.sellPercent ?? null,
            maxStack: entry.maxStack ?? null,
            itemType: entry.itemType ?? null,
            liquidDensityGramsPerLiter: entry.liquidDensityGramsPerLiter ?? null,
            mechanics: jsonInput(validatedMechanics),
          },
        });
    await this.prisma.administrativeAudit.create({
      data: {
        administratorUserId: userId,
        operation: entry.id ? 'UPDATE' : 'CREATE',
        targetType: 'GLOBAL_CATALOG',
        targetId: saved.id,
        previousValue: previous ? jsonInput(mapGlobalCatalogEntry(previous)) : undefined,
        newValue: jsonInput(mapGlobalCatalogEntry(saved)),
      },
    });
    return mapGlobalCatalogEntry(saved);
  }

  async removeGlobalCatalogEntry(userId: string, entryId: string): Promise<void> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const existing = await transaction.globalCatalogEntry.findUnique({ where: { id: entryId } });
      if (!existing) throw new CampaignAccessError('O conteúdo não foi encontrado.', 404);
      await transaction.globalCatalogEntry.update({ where: { id: entryId }, data: { isActive: false } });
      await transaction.administrativeAudit.create({
        data: {
          administratorUserId: userId,
          operation: 'DEACTIVATE',
          targetType: 'GLOBAL_CATALOG',
          targetId: entryId,
          previousValue: jsonInput(mapGlobalCatalogEntry(existing)),
          newValue: jsonInput({ ...mapGlobalCatalogEntry(existing), isActive: false }),
        },
      });
    });
  }

  async deleteProgressionCatalogEntry(userId: string, entryId: string): Promise<void> {
    if (!await this.isGlobalAdministrator(userId)) throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    const entry = await this.prisma.globalCatalogEntry.findUnique({
      where: { id: entryId },
      select: { id: true, category: true },
    });
    if (!entry || entry.category !== 'EXP e progressão') {
      throw new CampaignAccessError('O registro de progressão não foi encontrado.', 404);
    }
    await this.prisma.globalCatalogEntry.delete({ where: { id: entryId } });
  }

  async getProgressionRules(campaignId: string, userId: string): Promise<ProgressionRules> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
    });
    if (!participant || participant.status !== 'ACTIVE') throw new CampaignAccessError('Você não participa desta campanha.', 404);
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { progressionRules: true },
    });
    const global = await readPrismaGlobalProgressionRules(this.prisma);
    return resolvePrismaCampaignProgression(campaign?.progressionRules ?? null, global);
  }

  async updateProgressionRules(campaignId: string, userId: string, rules: Partial<ProgressionRules>): Promise<ProgressionRules> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
    });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode personalizar a progressão.', 403);
    }
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { progressionRulesVersion: true, progressionRules: true },
    });
    if (!campaign) throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    const global = await readPrismaGlobalProgressionRules(this.prisma);
    const current = resolvePrismaCampaignProgression(campaign.progressionRules, global);
    const next = normalizeProgressionRulesForUpdate({ ...current, ...rules });
    await this.prisma.campaign.update({
      where: { id: campaignId },
      data: { progressionRules: jsonInput(next), progressionRulesVersion: campaign.progressionRulesVersion + 1 },
    });
    return next;
  }

  async awardManualExperience(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    amount: number,
    reason: string,
    operationId: string,
    requestId: string,
  ): Promise<AdventureState> {
    reason = reason.trim();
    operationId = operationId.trim();
    requestId = requestId.trim();
    validateExperienceAward(amount, reason, operationId, requestId);
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        await requirePrismaLeader(transaction, campaignId, userId);
        const session = await transaction.adventureSession.findFirst({
          where: { id: sessionId, campaignId },
          select: { id: true },
        });
        if (!session) throw new CampaignAccessError('A aventura não foi encontrada nesta campanha.', 404);
        const adventureBeforeAward = await this.loadAdventure(sessionId, userId, transaction);
        if (!adventureBeforeAward) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        if (!adventureBeforeAward.campaign.combatants.some((character) => character.id === combatantId)) {
          throw new CampaignAccessError('O personagem não pertence a esta aventura.', 404);
        }
        const byRequest = await transaction.experienceAward.findUnique({
          where: { campaignId_requestId: { campaignId, requestId } },
        });
        if (byRequest) {
          if (!matchesManualAward(byRequest, combatantId, amount, reason, operationId)) {
            throw new CampaignAccessError('O requestId já foi usado por outra concessão de EXP.', 409);
          }
          return mapAdventureRecord(adventureBeforeAward, this.storageMode).state;
        }
        const byOrigin = await transaction.experienceAward.findUnique({
          where: {
            campaignId_combatantId_source_sourceId: {
              campaignId,
              combatantId,
              source: 'MANUAL',
              sourceId: operationId,
            },
          },
        });
        if (byOrigin) {
          if (!matchesManualAward(byOrigin, combatantId, amount, reason, operationId)) {
            throw new CampaignAccessError('A operação manual já foi registrada com outros dados.', 409);
          }
          return mapAdventureRecord(adventureBeforeAward, this.storageMode).state;
        }
        const campaign = await transaction.campaign.findUnique({
          where: { id: campaignId },
          select: { progressionRules: true },
        });
        if (!campaign) throw new CampaignAccessError('A campanha não foi encontrada.', 404);
        const global = await readPrismaGlobalProgressionRules(transaction);
        const rules = resolvePrismaCampaignProgression(campaign.progressionRules, global);
        if (!rules.enabled) throw new CampaignAccessError('A progressão está desativada nesta campanha.', 409);
        const characterExists = await transaction.combatant.findFirst({
          where: { id: combatantId, campaignId, kind: 'PLAYER' },
          select: { id: true },
        });
        if (!characterExists) throw new CampaignAccessError('O personagem não foi encontrado nesta campanha.', 404);
        await transaction.experienceAward.create({
          data: {
            id: randomUUID(),
            campaignId,
            combatantId,
            amount,
            source: 'MANUAL',
            sourceId: operationId,
            reason,
            requestId,
            actorUserId: userId,
          },
        });
        await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "combatants"
          WHERE "id" = ${combatantId} AND "campaignId" = ${campaignId} AND "kind" = 'PLAYER'
          FOR UPDATE
        `;
        const character = await transaction.combatant.findFirst({
          where: { id: combatantId, campaignId, kind: 'PLAYER' },
          select: {
            id: true,
            level: true,
            experience: true,
            advancementPoints: true,
            attributePoints: true,
            skillPoints: true,
          },
        });
        if (!character) throw new CampaignAccessError('O personagem não foi encontrado nesta campanha.', 404);
        const progression = progressCharacter(character, amount, rules);
        await transaction.combatant.update({
          where: { id: character.id },
          data: {
            experience: progression.experience,
            level: progression.level,
            advancementPoints: progression.advancementPoints,
          },
        });
        await transaction.gameAction.create({
          data: {
            campaignId,
            combatantId,
            kind: 'EXPERIENCE_AWARD',
            rulesetVersion: 1,
            payload: jsonInput({
              amount,
              source: 'MANUAL',
              sourceId: operationId,
              reason,
              previousLevel: character.level,
              newLevel: progression.level,
            }),
          },
        });
        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        return mapAdventureRecord(record, this.storageMode).state;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) throw error;
      const participant = await this.prisma.campaignParticipant.findUnique({
        where: { campaignId_userId: { campaignId, userId } },
        select: { role: true, status: true },
      });
      if (participant?.status !== 'ACTIVE' || participant.role !== 'LEADER') {
        throw new CampaignAccessError('Somente o líder pode conceder EXP manualmente.', 403);
      }
      const [byRequest, byOrigin] = await Promise.all([
        this.prisma.experienceAward.findUnique({
          where: { campaignId_requestId: { campaignId, requestId } },
        }),
        this.prisma.experienceAward.findUnique({
          where: {
            campaignId_combatantId_source_sourceId: {
              campaignId,
              combatantId,
              source: 'MANUAL',
              sourceId: operationId,
            },
          },
        }),
      ]);
      const existing = byRequest ?? byOrigin;
      if (!existing) throw error;
      if (!matchesManualAward(existing, combatantId, amount, reason, operationId)) {
        throw new CampaignAccessError('A concessão já foi registrada com outros dados.', 409);
      }
      const current = await this.loadAdventure(sessionId, userId);
      if (!current || !current.campaign.combatants.some((character) => character.id === combatantId)) {
        throw new CampaignAccessError('A aventura não foi encontrada ou não contém o personagem.', 404);
      }
      return mapAdventureRecord(current, this.storageMode).state;
    }
  }

  async improveCharacterAttribute(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    attributeCode: string,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        await assertCanControlCampaignCharacterWithClient(
          transaction,
          sessionId,
          userId,
          combatantId,
        );
        const session = await transaction.adventureSession.findFirst({
          where: { id: sessionId, campaignId },
          select: { id: true },
        });
        if (!session) throw new CampaignAccessError('A aventura não pertence a esta campanha.', 404);

        const findRequest = () => transaction.adventureActionRequest.findUnique({
          where: { campaignId_requestId: { campaignId, requestId } },
        });
        const beforeLock = await findRequest();
        if (beforeLock) {
          return readAttributeImprovementReplay(
            beforeLock,
            sessionId,
            userId,
            combatantId,
            attributeCode,
          );
        }

        await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "combatants"
          WHERE "id" = ${combatantId} AND "campaignId" = ${campaignId} AND "kind" = 'PLAYER'
          FOR UPDATE
        `;

        const afterLock = await findRequest();
        if (afterLock) {
          return readAttributeImprovementReplay(
            afterLock,
            sessionId,
            userId,
            combatantId,
            attributeCode,
          );
        }

        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        const mapped = mapAdventureRecord(record, this.storageMode);
        const character = mapped.state.combatants.find((item) => item.id === combatantId);
        if (!character) throw new CampaignAccessError('O personagem não foi encontrado nesta aventura.', 404);
        const campaign = await transaction.campaign.findUnique({
          where: { id: campaignId },
          select: { progressionRules: true },
        });
        const global = await readPrismaGlobalProgressionRules(transaction);
        const effectiveProgression = resolvePrismaCampaignProgression(
          campaign?.progressionRules ?? null,
          global,
        );
        const updatedCharacter = improveCharacterAttribute(
          mapped.rules,
          effectiveProgression,
          character,
          attributeCode,
        );
        const currentValue = character.attributes[attributeCode];
        const attributeUpdate = await transaction.combatantAttribute.updateMany({
          where: { combatantId, code: attributeCode, value: currentValue },
          data: { value: updatedCharacter.attributes[attributeCode] },
        });
        if (attributeUpdate.count !== 1) {
          throw new CampaignAccessError('A ficha mudou durante a evolução; tente novamente.', 409);
        }
        const characterUpdate = await transaction.combatant.updateMany({
          where: {
            id: combatantId,
            campaignId,
            kind: 'PLAYER',
            advancementPoints: character.advancementPoints ??
              ((character.attributePoints ?? 0) + (character.skillPoints ?? 0)),
            level: character.level,
          },
          data: {
            advancementPoints: { decrement: 1 },
            maxHp: updatedCharacter.maxHp,
          },
        });
        if (characterUpdate.count !== 1) {
          throw new CampaignAccessError('Os pontos de atributo mudaram; tente novamente.', 409);
        }
        await transaction.gameAction.create({
          data: {
            campaignId,
            combatantId,
            kind: 'ATTRIBUTE_IMPROVEMENT',
            rulesetVersion: 1,
            payload: jsonInput({
              attributeCode,
              previousValue: currentValue,
              newValue: updatedCharacter.attributes[attributeCode],
              level: character.level,
            }),
          },
        });
        const updatedRecord = await this.loadAdventure(sessionId, userId, transaction);
        if (!updatedRecord) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        const state = mapAdventureRecord(updatedRecord, this.storageMode).state;
        await transaction.adventureActionRequest.create({
          data: {
            id: randomUUID(),
            campaignId,
            adventureId: sessionId,
            requestId,
            actorUserId: userId,
            kind: 'ATTRIBUTE_IMPROVEMENT',
            result: jsonInput({
              replayVersion: 1,
              combatantId,
              attributeCode,
              state,
            }),
          },
        });
        return state;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    } catch (error) {
      if (!isPrismaUniqueConstraintError(error)) throw error;
      await assertCanControlCampaignCharacterWithClient(
        this.prisma,
        sessionId,
        userId,
        combatantId,
      );
      const existing = await this.prisma.adventureActionRequest.findUnique({
        where: { campaignId_requestId: { campaignId, requestId } },
      });
      if (!existing) throw error;
      return readAttributeImprovementReplay(
        existing,
        sessionId,
        userId,
        combatantId,
        attributeCode,
      );
    }
  }

  async improveCharacterSkill(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    skillCode: string,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      await assertCanControlCampaignCharacterWithClient(transaction, sessionId, userId, combatantId);
      const session = await transaction.adventureSession.findFirst({
        where: { id: sessionId, campaignId },
        select: { id: true },
      });
      if (!session) throw new CampaignAccessError('A aventura não pertence a esta campanha.', 404);
      const existing = await transaction.adventureActionRequest.findUnique({
        where: { campaignId_requestId: { campaignId, requestId } },
      });
      if (existing) return readSkillImprovementReplay(existing, sessionId, userId, combatantId, skillCode);
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "combatants"
        WHERE "id" = ${combatantId} AND "campaignId" = ${campaignId} AND "kind" = 'PLAYER'
        FOR UPDATE
      `;
      const replayAfterLock = await transaction.adventureActionRequest.findUnique({
        where: { campaignId_requestId: { campaignId, requestId } },
      });
      if (replayAfterLock) {
        return readSkillImprovementReplay(replayAfterLock, sessionId, userId, combatantId, skillCode);
      }
      const record = await this.loadAdventure(sessionId, userId, transaction);
      if (!record) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
      const mapped = mapAdventureRecord(record, this.storageMode);
      const character = mapped.state.combatants.find((item) => item.id === combatantId);
      if (!character) throw new CampaignAccessError('O personagem não foi encontrado nesta aventura.', 404);
      const campaign = await transaction.campaign.findUnique({
        where: { id: campaignId },
        select: { progressionRules: true },
      });
      const global = await readPrismaGlobalProgressionRules(transaction);
      const effectiveProgression = resolvePrismaCampaignProgression(campaign?.progressionRules ?? null, global);
      const updatedCharacter = improveCharacterSkill(mapped.rules, effectiveProgression, character, skillCode);
      const cost = (character.advancementPoints ??
        ((character.attributePoints ?? 0) + (character.skillPoints ?? 0))) -
        (updatedCharacter.advancementPoints ?? 0);
      const skillUpdate = await transaction.combatantSkill.updateMany({
        where: { combatantId, code: skillCode, rank: character.skills[skillCode] ?? 0 },
        data: { rank: updatedCharacter.skills[skillCode] },
      });
      if (skillUpdate.count !== 1) throw new CampaignAccessError('A perícia mudou durante a evolução; tente novamente.', 409);
      const characterUpdate = await transaction.combatant.updateMany({
        where: {
          id: combatantId,
          campaignId,
          kind: 'PLAYER',
          advancementPoints: character.advancementPoints ??
            ((character.attributePoints ?? 0) + (character.skillPoints ?? 0)),
        },
        data: { advancementPoints: { decrement: cost } },
      });
      if (characterUpdate.count !== 1) throw new CampaignAccessError('Os pontos de perícia mudaram; tente novamente.', 409);
      const updatedRecord = await this.loadAdventure(sessionId, userId, transaction);
      if (!updatedRecord) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
      const state = mapAdventureRecord(updatedRecord, this.storageMode).state;
      await transaction.adventureActionRequest.create({
        data: {
          id: randomUUID(),
          campaignId,
          adventureId: sessionId,
          requestId,
          actorUserId: userId,
          kind: 'SKILL_IMPROVEMENT',
          result: jsonInput({ replayVersion: 1, combatantId, skillCode, state }),
        },
      });
      return state;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async finishCombat(
    sessionId: string,
    ownerId: string,
    expectedVersion: number,
    endedAt: string,
  ): Promise<CombatState> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const session = await transaction.adventureSession.findUnique({
        where: { id: sessionId },
        select: { campaignId: true },
      });
      if (!session) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
      const leaderRows = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "campaign_participants"
        WHERE "campaignId" = ${session.campaignId}
          AND "userId" = ${ownerId}
          AND "status" = 'ACTIVE'
          AND "role" = 'LEADER'
        FOR SHARE
      `;
      if (leaderRows.length !== 1) throw new CampaignAccessError('Somente o líder pode encerrar o combate.', 403);
      const campaignId = session.campaignId;
      const activeCombat = await transaction.adventureCombat.findFirst({
        where: { sessionId, campaignId, status: 'ACTIVE' },
        orderBy: { startedAt: 'desc' },
      });
      if (!activeCombat) {
        const endedCombat = await transaction.adventureCombat.findFirst({
          where: { sessionId, campaignId, status: 'ENDED' },
          orderBy: { startedAt: 'desc' },
        });
        if (!endedCombat) throw new CampaignAccessError('Não existe combate nesta aventura.', 404);
        return readJsonRecord(endedCombat.state) as unknown as CombatState;
      }
      if (activeCombat.version !== expectedVersion) {
        throw new CampaignAccessError('O combate mudou durante a operação.', 409);
      }
      const combat = readJsonRecord(activeCombat.state) as unknown as CombatState;
      const next: CombatState = {
        ...combat,
        status: 'ENDED',
        activeCombatantId: undefined,
        updatedAt: endedAt,
        endedAt,
        version: activeCombat.version + 1,
        reservedByUserId: undefined,
        reservedCombatantId: undefined,
        reservedRequestId: undefined,
        reservedVersion: undefined,
        reservedAt: undefined,
      };
      const ended = await transaction.adventureCombat.updateMany({
        where: {
          id: activeCombat.id,
          status: 'ACTIVE',
          version: expectedVersion,
        },
        data: {
          status: 'ENDED',
          activeCombatantId: null,
          updatedAt: new Date(endedAt),
          endedAt: new Date(endedAt),
          version: next.version,
          state: jsonInput(next),
          reservedByUserId: null,
          reservedCombatantId: null,
          reservedRequestId: null,
          reservedVersion: null,
          reservedAt: null,
        },
      });
      if (ended.count !== 1) {
        const latest = await transaction.adventureCombat.findUnique({
          where: { id: activeCombat.id },
          select: { status: true, state: true },
        });
        if (latest?.status === 'ENDED') {
          return readJsonRecord(latest.state) as unknown as CombatState;
        }
        throw new CampaignAccessError('O combate mudou durante a operação.', 409);
      }

      const campaign = await transaction.campaign.findUnique({
        where: { id: campaignId },
        select: { progressionRules: true },
      });
      if (!campaign) throw new CampaignAccessError('A campanha não foi encontrada.', 404);
      const global = await readPrismaGlobalProgressionRules(transaction);
      const rules = resolvePrismaCampaignProgression(campaign.progressionRules, global);
      const participantIds = eligibleCombatantIds(combat);
      const persistedParticipants = [...new Set(participantIds)].sort();
      if (rules.enabled && rules.combatExperience && persistedParticipants.length > 0) {
        const combatants = await transaction.combatant.findMany({
          where: {
            id: { in: persistedParticipants },
            campaignId,
            kind: 'PLAYER',
          },
          select: {
            id: true,
            level: true,
            experience: true,
            advancementPoints: true,
            attributePoints: true,
            skillPoints: true,
          },
          orderBy: { id: 'asc' },
        });
        const amountById = configuredCombatAwards(persistedParticipants, rules);
        for (const character of combatants) {
          const amount = amountById.get(character.id) ?? 0;
          if (amount <= 0) continue;
          const requestId = combatExperienceRequestId(combat.id, character.id);
          const existingAward = await transaction.experienceAward.findUnique({
            where: {
              campaignId_combatantId_source_sourceId: {
                campaignId,
                combatantId: character.id,
                source: 'COMBAT',
                sourceId: combat.id,
              },
            },
          });
          if (existingAward) {
            if (existingAward.amount !== amount || existingAward.requestId !== requestId) {
              throw new CampaignAccessError('A recompensa deste combate já existe com outros dados.', 409);
            }
            continue;
          }
          await transaction.experienceAward.create({
            data: {
              id: randomUUID(),
              campaignId,
              combatantId: character.id,
              amount,
              source: 'COMBAT',
              sourceId: combat.id,
              reason: 'Recompensa automática por combate encerrado.',
              requestId,
              actorUserId: ownerId,
            },
          });
          await transaction.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "combatants"
            WHERE "id" = ${character.id} AND "campaignId" = ${campaignId} AND "kind" = 'PLAYER'
            FOR UPDATE
          `;
          const currentCharacter = await transaction.combatant.findFirst({
            where: { id: character.id, campaignId, kind: 'PLAYER' },
            select: {
              id: true,
              level: true,
              experience: true,
              advancementPoints: true,
              attributePoints: true,
              skillPoints: true,
            },
          });
          if (!currentCharacter) throw new CampaignAccessError('O personagem participante não foi encontrado.', 404);
          const progression = progressCharacter(currentCharacter, amount, rules);
          await transaction.combatant.update({
            where: { id: character.id },
            data: {
              experience: progression.experience,
              level: progression.level,
              advancementPoints: progression.advancementPoints,
            },
          });
        }
      }
      return next;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async getCombat(sessionId: string, ownerId: string): Promise<CombatState | undefined> {
    const membership = await this.prisma.campaignParticipant.findFirst({
      where: {
        userId: ownerId,
        status: 'ACTIVE',
        campaign: { sessions: { some: { id: sessionId } } },
      },
      select: { id: true },
    });
    if (!membership) return undefined;
    let combat = await this.prisma.adventureCombat.findFirst({
      where: { sessionId, status: 'ACTIVE' },
      orderBy: { startedAt: 'desc' },
    });
    if (!combat) {
      combat = await this.prisma.adventureCombat.findFirst({
        where: { sessionId },
        orderBy: { startedAt: 'desc' },
      });
    }
    if (!combat) return undefined;
    return readJsonRecord(combat.state) as unknown as CombatState;
  }

  async saveCombat(combat: CombatState, ownerId: string, expectedVersion?: number): Promise<CombatState> {
    const membership = await this.prisma.campaignParticipant.findFirst({
      where: {
        userId: ownerId,
        status: 'ACTIVE',
        campaignId: combat.campaignId,
      },
      select: { id: true },
    });
    if (!membership) {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const existing = await transaction.adventureCombat.findFirst({
        where: { sessionId: combat.adventureId },
        orderBy: { startedAt: 'desc' },
      });
      let savedCombatId = existing?.id;
      if (!existing || combat.id !== existing.id) {
        if (existing && (combat.status !== 'ACTIVE' || existing.status === 'ACTIVE')) {
          throw new CampaignAccessError('Já existe um combate ativo nesta aventura.', 409);
        }
        const created = await transaction.adventureCombat.create({
          data: {
            id: combat.id,
            sessionId: combat.adventureId,
            campaignId: combat.campaignId,
            status: combat.status,
            round: combat.round,
            activeCombatantId: combat.activeCombatantId,
            initiativeOrder: jsonInput(combat.initiativeOrder),
            state: jsonInput(combat),
            version: combat.version,
            endedAt: combat.endedAt ? new Date(combat.endedAt) : null,
          },
        });
        savedCombatId = created.id;
      } else {
        if (existing.status === 'ENDED' && combat.status === 'ACTIVE') {
          throw new CampaignAccessError('Não é possível reativar um combate encerrado.', 409);
        }
        if (expectedVersion !== undefined && existing.version !== expectedVersion) {
          throw new CampaignAccessError('O combate mudou durante a operação.', 409);
        }
        const updated = await transaction.adventureCombat.updateMany({
          where: {
            id: existing.id,
            version: expectedVersion ?? existing.version,
            status: combat.status === 'ENDED' ? 'ACTIVE' : existing.status,
          },
          data: {
            status: combat.status,
            round: combat.round,
            activeCombatantId: combat.activeCombatantId,
            initiativeOrder: jsonInput(combat.initiativeOrder),
            state: jsonInput(combat),
            version: combat.version,
            endedAt: combat.endedAt ? new Date(combat.endedAt) : null,
            reservedByUserId: combat.reservedByUserId ?? null,
            reservedCombatantId: combat.reservedCombatantId ?? null,
            reservedRequestId: combat.reservedRequestId ?? null,
            reservedVersion: combat.reservedVersion ?? null,
            reservedAt: combat.reservedAt ? new Date(combat.reservedAt) : null,
          },
        });
        if (updated.count !== 1) {
          throw new CampaignAccessError('O combate mudou durante a operação.', 409);
        }
      }
      if (combat.history.length > 0 && savedCombatId) {
        await transaction.adventureCombatAction.createMany({
          data: combat.history.map((entry) => ({
            id: entry.id,
            combatId: savedCombatId!,
            combatantId: entry.combatantId,
            actorUserId: entry.actorUserId,
            round: entry.round,
            kind: 'ACTION',
            action: entry.action,
            createdAt: new Date(entry.createdAt),
          })),
          skipDuplicates: true,
        });
      }
      return structuredClone(combat);
    });
  }

  async deleteCombat(sessionId: string, ownerId: string): Promise<void> {
    void sessionId;
    void ownerId;
  }

  async listCampaignItems(campaignId: string, userId: string): Promise<CampaignItem[]> {
    const participant = await this.prisma.campaignParticipant.findUnique({ where: { campaignId_userId: { campaignId, userId } } });
    if (!participant || participant.status !== 'ACTIVE') throw new CampaignAccessError('Voc? n?o participa desta campanha.', 404);
    const items = await this.prisma.campaignItem.findMany({ where: { campaignId, isActive: true }, orderBy: { name: 'asc' } });
    return items.map(mapCampaignItem);
  }

  async upsertCampaignItem(campaignId: string, userId: string, item: CampaignItemInput): Promise<CampaignItem> {
    const participant = await this.prisma.campaignParticipant.findUnique({ where: { campaignId_userId: { campaignId, userId } } });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') throw new CampaignAccessError('Somente o l?der pode gerenciar itens da campanha.', 403);
    const existingItem = item.id
      ? await this.prisma.campaignItem.findFirst({ where: { id: item.id, campaignId } })
      : null;
    if (item.id && !existingItem) throw new CampaignAccessError('O item n?o pertence a esta campanha.', 404);
    validateCampaignCatalogItem(item);
    const mechanics = item.mechanics === undefined
      ? existingItem ? parseItemMechanics(existingItem.mechanics) : structuredClone(pendingItemMechanics)
      : parseItemMechanics(item.mechanics);
    const data = {
      name: item.name.trim().slice(0, 80),
      description: item.description.trim().slice(0, 5000),
      category: item.category.trim().slice(0, 80),
      weight: item.weight,
      weightGrams: item.weightGrams ?? null,
      basePriceBronze: item.basePriceBronze === undefined ? null : parseBronzeAmount(item.basePriceBronze),
      sellPercent: item.sellPercent ?? null,
      maxStack: item.maxStack,
      itemType: item.itemType,
      liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter ?? null,
      mechanics: jsonInput(mechanics),
      availableQuantity: item.availableQuantity ?? null,
      properties: item.properties ? jsonInput(item.properties) : undefined,
      isActive: item.isActive,
    };
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const saved = item.id
        ? await transaction.campaignItem.update({ where: { id: item.id }, data })
        : await transaction.campaignItem.create({ data: { campaignId, ...data } });
      const oversized = await transaction.adventureInventoryItem.findFirst({
        where: {
          catalogItemId: saved.id,
          combatant: { campaignId },
          quantity: { gt: saved.maxStack },
        },
        select: { id: true },
      });
      if (oversized) {
        throw new CampaignAccessError('O novo limite de pilha é menor que uma quantidade já carregada.', 409);
      }
      await transaction.adventureInventoryItem.updateMany({
        where: { catalogItemId: saved.id, combatant: { campaignId } },
        data: {
          weightGrams: saved.weightGrams,
          liquidDensityGramsPerLiter: saved.liquidDensityGramsPerLiter,
        },
      });
      return mapCampaignItem(saved);
    });
  }

  async removeCampaignItem(campaignId: string, userId: string, itemId: string): Promise<void> {
    const participant = await this.prisma.campaignParticipant.findUnique({ where: { campaignId_userId: { campaignId, userId } } });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') throw new CampaignAccessError('Somente o l?der pode remover itens da campanha.', 403);
    await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const inUse = await transaction.adventureInventoryItem.findFirst({ where: { catalogItemId: itemId, combatant: { campaignId } } });
      if (inUse) throw new CampaignAccessError('O item n?o pode ser removido enquanto estiver em uma mochila.', 409);
      const stocked = await transaction.campaignMerchantStock.findFirst({
        where: { itemId, campaignId },
        select: { id: true },
      });
      if (stocked) throw new CampaignAccessError('O item está associado ao estoque de um comerciante.', 409);
      const purchased = await transaction.moneyMovement.findFirst({
        where: { itemId, campaignId },
        select: { id: true },
      });
      if (purchased) throw new CampaignAccessError('O item possui histórico financeiro; desative-o em vez de removê-lo.', 409);
      await transaction.campaignItem.deleteMany({ where: { id: itemId, campaignId } });
    });
  }

  async updateCharacterInventory(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity: number, state: string, reason: string): Promise<AdventureState> {
    if (!Number.isInteger(quantity) || quantity < 0) throw new CampaignAccessError('A quantidade deve ser um inteiro n?o negativo.', 400);
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const session = await transaction.adventureSession.findFirst({ where: { id: sessionId, campaignId }, select: { id: true } });
      if (!session) throw new CampaignAccessError('A aventura não pertence a esta campanha.', 404);
      const item = await transaction.campaignItem.findFirst({ where: { id: itemId, campaignId, isActive: true } });
      if (!item) throw new CampaignAccessError('O item n?o est? dispon?vel nesta campanha.', 404);
      if (quantity > item.maxStack) throw new CampaignAccessError(`O limite por pilha é ${item.maxStack}.`, 409);
      const existing = await transaction.adventureInventoryItem.findFirst({ where: { combatantId, catalogItemId: itemId } });
      if (quantity > (existing?.quantity ?? 0)) {
        throw new CampaignAccessError('Aumentar a quantidade exige uma aquisição válida pelo estoque disponível.', 409);
      }
      if (quantity === 0 && existing) {
        const deleted = await transaction.adventureInventoryItem.deleteMany({
          where: { id: existing.id, quantity: existing.quantity },
        });
        if (deleted.count !== 1) {
          throw new CampaignAccessError('O inventário mudou durante a atualização; tente novamente.', 409);
        }
      } else if (quantity > 0 && existing) {
        const updated = await transaction.adventureInventoryItem.updateMany({
          where: { id: existing.id, quantity: existing.quantity },
          data: { quantity, state, name: item.name, weightGrams: item.weightGrams, liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter },
        });
        if (updated.count !== 1) {
          throw new CampaignAccessError('O inventário mudou durante a atualização; tente novamente.', 409);
        }
      } else if (quantity > 0) {
        throw new CampaignAccessError('Aumentar a quantidade exige uma aquisição válida pelo estoque disponível.', 409);
      }
      await transaction.itemMovement.create({ data: { campaignId, itemId, combatantId, quantity, operation: quantity === 0 ? 'REMOVE' : 'SET', reason, actorUserId: userId } });
      const record = await this.loadAdventure(sessionId, userId, transaction);
      if (!record) throw new CampaignAccessError('A aventura n?o foi encontrada.', 404);
      const adventureState = mapAdventureRecord(record, this.storageMode).state;
      assertCarryLoadAllowed(adventureState, combatantId);
      return adventureState;
    });
  }

  async updateCharacterWallet(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    amountBronze: string,
    kind: 'RECEIVE' | 'SPEND',
    reason: string,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    const amount = parseBronzeAmount(amountBronze);
    const normalizedReason = reason.trim();
    if (amount <= 0n || normalizedReason.length < 2 || normalizedReason.length > 500) {
      throw new CampaignAccessError('Informe um valor positivo e um motivo válido.', 400);
    }
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
      select: { status: true, role: true },
    });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode ajustar carteiras manualmente.', 403);
    }
    const session = await this.prisma.adventureSession.findFirst({
      where: { id: sessionId, campaignId },
      select: { id: true },
    });
    if (!session) throw new CampaignAccessError('A aventura não pertence a esta campanha.', 404);
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        const actionRequest = await transaction.adventureActionRequest.findUnique({
          where: { campaignId_requestId: { campaignId, requestId } },
          select: { id: true },
        });
        if (actionRequest) throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
        const previous = await transaction.moneyMovement.findUnique({
          where: { campaignId_requestId: { campaignId, requestId } },
        });
        if (previous) {
          if (previous.source !== 'MANUAL' || previous.itemId !== null || previous.actorUserId !== userId ||
            previous.combatantId !== combatantId || previous.kind !== kind ||
            previous.amountBronze !== amount || previous.reason !== normalizedReason) {
            throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
          }
          const replay = await this.loadAdventure(sessionId, userId, transaction);
          if (!replay) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
          return mapAdventureRecord(replay, this.storageMode).state;
        }
        const wallet = await transaction.characterWallet.findFirst({
          where: { campaignId, combatantId },
        });
        if (!wallet) throw new CampaignAccessError('A carteira da ficha não foi encontrada.', 404);
        const updated = await transaction.characterWallet.updateMany({
          where: {
            id: wallet.id,
            ...(kind === 'SPEND' ? { balanceBronze: { gte: amount } } : {}),
          },
          data: { balanceBronze: kind === 'RECEIVE' ? { increment: amount } : { decrement: amount } },
        });
        if (updated.count !== 1) throw new CampaignAccessError('Saldo insuficiente.', 409);
        const currentWallet = await transaction.characterWallet.findUniqueOrThrow({ where: { id: wallet.id } });
        const balanceAfter = currentWallet.balanceBronze;
        const balanceBefore = kind === 'RECEIVE' ? balanceAfter - amount : balanceAfter + amount;
        await transaction.moneyMovement.create({
          data: {
            campaignId,
            walletId: wallet.id,
            combatantId,
            amountBronze: amount,
            kind,
            source: 'MANUAL',
            reason: normalizedReason,
            actorUserId: userId,
            requestId,
            balanceBeforeBronze: balanceBefore,
            balanceAfterBronze: balanceAfter,
          },
        });
        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        const state = mapAdventureRecord(record, this.storageMode).state;
        assertCarryLoadAllowed(state, combatantId);
        return state;
      });
    } catch (error) {
      if (!isPrismaUniqueConstraintError(error)) throw error;
      const previous = await this.prisma.moneyMovement.findUnique({
        where: { campaignId_requestId: { campaignId, requestId } },
      });
      if (!previous) throw error;
      if (previous.source !== 'MANUAL' || previous.itemId !== null || previous.actorUserId !== userId ||
        previous.combatantId !== combatantId || previous.kind !== kind ||
        previous.amountBronze !== amount || previous.reason !== normalizedReason) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }
      const record = await this.loadAdventure(sessionId, userId);
      if (!record) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
      return mapAdventureRecord(record, this.storageMode).state;
    }
  }

  async getSurvivalRules(campaignId: string, userId: string): Promise<SurvivalRules> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
    });
    if (!participant || participant.status !== 'ACTIVE') throw new CampaignAccessError('Você não participa desta campanha.', 404);
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId }, select: { survivalRules: true } });
    if (!campaign) throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    return normalizeSurvivalRules(isRecord(campaign.survivalRules) ? campaign.survivalRules as unknown as Partial<SurvivalRules> : null);
  }

  async updateSurvivalRules(campaignId: string, userId: string, rules: Partial<SurvivalRules>): Promise<SurvivalRules> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
    });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode configurar a sobrevivência.', 403);
    }
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId }, select: { survivalRulesVersion: true } });
    if (!campaign) throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    const next = normalizeSurvivalRules({
      ...((rules as Partial<SurvivalRules>) ?? {}),
      survivalRulesVersion: campaign.survivalRulesVersion + 1,
    });
    await this.prisma.campaign.update({
      where: { id: campaignId },
      data: { survivalRules: jsonInput(next), survivalRulesVersion: next.survivalRulesVersion },
    });
    return next;
  }

  private async replaySurvivalActionAfterConflict(
    requestId: string,
    fingerprint: SurvivalActionFingerprint,
  ): Promise<AdventureState | undefined> {
    await assertCanControlCampaignCharacterWithClient(
      this.prisma,
      fingerprint.sessionId,
      fingerprint.actorUserId,
      fingerprint.combatantId,
    );
    const session = await this.prisma.adventureSession.findFirst({
      where: { id: fingerprint.sessionId, campaignId: fingerprint.campaignId },
      select: { id: true },
    });
    if (!session) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    const replay = await findPersistedSurvivalActionReplay(this.prisma, requestId, fingerprint);
    return replay;
  }

  async advanceClock(
    sessionId: string,
    userId: string,
    combatantId: string,
    durationMinutes: number,
    requestId?: string,
  ): Promise<AdventureState> {
    if (!Number.isFinite(durationMinutes)) {
      throw new CampaignAccessError('A duração precisa ser um número finito.', 400);
    }
    if (requestId) validateRequestId(requestId);
    let fingerprint: SurvivalActionFingerprint | undefined;
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        const session = await transaction.adventureSession.findUnique({
          where: { id: sessionId },
          include: { campaign: { select: { survivalRules: true, survivalRulesVersion: true } } },
        });
        if (!session) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        await assertCanControlCampaignCharacterWithClient(transaction, sessionId, userId, combatantId);
        fingerprint = {
          campaignId: session.campaignId,
          sessionId,
          actorUserId: userId,
          combatantId,
          durationMinutes,
          kind: 'CLOCK_ADVANCE',
        };
        if (requestId) {
          const replay = await findPersistedSurvivalActionReplay(transaction, requestId, fingerprint);
          if (replay) return replay;
        }
        const rules = normalizeSurvivalRules(
          isRecord(session.campaign.survivalRules)
            ? session.campaign.survivalRules as unknown as Partial<SurvivalRules>
            : null,
        );
        const duration = Math.max(0, Math.min(rules.maxActionMinutes, durationMinutes));
        if (rules.enabled) {
          const players = await transaction.combatant.findMany({
            where: { campaignId: session.campaignId, kind: 'PLAYER' },
            select: { id: true, hunger: true, thirst: true },
          });
          for (const player of players) {
            await transaction.combatant.update({
              where: { id: player.id },
              data: {
                hunger: Math.max(0, Math.min(100, Math.round(player.hunger - rules.hungerPerHour * duration / 60))),
                thirst: Math.max(0, Math.min(100, Math.round(player.thirst - rules.thirstPerHour * duration / 60))),
              },
            });
          }
        }
        await transaction.adventureSession.update({
          where: { id: sessionId },
          data: { gameMinutes: { increment: duration }, clockVersion: { increment: 1 } },
        });
        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new Error('A aventura não pôde ser recarregada.');
        const state = mapAdventureRecord(record, this.storageMode).state;
        if (requestId) {
          await transaction.adventureActionRequest.create({
            data: {
              id: randomUUID(),
              campaignId: session.campaignId,
              adventureId: sessionId,
              requestId,
              actorUserId: userId,
              kind: 'CLOCK_ADVANCE',
              result: persistedSurvivalActionResult(fingerprint, state),
            },
          });
        }
        return state;
      });
    } catch (error) {
      if (!requestId || !isPrismaUniqueConstraintError(error) || !fingerprint) throw error;
      const replay = await this.replaySurvivalActionAfterConflict(requestId, fingerprint);
      if (replay) return replay;
      throw error;
    }
  }

  async consumeFood(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity = 1,
    requestId?: string,
  ): Promise<AdventureState> {
    if (!Number.isFinite(quantity)) throw new CampaignAccessError('A quantidade precisa ser finita.', 400);
    if (requestId) validateRequestId(requestId);
    const fingerprint: SurvivalActionFingerprint = {
      campaignId, sessionId, actorUserId: userId, combatantId, itemId, quantity, kind: 'CONSUME_FOOD',
    };
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        const session = await transaction.adventureSession.findFirst({
          where: { id: sessionId, campaignId },
          select: { id: true },
        });
        if (!session) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        await assertCanControlCampaignCharacterWithClient(transaction, sessionId, userId, combatantId);
        if (requestId) {
          const replay = await findPersistedSurvivalActionReplay(transaction, requestId, fingerprint);
          if (replay) return replay;
        }
        const catalog = await transaction.campaignItem.findFirst({
          where: { id: itemId, campaignId, isActive: true },
        });
        const inventory = await transaction.adventureInventoryItem.findFirst({
          where: { combatantId, catalogItemId: itemId },
        });
        const amount = Math.max(1, Math.min(99, Math.trunc(quantity)));
        if (!catalog || !inventory || inventory.quantity < amount) {
          throw new CampaignAccessError('Alimento ou quantidade insuficiente.', 409);
        }
        const satiety =
          typeof catalog.properties === 'object' &&
          catalog.properties !== null &&
          'satiety' in catalog.properties
            ? Math.max(0, Math.min(100, Number((catalog.properties as Record<string, unknown>).satiety) || 20))
            : 20;
        if (inventory.quantity === amount) {
          await transaction.adventureInventoryItem.delete({ where: { id: inventory.id } });
        } else {
          await transaction.adventureInventoryItem.update({
            where: { id: inventory.id },
            data: { quantity: inventory.quantity - amount },
          });
        }
        const player = await transaction.combatant.findUnique({
          where: { id: combatantId },
          select: { hunger: true },
        });
        if (player) {
          await transaction.combatant.update({
            where: { id: combatantId },
            data: { hunger: Math.min(100, player.hunger + satiety * amount) },
          });
        }
        await transaction.itemMovement.create({
          data: {
            campaignId, itemId, combatantId, quantity: amount,
            operation: 'CONSUME', reason: 'Consumo de alimento', actorUserId: userId,
          },
        });
        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new Error('A aventura não pôde ser recarregada.');
        const state = mapAdventureRecord(record, this.storageMode).state;
        if (requestId) {
          await transaction.adventureActionRequest.create({
            data: {
              id: randomUUID(), campaignId, adventureId: sessionId, requestId,
              actorUserId: userId, kind: 'CONSUME_FOOD',
              result: persistedSurvivalActionResult(fingerprint, state),
            },
          });
        }
        return state;
      });
    } catch (error) {
      if (!requestId || !isPrismaUniqueConstraintError(error)) throw error;
      const replay = await this.replaySurvivalActionAfterConflict(requestId, fingerprint);
      if (replay) return replay;
      throw error;
    }
  }

  async consumeDrink(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity: number,
    requestId?: string,
  ): Promise<AdventureState> {
    if (!Number.isFinite(quantity)) throw new CampaignAccessError('A quantidade precisa ser finita.', 400);
    if (requestId) validateRequestId(requestId);
    const fingerprint: SurvivalActionFingerprint = {
      campaignId, sessionId, actorUserId: userId, combatantId, itemId, quantity, kind: 'CONSUME_DRINK',
    };
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        const session = await transaction.adventureSession.findFirst({
          where: { id: sessionId, campaignId },
          select: { id: true },
        });
        if (!session) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        await assertCanControlCampaignCharacterWithClient(transaction, sessionId, userId, combatantId);
        if (requestId) {
          const replay = await findPersistedSurvivalActionReplay(transaction, requestId, fingerprint);
          if (replay) return replay;
        }
        const inventory = await transaction.adventureInventoryItem.findFirst({
          where: { combatantId, catalogItemId: itemId },
        });
        if (!inventory || (inventory.liquidQuantity ?? 0) <= 0 || (inventory.liquidCapacity ?? 0) <= 0) {
          throw new CampaignAccessError('O recipiente está vazio ou não é válido.', 409);
        }
        const drink = Math.max(0.1, Math.min(inventory.liquidQuantity ?? 0, quantity));
        await transaction.adventureInventoryItem.update({
          where: { id: inventory.id },
          data: { liquidQuantity: (inventory.liquidQuantity ?? 0) - drink },
        });
        const catalog = await transaction.campaignItem.findFirst({ where: { id: itemId, campaignId } });
        const hydration =
          typeof catalog?.properties === 'object' &&
          catalog.properties !== null &&
          'hydration' in catalog.properties
            ? Math.max(0, Math.min(100, Number((catalog.properties as Record<string, unknown>).hydration) || 25))
            : 25;
        const player = await transaction.combatant.findUnique({
          where: { id: combatantId },
          select: { thirst: true },
        });
        if (player) {
          await transaction.combatant.update({
            where: { id: combatantId },
            data: { thirst: Math.min(100, player.thirst + hydration * (drink / (inventory.liquidCapacity ?? drink))) },
          });
        }
        await transaction.itemMovement.create({
          data: {
            campaignId, itemId, combatantId, quantity: 1, operation: 'DRINK',
            reason: `Bebida: ${drink}`, actorUserId: userId,
          },
        });
        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new Error('A aventura não pôde ser recarregada.');
        const state = mapAdventureRecord(record, this.storageMode).state;
        if (requestId) {
          await transaction.adventureActionRequest.create({
            data: {
              id: randomUUID(), campaignId, adventureId: sessionId, requestId,
              actorUserId: userId, kind: 'CONSUME_DRINK',
              result: persistedSurvivalActionResult(fingerprint, state),
            },
          });
        }
        return state;
      });
    } catch (error) {
      if (!requestId || !isPrismaUniqueConstraintError(error)) throw error;
      const replay = await this.replaySurvivalActionAfterConflict(requestId, fingerprint);
      if (replay) return replay;
      throw error;
    }
  }

  async refillContainer(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity: number,
    liquidType: string,
    requestId: string,
    contaminated = false,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    if (!Number.isFinite(quantity)) throw new CampaignAccessError('A quantidade precisa ser finita.', 400);
    const fingerprint: SurvivalActionFingerprint = {
      campaignId, sessionId, actorUserId: userId, combatantId, itemId, quantity,
      liquidType, contaminated, kind: 'REFILL_CONTAINER',
    };
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        const session = await transaction.adventureSession.findFirst({
          where: { id: sessionId, campaignId },
          select: { id: true },
        });
        if (!session) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
        await assertCanControlCampaignCharacterWithClient(transaction, sessionId, userId, combatantId);
        const replay = await findPersistedSurvivalActionReplay(transaction, requestId, fingerprint);
        if (replay) return replay;
        const inventory = await transaction.adventureInventoryItem.findFirst({
          where: { combatantId, catalogItemId: itemId },
        });
        if (!inventory || !inventory.liquidCapacity) {
          throw new CampaignAccessError('Este item não é um recipiente válido.', 404);
        }
        await transaction.adventureInventoryItem.update({
          where: { id: inventory.id },
          data: {
            liquidQuantity: Math.min(inventory.liquidCapacity, Math.max(0, (inventory.liquidQuantity ?? 0) + quantity)),
            liquidType: liquidType.trim().slice(0, 40),
            contaminated,
          },
        });
        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new Error('A aventura não pôde ser recarregada.');
        const state = mapAdventureRecord(record, this.storageMode).state;
        await transaction.adventureActionRequest.create({
          data: {
            id: randomUUID(), campaignId, adventureId: sessionId, requestId,
            actorUserId: userId, kind: 'REFILL_CONTAINER',
            result: persistedSurvivalActionResult(fingerprint, state),
          },
        });
        return state;
      });
    } catch (error) {
      if (!isPrismaUniqueConstraintError(error)) throw error;
      const replay = await this.replaySurvivalActionAfterConflict(requestId, fingerprint);
      if (replay) return replay;
      throw error;
    }
  }

  async purchaseItem(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    itemId: string,
    quantity: number,
    requestId: string,
  ): Promise<AdventureState> {
    validateRequestId(requestId);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new CampaignAccessError('A quantidade deve ser um inteiro positivo.', 400);
    }
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    try {
      return await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
        const request = await transaction.adventureActionRequest.findUnique({
          where: { campaignId_requestId: { campaignId, requestId } },
          select: { result: true, kind: true, actorUserId: true, adventureId: true },
        });
        if (request) {
          if (request.kind !== 'PURCHASE' || request.actorUserId !== userId || request.adventureId !== sessionId) {
            throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
          }
          const movement = await transaction.moneyMovement.findUnique({
            where: { campaignId_requestId: { campaignId, requestId } },
            select: { combatantId: true, itemId: true, quantity: true },
          });
          if (movement && (movement.combatantId !== combatantId ||
            movement.itemId !== itemId || movement.quantity !== quantity)) {
            throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
          }
          return readJsonRecord(request.result) as unknown as AdventureState;
        }
        const session = await transaction.adventureSession.findFirst({
          where: { id: sessionId, campaignId, status: 'ACTIVE' },
          select: { id: true },
        });
        if (!session) throw new CampaignAccessError('A aventura não está ativa para compras.', 409);
        const participant = await transaction.campaignParticipant.findUnique({
          where: { campaignId_userId: { campaignId, userId } },
          select: { id: true, status: true, role: true },
        });
        if (!participant || participant.status !== 'ACTIVE') {
          throw new CampaignAccessError('Você não participa desta campanha.', 404);
        }
        if (participant.role !== 'LEADER') {
          const locked = await transaction.campaign.findUnique({
            where: { id: campaignId },
            select: { characterAssignmentsLockedAt: true },
          });
          const assignment = await transaction.campaignCharacterAssignment.findFirst({
            where: { campaignId, combatantId, participantId: participant.id },
            select: { id: true },
          });
          if (!locked?.characterAssignmentsLockedAt || !assignment) {
            throw new CampaignAccessError('Você não controla esta ficha.', 403);
          }
        }
        const catalog = await transaction.campaignItem.findFirst({
          where: { id: itemId, campaignId, isActive: true },
        });
        if (!catalog) throw new CampaignAccessError('O item não está disponível.', 404);
        if (quantity > catalog.maxStack) {
          throw new CampaignAccessError(`A quantidade deve estar entre 1 e ${catalog.maxStack}.`, 400);
        }
        if (catalog.availableQuantity !== null && quantity > catalog.availableQuantity) {
          throw new CampaignAccessError('Estoque insuficiente.', 409);
        }
        if (catalog.basePriceBronze === null) {
          throw new CampaignAccessError('O preço deste item ainda não foi configurado em bronzes.', 409);
        }
        const total = parseBronzeAmount(catalog.basePriceBronze * BigInt(quantity));
        const wallet = await transaction.characterWallet.findFirst({ where: { campaignId, combatantId } });
        if (!wallet) throw new CampaignAccessError('A carteira da ficha não foi encontrada.', 404);
        const walletUpdated = await transaction.characterWallet.updateMany({
          where: { id: wallet.id, balanceBronze: { gte: total } },
          data: { balanceBronze: { decrement: total } },
        });
        if (walletUpdated.count !== 1) throw new CampaignAccessError('Saldo insuficiente.', 409);
        const walletAfter = await transaction.characterWallet.findUniqueOrThrow({ where: { id: wallet.id } });
        await transaction.moneyMovement.create({
          data: {
            campaignId,
            walletId: wallet.id,
            combatantId,
            amountBronze: total,
            kind: 'SPEND',
            source: 'PURCHASE',
            reason: `Compra: ${catalog.name}`,
            actorUserId: userId,
            requestId,
            balanceBeforeBronze: walletAfter.balanceBronze + total,
            balanceAfterBronze: walletAfter.balanceBronze,
            itemId,
            quantity,
          },
        });
        if (catalog.availableQuantity !== null) {
          const stockUpdated = await transaction.campaignItem.updateMany({
            where: { id: catalog.id, campaignId, availableQuantity: { gte: quantity } },
            data: { availableQuantity: { decrement: quantity } },
          });
          if (stockUpdated.count !== 1) throw new CampaignAccessError('Estoque insuficiente.', 409);
        }
        const inventory = await transaction.adventureInventoryItem.findUnique({
          where: { combatantId_catalogItemId: { combatantId, catalogItemId: itemId } },
        });
        if (inventory) {
          const inventoryUpdated = await transaction.adventureInventoryItem.updateMany({
            where: {
              id: inventory.id,
              quantity: { lte: catalog.maxStack - quantity },
            },
            data: { quantity: { increment: quantity }, weightGrams: catalog.weightGrams, liquidDensityGramsPerLiter: catalog.liquidDensityGramsPerLiter },
          });
          if (inventoryUpdated.count !== 1) {
            throw new CampaignAccessError(`O limite por pilha é ${catalog.maxStack}.`, 409);
          }
        } else {
          await transaction.adventureInventoryItem.create({
            data: {
              combatantId,
              catalogItemId: itemId,
              name: catalog.name,
              quantity,
              state: 'NORMAL',
              weightGrams: catalog.weightGrams,
              liquidDensityGramsPerLiter: catalog.liquidDensityGramsPerLiter,
            },
          });
        }
        await transaction.itemMovement.create({
          data: {
            campaignId,
            itemId,
            combatantId,
            quantity,
            operation: 'PURCHASE',
            reason: `Compra por ${total.toString()} bronzes`,
            actorUserId: userId,
            requestId,
            amountBronze: total,
          },
        });
        const record = await this.loadAdventure(sessionId, userId, transaction);
        if (!record) throw new Error('A aventura não pôde ser recarregada.');
        const state = mapAdventureRecord(record, this.storageMode).state;
        assertCarryLoadAllowed(state, combatantId);
        await transaction.adventureActionRequest.create({
          data: { id: randomUUID(), campaignId, adventureId: sessionId, requestId, actorUserId: userId, kind: 'PURCHASE', result: jsonInput(state) },
        });
        return state;
      });
    } catch (error) {
      if (!isPrismaUniqueConstraintError(error)) throw error;
      const request = await this.prisma.adventureActionRequest.findUnique({
        where: { campaignId_requestId: { campaignId, requestId } },
        select: { result: true, kind: true, actorUserId: true, adventureId: true },
      });
      const movement = await this.prisma.moneyMovement.findUnique({
        where: { campaignId_requestId: { campaignId, requestId } },
        select: { combatantId: true, itemId: true, quantity: true },
      });
      if (!request || request.kind !== 'PURCHASE' || request.actorUserId !== userId ||
        request.adventureId !== sessionId || !movement || movement.combatantId !== combatantId ||
        movement.itemId !== itemId || movement.quantity !== quantity) {
        throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
      }
      return readJsonRecord(request.result) as unknown as AdventureState;
    }
  }

  async getActionRequest(
    adventureId: string,
    campaignId: string,
    requestId: string,
    actorUserId: string,
  ): Promise<AdventureState | undefined> {
    const record = await this.prisma.adventureActionRequest.findUnique({
      where: {
        campaignId_requestId: { campaignId, requestId },
      },
      select: { result: true, adventureId: true, actorUserId: true, kind: true },
    });
    if (!record) return undefined;
    if (
      record.adventureId !== adventureId ||
      record.actorUserId !== actorUserId ||
      (record.kind !== 'COMBAT_ACTION' && record.kind !== 'NARRATIVE_ACTION')
    ) {
      throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
    }
    return readJsonRecord(record.result) as unknown as AdventureState;
  }

  async reserveCombatTurn(
    sessionId: string,
    ownerId: string,
    combatantId: string,
    requestId: string,
  ): Promise<CombatState> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const membership = await transaction.campaignParticipant.findFirst({
        where: {
          status: 'ACTIVE',
          userId: ownerId,
          campaign: { sessions: { some: { id: sessionId } } },
        },
        select: { id: true },
      });
      if (!membership) throw new CampaignAccessError('Você não participa desta campanha.', 404);
      const combat = await transaction.adventureCombat.findFirst({
        where: { sessionId, status: 'ACTIVE' },
      });
      if (!combat) throw new CampaignAccessError('Não existe um combate ativo.', 409);
      const state = readJsonRecord(combat.state) as unknown as CombatState;
      if (state.reservedRequestId) {
        throw new CampaignAccessError('Este turno já está reservado por outra ação.', 409);
      }
      const now = new Date();
      const reserved = await transaction.adventureCombat.updateMany({
        where: {
          id: combat.id,
          status: 'ACTIVE',
          version: combat.version,
          reservedRequestId: null,
        },
        data: {
          reservedByUserId: ownerId,
          reservedCombatantId: combatantId,
          reservedRequestId: requestId,
          reservedVersion: combat.version,
          reservedAt: now,
          state: jsonInput({
            ...state,
            reservedByUserId: ownerId,
            reservedCombatantId: combatantId,
            reservedRequestId: requestId,
            reservedVersion: combat.version,
            reservedAt: now.toISOString(),
          }),
        },
      });
      if (reserved.count !== 1) {
        throw new CampaignAccessError('O combate mudou durante a operação.', 409);
      }
      return {
        ...state,
        reservedByUserId: ownerId,
        reservedCombatantId: combatantId,
        reservedRequestId: requestId,
        reservedVersion: combat.version,
        reservedAt: now.toISOString(),
      };
    });
  }

  async releaseCombatTurn(sessionId: string, ownerId: string, requestId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const rows = await transaction.adventureCombat.findMany({
        where: {
          sessionId,
          status: 'ACTIVE',
          reservedByUserId: ownerId,
          reservedRequestId: requestId,
        },
      });
      for (const row of rows) {
        const state = readJsonRecord(row.state) as unknown as CombatState;
        await transaction.adventureCombat.update({
          where: { id: row.id },
          data: {
            reservedByUserId: null,
            reservedCombatantId: null,
            reservedRequestId: null,
            reservedVersion: null,
            reservedAt: null,
            state: jsonInput({
              ...state,
              reservedByUserId: undefined,
              reservedCombatantId: undefined,
              reservedRequestId: undefined,
              reservedVersion: undefined,
              reservedAt: undefined,
            }),
          },
        });
      }
    });
  }

  async getDefaultRules(): Promise<GameRules> {
    const record = await this.prisma.ruleSet.findFirst({
      where: { isDefault: true },
      orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
      include: {
        attributes: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        skills: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        difficulties: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        weapons: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
      },
    });

    if (!record) {
      throw new MissingDefaultRulesError();
    }

    const rules = mapRuleSet(record);

    validateGameRules(rules);
    return rules;
  }

  async updateDefaultRuleAttributes(userId: string, input: unknown): Promise<GameRules> {
    if (!await this.isGlobalAdministrator(userId)) {
      throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    }

    const attributes = parseRuleAttributes(input);
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const current: EditableRuleSetRecord | null = await transaction.ruleSet.findFirst({
        where: { isDefault: true },
        orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
        include: {
          attributes: true,
          skills: true,
          difficulties: true,
          weapons: true,
        },
      });
      if (!current) throw new MissingDefaultRulesError();

      const activeCodes = new Set(current.attributes
        .filter((attribute) => attribute.isActive)
        .map((attribute) => attribute.code));
      if ([...activeCodes].some((code) => !attributes.some((attribute) => attribute.code === code))) {
        throw new RangeError('A remoção de atributos existentes não é permitida.');
      }

      const currentRules = mapRuleSet({
        ...current,
        attributes: current.attributes.filter((attribute) => attribute.isActive),
        skills: current.skills.filter((skill) => skill.isActive),
        difficulties: current.difficulties.filter((difficulty) => difficulty.isActive),
        weapons: current.weapons.filter((weapon) => weapon.isActive),
      });
      const nextRules: GameRules = {
        ...currentRules,
        id: `${current.id}-v${current.version + 1}`,
        slug: `${current.slug}-v${current.version + 1}`,
        version: current.version + 1,
        attributes,
      };
      validateEditableRules(nextRules);

      const changesByCode = new Map(attributes.map((attribute) => [attribute.code, attribute]));
      await transaction.ruleSet.update({
        where: { id: current.id },
        data: { isDefault: false },
      });
      const created = await transaction.ruleSet.create({
        data: {
          slug: nextRules.slug,
          name: current.name,
          version: nextRules.version,
          isDefault: true,
          creationAttributePoints: current.creationAttributePoints,
          creationSkillPoints: current.creationSkillPoints,
          startingLevel: current.startingLevel,
          hpBase: current.hpBase,
          hpPerAttribute: current.hpPerAttribute,
          hpPerLevel: current.hpPerLevel,
          hpAttributeCode: current.hpAttributeCode,
          defenseBase: current.defenseBase,
          defenseAttributeCode: current.defenseAttributeCode,
          initiativeAttributeCode: current.initiativeAttributeCode,
          initiativeSkillCode: current.initiativeSkillCode,
          criticalMargin: current.criticalMargin,
          attributes: {
            create: [
              ...current.attributes.map((attribute) => ({
                code: attribute.code,
                name: changesByCode.get(attribute.code)?.name ?? attribute.name,
                description: changesByCode.get(attribute.code)?.description ?? attribute.description,
                minValue: changesByCode.get(attribute.code)?.minValue ?? attribute.minValue,
                maxValue: changesByCode.get(attribute.code)?.maxValue ?? attribute.maxValue,
                maxAtCreation: changesByCode.get(attribute.code)?.maxAtCreation ?? attribute.maxAtCreation,
                sortOrder: changesByCode.get(attribute.code)?.sortOrder ?? attribute.sortOrder,
                isActive: attribute.isActive,
              })),
              ...attributes
                .filter((attribute) => !current.attributes.some((existing) => existing.code === attribute.code))
                .map((attribute) => ({ ...attribute, isActive: true })),
            ],
          },
          skills: {
            create: current.skills.map((skill) => ({
              code: skill.code,
              name: skill.name,
              description: skill.description,
              defaultAttributeCode: skill.defaultAttributeCode,
              minRank: skill.minRank,
              maxRank: skill.maxRank,
              maxAtCreation: skill.maxAtCreation,
              sortOrder: skill.sortOrder,
              isActive: skill.isActive,
            })),
          },
          difficulties: {
            create: current.difficulties.map((difficulty) => ({
              code: difficulty.code,
              name: difficulty.name,
              targetNumber: difficulty.targetNumber,
              sortOrder: difficulty.sortOrder,
              isActive: difficulty.isActive,
            })),
          },
          weapons: {
            create: current.weapons.map((weapon) => ({
              code: weapon.code,
              name: weapon.name,
              attackStyle: weapon.attackStyle,
              attackAttributeCode: weapon.attackAttributeCode,
              attackSkillCode: weapon.attackSkillCode,
              rangeBand: weapon.rangeBand,
              damageDice: weapon.damageDice,
              damageDieSides: weapon.damageDieSides,
              sortOrder: weapon.sortOrder,
              isActive: weapon.isActive,
            })),
          },
        },
      });
      const saved = await transaction.ruleSet.findUnique({
        where: { id: created.id },
        include: {
          attributes: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          skills: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          difficulties: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          weapons: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        },
      });
      if (!saved) throw new Error('O novo conjunto de regras não pôde ser recuperado.');
      return mapRuleSet(saved);
    });
  }

  async updateDefaultRuleSkills(userId: string, input: unknown): Promise<GameRules> {
    if (!await this.isGlobalAdministrator(userId)) {
      throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    }

    const skills = parseRuleSkills(input);
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const current: EditableRuleSetRecord | null = await transaction.ruleSet.findFirst({
        where: { isDefault: true },
        orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
        include: {
          attributes: true,
          skills: true,
          difficulties: true,
          weapons: true,
        },
      });
      if (!current) throw new MissingDefaultRulesError();

      const activeCodes = new Set(current.skills
        .filter((skill) => skill.isActive)
        .map((skill) => skill.code));
      if ([...activeCodes].some((code) => !skills.some((skill) => skill.code === code))) {
        throw new RangeError('A remoção de perícias existentes não é permitida.');
      }

      const currentRules = mapRuleSet({
        ...current,
        attributes: current.attributes.filter((attribute) => attribute.isActive),
        skills: current.skills.filter((skill) => skill.isActive),
        difficulties: current.difficulties.filter((difficulty) => difficulty.isActive),
        weapons: current.weapons.filter((weapon) => weapon.isActive),
      });
      const nextRules: GameRules = {
        ...currentRules,
        id: `${current.id}-v${current.version + 1}`,
        slug: `${current.slug}-v${current.version + 1}`,
        version: current.version + 1,
        skills,
      };
      validateEditableRules(nextRules);

      const changesByCode = new Map(skills.map((skill) => [skill.code, skill]));
      await transaction.ruleSet.update({
        where: { id: current.id },
        data: { isDefault: false },
      });
      const created = await transaction.ruleSet.create({
        data: {
          slug: nextRules.slug,
          name: current.name,
          version: nextRules.version,
          isDefault: true,
          creationAttributePoints: current.creationAttributePoints,
          creationSkillPoints: current.creationSkillPoints,
          startingLevel: current.startingLevel,
          hpBase: current.hpBase,
          hpPerAttribute: current.hpPerAttribute,
          hpPerLevel: current.hpPerLevel,
          hpAttributeCode: current.hpAttributeCode,
          defenseBase: current.defenseBase,
          defenseAttributeCode: current.defenseAttributeCode,
          initiativeAttributeCode: current.initiativeAttributeCode,
          initiativeSkillCode: current.initiativeSkillCode,
          criticalMargin: current.criticalMargin,
          attributes: {
            create: current.attributes.map((attribute) => ({
              code: attribute.code,
              name: attribute.name,
              description: attribute.description,
              minValue: attribute.minValue,
              maxValue: attribute.maxValue,
              maxAtCreation: attribute.maxAtCreation,
              sortOrder: attribute.sortOrder,
              isActive: attribute.isActive,
            })),
          },
          skills: {
            create: [
              ...current.skills.map((skill) => ({
                code: skill.code,
                name: changesByCode.get(skill.code)?.name ?? skill.name,
                description: changesByCode.get(skill.code)?.description ?? skill.description,
                defaultAttributeCode: changesByCode.get(skill.code)?.defaultAttributeCode ?? skill.defaultAttributeCode,
                minRank: changesByCode.get(skill.code)?.minRank ?? skill.minRank,
                maxRank: changesByCode.get(skill.code)?.maxRank ?? skill.maxRank,
                maxAtCreation: changesByCode.get(skill.code)?.maxAtCreation ?? skill.maxAtCreation,
                sortOrder: changesByCode.get(skill.code)?.sortOrder ?? skill.sortOrder,
                isActive: skill.isActive,
              })),
              ...skills
                .filter((skill) => !current.skills.some((existing) => existing.code === skill.code))
                .map((skill) => ({ ...skill, isActive: true })),
            ],
          },
          difficulties: {
            create: current.difficulties.map((difficulty) => ({
              code: difficulty.code,
              name: difficulty.name,
              targetNumber: difficulty.targetNumber,
              sortOrder: difficulty.sortOrder,
              isActive: difficulty.isActive,
            })),
          },
          weapons: {
            create: current.weapons.map((weapon) => ({
              code: weapon.code,
              name: weapon.name,
              attackStyle: weapon.attackStyle,
              attackAttributeCode: weapon.attackAttributeCode,
              attackSkillCode: weapon.attackSkillCode,
              rangeBand: weapon.rangeBand,
              damageDice: weapon.damageDice,
              damageDieSides: weapon.damageDieSides,
              sortOrder: weapon.sortOrder,
              isActive: weapon.isActive,
            })),
          },
        },
      });
      const saved = await transaction.ruleSet.findUnique({
        where: { id: created.id },
        include: {
          attributes: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          skills: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          difficulties: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          weapons: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        },
      });
      if (!saved) throw new Error('O novo conjunto de regras não pôde ser recuperado.');
      return mapRuleSet(saved);
    });
  }

  async updateDefaultRuleConfiguration(userId: string, input: unknown): Promise<GameRules> {
    if (!await this.isGlobalAdministrator(userId)) {
      throw new CampaignAccessError('Acesso administrativo global exclusivo.', 403);
    }
    const configuration = parseRuleConfiguration(input);
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const current: EditableRuleSetRecord | null = await transaction.ruleSet.findFirst({
        where: { isDefault: true },
        orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
        include: {
          attributes: true,
          skills: true,
          difficulties: true,
          weapons: true,
        },
      });
      if (!current) throw new MissingDefaultRulesError();
      const currentRules = mapRuleSet({
        ...current,
        attributes: current.attributes.filter((attribute) => attribute.isActive),
        skills: current.skills.filter((skill) => skill.isActive),
        difficulties: current.difficulties.filter((difficulty) => difficulty.isActive),
        weapons: current.weapons.filter((weapon) => weapon.isActive),
      });
      const nextRules: GameRules = {
        ...currentRules,
        id: `${current.id}-v${current.version + 1}`,
        slug: `${current.slug}-v${current.version + 1}`,
        version: current.version + 1,
        ...configuration,
      };
      validateEditableRules(nextRules);
      await transaction.ruleSet.update({
        where: { id: current.id },
        data: { isDefault: false },
      });
      const created = await transaction.ruleSet.create({
        data: {
          slug: nextRules.slug,
          name: current.name,
          version: nextRules.version,
          isDefault: true,
          ...configuration,
          attributes: {
            create: current.attributes.map((attribute) => ({
              code: attribute.code,
              name: attribute.name,
              description: attribute.description,
              minValue: attribute.minValue,
              maxValue: attribute.maxValue,
              maxAtCreation: attribute.maxAtCreation,
              sortOrder: attribute.sortOrder,
              isActive: attribute.isActive,
            })),
          },
          skills: {
            create: current.skills.map((skill) => ({
              code: skill.code,
              name: skill.name,
              description: skill.description,
              defaultAttributeCode: skill.defaultAttributeCode,
              minRank: skill.minRank,
              maxRank: skill.maxRank,
              maxAtCreation: skill.maxAtCreation,
              sortOrder: skill.sortOrder,
              isActive: skill.isActive,
            })),
          },
          difficulties: {
            create: current.difficulties.map((difficulty) => ({
              code: difficulty.code,
              name: difficulty.name,
              targetNumber: difficulty.targetNumber,
              sortOrder: difficulty.sortOrder,
              isActive: difficulty.isActive,
            })),
          },
          weapons: {
            create: current.weapons.map((weapon) => ({
              code: weapon.code,
              name: weapon.name,
              attackStyle: weapon.attackStyle,
              attackAttributeCode: weapon.attackAttributeCode,
              attackSkillCode: weapon.attackSkillCode,
              rangeBand: weapon.rangeBand,
              damageDice: weapon.damageDice,
              damageDieSides: weapon.damageDieSides,
              sortOrder: weapon.sortOrder,
              isActive: weapon.isActive,
            })),
          },
        },
      });
      const saved = await transaction.ruleSet.findUnique({
        where: { id: created.id },
        include: {
          attributes: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          skills: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          difficulties: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          weapons: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        },
      });
      if (!saved) throw new Error('O novo conjunto de regras não pôde ser recuperado.');
      return mapRuleSet(saved);
    });
  }

  async createCombatant(
    combatant: CombatantSheet,
    rules: GameRules,
    ownerId: string,
  ): Promise<CombatantSheet> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const saved = await transaction.combatant.create({
        data: {
          id: combatant.id,
          name: combatant.name,
          ownerId,
          kind: combatant.kind,
          level: combatant.level,
          currentHp: combatant.currentHp,
          maxHp: combatant.maxHp,
          armorBonus: combatant.armorBonus,
          shieldBonus: combatant.shieldBonus,
          ruleSetId: rules.id,
          attributes: {
            create: Object.entries(combatant.attributes).map(([code, value]) => ({
              code,
              value,
            })),
          },
          skills: {
            create: Object.entries(combatant.skills).map(([code, rank]) => ({
              code,
              rank,
            })),
          },
        },
        include: { attributes: true, skills: true },
      });

      await transaction.gameAction.create({
        data: {
          combatantId: saved.id,
          kind: 'CHARACTER_CREATED',
          rulesetVersion: rules.version,
          payload: {
            name: saved.name,
            kind: saved.kind,
            attributes: combatant.attributes,
            skills: combatant.skills,
          },
        },
      });

      return mapCombatant(saved, rules);
    });
  }

  async getCombatant(id: string, ownerId: string): Promise<CombatantSheet | undefined> {
    const record = await this.prisma.combatant.findFirst({
      where: { id, ownerId },
      include: {
        attributes: true,
        skills: true,
        ruleSet: {
          include: {
            attributes: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
            skills: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
            difficulties: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
            weapons: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          },
        },
      },
    });
    return record ? mapCombatant(record, mapRuleSet(record.ruleSet)) : undefined;
  }

  async listAvailableCharacters(ownerId: string): Promise<CombatantSheet[]> {
    const records: AvailableCharacterRecord[] = await this.prisma.combatant.findMany({
      where: { ownerId, kind: 'PLAYER', campaignId: null },
      include: {
        attributes: true,
        skills: true,
        inventory: true,
        ruleSet: { include: ruleSetInclude },
      },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((record) => mapCombatant(record, mapRuleSet(record.ruleSet)));
  }

  async listOwnedCharacters(ownerId: string): Promise<CombatantSheet[]> {
    const records: AvailableCharacterRecord[] = await this.prisma.combatant.findMany({
      where: { ownerId, kind: 'PLAYER' },
      include: {
        attributes: true,
        skills: true,
        inventory: true,
        ruleSet: { include: ruleSetInclude },
      },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((record) => mapCombatant(record, mapRuleSet(record.ruleSet)));
  }

  async deleteOwnedCharacter(characterId: string, ownerId: string): Promise<boolean> {
    const character = await this.prisma.combatant.findFirst({
      where: { id: characterId, ownerId, kind: 'PLAYER' },
      select: { campaignId: true },
    });
    if (!character) return false;
    if (character.campaignId !== null) {
      throw new CampaignAccessError('Esta ficha está sendo usada em uma campanha e não pode ser excluída.', 409);
    }
    const result = await this.prisma.combatant.deleteMany({
      where: { id: characterId, ownerId, kind: 'PLAYER' },
    });
    return result.count === 1;
  }

  async deleteCampaign(campaignId: string, ownerId: string): Promise<void> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId: ownerId } },
      select: { role: true, status: true },
    });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode excluir esta campanha.', 403);
    }
    const sessions = await this.prisma.adventureSession.findMany({
      where: { campaignId },
      select: { status: true },
    });
    if (
      sessions.length === 0 ||
      sessions.some((session) => session.status === 'ACTIVE')
    ) {
      throw new CampaignAccessError('Somente campanhas encerradas podem ser excluídas.', 409);
    }
    await this.prisma.campaign.delete({ where: { id: campaignId } });
  }

  async listAdventures(ownerId: string): Promise<AdventureListItem[]> {
    const records: AdventureListRecord[] = await this.prisma.adventureSession.findMany({
      where: {
        campaign: {
          participants: { some: { userId: ownerId, status: 'ACTIVE' } },
        },
      },
      include: {
        campaign: {
          include: {
            combatants: {
              where: { kind: 'PLAYER' },
              select: { name: true },
            },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return records.flatMap((record) => {
      const character = record.campaign.combatants[0];
      return character
        ? [{
            campaignId: record.campaignId,
            sessionId: record.id,
            campaignName: record.campaign.name,
            theme: record.theme,
            characterName: character.name,
            status: record.status,
            updatedAt: record.updatedAt.toISOString(),
          }]
        : [];
    });
  }

  async getAdventure(sessionId: string, ownerId: string): Promise<AdventureRepositoryResult | undefined> {
    const record = await this.loadAdventure(sessionId, ownerId);
    return record ? mapAdventureRecord(record, this.storageMode) : undefined;
  }

  async listCampaignCreatures(
    campaignId: string,
    ownerId: string,
  ): Promise<CampaignCreatureLibraryEntry[]> {
    const participant = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId: ownerId } },
      select: { status: true },
    });
    if (participant?.status !== 'ACTIVE') {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    const records: Array<{
      id: string;
      campaignId: string;
      kind: 'PLAYER' | 'NPC' | 'MONSTER';
      name: string;
      source: string;
      createdByUserId: string | null;
      currentVersion: number;
      createdAt: Date;
      updatedAt: Date;
      versions: Array<{ version: number; snapshot: Prisma.JsonValue }>;
    }> = await this.prisma.campaignCreature.findMany({
      where: { campaignId },
      include: { versions: { orderBy: { version: 'desc' } } },
      orderBy: { updatedAt: 'desc' },
    });
    return records.map((record) => {
      const version = record.versions.find((item) => item.version === record.currentVersion);
      if (!version) throw new Error('A biblioteca contém uma criatura sem a versão ativa.');
      if (record.kind !== 'NPC' && record.kind !== 'MONSTER') {
        throw new Error('A biblioteca contém um tipo de criatura inválido.');
      }
      if (record.source !== 'AI' && record.source !== 'MANUAL') {
        throw new Error('A biblioteca contém uma origem de criatura inválida.');
      }
      const snapshot = readCreatureSnapshot(version.snapshot);
      return {
        id: record.id,
        campaignId: record.campaignId,
        kind: record.kind,
        name: record.name,
        currentVersion: record.currentVersion,
        source: record.source,
        createdByUserId: record.createdByUserId ?? undefined,
        createdAt: record.createdAt.toISOString(),
        snapshot: toPublicCreatureSnapshot(snapshot),
      };
    });
  }

  async instantiateCampaignCreature(
    sessionId: string,
    ownerId: string,
    creatureId: string,
    requestId: string,
  ): Promise<AdventureRepositoryResult> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const session = await transaction.adventureSession.findUnique({
        where: { id: sessionId },
        select: {
          id: true,
          campaignId: true,
          status: true,
          campaign: {
            select: {
              ruleSetId: true,
              ruleSet: { select: { version: true } },
            },
          },
        },
      });
      if (!session || session.status !== 'ACTIVE') {
        throw new CampaignAccessError('A aventura não está disponível para continuar.', 409);
      }
      const participant = await transaction.campaignParticipant.findUnique({
        where: { campaignId_userId: { campaignId: session.campaignId, userId: ownerId } },
        select: { role: true, status: true },
      });
      if (participant?.status !== 'ACTIVE') {
        throw new CampaignAccessError('Você não participa desta campanha.', 404);
      }
      if (participant.role !== 'LEADER') {
        throw new CampaignAccessError('Somente o líder pode criar instâncias da biblioteca.', 403);
      }
      validateRequestId(requestId);
      await transaction.$queryRaw<Array<{ pg_advisory_xact_lock: null }>>(Prisma.sql`
        SELECT pg_advisory_xact_lock(
          hashtextextended(${session.campaignId}, 0) # hashtextextended(${requestId}, 1)
        )
      `);

      const existing = await transaction.adventureCreatureInstance.findUnique({
        where: {
          campaignId_requestId: {
            campaignId: session.campaignId,
            requestId,
          },
        },
        select: {
          adventureId: true,
          creatureId: true,
          createdByUserId: true,
        },
      });
      if (existing) {
        if (
          existing.adventureId !== sessionId ||
          existing.creatureId !== creatureId ||
          existing.createdByUserId !== ownerId
        ) {
          throw new CampaignAccessError('O requestId já foi usado por outra operação de criatura.', 409);
        }
        const replay = await this.loadAdventure(sessionId, ownerId, transaction);
        if (!replay) throw new CampaignAccessError('A aventura solicitada não foi encontrada.', 404);
        return mapAdventureRecord(replay, this.storageMode);
      }

      const definition = await transaction.campaignCreature.findFirst({
        where: { id: creatureId, campaignId: session.campaignId },
        select: { id: true, name: true, kind: true, currentVersion: true },
      });
      if (!definition) {
        throw new CampaignAccessError('A criatura não existe na biblioteca desta campanha.', 404);
      }
      const version = await transaction.campaignCreatureVersion.findFirst({
        where: {
          campaignId: session.campaignId,
          creatureId: definition.id,
          version: definition.currentVersion,
        },
        select: { id: true, snapshot: true },
      });
      if (!version) throw new Error('A criatura não possui a versão ativa persistida.');
      const snapshot = readCreatureSnapshot(version.snapshot);
      if (
        snapshot.identity.name !== definition.name ||
        snapshot.identity.kind !== definition.kind
      ) {
        throw new Error('A versão ativa da criatura não corresponde ao cadastro da biblioteca.');
      }
      const input = makeCreatureCombatantInput(snapshot, requestId);
      assertAdventureCreatureInput(input);
      await createAdventureCombatant(
        transaction,
        input,
        session.campaign.ruleSetId,
        session.campaignId,
        ownerId,
      );
      await createAdventureCreatureInstance(
        transaction,
        input,
        sessionId,
        session.campaignId,
        ownerId,
        definition.id,
        version.id,
        'MANUAL',
      );
      await transaction.gameAction.create({
        data: {
          campaignId: session.campaignId,
          combatantId: input.sheet.id,
          kind: 'NPC_INSTANCE_CREATED',
          rulesetVersion: session.campaign.ruleSet.version,
          payload: jsonInput({ creatureId: definition.id, creatureVersionId: version.id }),
        },
      });
      await transaction.storyEvent.create({
        data: {
          sessionId,
          type: input.sheet.kind,
          title: input.sheet.name,
          description: input.description,
          data: jsonInput({ combatantId: input.sheet.id }),
        },
      });
      const record = await this.loadAdventure(sessionId, ownerId, transaction);
      if (!record) throw new Error('A instância criada não pôde ser recuperada.');
      return mapAdventureRecord(record, this.storageMode);
    });
  }

  async createAdventure(input: CreateAdventureInput): Promise<AdventureRepositoryResult> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const globalProgression = await readPrismaGlobalProgressionRules(transaction);
      const characterIds = input.characterIds?.length ? input.characterIds : [input.characterId];
      if (
        new Set(characterIds).size !== characterIds.length ||
        !characterIds.includes(input.characterId)
      ) {
        throw new CampaignAccessError('A lista de personagens selecionados é inválida.', 400);
      }
      const characters: Array<{
        id: string;
        kind: string;
        campaignId: string | null;
        ruleSetId: string;
        ownerId: string | null;
      }> = await transaction.combatant.findMany({
        where: { id: { in: characterIds } },
        select: { id: true, kind: true, campaignId: true, ruleSetId: true, ownerId: true },
      });

      if (
        characters.length !== characterIds.length ||
        characters.some((character) =>
          character.kind !== 'PLAYER' ||
          character.ownerId !== input.ownerId ||
          character.campaignId !== null ||
          character.ruleSetId !== input.rules.id)
      ) {
        throw new CampaignAccessError('Um dos personagens selecionados não está disponível para uma nova aventura.', 409);
      }
      const charactersById = new Map(characters.map((character) => [character.id, character]));
      const orderedCharacters = characterIds.map((id) => {
        const character = charactersById.get(id);
        if (!character) {
          throw new CampaignAccessError('Um dos personagens selecionados não está disponível para uma nova aventura.', 409);
        }
        return character;
      });

      const campaign = await transaction.campaign.create({
        data: {
          id: input.campaignId,
          name: input.campaignName,
          ruleSetId: input.rules.id,
          ownerId: input.ownerId,
          progressionRules: jsonInput(globalProgression),
        },
      });
      await transaction.campaignParticipant.create({
        data: {
          campaignId: campaign.id,
          userId: input.ownerId,
          role: 'LEADER',
          status: 'ACTIVE',
        },
      });
      const linkedCharacters = await transaction.combatant.updateMany({
        where: {
          id: { in: characterIds },
          kind: 'PLAYER',
          campaignId: null,
          ruleSetId: input.rules.id,
          ownerId: input.ownerId,
        },
        data: { campaignId: campaign.id },
      });
      if (linkedCharacters.count !== characterIds.length) {
        throw new CampaignAccessError('Um dos personagens selecionados já foi associado a outra aventura.', 409);
      }
      await transaction.characterWallet.createMany({
        data: orderedCharacters.map((character) => ({
          campaignId: campaign.id,
          combatantId: character.id,
          balanceBronze: 0n,
        })),
      });

      const campaignItems: CampaignItem[] = (await transaction.campaignItem.findMany({
        where: { campaignId: campaign.id, isActive: true },
      })).map(mapCampaignItem);
      const kitRules = normalizeSurvivalRules(
        isRecord(campaign.survivalRules)
          ? campaign.survivalRules as unknown as Partial<SurvivalRules>
          : null,
      );
      const initialKitRows: Array<{
        id: string;
        combatantId: string;
        catalogItemId: string;
        name: string;
        quantity: number;
        state: string;
        weightGrams: number | null;
        liquidDensityGramsPerLiter: number | null;
        liquidCapacity?: number;
        liquidQuantity?: number;
        liquidType?: string;
        contaminated?: boolean;
      }> = [];
      const initialKitRowsByCharacterItem = new Map<string, (typeof initialKitRows)[number]>();
      const kitStockUsage = new Map<string, number>();
      if (kitRules.initialKitEnabled) {
        for (const character of orderedCharacters) {
          for (const kitItem of kitRules.initialKit) {
            const catalogItem = campaignItems.find((item) =>
              item.isActive &&
              item.name.toLocaleLowerCase() === kitItem.catalogItemName.toLocaleLowerCase(),
            );
            if (!catalogItem) continue;
            if (!Number.isSafeInteger(kitItem.quantity) || kitItem.quantity < 1) {
              throw new CampaignAccessError('O kit inicial excede a quantidade permitida para um item.', 409);
            }
            const rowKey = `${character.id}:${catalogItem.id}`;
            const existingKitRow = initialKitRowsByCharacterItem.get(rowKey);
            const totalQuantity = (existingKitRow?.quantity ?? 0) + kitItem.quantity;
            if (totalQuantity > catalogItem.maxStack) {
              throw new CampaignAccessError('O kit inicial excede a quantidade permitida para um item.', 409);
            }
            const container = catalogItem.category.toLocaleUpperCase().includes('CANTIL') ||
              catalogItem.properties?.kind === 'CONTAINER';
            if (existingKitRow) {
              existingKitRow.quantity = totalQuantity;
            } else {
              initialKitRowsByCharacterItem.set(rowKey, {
                id: randomUUID(),
                combatantId: character.id,
                catalogItemId: catalogItem.id,
                name: catalogItem.name,
                quantity: kitItem.quantity,
                state: 'NORMAL',
                weightGrams: catalogItem.weightGrams ?? null,
                liquidDensityGramsPerLiter: catalogItem.liquidDensityGramsPerLiter ?? null,
                ...(container
                  ? {
                      liquidCapacity: typeof catalogItem.properties?.capacity === 'number'
                        ? catalogItem.properties.capacity
                        : 1,
                      liquidQuantity: typeof catalogItem.properties?.capacity === 'number'
                        ? catalogItem.properties.capacity
                        : 1,
                      liquidType: 'Água',
                      contaminated: false,
                    }
                  : {}),
              });
            }
            kitStockUsage.set(
              catalogItem.id,
              (kitStockUsage.get(catalogItem.id) ?? 0) + kitItem.quantity,
            );
          }
        }
        initialKitRows.push(...initialKitRowsByCharacterItem.values());
      }
      for (const [itemId, quantity] of kitStockUsage) {
        const catalogItem = campaignItems.find((item) => item.id === itemId);
        if (
          catalogItem?.availableQuantity !== undefined &&
          quantity > catalogItem.availableQuantity
        ) {
          throw new CampaignAccessError('Estoque insuficiente para conceder o kit inicial.', 409);
        }
        if (catalogItem?.availableQuantity !== undefined) {
          const updatedStock = await transaction.campaignItem.updateMany({
            where: {
              id: itemId,
              campaignId: campaign.id,
              isActive: true,
              availableQuantity: { gte: quantity },
            },
            data: { availableQuantity: { decrement: quantity } },
          });
          if (updatedStock.count !== 1) {
            throw new CampaignAccessError('Estoque insuficiente para conceder o kit inicial.', 409);
          }
        }
      }
      if (initialKitRows.length > 0) {
        await transaction.adventureInventoryItem.createMany({ data: initialKitRows });
      }

      await transaction.adventureSession.create({
        data: {
          id: input.sessionId,
          campaignId: campaign.id,
          theme: input.theme,
          summary: input.summary,
          currentScene: input.openingNarration,
        },
      });

      if (input.combatant) {
        await createAdventureCombatant(
          transaction,
          input.combatant,
          input.rules.id,
          campaign.id,
          input.ownerId,
        );
        const definition = await createCampaignCreatureDefinition(
          transaction,
          input.combatant,
          campaign.id,
          input.ownerId,
        );
        await createAdventureCreatureInstance(
          transaction,
          input.combatant,
          input.sessionId,
          campaign.id,
          input.ownerId,
          definition.creatureId,
          definition.versionId,
          'AI',
        );
        await transaction.gameAction.create({
          data: {
            campaignId: campaign.id,
            combatantId: input.combatant.sheet.id,
            kind: 'NPC_CREATED',
            rulesetVersion: input.rules.version,
            payload: jsonInput({ creatureId: input.combatant.sheet.id, kind: input.combatant.sheet.kind }),
          },
        });
      }

      await transaction.adventureMessage.createMany({
        data: [
          {
            sessionId: input.sessionId,
            actorCombatantId: input.characterId,
            role: 'PLAYER',
            content: input.playerMessage,
          },
          { sessionId: input.sessionId, role: 'GM', content: input.openingNarration },
        ],
      });

      const events = input.combatant
        ? [
            ...input.events,
            combatantStoryEvent(input.combatant),
          ]
        : input.events;
      for (const event of events) {
        await transaction.storyEvent.create({
          data: {
            sessionId: input.sessionId,
            type: event.type,
            title: event.title,
            description: event.description,
            ...(event.data ? { data: jsonInput(event.data) } : {}),
          },
        });
      }

      const record = await this.loadAdventure(input.sessionId, input.ownerId, transaction);
      if (!record) {
        throw new Error('A aventura criada não pôde ser recuperada.');
      }
      return mapAdventureRecord(record, this.storageMode);
    });
  }

  async appendAdventureTurn(
    input: AppendAdventureTurnInput,
  ): Promise<AdventureRepositoryResult> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const session = await transaction.adventureSession.findUnique({
        where: { id: input.sessionId },
        select: {
          status: true,
          campaignId: true,
          gameMinutes: true,
          clockVersion: true,
          campaign: {
            select: {
              characterAssignmentsLockedAt: true,
              ruleSet: { select: { version: true } },
              survivalRules: true,
            },
          },
        },
      });

      if (!session || session.status !== 'ACTIVE') {
        throw new Error('A aventura não está disponível para continuar.');
      }
      const membership = await transaction.campaignParticipant.findUnique({
        where: {
          campaignId_userId: {
            campaignId: session.campaignId,
            userId: input.ownerId,
          },
        },
        select: { id: true, role: true, status: true },
      });
      if (membership?.status !== 'ACTIVE') {
        throw new CampaignAccessError('Você não participa desta campanha.', 404);
      }

      const player = await transaction.combatant.findFirst({
        where: {
          id: input.activeCombatantId,
          campaignId: session.campaignId,
          kind: 'PLAYER',
        },
        select: { id: true },
      });
      if (!player) {
        throw new CampaignAccessError('A ficha não pertence a esta campanha.', 404);
      }
      if (membership.role !== 'LEADER') {
        const assignment = await transaction.campaignCharacterAssignment.findFirst({
          where: {
            campaignId: session.campaignId,
            combatantId: input.activeCombatantId,
            participantId: membership.id,
          },
          select: { id: true },
        });
        if (!session.campaign.characterAssignmentsLockedAt || !assignment) {
          throw new CampaignAccessError('Você não controla esta ficha.', 403);
        }
      }

      if (input.requestId) {
        const existingRequest = await transaction.adventureActionRequest.findUnique({
          where: {
            campaignId_requestId: {
              campaignId: session.campaignId,
              requestId: input.requestId,
            },
          },
          select: { result: true, adventureId: true, actorUserId: true, kind: true },
        });
        if (existingRequest) {
          const expectedKind = input.combatEntry ? 'COMBAT_ACTION' : 'NARRATIVE_ACTION';
          if (
            existingRequest.adventureId !== input.sessionId ||
            existingRequest.actorUserId !== input.ownerId ||
            existingRequest.kind !== expectedKind
          ) {
            throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
          }
          const replayState = readJsonRecord(existingRequest.result) as unknown as AdventureState;
          const record = await this.loadAdventure(input.sessionId, input.ownerId, transaction);
          if (!record) throw new CampaignAccessError('A aventura solicitada não foi encontrada.', 404);
          return { ...mapAdventureRecord(record, this.storageMode), state: replayState };
        }
      }

      await transaction.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "combatants" WHERE "id" = ${player.id} FOR UPDATE
      `);
      if (input.requestId) {
        const existingRequest = await transaction.adventureActionRequest.findUnique({
          where: {
            campaignId_requestId: {
              campaignId: session.campaignId,
              requestId: input.requestId,
            },
          },
          select: { result: true, adventureId: true, actorUserId: true, kind: true },
        });
        if (existingRequest) {
          const expectedKind = input.combatEntry ? 'COMBAT_ACTION' : 'NARRATIVE_ACTION';
          if (
            existingRequest.adventureId !== input.sessionId ||
            existingRequest.actorUserId !== input.ownerId ||
            existingRequest.kind !== expectedKind
          ) {
            throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
          }
          const replayState = readJsonRecord(existingRequest.result) as unknown as AdventureState;
          const record = await this.loadAdventure(input.sessionId, input.ownerId, transaction);
          if (!record) throw new CampaignAccessError('A aventura solicitada não foi encontrada.', 404);
          return { ...mapAdventureRecord(record, this.storageMode), state: replayState };
        }
      }

      for (const update of input.combatantUpdates) {
        const combatantRecord = await transaction.combatant.findFirst({
          where: { id: update.id, campaignId: session.campaignId },
          select: { maxHp: true },
        });
        if (!combatantRecord) {
          throw new Error('O combatente a ser atualizado não pertence a esta aventura.');
        }
        const clampedHp = Math.max(0, Math.min(combatantRecord.maxHp, update.currentHp));
        const result = await transaction.combatant.updateMany({
          where: { id: update.id, campaignId: session.campaignId },
          data: {
            currentHp: clampedHp,
          },
        });
        if (result.count !== 1) {
          throw new Error('O combatente a ser atualizado não pertence a esta aventura.');
        }
      }

      if (input.requestId && input.combatExpectedVersion !== undefined && input.combatEntry) {
        const combatRow = await transaction.adventureCombat.findFirst({
          where: {
            sessionId: input.sessionId,
            campaignId: session.campaignId,
            status: 'ACTIVE',
            version: input.combatExpectedVersion,
            reservedByUserId: input.ownerId,
            reservedCombatantId: input.activeCombatantId,
            reservedRequestId: input.requestId,
            reservedVersion: input.combatExpectedVersion,
          },
        });
        if (!combatRow) {
          throw new CampaignAccessError('O turno mudou enquanto a ação era processada.', 409);
        }
        const combatState = readJsonRecord(combatRow.state) as unknown as CombatState;
        const nextCombat: CombatState = {
          ...combatState,
          combatants: combatState.combatants.map((item) => {
            const update = input.combatantUpdates.find((candidate) => candidate.id === item.id);
            if (!update) return { ...item };
            const hp = Math.max(0, Math.min(item.maxHp, update.currentHp));
            return { ...item, currentHp: hp, status: hp <= 0 ? 'DEAD' : 'ACTIVE' };
          }),
          history: [...combatState.history, input.combatEntry],
          updatedAt: input.combatEntry.createdAt,
          version: combatState.version + 1,
          reservedByUserId: undefined,
          reservedCombatantId: undefined,
          reservedRequestId: undefined,
          reservedVersion: undefined,
          reservedAt: undefined,
        };
        const updatedCombat = await transaction.adventureCombat.updateMany({
          where: {
            id: combatRow.id,
            status: 'ACTIVE',
            version: input.combatExpectedVersion,
            reservedRequestId: input.requestId,
          },
          data: {
            round: nextCombat.round,
            activeCombatantId: nextCombat.activeCombatantId,
            initiativeOrder: jsonInput(nextCombat.initiativeOrder),
            state: jsonInput(nextCombat),
            version: nextCombat.version,
            reservedByUserId: null,
            reservedCombatantId: null,
            reservedRequestId: null,
            reservedVersion: null,
            reservedAt: null,
          },
        });
        if (updatedCombat.count !== 1) {
          throw new CampaignAccessError('O turno mudou enquanto a ação era processada.', 409);
        }
        await transaction.adventureCombatAction.create({
          data: {
            id: input.combatEntry.id,
            combatId: combatRow.id,
            combatantId: input.combatEntry.combatantId,
            actorUserId: input.ownerId,
            round: input.combatEntry.round,
            kind: 'ACTION',
            action: input.combatEntry.action,
            createdAt: new Date(input.combatEntry.createdAt),
          },
        });
      }

      if (input.newCombatant) {
        assertAdventureCreatureInput(input.newCombatant, input.requestId);
        await createAdventureCombatant(
          transaction,
          input.newCombatant,
          input.rules.id,
          session.campaignId,
          input.ownerId,
        );
        const definition = await createCampaignCreatureDefinition(
          transaction,
          input.newCombatant,
          session.campaignId,
          input.ownerId,
        );
        await createAdventureCreatureInstance(
          transaction,
          input.newCombatant,
          input.sessionId,
          session.campaignId,
          input.ownerId,
          definition.creatureId,
          definition.versionId,
          'AI',
        );
        await transaction.gameAction.create({
          data: {
            campaignId: session.campaignId,
            combatantId: input.newCombatant.sheet.id,
            kind: 'NPC_CREATED',
            rulesetVersion: session.campaign.ruleSet.version,
            payload: jsonInput({ creatureId: input.newCombatant.sheet.id, kind: input.newCombatant.sheet.kind }),
          },
        });
      }

      const survivalRules = normalizeSurvivalRules(
        isRecord(session.campaign.survivalRules)
          ? session.campaign.survivalRules as unknown as Partial<SurvivalRules>
          : null,
      );
      if (survivalRules.enabled) {
        const duration = Math.max(
          0,
          Math.min(
            survivalRules.maxActionMinutes,
            input.durationMinutes ?? survivalRules.defaultActionMinutes,
          ),
        );
        if (duration > 0) {
          const players = await transaction.combatant.findMany({
            where: { campaignId: session.campaignId, kind: 'PLAYER' },
            select: { id: true, hunger: true, thirst: true },
          });
          for (const player of players) {
            await transaction.combatant.update({
              where: { id: player.id },
              data: {
                hunger: Math.max(0, Math.min(100, Math.round(player.hunger - survivalRules.hungerPerHour * duration / 60))),
                thirst: Math.max(0, Math.min(100, Math.round(player.thirst - survivalRules.thirstPerHour * duration / 60))),
              },
            });
          }
          await transaction.adventureSession.update({
            where: { id: input.sessionId },
            data: {
              gameMinutes: { increment: duration },
              clockVersion: { increment: 1 },
            },
          });
        }
      }

      if (input.inventoryChanges.length > 0) {
        const existingInventory: InventoryItem[] = (await transaction.adventureInventoryItem.findMany({
          where: { combatantId: player.id },
        })).map(mapInventoryItem);
        const addedItemIds = [...new Set(input.inventoryChanges
          .filter((change) => change.operation === 'ADD' && change.catalogItemId)
          .map((change) => change.catalogItemId!))];
        const catalogItems: CampaignItem[] = (await transaction.campaignItem.findMany({
          where: {
            campaignId: session.campaignId,
            id: { in: addedItemIds },
            isActive: true,
          },
        })).map(mapCampaignItem);
        const inventoryResult = applyAdventureInventoryChanges(
          existingInventory,
          input.inventoryChanges,
          catalogItems,
        );
        for (const [itemId, quantity] of inventoryResult.additions) {
          const item = catalogItems.find((candidate) => candidate.id === itemId);
          if (item?.availableQuantity === undefined) continue;
          const stockUpdate = await transaction.campaignItem.updateMany({
            where: {
              id: itemId,
              campaignId: session.campaignId,
              isActive: true,
              availableQuantity: { gte: quantity },
            },
            data: { availableQuantity: { decrement: quantity } },
          });
          if (stockUpdate.count !== 1) {
            throw new CampaignAccessError('Estoque insuficiente para conceder o item.', 409);
          }
        }
        await transaction.adventureInventoryItem.deleteMany({
          where: { combatantId: player.id },
        });
        if (inventoryResult.inventory.length > 0) {
          await transaction.adventureInventoryItem.createMany({
            data: inventoryResult.inventory.map((item) => ({
              id: item.id,
              combatantId: player.id,
              name: item.name,
              quantity: item.quantity,
              state: item.state ?? 'NORMAL',
              catalogItemId: item.catalogItemId ?? null,
              weightGrams: item.weightGrams ?? null,
              liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter ?? null,
              liquidQuantity: item.liquidQuantity ?? null,
              liquidCapacity: item.liquidCapacity ?? null,
              liquidType: item.liquidType ?? null,
              contaminated: item.contaminated ?? false,
            })),
          });
        }
      }

      await transaction.adventureMessage.createMany({
        data: [
          {
            sessionId: input.sessionId,
            actorCombatantId: input.activeCombatantId,
            role: 'PLAYER',
            content: input.playerAction,
          },
          {
            sessionId: input.sessionId,
            role: 'GM',
            content: input.narration,
            mechanics: jsonInput(input.mechanics),
          },
        ],
      });

      for (const event of input.events) {
        await transaction.storyEvent.create({
          data: {
            sessionId: input.sessionId,
            type: event.type,
            title: event.title,
            description: event.description,
            ...(event.data ? { data: jsonInput(event.data) } : {}),
          },
        });
      }

      await transaction.gameAction.create({
        data: {
          campaignId: session.campaignId,
          combatantId: player.id,
          kind: input.roll?.kind ?? 'PLAYER_ACTION',
          rulesetVersion: session.campaign.ruleSet.version,
          payload: jsonInput(
            input.roll?.payload ?? {
              action: input.playerAction,
              mechanics: input.mechanics,
            },
          ),
          ...(input.roll
            ? {
                roll: {
                  create: {
                    combatantId: input.roll.combatantId,
                    purpose: input.roll.purpose,
                    dice: jsonInput(input.roll.dice),
                    modifier: input.roll.modifier,
                    targetNumber: input.roll.targetNumber,
                    total: input.roll.total,
                    outcome: input.roll.outcome,
                  },
                },
              }
            : {}),
        },
      });

      await transaction.adventureSession.update({
        where: { id: input.sessionId },
        data: { summary: input.summary, currentScene: input.narration },
      });

      const record = await this.loadAdventure(input.sessionId, input.ownerId, transaction);
      if (!record) {
        throw new Error('A aventura atualizada não pôde ser recuperada.');
      }
      const result = mapAdventureRecord(record, this.storageMode);
      const activeCharacter = result.state.combatants.find(
        (combatant) => combatant.id === input.activeCombatantId,
      );
      if (activeCharacter) {
        result.state.character = activeCharacter;
        result.state.inventory = result.state.combatantInventories[input.activeCombatantId] ?? [];
      }
      assertCarryLoadAllowed(result.state, input.activeCombatantId);
      if (input.requestId) {
        const combatRow = await transaction.adventureCombat.findFirst({
          where: { sessionId: input.sessionId },
          orderBy: { startedAt: 'desc' },
        });
        if (combatRow) {
          result.state.combat = readJsonRecord(combatRow.state) as unknown as CombatState;
        }
        await transaction.adventureActionRequest.create({
          data: {
            campaignId: session.campaignId,
            adventureId: input.sessionId,
            requestId: input.requestId,
            actorUserId: input.ownerId,
            kind: input.combatEntry ? 'COMBAT_ACTION' : 'NARRATIVE_ACTION',
            result: jsonInput(result.state),
          },
        });
      }
      return result;
    });
  }

  async getCampaignParticipant(
    campaignId: string,
    userId: string,
  ): Promise<CampaignParticipantView | undefined> {
    const record = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_userId: { campaignId, userId } },
    });
    return record ? mapCampaignParticipant(record) : undefined;
  }

  async listCampaignParticipants(campaignId: string): Promise<CampaignParticipantView[]> {
    const records = await this.prisma.campaignParticipant.findMany({
      where: { campaignId, status: 'ACTIVE' },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
    });
    return records.map(mapCampaignParticipant);
  }

  async createCampaignInvite(
    campaignId: string,
    createdByUserId: string,
    tokenHash: string,
    expiresAt: Date,
    now: Date,
  ): Promise<CampaignInviteView> {
    const leader = await this.prisma.campaignParticipant.findFirst({
      where: { campaignId, userId: createdByUserId, role: 'LEADER', status: 'ACTIVE' },
      select: { id: true },
    });
    if (!leader) {
      throw new CampaignAccessError('Apenas o líder pode criar convites.', 403);
    }

    const invite = await this.prisma.campaignInvite.create({
      data: {
        campaignId,
        createdByParticipantId: leader.id,
        tokenHash,
        expiresAt,
        createdAt: now,
      },
    });
    return mapCampaignInvite(invite);
  }

  async listCampaignInvites(campaignId: string, now: Date): Promise<CampaignInviteView[]> {
    await this.prisma.campaignInvite.updateMany({
      where: { campaignId, status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });
    const invites = await this.prisma.campaignInvite.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
    });
    return invites.map(mapCampaignInvite);
  }

  async cancelCampaignInvite(
    campaignId: string,
    inviteId: string,
    actorUserId: string,
    now: Date,
  ): Promise<CampaignInviteState | undefined> {
    const leader = await this.prisma.campaignParticipant.findFirst({
      where: { campaignId, userId: actorUserId, role: 'LEADER', status: 'ACTIVE' },
      select: { id: true },
    });
    if (!leader) {
      throw new CampaignAccessError('Apenas o líder pode cancelar convites.', 403);
    }

    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const invite = await transaction.campaignInvite.findFirst({
        where: { id: inviteId, campaignId },
        select: { id: true, status: true, expiresAt: true },
      });
      if (!invite) {
        return undefined;
      }
      if (invite.status !== 'PENDING') {
        return invite.status;
      }

      const expired = invite.expiresAt <= now;
      const updated = await transaction.campaignInvite.updateMany({
        where: { id: invite.id, status: 'PENDING' },
        data: expired
          ? { status: 'EXPIRED' }
          : { status: 'CANCELLED', cancelledAt: now },
      });
      if (updated.count !== 1) {
        const latest = await transaction.campaignInvite.findUnique({
          where: { id: invite.id },
          select: { status: true },
        });
        return latest?.status;
      }
      return expired ? 'EXPIRED' : 'CANCELLED';
    });
  }

  async acceptCampaignInvite(
    tokenHash: string,
    userId: string,
    now: Date,
  ): Promise<AcceptInviteResult> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient): Promise<AcceptInviteResult> => {
      const invite = await transaction.campaignInvite.findUnique({
        where: { tokenHash },
        include: { campaign: { select: { name: true } } },
      });
      if (!invite) {
        return { status: 'NOT_FOUND' };
      }

      const existing = await transaction.campaignParticipant.findUnique({
        where: { campaignId_userId: { campaignId: invite.campaignId, userId } },
        select: { id: true, status: true },
      });
      if (existing?.status === 'ACTIVE') {
        return {
          status: 'ALREADY_MEMBER',
          campaignId: invite.campaignId,
          campaignName: invite.campaign.name,
        };
      }

      if (invite.status === 'PENDING' && invite.expiresAt <= now) {
        await transaction.campaignInvite.updateMany({
          where: { id: invite.id, status: 'PENDING', expiresAt: { lte: now } },
          data: { status: 'EXPIRED' },
        });
        return { status: 'EXPIRED' };
      }
      if (invite.status !== 'PENDING') {
        if (invite.status === 'USED' || invite.status === 'EXPIRED' || invite.status === 'CANCELLED') {
          return { status: invite.status };
        }
        return { status: 'NOT_FOUND' };
      }

      const claimed = await transaction.campaignInvite.updateMany({
        where: { id: invite.id, status: 'PENDING', expiresAt: { gt: now } },
        data: { status: 'USED', usedAt: now, usedByUserId: userId },
      });
      if (claimed.count !== 1) {
        const latest = await transaction.campaignInvite.findUnique({
          where: { id: invite.id },
          select: { status: true },
        });
        const latestStatus = latest?.status;
        if (latestStatus === 'USED' || latestStatus === 'EXPIRED' || latestStatus === 'CANCELLED') {
          return { status: latestStatus };
        }
        return { status: 'NOT_FOUND' };
      }

      const participant = await transaction.campaignParticipant.upsert({
        where: { campaignId_userId: { campaignId: invite.campaignId, userId } },
        create: {
          campaignId: invite.campaignId,
          userId,
          role: 'PLAYER',
          status: 'ACTIVE',
          joinedAt: now,
        },
        update: { role: 'PLAYER', status: 'ACTIVE', joinedAt: now },
      });
      return {
        status: 'JOINED',
        campaignId: invite.campaignId,
        campaignName: invite.campaign.name,
        participant: mapCampaignParticipant(participant),
      };
    });
  }

  async removeCampaignParticipant(
    campaignId: string,
    participantId: string,
    actorUserId: string,
    now: Date,
  ): Promise<CampaignParticipantView | undefined> {
    const leader = await this.prisma.campaignParticipant.findFirst({
      where: { campaignId, userId: actorUserId, role: 'LEADER', status: 'ACTIVE' },
      select: { id: true },
    });
    if (!leader) {
      throw new CampaignAccessError('Apenas o líder pode remover participantes.', 403);
    }

    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const target = await transaction.campaignParticipant.findFirst({
        where: { id: participantId, campaignId },
      });
      if (!target || target.status !== 'ACTIVE') {
        return undefined;
      }
      if (target.role === 'LEADER') {
        throw new CampaignAccessError('O líder não pode ser removido da campanha.', 409);
      }

      const removed = await transaction.campaignParticipant.update({
        where: { id: target.id },
        data: { status: 'REMOVED' },
      });
      return mapCampaignParticipant(removed);
    });
  }

  async getCampaignRoster(
    campaignId: string,
    userId: string,
  ): Promise<CampaignRosterView | undefined> {
    const campaign: CampaignRosterRecord | null = await this.prisma.campaign.findFirst({
      where: {
        id: campaignId,
        participants: { some: { userId, status: 'ACTIVE' } },
      },
      include: {
        participants: {
          where: { status: 'ACTIVE' },
          orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
        },
        combatants: {
          where: { kind: 'PLAYER' },
          include: {
            attributes: true,
            skills: true,
            inventory: true,
            ruleSet: { include: ruleSetInclude },
          },
          orderBy: { createdAt: 'asc' },
        },
        characterAssignments: {
          include: { participant: true },
        },
      },
    });
    if (!campaign) {
      return undefined;
    }

    const assignments = new Map(
      campaign.characterAssignments.map((assignment) => [
        assignment.combatantId,
        assignment.participant,
      ]),
    );
    return {
      ...(campaign.characterAssignmentsLockedAt
        ? { finalizedAt: campaign.characterAssignmentsLockedAt.toISOString() }
        : {}),
      participants: campaign.participants.map(mapCampaignParticipant),
      characters: campaign.combatants.map((combatant) => {
        const controller = assignments.get(combatant.id);
        return {
          character: mapCombatant(combatant, mapRuleSet(combatant.ruleSet)),
          ...(controller
            ? { controller: { participantId: controller.id, userId: controller.userId } }
            : {}),
        };
      }),
    };
  }

  async attachCharacterToCampaign(
    campaignId: string,
    characterId: string,
    userId: string,
  ): Promise<CombatantSheet> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const campaignRows = await transaction.$queryRaw<
        Array<{ characterAssignmentsLockedAt: Date | null }>
      >`SELECT "characterAssignmentsLockedAt" FROM "campaigns" WHERE "id" = ${campaignId} FOR UPDATE`;
      const campaign = campaignRows[0];
      if (!campaign) {
        throw new CampaignAccessError('A campanha não foi encontrada.', 404);
      }
      if (campaign.characterAssignmentsLockedAt) {
        throw new CampaignAccessError('A distribuição de fichas desta campanha já foi confirmada.', 409);
      }

      const participant = await transaction.campaignParticipant.findFirst({
        where: { campaignId, userId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!participant) {
        throw new CampaignAccessError('Você não participa desta campanha.', 404);
      }
      const campaignRules = await transaction.campaign.findUnique({
        where: { id: campaignId },
        select: { ruleSetId: true },
      });
      const ownedCharacter = await transaction.combatant.findFirst({
        where: {
          id: characterId,
          ownerId: userId,
          kind: 'PLAYER',
          campaignId: null,
          ruleSetId: campaignRules?.ruleSetId,
        },
        select: { id: true },
      });
      if (!ownedCharacter) {
        throw new CampaignAccessError('A ficha não está disponível para esta campanha.', 409);
      }

      const attached = await transaction.combatant.updateMany({
        where: {
          id: characterId,
          ownerId: userId,
          kind: 'PLAYER',
          campaignId: null,
          ruleSetId: campaignRules?.ruleSetId,
        },
        data: { campaignId },
      });
      if (attached.count !== 1) {
        throw new CampaignAccessError('A ficha já foi associada a outra campanha.', 409);
      }
      const record = await transaction.combatant.findUnique({
        where: { id: characterId },
        include: {
          attributes: true,
          skills: true,
          ruleSet: { include: ruleSetInclude },
        },
      });
      if (!record) {
        throw new Error('A ficha associada não pôde ser recuperada.');
      }
      return mapCombatant(record, mapRuleSet(record.ruleSet));
    });
  }

  async configureCampaignRoster(
    campaignId: string,
    leaderUserId: string,
    assignments: CampaignCharacterAssignmentInput[],
    now: Date,
  ): Promise<CampaignRosterView> {
    await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const campaignRows = await transaction.$queryRaw<
        Array<{ characterAssignmentsLockedAt: Date | null }>
      >`SELECT "characterAssignmentsLockedAt" FROM "campaigns" WHERE "id" = ${campaignId} FOR UPDATE`;
      const campaign = campaignRows[0];
      if (!campaign) {
        throw new CampaignAccessError('A campanha não foi encontrada.', 404);
      }
      if (campaign.characterAssignmentsLockedAt) {
        throw new CampaignAccessError('A distribuição de fichas já foi confirmada e não pode ser alterada.', 409);
      }

      const leader = await transaction.campaignParticipant.findFirst({
        where: { campaignId, userId: leaderUserId, role: 'LEADER', status: 'ACTIVE' },
        select: { id: true },
      });
      if (!leader) {
        throw new CampaignAccessError('Apenas o líder pode distribuir as fichas.', 403);
      }

      const characters: Array<{ id: string }> = await transaction.combatant.findMany({
        where: { campaignId, kind: 'PLAYER' },
        select: { id: true },
      });
      const characterIds = new Set(characters.map((character) => character.id));
      const requestedCharacterIds = assignments.map((assignment) => assignment.combatantId);
      const participantIds = [...new Set(assignments.map((assignment) => assignment.participantId))];
      const activeParticipants: Array<{ id: string }> = await transaction.campaignParticipant.findMany({
        where: {
          campaignId,
          id: { in: participantIds },
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      const activeParticipantIds = new Set(activeParticipants.map((participant) => participant.id));
      if (
        characters.length === 0 ||
        assignments.length !== characters.length ||
        new Set(requestedCharacterIds).size !== assignments.length ||
        requestedCharacterIds.some((id) => !characterIds.has(id)) ||
        participantIds.some((id) => !activeParticipantIds.has(id))
      ) {
        throw new CampaignAccessError('Atribua cada ficha a um participante ativo, sem duplicidades.', 400);
      }

      await transaction.campaignCharacterAssignment.createMany({
        data: assignments.map((assignment) => ({
          id: randomUUID(),
          campaignId,
          combatantId: assignment.combatantId,
          participantId: assignment.participantId,
          assignedAt: now,
        })),
      });
      await transaction.campaign.update({
        where: { id: campaignId },
        data: { characterAssignmentsLockedAt: now },
      });
    });

    const roster = await this.getCampaignRoster(campaignId, leaderUserId);
    if (!roster) {
      throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    }
    return roster;
  }

  async assertCanControlCampaignCharacter(
    sessionId: string,
    userId: string,
    combatantId: string,
  ): Promise<void> {
    await assertCanControlCampaignCharacterWithClient(
      this.prisma,
      sessionId,
      userId,
      combatantId,
    );
  }

  async endAdventure(sessionId: string, ownerId: string): Promise<void> {
    const membership = await this.prisma.campaignParticipant.findFirst({
      where: {
        userId: ownerId,
        status: 'ACTIVE',
        campaign: { sessions: { some: { id: sessionId } } },
      },
      select: { role: true },
    });
    if (!membership) {
      throw new CampaignAccessError('A aventura solicitada não foi encontrada.', 404);
    }
    if (membership.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode encerrar a aventura.', 403);
    }

    const result = await this.prisma.adventureSession.updateMany({
      where: {
        id: sessionId,
        status: 'ACTIVE',
        campaign: {
          participants: {
            some: { userId: ownerId, role: 'LEADER', status: 'ACTIVE' },
          },
        },
      },
      data: { status: 'ENDED' },
    });
    if (result.count !== 1) {
      throw new CampaignAccessError('A aventura não está ativa ou não foi encontrada.', 409);
    }
    const session = await this.prisma.adventureSession.findUnique({
      where: { id: sessionId },
      select: { campaignId: true },
    });
    if (!session) {
      throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    }
    await this.deleteCampaign(session.campaignId, ownerId);
  }

  private loadAdventure(
    sessionId: string,
    userId: string,
    client: PrismaClient | Prisma.TransactionClient = this.prisma,
  ): Promise<AdventureRecord | null> {
    return client.adventureSession.findFirst({
      where: {
        id: sessionId,
        campaign: {
          participants: { some: { userId, status: 'ACTIVE' } },
        },
      },
      include: adventureInclude,
    });
  }

  async consumeAiQuota(ownerId: string, dailyLimit: number): Promise<boolean> {
    const now = new Date();
    const usageDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    await this.prisma.aiUsageCounter.upsert({
      where: { ownerId_usageDate: { ownerId, usageDate } },
      create: { ownerId, usageDate, requests: 0 },
      update: {},
    });
    const result = await this.prisma.aiUsageCounter.updateMany({
      where: {
        ownerId,
        usageDate,
        requests: { lt: dailyLimit },
      },
      data: { requests: { increment: 1 } },
    });
    return result.count === 1;
  }
}

export function createGameRepository(options: { requireDatabase?: boolean } = {}): GameRepository {
  const connectionString = process.env.DATABASE_URL;

  if (connectionString) {
    return new PrismaGameRepository(connectionString);
  }

  if (options.requireDatabase ?? process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL deve apontar para o banco Supabase do Mestre de Bolso.');
  }

  return new MemoryGameRepository();
}

interface RuleSetRecord {
  id: string;
  slug: string;
  name: string;
  version: number;
  creationAttributePoints: number;
  creationSkillPoints: number;
  startingLevel: number;
  hpBase: number;
  hpPerAttribute: number;
  hpPerLevel: number;
  hpAttributeCode: string;
  defenseBase: number;
  defenseAttributeCode: string;
  initiativeAttributeCode: string;
  initiativeSkillCode: string;
  criticalMargin: number;
  attributes: Array<{
    code: string;
    name: string;
    description: string;
    minValue: number;
    maxValue: number;
    maxAtCreation: number;
    sortOrder: number;
  }>;
  skills: Array<{
    code: string;
    name: string;
    description: string;
    defaultAttributeCode: string;
    minRank: number;
    maxRank: number;
    maxAtCreation: number;
    sortOrder: number;
  }>;
  difficulties: Array<{
    code: string;
    name: string;
    targetNumber: number;
    sortOrder: number;
  }>;
  weapons: Array<{
    code: string;
    name: string;
    attackStyle: string;
    attackAttributeCode: string;
    attackSkillCode: string;
    rangeBand: string;
    damageDice: number;
    damageDieSides: number;
    sortOrder: number;
  }>;
}

type EditableRuleSetRecord = Omit<
  RuleSetRecord,
  'attributes' | 'skills' | 'difficulties' | 'weapons'
> & {
  createdAt: Date;
  attributes: Array<RuleSetRecord['attributes'][number] & { isActive: boolean }>;
  skills: Array<RuleSetRecord['skills'][number] & { isActive: boolean }>;
  difficulties: Array<RuleSetRecord['difficulties'][number] & { isActive: boolean }>;
  weapons: Array<RuleSetRecord['weapons'][number] & { isActive: boolean }>;
};

function mapCampaignParticipant(record: {
  id: string;
  userId: string;
  role: 'LEADER' | 'PLAYER';
  status: 'ACTIVE' | 'REMOVED';
  joinedAt: Date;
}): CampaignParticipantView {
  return {
    id: record.id,
    userId: record.userId,
    role: record.role,
    status: record.status,
    joinedAt: record.joinedAt.toISOString(),
  };
}

function mapCampaignInvite(record: {
  id: string;
  campaignId: string;
  status: CampaignInviteState;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
  cancelledAt: Date | null;
}): CampaignInviteView {
  return {
    id: record.id,
    campaignId: record.campaignId,
    status: record.status,
    createdAt: record.createdAt.toISOString(),
    expiresAt: record.expiresAt.toISOString(),
    ...(record.usedAt ? { usedAt: record.usedAt.toISOString() } : {}),
    ...(record.cancelledAt ? { cancelledAt: record.cancelledAt.toISOString() } : {}),
  };
}

function mapRuleSet(record: RuleSetRecord): GameRules {
  return {
    id: record.id,
    slug: record.slug,
    name: record.name,
    version: record.version,
    creationAttributePoints: record.creationAttributePoints,
    creationSkillPoints: record.creationSkillPoints,
    startingLevel: record.startingLevel,
    hpBase: record.hpBase,
    hpPerAttribute: record.hpPerAttribute,
    hpPerLevel: record.hpPerLevel,
    hpAttributeCode: record.hpAttributeCode,
    defenseBase: record.defenseBase,
    defenseAttributeCode: record.defenseAttributeCode,
    initiativeAttributeCode: record.initiativeAttributeCode,
    initiativeSkillCode: record.initiativeSkillCode,
    criticalMargin: record.criticalMargin,
    attributes: record.attributes.map((item) => ({
      code: item.code,
      name: item.name,
      description: item.description,
      minValue: item.minValue,
      maxValue: item.maxValue,
      maxAtCreation: item.maxAtCreation,
      sortOrder: item.sortOrder,
    })),
    skills: record.skills.map((item) => ({
      code: item.code,
      name: item.name,
      description: item.description,
      defaultAttributeCode: item.defaultAttributeCode,
      minRank: item.minRank,
      maxRank: item.maxRank,
      maxAtCreation: item.maxAtCreation,
      sortOrder: item.sortOrder,
    })),
    difficulties: record.difficulties.map((item) => ({
      code: item.code,
      name: item.name,
      targetNumber: item.targetNumber,
      sortOrder: item.sortOrder,
    })),
    weapons: record.weapons.map((item) => ({
      code: item.code,
      name: item.name,
      attackStyle: readAttackStyle(item.attackStyle),
      attackAttributeCode: item.attackAttributeCode,
      attackSkillCode: item.attackSkillCode,
      rangeBand: readRangeBand(item.rangeBand),
      damageDice: item.damageDice,
      damageDieSides: item.damageDieSides,
      sortOrder: item.sortOrder,
    })),
  };
}

function readAttackStyle(value: string): AttackStyle {
  if (value !== 'MELEE' && value !== 'RANGED') {
    throw new Error(`Estilo de ataque inválido no Supabase: ${value}.`);
  }
  return value;
}

function readRangeBand(value: string): RangeBand {
  if (value !== 'ENGAGED' && value !== 'NEAR' && value !== 'FAR') {
    throw new Error(`Faixa de alcance inválida no Supabase: ${value}.`);
  }
  return value;
}

function mapCombatant(record: {
  id: string;
  name: string;
  kind: 'PLAYER' | 'NPC' | 'MONSTER';
  level: number;
  currentHp: number;
  maxHp: number;
  armorBonus: number;
  shieldBonus: number;
  hunger?: number;
  thirst?: number;
  experience?: number;
  advancementPoints?: number;
  attributePoints?: number;
  skillPoints?: number;
  attributes: Array<{ code: string; value: number }>;
  skills: Array<{ code: string; rank: number }>;
}, rules: GameRules): CombatantSheet {
  const attributes = Object.fromEntries(
    record.attributes.map((attribute) => [attribute.code, attribute.value]),
  );
  const skills = Object.fromEntries(record.skills.map((skill) => [skill.code, skill.rank]));

  const derived = calculateDerivedStats(
    rules,
    attributes,
    record.level,
    record.armorBonus,
    record.shieldBonus,
  );

  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    level: record.level,
    currentHp: record.currentHp,
    maxHp: record.maxHp,
    armorBonus: record.armorBonus,
    shieldBonus: record.shieldBonus,
    hunger: record.hunger ?? 100,
    thirst: record.thirst ?? 100,
    experience: record.experience ?? 0,
    advancementPoints: record.advancementPoints ??
      ((record.attributePoints ?? 0) + (record.skillPoints ?? 0)),
    attributePoints: record.attributePoints,
    skillPoints: record.skillPoints,
    defense: derived.defense,
    attributes,
    skills,
  };
}

function createMemoryMessage(
  role: 'PLAYER' | 'GM',
  content: string,
  mechanics: AdventureMechanicDisplay[],
  createdAt = new Date().toISOString(),
  actorCombatantId?: string,
) {
  return {
    id: randomUUID(),
    role,
    content,
    createdAt,
    ...(actorCombatantId ? { actorCombatantId } : {}),
    mechanics: structuredClone(mechanics),
  };
}

function advanceMemorySurvival(
  state: AdventureState,
  rules: SurvivalRules,
  durationMinutes: number,
  applySurvivalEffects = true,
): void {
  if (durationMinutes <= 0) return;
  state.clock.gameMinutes += durationMinutes;
  state.clock.version += 1;
  state.clock.updatedAt = new Date().toISOString();
  if (!applySurvivalEffects) return;
  const hungerLoss = (rules.hungerPerHour * durationMinutes) / 60;
  const thirstLoss = (rules.thirstPerHour * durationMinutes) / 60;
  for (const character of state.combatants) {
    if (character.kind !== 'PLAYER') continue;
    character.hunger = Math.max(0, Math.min(100, Math.round((character.hunger ?? 100) - hungerLoss)));
    character.thirst = Math.max(0, Math.min(100, Math.round((character.thirst ?? 100) - thirstLoss)));
  }
  if (state.character) {
    state.character.hunger = state.combatants.find((item) => item.id === state.character.id)?.hunger ?? state.character.hunger;
    state.character.thirst = state.combatants.find((item) => item.id === state.character.id)?.thirst ?? state.character.thirst;
  }
}

function createMemoryEvent(
  event: StoryEventInput,
  createdAt = new Date().toISOString(),
): AdventureEvent {
  return {
    id: randomUUID(),
    type: event.type,
    title: event.title,
    description: event.description,
    data: structuredClone(event.data ?? {}),
    createdAt,
  };
}

function combatantStoryEvent(combatant: AdventureCombatantInput): StoryEventInput {
  return {
    type: combatant.sheet.kind,
    title: combatant.sheet.name,
    description: combatant.description,
    data: { combatantId: combatant.sheet.id },
  };
}

async function createCampaignCreatureDefinition(
  transaction: Prisma.TransactionClient,
  input: AdventureCombatantInput,
  campaignId: string,
  ownerId: string,
): Promise<{ creatureId: string; versionId: string }> {
  assertAdventureCreatureInput(input);
  const creatureId = randomUUID();
  const versionId = randomUUID();
  await transaction.campaignCreature.create({
    data: {
      id: creatureId,
      campaignId,
      kind: input.snapshot.identity.kind,
      name: input.snapshot.identity.name,
      source: 'AI',
      createdByUserId: ownerId,
      creationRequestId: input.requestId,
    },
  });
  await transaction.campaignCreatureVersion.create({
    data: {
      id: versionId,
      campaignId,
      creatureId,
      version: 1,
      snapshot: jsonInput(input.snapshot),
      progressionRules: jsonInput(input.snapshot.progressionRules),
      requestId: input.requestId,
      source: 'AI',
      createdByUserId: ownerId,
    },
  });
  if (input.snapshot.rewards.loot.status === 'CONFIGURED') {
    await transaction.campaignCreatureLootEntry.createMany({
      data: input.snapshot.rewards.loot.value.map((reward) => ({
        campaignId,
        creatureId,
        creatureVersionId: versionId,
        campaignItemId: reward.campaignItemId,
        kind: reward.kind,
        quantityMin: reward.quantityMin,
        quantityMax: reward.quantityMax,
        chanceBasisPoints: reward.chanceBasisPoints ?? null,
      })),
    });
  }
  return { creatureId, versionId };
}

async function createAdventureCreatureInstance(
  transaction: Prisma.TransactionClient,
  input: AdventureCombatantInput,
  adventureId: string,
  campaignId: string,
  ownerId: string,
  creatureId: string,
  versionId: string,
  source: 'AI' | 'MANUAL',
): Promise<void> {
  assertAdventureCreatureInput(input);
  await transaction.adventureCreatureInstance.create({
    data: {
      id: randomUUID(),
      campaignId,
      adventureId,
      creatureId,
      creatureVersionId: versionId,
      combatantId: input.sheet.id,
      requestId: input.requestId,
      source,
      createdByUserId: ownerId,
      snapshot: jsonInput(input.snapshot),
      runtimeState: jsonInput(createEmptyCreatureInstanceState()),
    },
  });
}

function assertAdventureCreatureInput(
  input: AdventureCombatantInput,
  expectedRequestId?: string,
): void {
  if (
    !input.requestId ||
    input.requestId.length > 200 ||
    (expectedRequestId !== undefined && input.requestId !== expectedRequestId) ||
    input.snapshot.schemaVersion !== 1 ||
    input.snapshot.identity.kind !== input.sheet.kind ||
    input.snapshot.identity.name !== input.sheet.name ||
    input.snapshot.sheet.name !== input.sheet.name ||
    input.snapshot.sheet.kind !== input.sheet.kind ||
    input.snapshot.sheet.level !== input.sheet.level ||
    input.snapshot.sheet.armorBonus !== input.sheet.armorBonus ||
    input.snapshot.sheet.shieldBonus !== input.sheet.shieldBonus ||
    input.snapshot.sheet.maxHp !== input.sheet.maxHp ||
    input.snapshot.sheet.defense !== input.sheet.defense ||
    input.sheet.currentHp !== input.sheet.maxHp ||
    input.snapshot.sheet.experience !== (input.sheet.experience ?? 0) ||
    input.snapshot.sheet.advancementPoints !== (input.sheet.advancementPoints ??
      ((input.sheet.attributePoints ?? 0) + (input.sheet.skillPoints ?? 0))) ||
    !sameNumberMap(input.snapshot.sheet.attributes, input.sheet.attributes) ||
    !sameNumberMap(input.snapshot.sheet.skills, input.sheet.skills)
  ) {
    throw new CampaignAccessError('A ficha e o snapshot da criatura não correspondem à operação.', 400);
  }
}

function sameNumberMap(left: Record<string, number>, right: Record<string, number>): boolean {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key]);
}

async function createAdventureCombatant(
  transaction: Prisma.TransactionClient,
  input: AdventureCombatantInput,
  ruleSetId: string,
  campaignId: string,
  ownerId: string,
): Promise<void> {
  const referencedItemIds = creatureCatalogItemIds(input.snapshot);
  const catalogRows = referencedItemIds.length > 0
    ? await transaction.campaignItem.findMany({
        where: { campaignId, isActive: true, id: { in: referencedItemIds } },
      })
    : [];
  const catalogItems: CampaignItem[] = catalogRows.map(mapCampaignItem);
  const materialized = materializeCreatureInventory(input.snapshot, catalogItems, input.sheet.id);
  await transaction.combatant.create({
    data: {
      id: input.sheet.id,
      name: input.sheet.name,
      ownerId,
      kind: input.sheet.kind,
      level: input.sheet.level,
      currentHp: input.sheet.currentHp,
      maxHp: input.sheet.maxHp,
      armorBonus: input.sheet.armorBonus,
      shieldBonus: input.sheet.shieldBonus,
      experience: input.snapshot.sheet.experience,
      advancementPoints: input.snapshot.sheet.advancementPoints,
      ruleSetId,
      campaignId,
      attributes: {
        create: Object.entries(input.sheet.attributes).map(([code, value]) => ({
          code,
          value,
        })),
      },
      skills: {
        create: Object.entries(input.sheet.skills).map(([code, rank]) => ({
          code,
          rank,
        })),
      },
    },
  });
  if (materialized.inventoryRows.length > 0) {
    await transaction.adventureInventoryItem.createMany({
      data: materialized.inventoryRows,
    });
  }
  for (const equipped of materialized.equipment) {
    const item = catalogItems.find((candidate) => candidate.id === equipped.campaignItemId);
    if (!item) throw new CampaignAccessError('Um item equipado não pertence ao catálogo ativo.', 409);
    await transaction.combatEquipment.create({
      data: {
        campaignId,
        combatantId: input.sheet.id,
        inventoryItemId: equipped.inventoryItemId,
        campaignItemId: equipped.campaignItemId,
        propertiesSnapshot: jsonInput(item.mechanics),
        slotClaims: {
          create: getPhysicalSlotClaims([equipped.slot]).map((slot) => ({
            campaignId,
            combatantId: input.sheet.id,
            slot,
          })),
        },
      },
    });
  }
}

interface MaterializedCreatureInventory {
  inventoryRows: Array<{
    id: string;
    combatantId: string;
    catalogItemId: string;
    name: string;
    quantity: number;
    state: string;
    weightGrams: number | null;
    liquidDensityGramsPerLiter: number | null;
  }>;
  equipment: Array<{
    campaignItemId: string;
    inventoryItemId: string;
    slot: EquipmentSlot;
  }>;
}

function creatureCatalogItemIds(snapshot: CreatureSnapshot): string[] {
  const ids = new Set<string>();
  for (const property of [
    snapshot.mechanics.inventory,
    snapshot.mechanics.ammunition,
  ]) {
    if (property.status === 'CONFIGURED') {
      property.value.forEach((stack) => ids.add(stack.campaignItemId));
    }
  }
  if (snapshot.mechanics.equipment.status === 'CONFIGURED') {
    snapshot.mechanics.equipment.value.forEach((equipment) => ids.add(equipment.campaignItemId));
  }
  if (snapshot.mechanics.attacks.status === 'CONFIGURED') {
    snapshot.mechanics.attacks.value.forEach((attack) => {
      if (attack.kind === 'WEAPON') ids.add(attack.campaignItemId);
    });
  }
  if (snapshot.rewards.loot.status === 'CONFIGURED') {
    snapshot.rewards.loot.value.forEach((reward) => ids.add(reward.campaignItemId));
  }
  return [...ids];
}

function materializeCreatureInventory(
  snapshot: CreatureSnapshot,
  campaignItems: CampaignItem[],
  combatantId: string,
): MaterializedCreatureInventory {
  const catalog = new Map(campaignItems.filter((item) => item.isActive).map((item) => [item.id, item]));
  const quantities = new Map<string, number>();
  const addStacks = (stacks: Array<{ campaignItemId: string; quantity: number }>) => {
    for (const stack of stacks) {
      quantities.set(stack.campaignItemId, (quantities.get(stack.campaignItemId) ?? 0) + stack.quantity);
    }
  };
  if (snapshot.mechanics.inventory.status === 'CONFIGURED') {
    addStacks(snapshot.mechanics.inventory.value);
  }
  if (snapshot.mechanics.ammunition.status === 'CONFIGURED') {
    addStacks(snapshot.mechanics.ammunition.value);
  }
  const equipment = snapshot.mechanics.equipment.status === 'CONFIGURED'
    ? snapshot.mechanics.equipment.value
    : [];
  for (const item of equipment) {
    quantities.set(item.campaignItemId, (quantities.get(item.campaignItemId) ?? 0) + 1);
  }

  const inventoryRows: MaterializedCreatureInventory['inventoryRows'] = [];
  const inventoryItemIds = new Map<string, string>();
  let totalWeightGrams = 0;
  for (const [campaignItemId, quantity] of quantities) {
    const item = catalog.get(campaignItemId);
    if (!item) throw new CampaignAccessError('Uma criatura referencia um item inativo ou fora do catálogo da campanha.', 409);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > item.maxStack) {
      throw new CampaignAccessError('O inventário inicial da criatura excede o limite de pilha.', 409);
    }
    if (snapshot.mechanics.capacity.status === 'CONFIGURED') {
      if (item.weightGrams === undefined || item.weightGrams === null) {
        throw new CampaignAccessError('Não é possível validar a capacidade com o peso de um item pendente.', 409);
      }
      totalWeightGrams += item.weightGrams * quantity;
      if (!Number.isSafeInteger(totalWeightGrams)) {
        throw new CampaignAccessError('O peso total do inventário inicial é inválido.', 409);
      }
    }
    const id = randomUUID();
    inventoryItemIds.set(campaignItemId, id);
    inventoryRows.push({
      id,
      combatantId,
      catalogItemId: campaignItemId,
      name: item.name,
      quantity,
      state: 'NORMAL',
      weightGrams: item.weightGrams ?? null,
      liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter ?? null,
    });
  }
  if (
    snapshot.mechanics.capacity.status === 'CONFIGURED' &&
    totalWeightGrams > snapshot.mechanics.capacity.value.maximumWeightGrams
  ) {
    throw new CampaignAccessError('O inventário inicial excede a capacidade de carga da criatura.', 409);
  }

  const occupiedSlots = new Set<EquipmentSlot>();
  const equipmentRows = equipment.map((reference) => {
    const item = catalog.get(reference.campaignItemId);
    const inventoryItemId = inventoryItemIds.get(reference.campaignItemId);
    if (!item || !inventoryItemId) {
      throw new CampaignAccessError('Um item equipado não foi persistido no inventário inicial.', 409);
    }
    const mechanics = item.mechanics.equipment;
    if (mechanics.status !== 'CONFIGURED' || !mechanics.value.slots.includes(reference.slot)) {
      throw new CampaignAccessError('O slot do equipamento não está configurado para o item.', 409);
    }
    if (
      (mechanics.value.handsRequired === 2 && reference.slot !== 'TWO_HANDS') ||
      (mechanics.value.handsRequired === 1 && reference.slot !== 'MAIN_HAND' && reference.slot !== 'OFF_HAND') ||
      (mechanics.value.handsRequired === 0 &&
        ['MAIN_HAND', 'OFF_HAND', 'TWO_HANDS'].includes(reference.slot))
    ) {
      throw new CampaignAccessError('O equipamento é incompatível com o slot ou quantidade de mãos.', 409);
    }
    const claims = getPhysicalSlotClaims([reference.slot]);
    if (claims.some((slot) => occupiedSlots.has(slot))) {
      throw new CampaignAccessError('O equipamento possui slots incompatíveis.', 409);
    }
    claims.forEach((slot) => occupiedSlots.add(slot));
    return {
      campaignItemId: reference.campaignItemId,
      inventoryItemId,
      slot: reference.slot,
    };
  });
  return { inventoryRows, equipment: equipmentRows };
}

function createMemoryCreatureRecord(
  result: AdventureRepositoryResult,
  input: AdventureCombatantInput,
  campaignId: string,
  ownerId: string,
): MemoryCampaignCreatureRecord {
  const creatureId = randomUUID();
  const versionId = randomUUID();
  const createdAt = new Date().toISOString();
  const snapshot = structuredClone(input.snapshot);
  const entry: CampaignCreatureLibraryEntry = {
    id: creatureId,
    campaignId,
    kind: snapshot.identity.kind,
    name: snapshot.identity.name,
    currentVersion: 1,
    source: 'AI',
    createdByUserId: ownerId,
    createdAt,
    snapshot: toPublicCreatureSnapshot(snapshot),
  };
  const instanceId = createMemoryCreatureInstance(result, input, creatureId, versionId);
  refreshCarryLoads(result.state);
  return { entry, snapshot, versionId, requestId: input.requestId, instanceId };
}

function createMemoryCreatureInstance(
  result: AdventureRepositoryResult,
  input: AdventureCombatantInput,
  creatureId: string,
  versionId: string,
): string {
  const instanceId = randomUUID();
  const createdAt = new Date().toISOString();
  const snapshot = input.snapshot;
  const materialized = materializeCreatureInventory(
    snapshot,
    result.state.campaignItems,
    input.sheet.id,
  );
  result.state.combatantInventories[input.sheet.id] = materialized.inventoryRows.map((item) => {
    const catalogItem = result.state.campaignItems.find((candidate) => candidate.id === item.catalogItemId);
    if (!catalogItem) throw new CampaignAccessError('Um item de criatura não pertence ao catálogo da campanha.', 409);
    return {
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      description: catalogItem.description,
      category: catalogItem.category,
      weight: catalogItem.weight,
      weightGrams: catalogItem.weightGrams,
      state: item.state,
      catalogItemId: item.catalogItemId,
      liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter ?? undefined,
    };
  });
  const instance: CreatureInstanceView = {
    id: instanceId,
    creatureId,
    creatureVersionId: versionId,
    combatantId: input.sheet.id,
    requestId: input.requestId,
    createdAt,
    snapshot: toPublicCreatureSnapshot(snapshot),
    state: createEmptyCreatureInstanceState(),
  };
  result.state.creatureInstances.push(instance);
  result.creatureContexts.push({
    instanceId,
    name: snapshot.identity.name,
    aiContext: snapshot.information.aiContext,
    memories: [],
  });
  return instanceId;
}

function makeCreatureCombatantInput(
  snapshot: CreatureSnapshot,
  requestId: string,
): AdventureCombatantInput {
  const sheet: CombatantSheet = {
    id: randomUUID(),
    name: snapshot.sheet.name,
    kind: snapshot.sheet.kind,
    level: snapshot.sheet.level,
    attributes: { ...snapshot.sheet.attributes },
    skills: { ...snapshot.sheet.skills },
    armorBonus: snapshot.sheet.armorBonus,
    shieldBonus: snapshot.sheet.shieldBonus,
    currentHp: snapshot.sheet.maxHp,
    maxHp: snapshot.sheet.maxHp,
    defense: snapshot.sheet.defense,
    experience: snapshot.sheet.experience,
    advancementPoints: snapshot.sheet.advancementPoints ??
      ((snapshot.sheet.attributePoints ?? 0) + (snapshot.sheet.skillPoints ?? 0)),
  };
  return {
    sheet,
    description: snapshot.identity.description,
    personality: snapshot.behavior.kind === 'NPC' ? snapshot.behavior.personality : '',
    objective: snapshot.behavior.kind === 'NPC' &&
      snapshot.behavior.objectives.status === 'CONFIGURED'
      ? snapshot.behavior.objectives.value.join('; ')
      : '',
    requestId,
    snapshot: structuredClone(snapshot),
  };
}

function mapAdventureRecord(
  record: AdventureRecord,
  storageMode: StorageMode,
): AdventureRepositoryResult {
  const rules = mapRuleSet(record.campaign.ruleSet);
  validateGameRules(rules);
  const combatants = record.campaign.combatants.map((combatant) =>
    mapCombatant(combatant, rules),
  );
  const characterRecord = record.campaign.combatants.find(
    (combatant) => combatant.kind === 'PLAYER',
  );
  const character = combatants.find((combatant) => combatant.kind === 'PLAYER');

  if (!characterRecord || !character) {
    throw new Error('A aventura não possui um personagem jogador associado.');
  }
  const creatureData = record.creatureInstances.map(mapCreatureInstanceRecord);

  const state: AdventureState = {
      campaign: { id: record.campaign.id, name: record.campaign.name },
      session: {
        id: record.id,
        theme: record.theme,
        summary: record.summary,
        currentScene: record.currentScene,
        status: record.status,
        updatedAt: record.updatedAt.toISOString(),
      },
      character,
      combatants,
      inventory: characterRecord.inventory.map(mapInventoryItem),
      combatantInventories: Object.fromEntries(
        record.campaign.combatants.map((combatant) => [
          combatant.id,
          combatant.inventory.map(mapInventoryItem),
        ]),
      ),
      messages: record.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
        ...(message.actorCombatantId
          ? { actorCombatantId: message.actorCombatantId }
          : {}),
        mechanics: readMechanics(message.mechanics),
      })),
      events: record.events.map((event) => ({
        id: event.id,
        type: event.type,
        title: event.title,
        description: event.description,
        data: readJsonRecord(event.data),
        createdAt: event.createdAt.toISOString(),
      })),
      rules,
      storageMode,
      campaignItems: record.campaign.items.map(mapCampaignItem),
      currencyName: record.campaign.currencyName,
      wallets: Object.fromEntries(record.campaign.wallets.map((wallet) => [
        wallet.combatantId,
        {
          combatantId: wallet.combatantId,
          balanceBronze: wallet.balanceBronze.toString(),
          currencyName: record.campaign.currencyName,
          movements: wallet.movements.map((movement) => {
            if (movement.kind !== 'RECEIVE' && movement.kind !== 'SPEND' && movement.kind !== 'TRANSFER') {
              throw new Error('Uma movimentação financeira salva contém um tipo inválido.');
            }
            if (movement.source !== 'MANUAL' && movement.source !== 'PURCHASE') {
              throw new Error('Uma movimentação financeira salva contém uma origem inválida.');
            }
            return {
              id: movement.id,
              amountBronze: movement.amountBronze.toString(),
              kind: movement.kind,
              source: movement.source,
              reason: movement.reason,
              actorUserId: movement.actorUserId,
              requestId: movement.requestId ?? undefined,
              balanceBeforeBronze: movement.balanceBeforeBronze?.toString(),
              balanceAfterBronze: movement.balanceAfterBronze?.toString(),
              itemId: movement.itemId ?? undefined,
              quantity: movement.quantity ?? undefined,
              createdAt: movement.createdAt.toISOString(),
            };
          }),
        },
      ])),
      clock: {
        gameMinutes: record.gameMinutes,
        version: record.clockVersion,
        updatedAt: record.updatedAt.toISOString(),
      },
      survivalRules: normalizeSurvivalRules(
        isRecord(record.campaign.survivalRules)
          ? record.campaign.survivalRules as unknown as Partial<SurvivalRules>
          : null,
      ),
      progressionRules: normalizeProgressionRules(
        isRecord(record.campaign.progressionRules)
          ? record.campaign.progressionRules as unknown as Partial<ProgressionRules>
          : null,
      ),
      economySettings: normalizeGlobalEconomySettings({
        coinWeightsGrams: {
          diamond: record.campaign.economySettings.diamondWeightGrams,
          gold: record.campaign.economySettings.goldWeightGrams,
          silver: record.campaign.economySettings.silverWeightGrams,
          bronze: record.campaign.economySettings.bronzeWeightGrams,
        },
        defaultSalePercent: record.campaign.economySettings.defaultSalePercent,
        carryCapacityRules: record.campaign.economySettings.carryCapacityRules,
        version: record.campaign.economySettings.version,
      }),
      economyRules: normalizeCampaignEconomyRules(record.campaign.economyRules),
      carryLoads: {},
      creatureInstances: creatureData.map((item) => item.view),
  };
  refreshCarryLoads(state);
  return {
    rules,
    state,
    creatureContexts: creatureData.map((item) => item.context),
  };
}

function mapCreatureInstanceRecord(record: AdventureRecord['creatureInstances'][number]): {
  view: CreatureInstanceView;
  context: CreatureInstanceContext;
} {
  const snapshot = readCreatureSnapshot(record.snapshot);
  const runtime = readJsonRecord(record.runtimeState);
  if (
    runtime.schemaVersion !== 1 ||
    !Array.isArray(runtime.conditions) ||
    !runtime.conditions.every((value) => typeof value === 'string') ||
    !Array.isArray(runtime.effects) ||
    !runtime.effects.every((value) => typeof value === 'string') ||
    !Array.isArray(runtime.memories)
  ) {
    throw new Error('O estado persistido de uma instância de criatura é inválido.');
  }
  const memories = runtime.memories.map((value) => {
    if (!isRecord(value) || typeof value.content !== 'string' || typeof value.createdAt !== 'string') {
      throw new Error('Uma memória persistida de criatura é inválida.');
    }
    let visibility: CreatureInstanceRuntimeState['memories'][number]['visibility'];
    if (value.visibility === 'PUBLIC') visibility = 'PUBLIC';
    else if (value.visibility === 'MASTER') visibility = 'MASTER';
    else if (value.visibility === 'AI_CONTEXT') visibility = 'AI_CONTEXT';
    else throw new Error('Uma memória persistida de criatura é inválida.');
    return {
      content: value.content,
      visibility,
      createdAt: value.createdAt,
    };
  });
  const view: CreatureInstanceView = {
    id: record.id,
    creatureId: record.creatureId,
    creatureVersionId: record.creatureVersionId,
    combatantId: record.combatantId,
    requestId: record.requestId,
    createdAt: record.createdAt.toISOString(),
    snapshot: toPublicCreatureSnapshot(snapshot),
    state: {
      schemaVersion: 1,
      conditions: [...runtime.conditions],
      effects: [...runtime.effects],
      memories: memories.filter((memory) => memory.visibility === 'PUBLIC'),
    },
  };
  return {
    view,
    context: {
      instanceId: record.id,
      name: snapshot.identity.name,
      aiContext: snapshot.information.aiContext,
      memories: memories
        .filter((memory) => memory.visibility === 'AI_CONTEXT')
        .map((memory) => memory.content),
    },
  };
}

function readCreatureSnapshot(value: Prisma.JsonValue): CreatureSnapshot {
  const snapshot = readJsonRecord(value);
  if (
    snapshot.schemaVersion !== 1 ||
    !isRecord(snapshot.identity) ||
    typeof snapshot.identity.name !== 'string' ||
    typeof snapshot.identity.description !== 'string' ||
    (snapshot.identity.kind !== 'NPC' && snapshot.identity.kind !== 'MONSTER') ||
    !isRecord(snapshot.sheet) ||
    typeof snapshot.sheet.name !== 'string' ||
    snapshot.sheet.kind !== snapshot.identity.kind ||
    !Number.isSafeInteger(snapshot.sheet.level) ||
    !Number.isSafeInteger(snapshot.sheet.maxHp) ||
    !isRecord(snapshot.information) ||
    typeof snapshot.information.public !== 'string' ||
    typeof snapshot.information.masterPrivate !== 'string' ||
    typeof snapshot.information.aiContext !== 'string' ||
    !isRecord(snapshot.progressionRules)
  ) {
    throw new Error('O snapshot persistido de uma criatura é inválido.');
  }
  return snapshot as unknown as CreatureSnapshot;
}

function mapCampaignItem(item: {
  id: string;
  name: string;
  description: string;
  category: string;
  weight: number | null;
  weightGrams: number | null;
  basePriceBronze: bigint | null;
  sellPercent: number | null;
  maxStack: number;
  itemType: string;
  liquidDensityGramsPerLiter: number | null;
  globalEntryId: string | null;
  globalSourceVersion: number | null;
  catalogCopyId: string | null;
  mechanics: Prisma.JsonValue;
  availableQuantity: number | null;
  properties: Prisma.JsonValue | null;
  isActive: boolean;
}): CampaignItem {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    category: item.category,
    weight: item.weight ?? undefined,
    weightGrams: item.weightGrams ?? undefined,
    basePriceBronze: item.basePriceBronze?.toString(),
    sellPercent: item.sellPercent ?? undefined,
    maxStack: item.maxStack,
    itemType: item.itemType,
    liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter ?? undefined,
    globalEntryId: item.globalEntryId ?? undefined,
    globalSourceVersion: item.globalSourceVersion ?? undefined,
    catalogCopyId: item.catalogCopyId ?? undefined,
    mechanics: parseItemMechanics(item.mechanics),
    availableQuantity: item.availableQuantity ?? undefined,
    properties: readJsonRecord(item.properties),
    isActive: item.isActive,
  };
}

function mapInventoryItem(item: AdventureCombatantRecord['inventory'][number]): InventoryItem {
  return {
    id: item.id,
    name: item.name,
    quantity: item.quantity,
    state: item.state,
    catalogItemId: item.catalogItemId ?? undefined,
    weightGrams: item.weightGrams ?? undefined,
    liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter ?? undefined,
    liquidQuantity: item.liquidQuantity ?? undefined,
    liquidCapacity: item.liquidCapacity ?? undefined,
    liquidType: item.liquidType ?? undefined,
    contaminated: item.contaminated,
  };
}

function refreshCarryLoads(state: AdventureState): void {
  const rules = state.economyRules.carryCapacityRules ??
    state.economySettings.carryCapacityRules;
  state.carryLoads = Object.fromEntries(
    Object.entries(state.wallets).map(([combatantId, wallet]) => {
      const combatant = state.combatants.find((candidate) => candidate.id === combatantId);
      if (!combatant) throw new Error('A carteira aponta para um personagem ausente da campanha.');
      return [combatantId, calculateCarryLoad(
        state.combatantInventories[combatantId] ?? [],
        parseBronzeAmount(wallet.balanceBronze),
        state.economySettings.coinWeightsGrams,
        combatant.attributes,
        rules,
      )];
    }),
  );
}

function assertCarryLoadAllowed(state: AdventureState, combatantId: string): void {
  const rules = state.economyRules.carryCapacityRules ??
    state.economySettings.carryCapacityRules;
  if (!rules) return;
  const load = state.carryLoads[combatantId];
  if (!load || load.status === 'UNCONFIGURED') {
    throw new CampaignAccessError('A capacidade de carga não pôde ser calculada com as regras configuradas.', 409);
  }
  if (load.status === 'WEIGHT_INCOMPLETE') {
    throw new CampaignAccessError('Não é possível validar a capacidade: há itens sem peso configurado.', 409);
  }
  if (load.status === 'OVER_CAPACITY') {
    throw new CampaignAccessError('A operação excederia a capacidade máxima de carga.', 409);
  }
}

function jsonInput(value: unknown): Prisma.InputJsonValue {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error('O dado de jogo não pode ser serializado para persistência.');
  }
  return JSON.parse(serialized) as Prisma.InputJsonValue;
}

function readMemoryGlobalProgressionRules(
  catalog: Map<string, GlobalCatalogEntryView[]>,
): ProgressionRules {
  const entries = catalog.get('EXP e progressão') ?? [];
  const thresholdEntry = entries.find((entry) => entry.isActive && entry.slug === 'limites-exp-acumulados');
  const limits = entries
    .filter((entry) => entry.isActive && entry.slug !== 'limites-exp-acumulados')
    .map((entry) => entry.payload)
    .filter((payload): payload is Record<string, unknown> =>
      isRecord(payload) &&
      typeof payload.levelFrom === 'number' &&
      typeof payload.levelTo === 'number' &&
      typeof payload.limit === 'number')
    .map((payload) => ({
      levelFrom: payload.levelFrom as number,
      levelTo: payload.levelTo as number,
      limit: payload.limit as number,
      pointsPerLevel: typeof payload.pointsPerLevel === 'number' ? payload.pointsPerLevel as number : 1,
    }));
  const thresholds = isRecord(thresholdEntry?.payload) && Array.isArray(thresholdEntry.payload.experienceThresholds)
    ? thresholdEntry.payload.experienceThresholds as number[]
    : undefined;
  const skillPurchaseCost = isRecord(thresholdEntry?.payload) &&
    typeof thresholdEntry.payload.skillPurchaseCost === 'number'
    ? thresholdEntry.payload.skillPurchaseCost as number
    : 1;
  return normalizeProgressionRules({
    ...(thresholds ? { experienceThresholds: thresholds } : {}),
    skillPurchaseCost,
    ...(limits.length > 0 ? { attributeLimits: limits } : {}),
  });
}

function resolveMemoryCampaignProgression(
  campaignRules: ProgressionRules | null | undefined,
  globalRules: ProgressionRules,
): ProgressionRules {
  return normalizeProgressionRules(campaignRules ? structuredClone(campaignRules) : globalRules);
}

function resolvePrismaCampaignProgression(
  campaignRules: Prisma.JsonValue | null,
  globalRules: ProgressionRules,
): ProgressionRules {
  return normalizeProgressionRules(isRecord(campaignRules)
    ? campaignRules as unknown as Partial<ProgressionRules>
    : globalRules);
}

async function readPrismaGlobalProgressionRules(
  prisma: PrismaClient | Prisma.TransactionClient,
): Promise<ProgressionRules> {
  const catalogClient = (prisma as unknown as {
    globalCatalogEntry?: {
      findMany(args: unknown): Promise<Array<{ slug: string; payload: Prisma.JsonValue }>>;
    };
  }).globalCatalogEntry;
  if (!catalogClient) return normalizeProgressionRules(null);
  const entries = await catalogClient.findMany({
    where: { category: 'EXP e progressão', isActive: true },
  });
  const thresholdEntry = entries.find((entry: { slug: string }) => entry.slug === 'limites-exp-acumulados');
  const limits = entries
    .filter((entry: { slug: string }) => entry.slug !== 'limites-exp-acumulados')
    .map((entry: { payload: Prisma.JsonValue }) => entry.payload)
    .filter((payload: Prisma.JsonValue): payload is Prisma.JsonObject =>
      isRecord(payload) &&
      typeof payload.levelFrom === 'number' &&
      typeof payload.levelTo === 'number' &&
      typeof payload.limit === 'number')
    .map((payload: Prisma.JsonObject) => ({
      levelFrom: payload.levelFrom as number,
      levelTo: payload.levelTo as number,
      limit: payload.limit as number,
      pointsPerLevel: typeof payload.pointsPerLevel === 'number' ? payload.pointsPerLevel : 1,
    }));
  const thresholds = isRecord(thresholdEntry?.payload) && Array.isArray(thresholdEntry.payload.experienceThresholds)
    ? thresholdEntry.payload.experienceThresholds as number[]
    : undefined;
  const skillPurchaseCost = isRecord(thresholdEntry?.payload) &&
    typeof thresholdEntry.payload.skillPurchaseCost === 'number'
    ? thresholdEntry.payload.skillPurchaseCost as number
    : 1;
  return normalizeProgressionRules({
    ...(thresholds ? { experienceThresholds: thresholds } : {}),
    skillPurchaseCost,
    ...(limits.length > 0 ? { attributeLimits: limits } : {}),
  });
}

function mapGlobalCatalogEntry(entry: {
  id: string;
  category: string;
  slug: string;
  name: string;
  description: string;
  payload: Prisma.JsonValue;
  version: number;
  isActive: boolean;
  weightGrams: number | null;
  basePriceBronze: bigint | null;
  sellPercent: number | null;
  maxStack: number | null;
  itemType: string | null;
  liquidDensityGramsPerLiter: number | null;
  mechanics: Prisma.JsonValue;
}): GlobalCatalogEntryView {
  return {
    id: entry.id,
    category: entry.category,
    slug: entry.slug,
    name: entry.name,
    description: entry.description,
    payload: isRecord(entry.payload) ? { ...entry.payload } : {},
    version: entry.version,
    isActive: entry.isActive,
    weightGrams: entry.weightGrams ?? undefined,
    basePriceBronze: entry.basePriceBronze?.toString(),
    sellPercent: entry.sellPercent ?? undefined,
    maxStack: entry.maxStack ?? undefined,
    itemType: entry.itemType ?? undefined,
    liquidDensityGramsPerLiter: entry.liquidDensityGramsPerLiter ?? undefined,
    mechanics: parseItemMechanics(entry.mechanics),
  };
}

function validateCampaignCatalogItem(item: CampaignItemInput): void {
  if (item.name.trim().length < 2 || item.name.trim().length > 80 ||
    !item.category.trim() || item.category.trim().length > 80 ||
    !Number.isSafeInteger(item.maxStack) || item.maxStack < 1 || item.maxStack > 1_000_000) {
    throw new CampaignAccessError('Informe nome, categoria e limite de pilha válidos.', 400);
  }
  if (item.weightGrams !== undefined &&
    (!Number.isSafeInteger(item.weightGrams) || item.weightGrams < 0)) {
    throw new CampaignAccessError('O peso deve ser um inteiro não negativo em gramas.', 400);
  }
  if (item.weight !== undefined && (!Number.isFinite(item.weight) || item.weight < 0)) {
    throw new CampaignAccessError('O peso legado precisa ser não negativo.', 400);
  }
  if (item.basePriceBronze !== undefined) parseBronzeAmount(item.basePriceBronze);
  if (item.sellPercent !== undefined &&
    (!Number.isInteger(item.sellPercent) || item.sellPercent < 0 || item.sellPercent > 100)) {
    throw new CampaignAccessError('O percentual de venda deve estar entre 0 e 100.', 400);
  }
  if (item.availableQuantity !== undefined &&
    (!Number.isSafeInteger(item.availableQuantity) || item.availableQuantity < 0)) {
    throw new CampaignAccessError('O estoque deve ser um inteiro não negativo.', 400);
  }
  if (item.liquidDensityGramsPerLiter !== undefined &&
    (!Number.isSafeInteger(item.liquidDensityGramsPerLiter) || item.liquidDensityGramsPerLiter <= 0)) {
    throw new CampaignAccessError('A densidade do líquido deve ser um inteiro positivo em g/L.', 400);
  }
  if (item.mechanics !== undefined) validateMechanicalInput(item.mechanics);
}

function validateGlobalCatalogEntry(entry: GlobalCatalogEntryInput): ItemMechanics {
  if (!entry.category.trim() || entry.category.trim().length > 80 ||
    !Number.isSafeInteger(entry.version) || entry.version < 1) {
    throw new CampaignAccessError('A categoria ou versão do conteúdo global é inválida.', 400);
  }
  if (entry.weightGrams != null &&
    (!Number.isSafeInteger(entry.weightGrams) || entry.weightGrams < 0)) {
    throw new CampaignAccessError('O peso deve ser um inteiro não negativo em gramas.', 400);
  }
  if (entry.basePriceBronze != null) parseBronzeAmount(entry.basePriceBronze);
  if (entry.sellPercent != null &&
    (!Number.isInteger(entry.sellPercent) || entry.sellPercent < 0 || entry.sellPercent > 100)) {
    throw new CampaignAccessError('O percentual de venda deve estar entre 0 e 100.', 400);
  }
  if (entry.maxStack != null &&
    (!Number.isSafeInteger(entry.maxStack) || entry.maxStack < 1 || entry.maxStack > 1_000_000)) {
    throw new CampaignAccessError('O limite de pilha precisa ser um inteiro positivo.', 400);
  }
  if (entry.liquidDensityGramsPerLiter != null &&
    (!Number.isSafeInteger(entry.liquidDensityGramsPerLiter) || entry.liquidDensityGramsPerLiter <= 0)) {
    throw new CampaignAccessError('A densidade do líquido deve ser um inteiro positivo em g/L.', 400);
  }
  return validateMechanicalInput(entry.mechanics ?? pendingItemMechanics);
}

function parseRuleAttributes(input: unknown): RuleAttribute[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new RangeError('O conjunto de regras precisa manter ao menos um atributo.');
  }
  return input.map((value) => {
    if (!isRecord(value) ||
      typeof value.code !== 'string' ||
      typeof value.name !== 'string' ||
      typeof value.description !== 'string' ||
      typeof value.minValue !== 'number' || !Number.isSafeInteger(value.minValue) ||
      typeof value.maxValue !== 'number' || !Number.isSafeInteger(value.maxValue) ||
      typeof value.maxAtCreation !== 'number' || !Number.isSafeInteger(value.maxAtCreation) ||
      typeof value.sortOrder !== 'number' || !Number.isSafeInteger(value.sortOrder)) {
      throw new RangeError('Revise os campos dos atributos e informe valores inteiros válidos.');
    }
    return {
      code: value.code.trim(),
      name: value.name.trim(),
      description: value.description.trim(),
      minValue: value.minValue,
      maxValue: value.maxValue,
      maxAtCreation: value.maxAtCreation,
      sortOrder: value.sortOrder,
    };
  });
}

function parseRuleSkills(input: unknown): RuleSkill[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new RangeError('O conjunto de regras precisa manter ao menos uma perícia.');
  }
  return input.map((value) => {
    if (!isRecord(value) ||
      typeof value.code !== 'string' ||
      typeof value.name !== 'string' ||
      typeof value.description !== 'string' ||
      typeof value.defaultAttributeCode !== 'string' ||
      typeof value.minRank !== 'number' || !Number.isSafeInteger(value.minRank) ||
      typeof value.maxRank !== 'number' || !Number.isSafeInteger(value.maxRank) ||
      typeof value.maxAtCreation !== 'number' || !Number.isSafeInteger(value.maxAtCreation) ||
      typeof value.sortOrder !== 'number' || !Number.isSafeInteger(value.sortOrder)) {
      throw new RangeError('Revise os campos das perícias e informe valores inteiros válidos.');
    }
    return {
      code: value.code.trim(),
      name: value.name.trim(),
      description: value.description.trim(),
      defaultAttributeCode: value.defaultAttributeCode.trim(),
      minRank: value.minRank,
      maxRank: value.maxRank,
      maxAtCreation: value.maxAtCreation,
      sortOrder: value.sortOrder,
    };
  });
}

function parseRuleConfiguration(input: unknown): Pick<
  GameRules,
  'creationAttributePoints' | 'creationSkillPoints' | 'startingLevel' |
  'hpBase' | 'hpPerAttribute' | 'hpPerLevel' | 'hpAttributeCode' |
  'defenseBase' | 'defenseAttributeCode' | 'initiativeAttributeCode' |
  'initiativeSkillCode' | 'criticalMargin'
> {
  if (!isRecord(input)) throw new RangeError('Informe a configuração das regras.');
  const integerFields = [
    'creationAttributePoints', 'creationSkillPoints', 'startingLevel',
    'hpBase', 'hpPerAttribute', 'hpPerLevel', 'defenseBase', 'criticalMargin',
  ] as const;
  if (integerFields.some((field) => typeof input[field] !== 'number' || !Number.isSafeInteger(input[field]))) {
    throw new RangeError('Os campos numéricos das regras devem ser inteiros válidos.');
  }
  const codeFields = [
    'hpAttributeCode', 'defenseAttributeCode', 'initiativeAttributeCode', 'initiativeSkillCode',
  ] as const;
  if (codeFields.some((field) => typeof input[field] !== 'string' || !(input[field] as string).trim())) {
    throw new RangeError('Os atributos e perícias usados pelas regras são obrigatórios.');
  }
  return {
    creationAttributePoints: input.creationAttributePoints as number,
    creationSkillPoints: input.creationSkillPoints as number,
    startingLevel: input.startingLevel as number,
    hpBase: input.hpBase as number,
    hpPerAttribute: input.hpPerAttribute as number,
    hpPerLevel: input.hpPerLevel as number,
    hpAttributeCode: (input.hpAttributeCode as string).trim(),
    defenseBase: input.defenseBase as number,
    defenseAttributeCode: (input.defenseAttributeCode as string).trim(),
    initiativeAttributeCode: (input.initiativeAttributeCode as string).trim(),
    initiativeSkillCode: (input.initiativeSkillCode as string).trim(),
    criticalMargin: input.criticalMargin as number,
  };
}

function validateEditableRules(rules: GameRules): void {
  try {
    validateGameRules(rules);
  } catch (error) {
    throw new RangeError(error instanceof Error ? error.message : 'A configuração dos atributos é inválida.');
  }
}

function validateMechanicalInput(input: unknown): ItemMechanics {
  try {
    return parseItemMechanics(input);
  } catch (error) {
    if (error instanceof ItemMechanicsValidationError) {
      throw new CampaignAccessError(error.message, 400);
    }
    throw error;
  }
}

function actionRequestKey(campaignId: string, requestId: string): string {
  return JSON.stringify([campaignId, requestId]);
}

function assertSameSurvivalFingerprint(
  stored: object,
  expected: SurvivalActionFingerprint,
): void {
  const storedValues = new Map(Object.entries(stored));
  const expectedEntries = Object.entries(expected);
  if (
    storedValues.size !== expectedEntries.length ||
    expectedEntries.some(([key, value]) => storedValues.get(key) !== value)
  ) {
    throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
  }
}

function readAttributeImprovementReplay(
  request: {
    adventureId: string;
    actorUserId: string;
    kind: string;
    result: Prisma.JsonValue;
  },
  sessionId: string,
  userId: string,
  combatantId: string,
  attributeCode: string,
): AdventureState {
  const result = readJsonRecord(request.result);
  if (
    request.kind !== 'ATTRIBUTE_IMPROVEMENT' ||
    request.adventureId !== sessionId ||
    request.actorUserId !== userId ||
    result.replayVersion !== 1 ||
    result.combatantId !== combatantId ||
    result.attributeCode !== attributeCode ||
    !isRecord(result.state)
  ) {
    throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
  }
  return result.state as unknown as AdventureState;
}

function readSkillImprovementReplay(
  request: { adventureId: string; actorUserId: string; kind: string; result: Prisma.JsonValue },
  sessionId: string,
  userId: string,
  combatantId: string,
  skillCode: string,
): AdventureState {
  const result = readJsonRecord(request.result);
  if (
    request.kind !== 'SKILL_IMPROVEMENT' ||
    request.adventureId !== sessionId ||
    request.actorUserId !== userId ||
    result.replayVersion !== 1 ||
    result.combatantId !== combatantId ||
    result.skillCode !== skillCode ||
    !isRecord(result.state)
  ) {
    throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
  }
  return result.state as unknown as AdventureState;
}

function persistedSurvivalActionResult(
  fingerprint: SurvivalActionFingerprint,
  state: AdventureState,
): Prisma.InputJsonValue {
  return jsonInput({
    replayVersion: 1,
    fingerprint,
    state,
  });
}

async function findPersistedSurvivalActionReplay(
  client: PrismaClient | Prisma.TransactionClient,
  requestId: string,
  fingerprint: SurvivalActionFingerprint,
): Promise<AdventureState | undefined> {
  const record = await client.adventureActionRequest.findUnique({
    where: {
      campaignId_requestId: {
        campaignId: fingerprint.campaignId,
        requestId,
      },
    },
    select: {
      campaignId: true,
      adventureId: true,
      requestId: true,
      actorUserId: true,
      kind: true,
      result: true,
    },
  });
  if (!record) return undefined;
  if (
    record.campaignId !== fingerprint.campaignId ||
    record.adventureId !== fingerprint.sessionId ||
    record.requestId !== requestId ||
    record.actorUserId !== fingerprint.actorUserId ||
    record.kind !== fingerprint.kind
  ) {
    throw new CampaignAccessError('O requestId já foi usado em outra operação.', 409);
  }
  const result = readJsonRecord(record.result);
  if (
    result.replayVersion !== 1 ||
    !isRecord(result.fingerprint) ||
    !isRecord(result.state)
  ) {
    throw new CampaignAccessError('O resultado anterior não contém dados de idempotência verificáveis.', 409);
  }
  assertSameSurvivalFingerprint(result.fingerprint, fingerprint);
  return result.state as unknown as AdventureState;
}

async function assertCanControlCampaignCharacterWithClient(
  client: PrismaClient | Prisma.TransactionClient,
  sessionId: string,
  userId: string,
  combatantId: string,
): Promise<void> {
  const membership = await client.campaignParticipant.findFirst({
    where: {
      userId,
      status: 'ACTIVE',
      campaign: { sessions: { some: { id: sessionId } } },
    },
    select: { id: true, role: true, campaignId: true },
  });
  if (!membership) {
    throw new CampaignAccessError('A aventura solicitada não foi encontrada.', 404);
  }

  const character = await client.combatant.findFirst({
    where: { id: combatantId, campaignId: membership.campaignId, kind: 'PLAYER' },
    select: { id: true },
  });
  if (!character) {
    throw new CampaignAccessError('A ficha não pertence a esta campanha.', 404);
  }
  if (membership.role === 'LEADER') return;

  const campaign = await client.campaign.findUnique({
    where: { id: membership.campaignId },
    select: { characterAssignmentsLockedAt: true },
  });
  const assignment = await client.campaignCharacterAssignment.findFirst({
    where: {
      campaignId: membership.campaignId,
      combatantId,
      participantId: membership.id,
    },
    select: { id: true },
  });
  if (!campaign?.characterAssignmentsLockedAt || !assignment) {
    throw new CampaignAccessError('Você não controla esta ficha.', 403);
  }
}

function validateRequestId(requestId: string): void {
  if (requestId !== requestId.trim() || requestId.length < 8 || requestId.length > 128) {
    throw new CampaignAccessError('Informe um requestId válido.', 400);
  }
}

function isPrismaUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && error.name === 'PrismaClientKnownRequestError' &&
    isRecord(error) && error.code === 'P2002';
}

function readJsonRecord(value: Prisma.JsonValue | null): Record<string, unknown> {
  if (value === null) {
    return {};
  }
  if (!isRecord(value)) {
    throw new Error('Um evento salvo contém dados em formato inválido.');
  }
  return Object.fromEntries(Object.entries(value));
}

function readMechanics(value: Prisma.JsonValue | null): AdventureMechanicDisplay[] {
  if (value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error('Uma mensagem salva contém resultados mecânicos inválidos.');
  }
  return value.map(readMechanic);
}

function readMechanic(value: Prisma.JsonValue): AdventureMechanicDisplay {
  if (!isRecord(value) || typeof value.type !== 'string') {
    throw new Error('Uma mensagem salva contém um resultado mecânico inválido.');
  }

  if (value.type === 'CHECK') {
    return {
      type: 'CHECK',
      reason: requiredString(value.reason),
      attributeName: requiredString(value.attributeName),
      skillName: requiredString(value.skillName),
      difficultyName: requiredString(value.difficultyName),
      dieResult: requiredNumber(value.dieResult),
      modifier: requiredNumber(value.modifier),
      total: requiredNumber(value.total),
      targetNumber: requiredNumber(value.targetNumber),
      outcome: readOutcome(value.outcome),
    };
  }

  if (value.type === 'ATTACK') {
    if (!Array.isArray(value.damageDice)) {
      throw new Error('Uma mensagem salva contém dados de dano inválidos.');
    }
    const damageDice = value.damageDice.map(requiredNumber);
    return {
      type: 'ATTACK',
      attackerName: requiredString(value.attackerName),
      targetName: requiredString(value.targetName),
      weaponName: requiredString(value.weaponName),
      dieResult: requiredNumber(value.dieResult),
      modifier: requiredNumber(value.modifier),
      total: requiredNumber(value.total),
      targetNumber: requiredNumber(value.targetNumber),
      outcome: readOutcome(value.outcome),
      hit: requiredBoolean(value.hit),
      damageDice,
      damage: requiredNumber(value.damage),
      targetHpAfter: requiredNumber(value.targetHpAfter),
    };
  }

  if (value.type === 'INVENTORY') {
    if (value.operation !== 'ADD' && value.operation !== 'REMOVE') {
      throw new Error('Uma mensagem salva contém uma alteração de inventário inválida.');
    }
    return {
      type: 'INVENTORY',
      operation: value.operation,
      name: requiredString(value.name),
      quantity: requiredNumber(value.quantity),
      reason: requiredString(value.reason),
    };
  }

  throw new Error('Uma mensagem salva contém um tipo de resultado mecânico desconhecido.');
}

function readOutcome(
  value: unknown,
): 'CRITICAL_FAILURE' | 'FAILURE' | 'SUCCESS' | 'CRITICAL_SUCCESS' {
  if (
    value !== 'CRITICAL_FAILURE' &&
    value !== 'FAILURE' &&
    value !== 'SUCCESS' &&
    value !== 'CRITICAL_SUCCESS'
  ) {
    throw new Error('Uma mensagem salva contém um resultado de teste inválido.');
  }
  return value;
}

function requiredString(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Uma mensagem salva contém um campo de texto inválido.');
  }
  return value;
}

function requiredNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error('Uma mensagem salva contém um campo numérico inválido.');
  }
  return value;
}

function requiredBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new Error('Uma mensagem salva contém um campo lógico inválido.');
  }
  return value;
}

function validateExperienceAward(
  amount: number,
  reason: string,
  operationId: string,
  requestId: string,
): void {
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) {
    throw new CampaignAccessError('A quantidade de EXP deve ser um inteiro entre 1 e 100000.', 400);
  }
  if (!reason.trim() || reason.trim().length > 500) {
    throw new CampaignAccessError('Informe um motivo de até 500 caracteres.', 400);
  }
  if (!operationId.trim() || operationId.trim().length > 128 || !requestId.trim() ||
    requestId.trim().length > 128 || requestId.trim().startsWith('combat:')) {
    throw new CampaignAccessError('Informe identificadores válidos para a operação e para a requisição.', 400);
  }
}

function normalizeProgressionRulesForUpdate(
  rules: Partial<ProgressionRules>,
): ProgressionRules {
  try {
    return normalizeProgressionRules(rules);
  } catch (error) {
    if (error instanceof RangeError) {
      throw new CampaignAccessError(error.message, 400);
    }
    throw error;
  }
}

function matchesManualAward(
  award: { combatantId: string; amount: number; source: string; sourceId: string; reason: string },
  combatantId: string,
  amount: number,
  reason: string,
  operationId: string,
): boolean {
  return award.source === 'MANUAL' &&
    award.combatantId === combatantId &&
    award.amount === amount &&
    award.sourceId === operationId &&
    award.reason === reason;
}

function experienceOriginKey(
  campaignId: string,
  combatantId: string,
  source: ExperienceAwardRecord['source'],
  sourceId: string,
): string {
  return `origin:${JSON.stringify([campaignId, combatantId, source, sourceId])}`;
}

function experienceRequestKey(campaignId: string, requestId: string): string {
  return `request:${JSON.stringify([campaignId, requestId])}`;
}

function progressCharacter<T extends Pick<
  CombatantSheet,
  'level' | 'experience' | 'advancementPoints' | 'attributePoints' | 'skillPoints'
>>(
  character: T,
  amount: number,
  rules: ProgressionRules,
): T {
  const experience = (character.experience ?? 0) + amount;
  const level = Math.max(character.level, levelForExperience(experience, rules));
  return {
    ...character,
    experience,
    level,
    advancementPoints: (character.advancementPoints ??
      ((character.attributePoints ?? 0) + (character.skillPoints ?? 0))) +
      progressionPointsBetween(character.level, level, rules),
  };
}

function eligibleCombatantIds(combat: CombatState): string[] {
  const acted = new Set(combat.history.map((entry) => entry.combatantId));
  return [...new Set(combat.combatants
    .filter((combatant) => combatant.kind === 'PLAYER' && acted.has(combatant.id))
    .map((combatant) => combatant.id))]
    .sort();
}

function configuredCombatAwards(
  participantIds: readonly string[],
  rules: ProgressionRules,
): Map<string, number> {
  const reward = rules.enabled ? rules.combatExperience : undefined;
  if (!reward || participantIds.length === 0) return new Map();
  const ordered = [...new Set(participantIds)].sort();
  if (reward.distribution === 'EACH_ELIGIBLE') {
    return new Map(ordered.map((id) => [id, reward.amount]));
  }
  const baseAmount = Math.floor(reward.amount / ordered.length);
  let remainder = reward.amount % ordered.length;
  return new Map(ordered.map((id) => {
    const amount = baseAmount + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    return [id, amount];
  }));
}

function combatExperienceRequestId(combatId: string, combatantId: string): string {
  return `combat:${combatId}:${combatantId}`;
}

async function requirePrismaLeader(
  transaction: Prisma.TransactionClient,
  campaignId: string,
  userId: string,
): Promise<void> {
  const participants = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "campaign_participants"
    WHERE "campaignId" = ${campaignId}
      AND "userId" = ${userId}
      AND "status" = 'ACTIVE'
      AND "role" = 'LEADER'
    FOR SHARE
  `;
  if (participants.length !== 1) {
    throw new CampaignAccessError('Somente o líder pode conceder EXP manualmente.', 403);
  }
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return isRecord(error) && error.code === 'P2002';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

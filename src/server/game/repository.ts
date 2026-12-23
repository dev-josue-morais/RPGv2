import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  calculateDerivedStats,
  type CombatantSheet,
} from '../../shared/game/characters.js';
import type {
  AdventureEvent,
  CombatState,
  CombatHistoryEntry,
  AdventureListItem,
  AdventureMechanicDisplay,
  AdventureState,
  InventoryItem,
  CampaignItem,
  CharacterWallet,
} from '../../shared/game/adventure.js';
import {
  defaultRules,
  type AttackStyle,
  type GameRules,
  type RangeBand,
} from '../../shared/game/rules.js';
import { validateGameRules } from './rules-validation.js';
import { Prisma, PrismaClient } from '../../generated/prisma/client.js';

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
  inventory: InventoryItem[];
  combatantUpdates: Array<{ id: string; currentHp: number }>;
  newCombatant?: AdventureCombatantInput;
  roll?: AdventureRollInput;
  requestId?: string;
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

export interface AdventureRepositoryResult {
  state: AdventureState;
  rules: GameRules;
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
  inventory: Array<{ id: string; name: string; quantity: number; state: string; catalogItemId: string | null }>;
}

interface AdventureRecord {
  id: string;
  theme: string;
  summary: string;
  currentScene: string;
  status: 'ACTIVE' | 'ENDED';
  updatedAt: Date;
  campaign: {
    id: string;
    name: string;
    currencyName: string;
    ruleSet: RuleSetRecord;
    combatants: AdventureCombatantRecord[];
    items: CampaignItem[];
    wallets: CharacterWallet[];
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
}

interface AvailableCharacterRecord extends AdventureCombatantRecord {
  ruleSet: RuleSetRecord;
}

interface AdventureListRecord {
  id: string;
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
  createCombatant(combatant: CombatantSheet, rules: GameRules, ownerId: string): Promise<CombatantSheet>;
  getCombatant(id: string, ownerId: string): Promise<CombatantSheet | undefined>;
  listAvailableCharacters(ownerId: string): Promise<CombatantSheet[]>;
  listAdventures(ownerId: string): Promise<AdventureListItem[]>;
  getAdventure(sessionId: string, ownerId: string): Promise<AdventureRepositoryResult | undefined>;
  createAdventure(input: CreateAdventureInput): Promise<AdventureRepositoryResult>;
  appendAdventureTurn(input: AppendAdventureTurnInput): Promise<AdventureRepositoryResult>;
  endAdventure(sessionId: string, ownerId: string): Promise<void>;
  getCombat(sessionId: string, ownerId: string): Promise<CombatState | undefined>;
  saveCombat(combat: CombatState, ownerId: string, expectedVersion?: number): Promise<CombatState>;
  deleteCombat(sessionId: string, ownerId: string): Promise<void>;
  reserveCombatTurn(
    sessionId: string,
    ownerId: string,
    combatantId: string,
    requestId: string,
  ): Promise<CombatState>;
  releaseCombatTurn(sessionId: string, ownerId: string, requestId: string): Promise<void>;
  getActionRequest(adventureId: string, campaignId: string, requestId: string): Promise<AdventureState | undefined>;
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
  upsertCampaignItem(campaignId: string, userId: string, item: Omit<CampaignItem, 'id'> & { id?: string }): Promise<CampaignItem>;
  removeCampaignItem(campaignId: string, userId: string, itemId: string): Promise<void>;
  updateCharacterInventory(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity: number, state: string, reason: string): Promise<AdventureState>;
  updateCharacterWallet(campaignId: string, sessionId: string, userId: string, combatantId: string, amount: number, kind: 'RECEIVE' | 'SPEND', reason: string): Promise<AdventureState>;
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
  private readonly campaignItems = new Map<string, CampaignItem[]>();
  private readonly campaignInvites = new Map<string, {
    view: CampaignInviteView;
    tokenHash: string;
    usedByUserId?: string;
  }>();
  private readonly aiUsage = new Map<string, number>();

  constructor(private readonly rules: GameRules = defaultRules) {}

  async getDefaultRules(): Promise<GameRules> {
    return structuredClone(this.rules);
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

  async listAdventures(ownerId: string): Promise<AdventureListItem[]> {
    return [...this.adventures.values()]
      .filter(({ state }) =>
        state.session.status === 'ACTIVE' &&
        this.hasActiveParticipant(state.campaign.id, ownerId))
      .map(({ state }) => ({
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

  async createAdventure(input: CreateAdventureInput): Promise<AdventureRepositoryResult> {
    const ids = input.characterIds?.length ? input.characterIds : [input.characterId];
    const characters = ids.map((id) => this.combatants.get(id));
    if (
      characters.length === 0 ||
      characters.some((character) =>
        !character ||
        character.kind !== 'PLAYER' ||
        this.combatantOwners.get(character.id) !== input.ownerId ||
        this.characterCampaigns.has(character.id) ||
        this.combatantRules.get(character.id) !== input.rules.id)
    ) {
      throw new Error('Uma das fichas selecionadas não está disponível para uma nova aventura.');
    }
    const selectedCharacters = characters as CombatantSheet[];
    const character =
      selectedCharacters.find((item) => item.id === input.characterId) ?? selectedCharacters[0];
    for (const selected of selectedCharacters) {
      this.characterCampaigns.add(selected.id);
    }

    const now = new Date().toISOString();
    const events = input.events.map((event) => createMemoryEvent(event, now));
    const combatants = selectedCharacters.map((item) => structuredClone(item));
    if (input.combatant) {
      combatants.push(structuredClone(input.combatant.sheet));
      this.combatants.set(
        input.combatant.sheet.id,
        structuredClone(input.combatant.sheet),
      );
      this.combatantOwners.set(input.combatant.sheet.id, input.ownerId);
      this.combatantRules.set(input.combatant.sheet.id, input.rules.id);
      events.push(
        createMemoryEvent({
          type: input.combatant.sheet.kind,
          title: input.combatant.sheet.name,
          description: input.combatant.description,
          data: {
            combatantId: input.combatant.sheet.id,
            personality: input.combatant.personality,
            objective: input.combatant.objective,
          },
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
      messages: [
        createMemoryMessage('PLAYER', input.playerMessage, [], now, character.id),
        createMemoryMessage('GM', input.openingNarration, [], now),
      ],
      events,
      rules: structuredClone(input.rules),
      storageMode: this.storageMode,
      campaignItems: [],
      currencyName: 'Moedas',
      wallets: Object.fromEntries(selectedCharacters.map((item) => [item.id, {
        combatantId: item.id,
        balance: 0,
        currencyName: 'Moedas',
        movements: [],
      }])),
    };
    const result = { state, rules: structuredClone(input.rules) };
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
    if (input.requestId) {
      const existing = await this.getActionRequest(input.sessionId, '', input.requestId);
      if (existing) return { state: existing, rules: this.adventures.get(input.sessionId)?.rules ?? defaultRules };
    }
    const result = this.adventures.get(input.sessionId);
    if (
      !result ||
      result.state.session.status !== 'ACTIVE' ||
      !this.hasActiveParticipant(result.state.campaign.id, input.ownerId)
    ) {
      throw new Error('A aventura não está disponível para continuar.');
    }
    await this.assertCanControlCampaignCharacter(
      input.sessionId,
      input.ownerId,
      input.activeCombatantId,
    );

    const next = structuredClone(result);
    for (const update of input.combatantUpdates) {
      const combatant = next.state.combatants.find((item) => item.id === update.id);
      if (!combatant) {
        throw new Error('O combatente a ser atualizado não pertence a esta aventura.');
      }
      combatant.currentHp = update.currentHp;
      this.combatants.set(combatant.id, structuredClone(combatant));
    }
    const updatedCharacter = next.state.combatants.find(
      (combatant) => combatant.id === input.activeCombatantId,
    );
    if (updatedCharacter) {
      next.state.character = structuredClone(updatedCharacter);
    }
    if (input.newCombatant) {
      next.state.combatants.push(structuredClone(input.newCombatant.sheet));
      next.state.combatantInventories[input.newCombatant.sheet.id] = [];
      this.combatants.set(input.newCombatant.sheet.id, structuredClone(input.newCombatant.sheet));
      this.combatantOwners.set(input.newCombatant.sheet.id, input.ownerId);
      this.combatantRules.set(input.newCombatant.sheet.id, next.rules.id);
      next.state.events.push(
        createMemoryEvent({
          type: input.newCombatant.sheet.kind,
          title: input.newCombatant.sheet.name,
          description: input.newCombatant.description,
          data: {
            combatantId: input.newCombatant.sheet.id,
            personality: input.newCombatant.personality,
            objective: input.newCombatant.objective,
          },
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
      this.combats.set(input.sessionId, structuredClone(updatedCombat));
      next.state.combat = structuredClone(updatedCombat);
    }

    const now = new Date().toISOString();
    next.state.inventory = structuredClone(input.inventory);
    next.state.combatantInventories[input.activeCombatantId] = structuredClone(input.inventory);
    next.state.messages.push(
      createMemoryMessage('PLAYER', input.playerAction, [], now, input.activeCombatantId),
      createMemoryMessage('GM', input.narration, input.mechanics, now),
    );
    next.state.events.push(...input.events.map((event) => createMemoryEvent(event, now)));
    next.state.session.summary = input.summary;
    next.state.session.currentScene = input.narration;
    next.state.session.updatedAt = now;
    this.adventures.set(input.sessionId, structuredClone(next));
    if (input.requestId) {
      this.actionRequests.set(`${input.sessionId}:${input.requestId}`, structuredClone(next.state));
    }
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
    this.adventures.set(sessionId, structuredClone(result));
  }

  async getActionRequest(adventureId: string, campaignId: string, requestId: string): Promise<AdventureState | undefined> {
    void campaignId;
    const state = this.actionRequests.get(`${adventureId}:${requestId}`);
    return state ? structuredClone(state) : undefined;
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
    item: Omit<CampaignItem, 'id'> & { id?: string },
  ): Promise<CampaignItem> {
    this.requireMemoryLeader(campaignId, userId);
    const items = this.campaignItems.get(campaignId) ?? [];
    const saved: CampaignItem = {
      id: item.id ?? randomUUID(),
      name: item.name,
      description: item.description,
      category: item.category,
      weight: item.weight,
      availableQuantity: item.availableQuantity,
      properties: item.properties,
      isActive: item.isActive,
    };
    this.campaignItems.set(
      campaignId,
      item.id
        ? items.map((entry) => entry.id === item.id ? saved : entry)
        : [...items, saved],
    );
    for (const adventure of this.adventures.values()) {
      if (adventure.state.campaign.id === campaignId) {
        adventure.state.campaignItems = structuredClone(this.campaignItems.get(campaignId) ?? []);
        this.adventures.set(adventure.state.session.id, structuredClone(adventure));
      }
    }
    return structuredClone(saved);
  }

  async removeCampaignItem(campaignId: string, userId: string, itemId: string): Promise<void> {
    this.requireMemoryLeader(campaignId, userId);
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
    void reason;
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) {
      throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    }
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new CampaignAccessError('A quantidade deve ser um inteiro não negativo.', 400);
    }
    const item = (this.campaignItems.get(campaignId) ?? []).find((entry) => entry.id === itemId);
    if (!item) throw new CampaignAccessError('O item não está disponível nesta campanha.', 404);
    const inventory = adventure.state.combatantInventories[combatantId] ?? [];
    const existing = inventory.find((entry) => entry.catalogItemId === itemId);
    if (quantity === 0) {
      adventure.state.combatantInventories[combatantId] =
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
        state,
        catalogItemId: itemId,
      });
    }
    this.adventures.set(sessionId, structuredClone(adventure));
    return structuredClone(adventure.state);
  }

  async updateCharacterWallet(
    campaignId: string,
    sessionId: string,
    userId: string,
    combatantId: string,
    amount: number,
    kind: 'RECEIVE' | 'SPEND',
    reason: string,
  ): Promise<AdventureState> {
    const adventure = this.adventures.get(sessionId);
    if (!adventure || adventure.state.campaign.id !== campaignId) {
      throw new CampaignAccessError('A aventura não foi encontrada.', 404);
    }
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new CampaignAccessError('O valor deve ser um inteiro positivo.', 400);
    }
    const wallet = adventure.state.wallets[combatantId] ?? {
      combatantId,
      balance: 0,
      currencyName: adventure.state.currencyName,
      movements: [],
    };
    if (kind === 'SPEND' && wallet.balance < amount) {
      throw new CampaignAccessError('Saldo insuficiente.', 409);
    }
    wallet.balance += kind === 'RECEIVE' ? amount : -amount;
    wallet.movements.push({
      id: randomUUID(),
      amount,
      kind,
      reason,
      actorUserId: userId,
      createdAt: new Date().toISOString(),
    });
    adventure.state.wallets[combatantId] = wallet;
    this.adventures.set(sessionId, structuredClone(adventure));
    return structuredClone(adventure.state);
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

  private hasActiveParticipant(campaignId: string, userId: string): boolean {
    return this.campaignParticipants.get(campaignId)?.get(userId)?.status === 'ACTIVE';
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
      if (!existing || (combat.status === 'ACTIVE' && existing.status !== 'ACTIVE')) {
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
    return items.map((item: {
      id: string;
      name: string;
      description: string;
      category: string;
      weight: number | null;
      availableQuantity: number | null;
      properties: Prisma.JsonValue | null;
      isActive: boolean;
    }) => ({ id: item.id, name: item.name, description: item.description, category: item.category, weight: item.weight ?? undefined, availableQuantity: item.availableQuantity ?? undefined, properties: readJsonRecord(item.properties) as Record<string, unknown>, isActive: item.isActive }));
  }

  async upsertCampaignItem(campaignId: string, userId: string, item: Omit<CampaignItem, 'id'> & { id?: string }): Promise<CampaignItem> {
    const participant = await this.prisma.campaignParticipant.findUnique({ where: { campaignId_userId: { campaignId, userId } } });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') throw new CampaignAccessError('Somente o l?der pode gerenciar itens da campanha.', 403);
    if (item.id) {
      const owned = await this.prisma.campaignItem.findFirst({ where: { id: item.id, campaignId } });
      if (!owned) throw new CampaignAccessError('O item n?o pertence a esta campanha.', 404);
    }
    const saved = item.id
      ? await this.prisma.campaignItem.update({ where: { id: item.id }, data: { name: item.name, description: item.description, category: item.category, weight: item.weight, availableQuantity: item.availableQuantity, properties: item.properties ? jsonInput(item.properties) : undefined, isActive: item.isActive } })
      : await this.prisma.campaignItem.create({ data: { campaignId, name: item.name, description: item.description, category: item.category, weight: item.weight, availableQuantity: item.availableQuantity, properties: item.properties ? jsonInput(item.properties) : undefined, isActive: item.isActive } });
    return { id: saved.id, name: saved.name, description: saved.description, category: saved.category, weight: saved.weight ?? undefined, availableQuantity: saved.availableQuantity ?? undefined, properties: readJsonRecord(saved.properties) as Record<string, unknown>, isActive: saved.isActive };
  }

  async removeCampaignItem(campaignId: string, userId: string, itemId: string): Promise<void> {
    const participant = await this.prisma.campaignParticipant.findUnique({ where: { campaignId_userId: { campaignId, userId } } });
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') throw new CampaignAccessError('Somente o l?der pode remover itens da campanha.', 403);
    await this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const inUse = await transaction.adventureInventoryItem.findFirst({ where: { catalogItemId: itemId, combatant: { campaignId } } });
      if (inUse) throw new CampaignAccessError('O item n?o pode ser removido enquanto estiver em uma mochila.', 409);
      await transaction.campaignItem.deleteMany({ where: { id: itemId, campaignId } });
    });
  }

  async updateCharacterInventory(campaignId: string, sessionId: string, userId: string, combatantId: string, itemId: string, quantity: number, state: string, reason: string): Promise<AdventureState> {
    if (!Number.isInteger(quantity) || quantity < 0) throw new CampaignAccessError('A quantidade deve ser um inteiro n?o negativo.', 400);
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const item = await transaction.campaignItem.findFirst({ where: { id: itemId, campaignId, isActive: true } });
      if (!item) throw new CampaignAccessError('O item n?o est? dispon?vel nesta campanha.', 404);
      const existing = await transaction.adventureInventoryItem.findFirst({ where: { combatantId, catalogItemId: itemId } });
      if (quantity === 0) await transaction.adventureInventoryItem.deleteMany({ where: { combatantId, catalogItemId: itemId } });
      else if (existing) await transaction.adventureInventoryItem.update({ where: { id: existing.id }, data: { quantity, state, name: item.name } });
      else await transaction.adventureInventoryItem.create({ data: { combatantId, catalogItemId: itemId, name: item.name, quantity, state } });
      await transaction.itemMovement.create({ data: { campaignId, itemId, combatantId, quantity, operation: quantity === 0 ? 'REMOVE' : 'SET', reason, actorUserId: userId } });
      const record = await this.loadAdventure(sessionId, userId, transaction);
      if (!record) throw new CampaignAccessError('A aventura n?o foi encontrada.', 404);
      return mapAdventureRecord(record, this.storageMode).state;
    });
  }

  async updateCharacterWallet(campaignId: string, sessionId: string, userId: string, combatantId: string, amount: number, kind: 'RECEIVE' | 'SPEND', reason: string): Promise<AdventureState> {
    if (!Number.isInteger(amount) || amount <= 0) throw new CampaignAccessError('O valor deve ser um inteiro positivo.', 400);
    await this.assertCanControlCampaignCharacter(sessionId, userId, combatantId);
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const wallet = await transaction.characterWallet.findUnique({ where: { combatantId } });
      if (!wallet) throw new CampaignAccessError('A carteira da ficha n?o foi encontrada.', 404);
      if (kind === 'SPEND' && wallet.balance < amount) throw new CampaignAccessError('Saldo insuficiente.', 409);
      await transaction.characterWallet.update({ where: { id: wallet.id }, data: { balance: kind === 'RECEIVE' ? wallet.balance + amount : wallet.balance - amount } });
      await transaction.moneyMovement.create({ data: { campaignId, walletId: wallet.id, combatantId, amount, kind, reason, actorUserId: userId } });
      const record = await this.loadAdventure(sessionId, userId, transaction);
      if (!record) throw new CampaignAccessError('A aventura n?o foi encontrada.', 404);
      return mapAdventureRecord(record, this.storageMode).state;
    });
  }

  async getActionRequest(
    adventureId: string,
    campaignId: string,
    requestId: string,
  ): Promise<AdventureState | undefined> {
    const record = await this.prisma.adventureActionRequest.findUnique({
      where: {
        campaignId_requestId: { campaignId, requestId },
      },
      select: { result: true, adventureId: true },
    });
    if (!record || record.adventureId !== adventureId) return undefined;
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

  async listAdventures(ownerId: string): Promise<AdventureListItem[]> {
    const records: AdventureListRecord[] = await this.prisma.adventureSession.findMany({
      where: {
        status: 'ACTIVE',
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

  async createAdventure(input: CreateAdventureInput): Promise<AdventureRepositoryResult> {
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
      const character = await transaction.combatant.findUnique({
        where: { id: input.characterId },
        select: { id: true, kind: true, campaignId: true, ruleSetId: true, ownerId: true },
      });

      if (
        !character ||
        character.kind !== 'PLAYER' ||
        character.ownerId !== input.ownerId ||
        character.campaignId !== null ||
        character.ruleSetId !== input.rules.id
      ) {
        throw new Error('O personagem selecionado não está disponível para uma nova aventura.');
      }

      const campaign = await transaction.campaign.create({
        data: {
          id: input.campaignId,
          name: input.campaignName,
          ruleSetId: input.rules.id,
          ownerId: input.ownerId,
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
      const linkedCharacter = await transaction.combatant.updateMany({
        where: {
          id: character.id,
          kind: 'PLAYER',
          campaignId: null,
          ruleSetId: input.rules.id,
          ownerId: input.ownerId,
        },
        data: { campaignId: campaign.id },
      });
      if (linkedCharacter.count !== 1) {
        throw new Error('O personagem selecionado já foi associado a outra aventura.');
      }
      await transaction.characterWallet.create({
        data: {
          campaignId: campaign.id,
          combatantId: character.id,
          balance: 0,
        },
      });
      await transaction.characterWallet.create({
        data: {
          campaignId: campaign.id,
          combatantId: character.id,
          balance: 0,
        },
      });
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
        await transaction.gameAction.create({
          data: {
            campaignId: campaign.id,
            combatantId: input.combatant.sheet.id,
            kind: 'NPC_CREATED',
            rulesetVersion: input.rules.version,
            payload: jsonInput({
              description: input.combatant.description,
              personality: input.combatant.personality,
              objective: input.combatant.objective,
            }),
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
          campaign: {
            select: {
              characterAssignmentsLockedAt: true,
              ruleSet: { select: { version: true } },
            },
          },
        },
      });

      if (!session || session.status !== 'ACTIVE') {
        throw new Error('A aventura não está disponível para continuar.');
      }
      if (input.requestId) {
        const existingRequest = await transaction.adventureActionRequest.findUnique({
          where: {
            campaignId_requestId: {
              campaignId: session.campaignId,
              requestId: input.requestId,
            },
          },
          select: { result: true },
        });
        if (existingRequest) {
          return {
            state: readJsonRecord(existingRequest.result) as unknown as AdventureState,
            rules: input.rules,
          };
        }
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
        await createAdventureCombatant(
          transaction,
          input.newCombatant,
          input.rules.id,
          session.campaignId,
          input.ownerId,
        );
        await transaction.gameAction.create({
          data: {
            campaignId: session.campaignId,
            combatantId: input.newCombatant.sheet.id,
            kind: 'NPC_CREATED',
            rulesetVersion: session.campaign.ruleSet.version,
            payload: jsonInput({
              description: input.newCombatant.description,
              personality: input.newCombatant.personality,
              objective: input.newCombatant.objective,
            }),
          },
        });
      }

      await transaction.adventureInventoryItem.deleteMany({
        where: { combatantId: player.id },
      });
      if (input.inventory.length > 0) {
        await transaction.adventureInventoryItem.createMany({
          data: input.inventory.map((item) => ({
            id: item.id,
            combatantId: player.id,
            name: item.name,
            quantity: item.quantity,
          })),
        });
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
    return this.prisma.$transaction(async (transaction: Prisma.TransactionClient) => {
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
        return { status: invite.status };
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
        return { status: latest?.status ?? 'NOT_FOUND' };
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
    const membership = await this.prisma.campaignParticipant.findFirst({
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

    const character = await this.prisma.combatant.findFirst({
      where: { id: combatantId, campaignId: membership.campaignId, kind: 'PLAYER' },
      select: { id: true },
    });
    if (!character) {
      throw new CampaignAccessError('A ficha não pertence a esta campanha.', 404);
    }
    if (membership.role === 'LEADER') {
      return;
    }

    const campaign = await this.prisma.campaign.findUnique({
      where: { id: membership.campaignId },
      select: { characterAssignmentsLockedAt: true },
    });
    const assignment = await this.prisma.campaignCharacterAssignment.findFirst({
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
    data: {
      combatantId: combatant.sheet.id,
      personality: combatant.personality,
      objective: combatant.objective,
    },
  };
}

async function createAdventureCombatant(
  transaction: Prisma.TransactionClient,
  input: AdventureCombatantInput,
  ruleSetId: string,
  campaignId: string,
  ownerId: string,
): Promise<void> {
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

  return {
    rules,
    state: {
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
      inventory: characterRecord.inventory.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        state: item.state,
        catalogItemId: item.catalogItemId ?? undefined,
      })),
      combatantInventories: Object.fromEntries(
        record.campaign.combatants.map((combatant) => [
          combatant.id,
          combatant.inventory.map((item) => ({
            id: item.id,
            name: item.name,
            quantity: item.quantity,
            state: item.state,
            catalogItemId: item.catalogItemId ?? undefined,
          })),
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
      campaignItems: record.campaign.items.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        category: item.category,
        weight: item.weight,
        availableQuantity: item.availableQuantity,
        properties: item.properties,
        isActive: item.isActive,
      })),
      currencyName: record.campaign.currencyName,
      wallets: Object.fromEntries(record.campaign.wallets.map((wallet) => [
        wallet.combatantId,
        {
          combatantId: wallet.combatantId,
          balance: wallet.balance,
          currencyName: record.campaign.currencyName,
          movements: wallet.movements,
        },
      ])),
    },
  };
}

function jsonInput(value: unknown): Prisma.InputJsonValue {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error('O dado de jogo não pode ser serializado para persistência.');
  }
  return JSON.parse(serialized) as Prisma.InputJsonValue;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

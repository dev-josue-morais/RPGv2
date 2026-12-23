import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  calculateDerivedStats,
  type CombatantSheet,
} from '../../shared/game/characters.js';
import type {
  AdventureEvent,
  AdventureListItem,
  AdventureMechanicDisplay,
  AdventureState,
  InventoryItem,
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
  inventory: Array<{ id: string; name: string; quantity: number }>;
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
    ruleSet: RuleSetRecord;
    combatants: AdventureCombatantRecord[];
  };
  messages: Array<{
    id: string;
    role: 'PLAYER' | 'GM';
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
  consumeAiQuota(ownerId: string, dailyLimit: number): Promise<boolean>;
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
        this.adventureOwners.get(state.session.id) === ownerId)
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
    return result && this.adventureOwners.get(sessionId) === ownerId
      ? structuredClone(result)
      : undefined;
  }

  async createAdventure(input: CreateAdventureInput): Promise<AdventureRepositoryResult> {
    const character = this.combatants.get(input.characterId);
    if (
      !character ||
      character.kind !== 'PLAYER' ||
      this.combatantOwners.get(character.id) !== input.ownerId ||
      this.characterCampaigns.has(character.id) ||
      this.combatantRules.get(character.id) !== input.rules.id
    ) {
      throw new Error('O personagem selecionado não está disponível para uma nova aventura.');
    }

    const now = new Date().toISOString();
    const events = input.events.map((event) => createMemoryEvent(event, now));
    const combatants = [structuredClone(character)];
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
      messages: [
        createMemoryMessage('PLAYER', input.playerMessage, [], now),
        createMemoryMessage('GM', input.openingNarration, [], now),
      ],
      events,
      rules: structuredClone(input.rules),
      storageMode: this.storageMode,
    };
    const result = { state, rules: structuredClone(input.rules) };
    this.characterCampaigns.add(character.id);
    this.adventures.set(input.sessionId, structuredClone(result));
    this.adventureOwners.set(input.sessionId, input.ownerId);
    return structuredClone(result);
  }

  async appendAdventureTurn(
    input: AppendAdventureTurnInput,
  ): Promise<AdventureRepositoryResult> {
    const result = this.adventures.get(input.sessionId);
    if (
      !result ||
      result.state.session.status !== 'ACTIVE' ||
      this.adventureOwners.get(input.sessionId) !== input.ownerId
    ) {
      throw new Error('A aventura não está disponível para continuar.');
    }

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
      (combatant) => combatant.kind === 'PLAYER',
    );
    if (updatedCharacter) {
      next.state.character = structuredClone(updatedCharacter);
    }
    if (input.newCombatant) {
      next.state.combatants.push(structuredClone(input.newCombatant.sheet));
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

    const now = new Date().toISOString();
    next.state.inventory = structuredClone(input.inventory);
    next.state.messages.push(
      createMemoryMessage('PLAYER', input.playerAction, [], now),
      createMemoryMessage('GM', input.narration, input.mechanics, now),
    );
    next.state.events.push(...input.events.map((event) => createMemoryEvent(event, now)));
    next.state.session.summary = input.summary;
    next.state.session.currentScene = input.narration;
    next.state.session.updatedAt = now;
    this.adventures.set(input.sessionId, structuredClone(next));
    return structuredClone(next);
  }

  async endAdventure(sessionId: string, ownerId: string): Promise<void> {
    const result = this.adventures.get(sessionId);
    if (!result || this.adventureOwners.get(sessionId) !== ownerId) {
      throw new Error('A aventura solicitada não foi encontrada.');
    }
    result.state.session.status = 'ENDED';
    result.state.session.updatedAt = new Date().toISOString();
    this.adventures.set(sessionId, structuredClone(result));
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
}

export class PrismaGameRepository implements GameRepository {
  readonly storageMode = 'supabase' as const;
  private readonly prisma: PrismaClient;

  constructor(connectionString: string) {
    this.prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString }),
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
      where: { status: 'ACTIVE', campaign: { ownerId } },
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
          { sessionId: input.sessionId, role: 'PLAYER', content: input.playerMessage },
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
          campaign: { select: { ownerId: true, ruleSet: { select: { version: true } } } },
        },
      });

      if (!session || session.status !== 'ACTIVE' || session.campaign.ownerId !== input.ownerId) {
        throw new Error('A aventura não está disponível para continuar.');
      }

      const player = await transaction.combatant.findFirst({
        where: { campaignId: session.campaignId, kind: 'PLAYER' },
        select: { id: true },
      });
      if (!player) {
        throw new Error('A aventura não possui um personagem jogador associado.');
      }

      for (const update of input.combatantUpdates) {
        const result = await transaction.combatant.updateMany({
          where: { id: update.id, campaignId: session.campaignId },
          data: { currentHp: update.currentHp },
        });
        if (result.count !== 1) {
          throw new Error('O combatente a ser atualizado não pertence a esta aventura.');
        }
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
          { sessionId: input.sessionId, role: 'PLAYER', content: input.playerAction },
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
      return mapAdventureRecord(record, this.storageMode);
    });
  }

  async endAdventure(sessionId: string, ownerId: string): Promise<void> {
    const result = await this.prisma.adventureSession.updateMany({
      where: { id: sessionId, status: 'ACTIVE', campaign: { ownerId } },
      data: { status: 'ENDED' },
    });
    if (result.count !== 1) {
      throw new Error('A aventura não está ativa ou não foi encontrada.');
    }
  }

  private loadAdventure(
    sessionId: string,
    ownerId: string,
    client: PrismaClient | Prisma.TransactionClient = this.prisma,
  ): Promise<AdventureRecord | null> {
    return client.adventureSession.findFirst({
      where: { id: sessionId, campaign: { ownerId } },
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
) {
  return {
    id: randomUUID(),
    role,
    content,
    createdAt,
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
      })),
      messages: record.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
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

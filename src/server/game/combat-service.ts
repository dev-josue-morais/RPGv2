import { randomUUID } from 'node:crypto';
import type {
  CombatState,
  CombatantTurnState,
  CombatHistoryEntry,
} from '../../shared/game/adventure.js';
import {
  CampaignAccessError,
  type GameRepository,
} from './repository.js';
import { resolveInitiative } from './engine.js';

export class CombatService {
  private readonly mutationLocks = new Map<string, Promise<void>>();

  constructor(private readonly repository: GameRepository) {}

  reserveTurn(
    sessionId: string,
    ownerId: string,
    combatantId: string,
    requestId: string,
  ): Promise<CombatState> {
    return this.repository.reserveCombatTurn(sessionId, ownerId, combatantId, requestId);
  }

  releaseTurn(sessionId: string, ownerId: string, requestId: string): Promise<void> {
    return this.repository.releaseCombatTurn(sessionId, ownerId, requestId);
  }

  async getCombat(sessionId: string, ownerId: string): Promise<CombatState | undefined> {
    return this.repository.getCombat(sessionId, ownerId);
  }

  async startCombat(
    sessionId: string,
    ownerId: string,
    manualInitiatives: Record<string, number> = {},
  ): Promise<CombatState> {
    return this.withMutationLock(sessionId, async () => {
      const adventure = await this.repository.getAdventure(sessionId, ownerId);
      if (!adventure) throw new CampaignAccessError('A aventura não foi encontrada.', 404);
      const leader = await this.repository.getCampaignParticipant(adventure.state.campaign.id, ownerId);
      if (!leader || leader.status !== 'ACTIVE' || leader.role !== 'LEADER') {
        throw new CampaignAccessError('Somente o líder pode iniciar o combate.', 403);
      }
      if (adventure.state.session.status !== 'ACTIVE') {
        throw new CampaignAccessError('Esta aventura já foi encerrada.', 409);
      }
      const existing = await this.repository.getCombat(sessionId, ownerId);
      if (existing?.status === 'ACTIVE') {
        throw new CampaignAccessError('O combate já está ativo.', 409);
      }

      const combatants: CombatantTurnState[] = adventure.state.combatants.map((combatant) => {
        const manual = manualInitiatives[combatant.id];
        const initiative = typeof manual === 'number' && Number.isInteger(manual)
          ? manual
          : resolveInitiative(adventure.rules, combatant).total;
        return {
          id: combatant.id,
          kind: combatant.kind,
          name: combatant.name,
          controllerUserId: undefined,
          initiative,
          position: 0,
          status: combatant.currentHp <= 0 ? 'DEAD' : 'ACTIVE',
          participated: false,
          currentHp: combatant.currentHp,
          maxHp: combatant.maxHp,
          defense: combatant.defense,
        };
      });

      const roster = await this.repository.getCampaignRoster(adventure.state.campaign.id, ownerId);
      if (roster) {
        const controllers = new Map(
          roster.characters
            .filter((entry) => entry.controller)
            .map((entry) => [entry.character.id, entry.controller!.userId]),
        );
        for (const combatant of combatants) {
          combatant.controllerUserId = controllers.get(combatant.id);
        }
      }

      combatants.sort((a, b) =>
        b.initiative - a.initiative ||
        a.name.localeCompare(b.name, 'pt-BR') ||
        a.id.localeCompare(b.id),
      );
      combatants.forEach((combatant, index) => { combatant.position = index + 1; });

      const initiativeOrder = combatants.map((combatant) => combatant.id);
      const activeCombatantId = combatants.find((combatant) => combatant.status === 'ACTIVE')?.id;
      const now = new Date().toISOString();
      const combat: CombatState = {
        id: randomUUID(),
        campaignId: adventure.state.campaign.id,
        adventureId: sessionId,
        status: 'ACTIVE',
        round: 1,
        activeCombatantId,
        initiativeOrder,
        combatants,
        history: [],
        updatedAt: now,
        version: 1,
      };
      return this.repository.saveCombat(combat, ownerId);
    });
  }

  async assertCanAct(
    sessionId: string,
    ownerId: string,
    combatantId: string,
  ): Promise<CombatState> {
    const combat = await this.repository.getCombat(sessionId, ownerId);
    if (!combat || combat.status !== 'ACTIVE') {
      throw new CampaignAccessError('Não existe um combate ativo.', 409);
    }
    if (combat.activeCombatantId !== combatantId) {
      throw new CampaignAccessError('Esta ficha não está agindo neste turno.', 409);
    }
    const participant = await this.repository.getCampaignParticipant(combat.campaignId, ownerId);
    if (!participant || participant.status !== 'ACTIVE') {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    const combatant = combat.combatants.find((item) => item.id === combatantId);
    if (!combatant) throw new CampaignAccessError('O combatente não está no combate.', 404);
    if (combatant.status !== 'ACTIVE') {
      throw new CampaignAccessError('Este combatente não pode agir.', 409);
    }
    if (combatant.kind === 'PLAYER') {
      if (participant.role !== 'LEADER' && combatant.controllerUserId !== ownerId) {
        throw new CampaignAccessError('Você não controla esta ficha.', 403);
      }
    } else if (participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode agir com NPCs e monstros.', 403);
    }
    return combat;
  }

  async recordAction(
    sessionId: string,
    ownerId: string,
    combatantId: string,
    action: string,
    hpUpdates: Record<string, number> = {},
    requestId?: string,
  ): Promise<CombatState> {
    return this.withMutationLock(sessionId, async () => {
      const combat = await this.assertCanAct(sessionId, ownerId, combatantId);
      if (requestId && combat.history.some((entry) => entry.id === requestId)) {
        return combat;
      }
      const combatant = combat.combatants.find((item) => item.id === combatantId)!;
      const entry: CombatHistoryEntry = {
        id: requestId ?? randomUUID(),
        round: combat.round,
        combatantId,
        combatantName: combatant.name,
        actorUserId: ownerId,
        action: action.trim(),
        createdAt: new Date().toISOString(),
      };
      const next: CombatState = {
        ...combat,
        combatants: combat.combatants.map((item) => {
          const hp = hpUpdates[item.id];
          if (typeof hp !== 'number') return { ...item };
          if (!Number.isInteger(hp)) {
            throw new RangeError('O HP informado deve ser um número inteiro.');
          }
          const normalizedHp = Math.max(0, Math.min(item.maxHp, hp));
          return {
            ...item,
            currentHp: normalizedHp,
            status: normalizedHp <= 0 ? 'DEAD' : 'ACTIVE',
          };
        }),
        history: [...combat.history, entry],
        updatedAt: entry.createdAt,
        version: combat.version + 1,
      };
      return this.repository.saveCombat(next, ownerId, combat.version);
    });
  }

  async advanceTurn(sessionId: string, ownerId: string): Promise<CombatState> {
    return this.withMutationLock(sessionId, async () => {
      const combat = await this.repository.getCombat(sessionId, ownerId);
      if (!combat || combat.status !== 'ACTIVE') {
        throw new CampaignAccessError('Não existe um combate ativo.', 409);
      }
      const participant = await this.repository.getCampaignParticipant(combat.campaignId, ownerId);
      if (!participant || participant.status !== 'ACTIVE') {
        throw new CampaignAccessError('Você não participa desta campanha.', 404);
      }
      const active = combat.combatants.find((item) => item.id === combat.activeCombatantId);
      if (participant.role !== 'LEADER' && active?.controllerUserId !== ownerId) {
        throw new CampaignAccessError('Somente o combatente atual ou o líder pode avançar o turno.', 403);
      }

      const next = structuredClone(combat);
      if (active) active.participated = true;
      const activeIndex = next.initiativeOrder.indexOf(next.activeCombatantId ?? '');
      let foundIndex = -1;
      for (let offset = 1; offset <= next.initiativeOrder.length; offset++) {
        const index = (activeIndex + offset) % next.initiativeOrder.length;
        const candidate = next.combatants.find((item) => item.id === next.initiativeOrder[index]);
        if (candidate?.status === 'ACTIVE') {
          foundIndex = index;
          break;
        }
      }

      if (foundIndex <= activeIndex) {
        next.round += 1;
        for (const combatant of next.combatants) combatant.participated = false;
      }
      if (foundIndex < 0) {
        throw new CampaignAccessError('Não há combatentes ativos para continuar o combate.', 409);
      }
      next.activeCombatantId = next.initiativeOrder[foundIndex];
      next.updatedAt = new Date().toISOString();
      next.version += 1;
      return this.repository.saveCombat(next, ownerId, combat.version);
    });
  }

  async endCombat(sessionId: string, ownerId: string): Promise<CombatState> {
    return this.withMutationLock(sessionId, async () => {
      const combat = await this.repository.getCombat(sessionId, ownerId);
      if (!combat) throw new CampaignAccessError('Não existe combate nesta aventura.', 404);
      const participant = await this.repository.getCampaignParticipant(combat.campaignId, ownerId);
      if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
        throw new CampaignAccessError('Somente o líder pode encerrar o combate.', 403);
      }
      const now = new Date().toISOString();
      const next: CombatState = {
        ...combat,
        status: 'ENDED',
        activeCombatantId: undefined,
        updatedAt: now,
        endedAt: now,
        version: combat.version + 1,
      };
      await this.repository.saveCombat(next, ownerId, combat.version);
      return next;
    });
  }

  private async withMutationLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.mutationLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    this.mutationLocks.set(key, previous.then(() => current));
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.mutationLocks.get(key) === current) this.mutationLocks.delete(key);
    }
  }
}

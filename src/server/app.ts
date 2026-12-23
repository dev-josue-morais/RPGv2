import express from 'express';
import type { HealthResponse } from '../shared/health.js';
import type { CharacterDraft } from '../shared/game/characters.js';
import type { CombatState, CombatHistoryEntry } from '../shared/game/adventure.js';
import { healthRoute } from '../shared/health.js';
import { randomUUID } from 'node:crypto';
import {
  AuthServiceUnavailableError,
  createSupabaseAuthVerifier,
  type AuthVerifier,
} from './auth.js';
import { createPlayerCharacter } from './game/engine.js';
import {
  AdventureRequestError,
  AdventureService,
  InvalidAiResponseError,
} from './game/adventure-service.js';
import {
  AiProviderError,
  createAiProviderFromEnvironment,
  type AiProvider,
} from './game/ai-provider.js';
import {
  createGameRepository,
  CampaignAccessError,
  MissingDefaultRulesError,
  type GameRepository,
} from './game/repository.js';
import { CampaignService } from './game/campaign-service.js';
import { validateCharacterDraft } from '../shared/game/characters.js';
import { Prisma } from '../generated/prisma/client.js';
import { CampaignRealtime } from './game/realtime.js';
import { CombatService } from './game/combat-service.js';

export function createApp(
  options: {
    repository?: GameRepository;
    requireDatabase?: boolean;
    aiProvider?: AiProvider;
    authVerifier?: AuthVerifier;
  } = {},
) {
  const app = express();
  const repository =
    options.repository ??
    createGameRepository({ requireDatabase: options.requireDatabase });
  const adventures = new AdventureService(
    repository,
    options.aiProvider ?? createAiProviderFromEnvironment(),
  );
  const campaigns = new CampaignService(repository);
  const verifyAuth = options.authVerifier ?? createSupabaseAuthVerifier();
  const aiRequestTimes = new Map<string, number[]>();
  const realtime = new CampaignRealtime();
  const combats = new CombatService(repository);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  app.get(healthRoute, (_request, response) => {
    const body: HealthResponse = {
      status: 'ok',
      service: 'mestre-de-bolso-api',
    };

    response.status(200).json(body);
  });

  app.use('/api', async (request, response, next) => {
    if (request.path === '/rules/default') {
      next();
      return;
    }

    try {
      const authorization = request.header('authorization');
      const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
      const user = await verifyAuth(accessToken);
      if (!user) {
        response.status(401).json({ error: 'Entre na sua conta para continuar.' });
        return;
      }
      response.locals.authUserId = user.id;
      next();
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/rules/default', async (_request, response) => {
    const rules = await repository.getDefaultRules();
    response.json({ rules, storageMode: repository.storageMode });
  });

  app.post('/api/characters', async (request, response) => {
    const draft = readCharacterDraft(request.body);
    if (!draft) {
      response.status(400).json({ error: 'Os dados da ficha estão incompletos ou inválidos.' });
      return;
    }

    const rules = await repository.getDefaultRules();
    const issues = validateCharacterDraft(rules, draft);
    if (issues.length > 0) {
      response.status(400).json({ error: 'Revise os dados da ficha.', issues });
      return;
    }

    const result = createPlayerCharacter(rules, draft, randomUUID());
    if (!result.character) {
      response.status(400).json({ error: 'A ficha não passou pela validação.', issues: result.issues });
      return;
    }

    const character = await repository.createCombatant(
      result.character,
      rules,
      authenticatedUserId(response),
    );
    response.status(201).json({ character, storageMode: repository.storageMode });
  });

  app.get('/api/characters', async (_request, response) => {
    const ownerId = authenticatedUserId(response);
    response.json({
      characters: await adventures.listAvailableCharacters(ownerId),
      storageMode: repository.storageMode,
    });
  });

  app.get('/api/adventures', async (_request, response) => {
    const ownerId = authenticatedUserId(response);
    response.json({
      adventures: await adventures.listAdventures(ownerId),
      storageMode: repository.storageMode,
    });
  });

  app.get('/api/campaigns/:campaignId/participants', async (request, response) => {
    response.json({
      participants: await campaigns.listParticipants(
        request.params.campaignId,
        authenticatedUserId(response),
      ),
    });
  });

  app.get('/api/campaigns/:campaignId/events', async (request, response) => {
    const campaignId = request.params.campaignId;
    const userId = authenticatedUserId(response);
    const participant = await repository.getCampaignParticipant(campaignId, userId);
    if (!participant || participant.status !== 'ACTIVE') {
      response.status(404).json({ error: 'Você não participa desta campanha.' });
      return;
    }

    const unsubscribe = realtime.subscribe(campaignId, userId, response);
    const heartbeat = setInterval(() => {
      if (!response.writableEnded) response.write(': heartbeat\n\n');
    }, 20_000);
    request.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.post('/api/campaigns/:campaignId/invites', async (request, response) => {
    const result = await campaigns.createInvite(
      request.params.campaignId,
      authenticatedUserId(response),
    );
    response.status(201).json(result);
  });

  app.get('/api/campaigns/:campaignId/invites', async (request, response) => {
    response.json({
      invites: await campaigns.listInvites(
        request.params.campaignId,
        authenticatedUserId(response),
      ),
    });
  });

  app.delete('/api/campaigns/:campaignId/invites/:inviteId', async (request, response) => {
    response.json({
      invite: await campaigns.cancelInvite(
        request.params.campaignId,
        request.params.inviteId,
        authenticatedUserId(response),
      ),
    });
  });

  app.delete('/api/campaigns/:campaignId/participants/:participantId', async (request, response) => {
    const participant = await campaigns.removeParticipant(
      request.params.campaignId,
      request.params.participantId,
      authenticatedUserId(response),
    );
    realtime.disconnectUser(request.params.campaignId, participant.userId);
    realtime.publish(
      request.params.campaignId,
      'CAMPAIGN_PARTICIPANT_REMOVED',
      { participant },
    );
    response.json({ participant });
  });

  app.get('/api/campaigns/:campaignId/roster', async (request, response) => {
    response.json({
      roster: await campaigns.getRoster(
        request.params.campaignId,
        authenticatedUserId(response),
      ),
    });
  });

  app.post('/api/campaigns/:campaignId/characters', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.characterId !== 'string') {
      response.status(400).json({ error: 'Selecione uma ficha disponível.' });
      return;
    }
    const character = await campaigns.attachCharacter(
      request.params.campaignId,
      request.body.characterId,
      authenticatedUserId(response),
    );
    realtime.publish(
      request.params.campaignId,
      'CAMPAIGN_ROSTER_UPDATED',
      { character },
    );
    response.status(201).json({ character });
  });

  app.post('/api/campaigns/:campaignId/roster', async (request, response) => {
    const assignments = readRosterAssignments(request.body);
    if (!assignments) {
      response.status(400).json({ error: 'Informe a distribuição completa das fichas.' });
      return;
    }
    const roster = await campaigns.configureRoster(
      request.params.campaignId,
      authenticatedUserId(response),
      assignments,
    );
    realtime.publish(
      request.params.campaignId,
      'CAMPAIGN_ROSTER_UPDATED',
      { roster },
    );
    response.json({ roster });
  });

  app.post('/api/campaign-invites/accept', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.token !== 'string') {
      response.status(400).json({ error: 'Informe o código do convite.' });
      return;
    }
    const campaign = await campaigns.acceptInvite(
      request.body.token,
      authenticatedUserId(response),
    );
    realtime.publish(
      campaign.campaignId,
      'CAMPAIGN_PARTICIPANT_JOINED',
      { participant: campaign.participant },
    );
    response.json({ campaign });
  });

  app.post('/api/adventures', async (request, response) => {
    const input = readAdventureInput(request.body);
    if (!input) {
      response.status(400).json({
        error: 'Informe o nome da aventura, o personagem e o tema.',
      });
      return;
    }

    const ownerId = authenticatedUserId(response);
    if (!(await consumeAiBudget(ownerId, response, repository, aiRequestTimes))) {
      return;
    }
    const state = await adventures.createAdventure(input, ownerId);
    realtime.publish(
      state.campaign.id,
      'ADVENTURE_SNAPSHOT',
      { adventure: state },
      state.session.id,
    );
    response.status(201).json({ adventure: state });
  });

  app.get('/api/adventures/:sessionId', async (request, response) => {
    response.json({
      adventure: await adventures.getAdventure(
        request.params.sessionId,
        authenticatedUserId(response),
      ),
    });
  });

  app.get('/api/adventures/:sessionId/combat', async (request, response) => {
    response.json({
      combat: await combats.getCombat(
        request.params.sessionId,
        authenticatedUserId(response),
      ) ?? null,
    });
  });

  app.post('/api/adventures/:sessionId/combat/start', async (request, response) => {
    const manualInitiatives: Record<string, number> = {};
    if (isRecord(request.body) && isRecord(request.body.manualInitiatives)) {
      for (const [combatantId, value] of Object.entries(request.body.manualInitiatives)) {
        if (typeof value === 'number' && Number.isInteger(value)) {
          manualInitiatives[combatantId] = value;
        }
      }
    }
    const combat = await combats.startCombat(
      request.params.sessionId,
      authenticatedUserId(response),
      manualInitiatives,
    );
    realtime.publish(
      combat.campaignId,
      'COMBAT_STARTED',
      { combat },
      combat.adventureId,
    );
    response.status(201).json({ combat });
  });

  app.post('/api/adventures/:sessionId/combat/advance', async (request, response) => {
    const combat = await combats.advanceTurn(
      request.params.sessionId,
      authenticatedUserId(response),
    );
    realtime.publish(
      combat.campaignId,
      'COMBAT_TURN_ADVANCED',
      { combat },
      combat.adventureId,
    );
    response.json({ combat });
  });

  app.post('/api/adventures/:sessionId/combat/end', async (request, response) => {
    const combat = await combats.endCombat(
      request.params.sessionId,
      authenticatedUserId(response),
    );
    realtime.publish(
      combat.campaignId,
      'COMBAT_ENDED',
      { combat },
      combat.adventureId,
    );
    response.json({ combat });
  });

  app.post('/api/adventures/:sessionId/combat/actions', async (request, response) => {
    if (
      !isRecord(request.body) ||
      typeof request.body.action !== 'string' ||
      typeof request.body.combatantId !== 'string' ||
      typeof request.body.requestId !== 'string' ||
      request.body.action.trim().length < 1 ||
      request.body.action.trim().length > 2000
    ) {
      response.status(400).json({ error: 'Informe a ação administrativa e o combatente.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const participant = await repository.getCampaignParticipant(
      (await adventures.getAdventure(request.params.sessionId, ownerId)).campaign.id,
      ownerId,
    );
    if (!participant || participant.status !== 'ACTIVE' || participant.role !== 'LEADER') {
      throw new CampaignAccessError('Somente o líder pode executar ações administrativas de NPCs e monstros.', 403);
    }
    const before = await combats.getCombat(request.params.sessionId, ownerId);
    const combatant = before?.combatants.find((item) => item.id === request.body.combatantId);
    if (!combatant || (combatant.kind !== 'NPC' && combatant.kind !== 'MONSTER')) {
      throw new CampaignAccessError('Selecione um NPC ou monstro ativo no combate.', 400);
    }
    const combat = await combats.recordAction(
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.action,
      {},
      request.body.requestId,
    );
    realtime.publish(
      combat.campaignId,
      'COMBAT_ACTION',
      { combat },
      combat.adventureId,
    );
    response.json({ combat });
  });

  app.post('/api/adventures/:sessionId/actions', async (request, response) => {
    if (
      !isRecord(request.body) ||
      typeof request.body.action !== 'string' ||
      typeof request.body.combatantId !== 'string' ||
      request.body.action.trim().length < 1 ||
      request.body.action.trim().length > 2000
    ) {
      response.status(400).json({ error: 'Escreva a ação que deseja realizar.' });
      return;
    }

    const ownerId = authenticatedUserId(response);
    const requestId =
      typeof request.body.requestId === 'string' &&
      /^.{16,128}$/.test(request.body.requestId)
        ? request.body.requestId.trim()
        : randomUUID();
    const adventureState = await adventures.getAdventure(
      request.params.sessionId,
      ownerId,
    );
    const existing = await repository.getActionRequest(
      request.params.sessionId,
      adventureState.campaign.id,
      requestId,
    );
    if (existing) {
      response.json({ adventure: existing });
      return;
    }
    await adventures.assertCanControlCharacter(
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
    );
    if (!(await consumeAiBudget(ownerId, response, repository, aiRequestTimes))) {
      return;
    }
    const activeCombat = await combats.getCombat(
      request.params.sessionId,
      ownerId,
    );
    let reservedCombat: CombatState | undefined;
    let combatEntry: CombatHistoryEntry | undefined;
    if (activeCombat?.status === 'ACTIVE') {
      reservedCombat = await combats.assertCanAct(
        request.params.sessionId,
        ownerId,
        request.body.combatantId,
      );
      reservedCombat = await combats.reserveTurn(
        request.params.sessionId,
        ownerId,
        request.body.combatantId,
        requestId,
      );
      combatEntry = {
        id: randomUUID(),
        round: reservedCombat.round,
        combatantId: request.body.combatantId,
        combatantName:
          reservedCombat.combatants.find((item) => item.id === request.body.combatantId)?.name ??
          'Combatente',
        actorUserId: ownerId,
        action: request.body.action.trim(),
        createdAt: new Date().toISOString(),
      };
    }
    try {
      const state = await adventures.takeAction(
        request.params.sessionId,
        request.body.action,
        ownerId,
        request.body.combatantId,
        requestId,
        reservedCombat && combatEntry
          ? {
              requestId,
              expectedVersion: reservedCombat.reservedVersion ?? reservedCombat.version,
              entry: combatEntry,
            }
          : undefined,
      );
      if (reservedCombat) {
        const combat = await combats.getCombat(request.params.sessionId, ownerId);
        if (combat) {
          realtime.publish(
            combat.campaignId,
            'COMBAT_ACTION',
            { combat, adventure: state },
            combat.adventureId,
          );
        }
      }
      realtime.publish(
        state.campaign.id,
        'ADVENTURE_ACTION',
        { adventure: state },
        state.session.id,
      );
      response.json({ adventure: state });
    } catch (actionError) {
      if (reservedCombat) {
        await combats.releaseTurn(request.params.sessionId, ownerId, requestId);
      }
      throw actionError;
    }
  });

  app.post('/api/adventures/:sessionId/end', async (request, response) => {
    const state = await adventures.endAdventure(
      request.params.sessionId,
      authenticatedUserId(response),
    );
    realtime.publish(
      state.campaign.id,
      'ADVENTURE_ENDED',
      { adventure: state },
      state.session.id,
    );
    response.json({ adventure: state });
  });

  app.use((error: unknown, request: express.Request, response: express.Response, next: express.NextFunction) => {
    if (response.headersSent) {
      next(error);
      return;
    }

    if (error instanceof MissingDefaultRulesError) {
      response.status(503).json({ error: error.message });
      return;
    }
    if (error instanceof CampaignAccessError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof AuthServiceUnavailableError) {
      response.status(503).json({ error: error.message });
      return;
    }

    const errorName = error instanceof Error ? error.name : 'UnknownError';
    if (isPrismaKnownRequestError(error)) {
      const diagnostic = formatPrismaDiagnostic(error);
      console.error(
        `API ${request.method} ${request.path} falhou (${error.name}, código ${error.code}${diagnostic}).`,
      );
      if (error.code === 'P2021' || error.code === 'P2022') {
        response.status(503).json({
          error: 'O esquema do banco está desatualizado para esta versão. Confira as migrations pendentes antes de continuar.',
        });
        return;
      }
    } else {
      console.error(`API ${request.method} ${request.path} falhou (${errorName}).`);
    }
    if (error instanceof InvalidAiResponseError) {
      console.error(`Detalhe da resposta inválida da IA: ${error.message}`);
    }
    if (error instanceof AdventureRequestError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }

    if (error instanceof AiProviderError) {
      response.status(503).json({ error: error.publicMessage });
      return;
    }
    if (error instanceof InvalidAiResponseError) {
      response.status(502).json({ error: error.publicMessage });
      return;
    }
    const databaseUnavailable = repository.storageMode === 'supabase';
    response.status(databaseUnavailable ? 503 : 500).json({
      error: databaseUnavailable
        ? 'Não foi possível acessar as regras ou salvar a ficha no Supabase.'
        : 'Não foi possível processar a solicitação.',
    });
  });

  return app;
}

function formatPrismaDiagnostic(
  error: Prisma.PrismaClientKnownRequestError,
): string {
  const fields = ['modelName', 'table', 'column', 'constraint', 'target'] as const;
  const details = fields.flatMap((field) => {
    const value = error.meta?.[field];
    if (
      typeof value === 'string' ||
      (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    ) {
      return [`${field}=${Array.isArray(value) ? value.join(',') : value}`];
    }
    return [];
  });
  return details.length > 0 ? `; ${details.join('; ')}` : '';
}

function isPrismaKnownRequestError(
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError;
}

function authenticatedUserId(response: express.Response): string {
  const userId: unknown = response.locals.authUserId;
  if (typeof userId !== 'string' || userId.length === 0) {
    throw new AuthServiceUnavailableError();
  }
  return userId;
}

async function consumeAiBudget(
  ownerId: string,
  response: express.Response,
  repository: GameRepository,
  requestTimes: Map<string, number[]>,
): Promise<boolean> {
  const now = Date.now();
  const recent = (requestTimes.get(ownerId) ?? []).filter((timestamp) => now - timestamp < 60_000);
  if (recent.length >= 5) {
    response.status(429).json({
      error: 'Você atingiu o limite de 5 ações com IA por minuto. Aguarde um pouco e tente novamente.',
    });
    return false;
  }

  recent.push(now);
  requestTimes.set(ownerId, recent);
  if (!(await repository.consumeAiQuota(ownerId, 50))) {
    response.status(429).json({
      error: 'Você atingiu o limite diário de 50 solicitações ao Mestre IA. Tente novamente amanhã.',
    });
    return false;
  }

  if (requestTimes.size > 5_000) {
    for (const [userId, timestamps] of requestTimes) {
      if (timestamps.every((timestamp) => now - timestamp >= 60_000)) {
        requestTimes.delete(userId);
      }
    }
  }
  return true;
}

function readAdventureInput(
  value: unknown,
): { campaignName: string; characterId: string; theme: string } | undefined {
  if (
    !isRecord(value) ||
    typeof value.campaignName !== 'string' ||
    typeof value.characterId !== 'string' ||
    typeof value.theme !== 'string' ||
    value.campaignName.trim().length < 2 ||
    value.campaignName.trim().length > 60 ||
    value.theme.trim().length < 3 ||
    value.theme.trim().length > 1000
  ) {
    return undefined;
  }
  return {
    campaignName: value.campaignName,
    characterId: value.characterId,
    theme: value.theme,
  };
}

function readRosterAssignments(
  value: unknown,
): Array<{ combatantId: string; participantId: string }> | undefined {
  if (
    !isRecord(value) ||
    !Array.isArray(value.assignments) ||
    value.assignments.length === 0
  ) {
    return undefined;
  }
  const assignments: Array<{ combatantId: string; participantId: string }> = [];
  for (const assignment of value.assignments) {
    if (
      !isRecord(assignment) ||
      typeof assignment.combatantId !== 'string' ||
      typeof assignment.participantId !== 'string' ||
      assignment.combatantId.length === 0 ||
      assignment.participantId.length === 0
    ) {
      return undefined;
    }
    assignments.push({
      combatantId: assignment.combatantId,
      participantId: assignment.participantId,
    });
  }
  return assignments;
}

function readCharacterDraft(value: unknown): CharacterDraft | undefined {
  if (!isRecord(value) || typeof value.name !== 'string') {
    return undefined;
  }

  if (!isIntegerRecord(value.attributes) || !isIntegerRecord(value.skills)) {
    return undefined;
  }

  return {
    name: value.name,
    attributes: value.attributes,
    skills: value.skills,
  };
}

function isIntegerRecord(value: unknown): value is Record<string, number> {
  return (
    isRecord(value) &&
    Object.values(value).every((item) => Number.isInteger(item))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

import express from 'express';
import type { HealthResponse } from '../shared/health.js';
import type { CharacterDraft } from '../shared/game/characters.js';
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
  MissingDefaultRulesError,
  type GameRepository,
} from './game/repository.js';
import { validateCharacterDraft } from '../shared/game/characters.js';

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
  const verifyAuth = options.authVerifier ?? createSupabaseAuthVerifier();
  const aiRequestTimes = new Map<string, number[]>();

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

  app.post('/api/adventures/:sessionId/actions', async (request, response) => {
    if (
      !isRecord(request.body) ||
      typeof request.body.action !== 'string' ||
      request.body.action.trim().length < 1 ||
      request.body.action.trim().length > 2000
    ) {
      response.status(400).json({ error: 'Escreva a ação que deseja realizar.' });
      return;
    }

    const ownerId = authenticatedUserId(response);
    if (!(await consumeAiBudget(ownerId, response, repository, aiRequestTimes))) {
      return;
    }
    const state = await adventures.takeAction(
      request.params.sessionId,
      request.body.action,
      ownerId,
    );
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/end', async (request, response) => {
    response.json({
      adventure: await adventures.endAdventure(
        request.params.sessionId,
        authenticatedUserId(response),
      ),
    });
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
    if (error instanceof AuthServiceUnavailableError) {
      response.status(503).json({ error: error.message });
      return;
    }

    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const aiDiagnostic =
      error instanceof InvalidAiResponseError ? `: ${error.message}` : '';
    console.error(
      `API ${request.method} ${request.path} falhou (${errorName}${aiDiagnostic}).`,
    );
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

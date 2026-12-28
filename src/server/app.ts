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
import { Prisma } from '@prisma/client';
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

  app.get('/api/admin/status', async (_request, response) => {
    response.json({
      isAdministrator: await repository.isGlobalAdministrator(authenticatedUserId(response)),
    });
  });

  app.get('/api/admin/rules/attributes', async (_request, response) => {
    const userId = authenticatedUserId(response);
    if (!await repository.isGlobalAdministrator(userId)) {
      response.status(403).json({ error: 'Acesso administrativo global exclusivo.' });
      return;
    }
    const rules = await repository.getDefaultRules();
    response.json({ attributes: rules.attributes, version: rules.version });
  });

  app.put('/api/admin/rules/attributes', async (request, response) => {
    if (!isRecord(request.body) || !Array.isArray(request.body.attributes)) {
      response.status(400).json({ error: 'Informe a lista de atributos válida.' });
      return;
    }
    const rules = await repository.updateDefaultRuleAttributes(
      authenticatedUserId(response),
      request.body.attributes,
    );
    response.json({ attributes: rules.attributes, version: rules.version });
  });

  app.get('/api/admin/rules/skills', async (_request, response) => {
    const userId = authenticatedUserId(response);
    if (!await repository.isGlobalAdministrator(userId)) {
      response.status(403).json({ error: 'Acesso administrativo global exclusivo.' });
      return;
    }
    const rules = await repository.getDefaultRules();
    response.json({ skills: rules.skills, attributes: rules.attributes, version: rules.version });
  });

  app.put('/api/admin/rules/skills', async (request, response) => {
    if (!isRecord(request.body) || !Array.isArray(request.body.skills)) {
      response.status(400).json({ error: 'Informe a lista de perícias válida.' });
      return;
    }
    const rules = await repository.updateDefaultRuleSkills(
      authenticatedUserId(response),
      request.body.skills,
    );
    response.json({ skills: rules.skills, attributes: rules.attributes, version: rules.version });
  });

  app.get('/api/admin/rules/configuration', async (_request, response) => {
    const userId = authenticatedUserId(response);
    if (!await repository.isGlobalAdministrator(userId)) {
      response.status(403).json({ error: 'Acesso administrativo global exclusivo.' });
      return;
    }
    const rules = await repository.getDefaultRules();
    response.json({
      configuration: {
        creationAttributePoints: rules.creationAttributePoints,
        creationSkillPoints: rules.creationSkillPoints,
        startingLevel: rules.startingLevel,
        hpBase: rules.hpBase,
        hpPerAttribute: rules.hpPerAttribute,
        hpPerLevel: rules.hpPerLevel,
        hpAttributeCode: rules.hpAttributeCode,
        defenseBase: rules.defenseBase,
        defenseAttributeCode: rules.defenseAttributeCode,
        initiativeAttributeCode: rules.initiativeAttributeCode,
        initiativeSkillCode: rules.initiativeSkillCode,
        criticalMargin: rules.criticalMargin,
      },
      attributes: rules.attributes,
      skills: rules.skills,
      version: rules.version,
    });
  });

  app.put('/api/admin/rules/configuration', async (request, response) => {
    if (!isRecord(request.body) || !isRecord(request.body.configuration)) {
      response.status(400).json({ error: 'Informe a configuração das regras.' });
      return;
    }
    const rules = await repository.updateDefaultRuleConfiguration(
      authenticatedUserId(response),
      request.body.configuration,
    );
    response.json({ rules, version: rules.version });
  });

  app.get('/api/admin/catalog', async (request, response) => {
    const category = typeof request.query.category === 'string' ? request.query.category : undefined;
    response.json({
      entries: await repository.listGlobalCatalog(authenticatedUserId(response), category),
    });
  });

  app.post('/api/admin/catalog', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.category !== 'string' ||
      typeof request.body.slug !== 'string' || typeof request.body.name !== 'string') {
      response.status(400).json({ error: 'Informe categoria, identificador e nome.' });
      return;
    }
    const entry = await repository.upsertGlobalCatalogEntry(authenticatedUserId(response), {
      id: typeof request.body.id === 'string' ? request.body.id : undefined,
      category: request.body.category,
      slug: request.body.slug,
      name: request.body.name,
      description: typeof request.body.description === 'string' ? request.body.description : '',
      payload: isRecord(request.body.payload) ? request.body.payload : {},
      isActive: request.body.isActive !== false,
      version: typeof request.body.version === 'number' ? request.body.version : 1,
      weightGrams: request.body.weightGrams === null
        ? null
        : typeof request.body.weightGrams === 'number' ? request.body.weightGrams : undefined,
      basePriceBronze: request.body.basePriceBronze === null
        ? null
        : typeof request.body.basePriceBronze === 'string' ? request.body.basePriceBronze : undefined,
      sellPercent: request.body.sellPercent === null
        ? null
        : typeof request.body.sellPercent === 'number' ? request.body.sellPercent : undefined,
      maxStack: request.body.maxStack === null
        ? null
        : typeof request.body.maxStack === 'number' ? request.body.maxStack : undefined,
      itemType: request.body.itemType === null
        ? null
        : typeof request.body.itemType === 'string' ? request.body.itemType : undefined,
      liquidDensityGramsPerLiter: request.body.liquidDensityGramsPerLiter === null
        ? null
        : typeof request.body.liquidDensityGramsPerLiter === 'number'
          ? request.body.liquidDensityGramsPerLiter
          : undefined,
      mechanics: request.body.mechanics,
    });
    response.status(201).json({ entry });
  });

  app.delete('/api/admin/catalog/:entryId', async (request, response) => {
    await repository.removeGlobalCatalogEntry(authenticatedUserId(response), request.params.entryId);
    response.json({ removed: true });
  });

  app.delete('/api/admin/progression/:entryId', async (request, response) => {
    await repository.deleteProgressionCatalogEntry(authenticatedUserId(response), request.params.entryId);
    response.json({ deleted: true });
  });

  app.get('/api/admin/economy', async (_request, response) => {
    const userId = authenticatedUserId(response);
    if (!await repository.isGlobalAdministrator(userId)) {
      response.status(403).json({ error: 'Acesso administrativo global exclusivo.' });
      return;
    }
    response.json({ settings: await repository.getGlobalEconomySettings(userId) });
  });

  app.put('/api/admin/economy', async (request, response) => {
    if (!isRecord(request.body)) {
      response.status(400).json({ error: 'Informe as configurações de moedas e carga.' });
      return;
    }
    const settings = await repository.updateEconomySettings(authenticatedUserId(response), request.body);
    response.json({ settings });
  });

  app.get('/api/campaigns/:campaignId/progression', async (request, response) => {
    response.json({
      rules: await repository.getProgressionRules(
        request.params.campaignId,
        authenticatedUserId(response),
      ),
    });
  });

  app.put('/api/campaigns/:campaignId/progression', async (request, response) => {
    if (!isRecord(request.body)) {
      response.status(400).json({ error: 'Informe as regras de progressão.' });
      return;
    }
    const rules = await repository.updateProgressionRules(
      request.params.campaignId,
      authenticatedUserId(response),
      request.body,
    );
    realtime.publish(request.params.campaignId, 'CAMPAIGN_ROSTER_UPDATED', { progressionRules: rules });
    response.json({ rules });
  });

  app.post('/api/adventures/:sessionId/experience', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' ||
      typeof request.body.amount !== 'number' || typeof request.body.reason !== 'string' ||
      typeof request.body.operationId !== 'string' || typeof request.body.requestId !== 'string') {
      response.status(400).json({ error: 'Informe personagem, quantidade, motivo, operação e requestId.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, ownerId);
    const state = await repository.awardManualExperience(
      adventure.campaign.id,
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.amount,
      request.body.reason,
      request.body.operationId,
      request.body.requestId,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, adventure.session.id);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/attributes', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' ||
      typeof request.body.attributeCode !== 'string' || typeof request.body.requestId !== 'string') {
      response.status(400).json({ error: 'Informe personagem, atributo e requestId.' });
      return;
    }
    const userId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, userId);
    const state = await repository.improveCharacterAttribute(
      adventure.campaign.id,
      request.params.sessionId,
      userId,
      request.body.combatantId,
      request.body.attributeCode,
      request.body.requestId,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, adventure.session.id);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/skills', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' ||
      typeof request.body.skillCode !== 'string' || typeof request.body.requestId !== 'string') {
      response.status(400).json({ error: 'Informe personagem, perícia e requestId.' });
      return;
    }
    const userId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, userId);
    const state = await repository.improveCharacterSkill(
      adventure.campaign.id,
      request.params.sessionId,
      userId,
      request.body.combatantId,
      request.body.skillCode,
      request.body.requestId,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, adventure.session.id);
    response.json({ adventure: state });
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

  app.get('/api/characters/manage', async (_request, response) => {
    const ownerId = authenticatedUserId(response);
    response.json({
      characters: await repository.listOwnedCharacters(ownerId),
      storageMode: repository.storageMode,
    });
  });

  app.delete('/api/characters/:characterId', async (request, response) => {
    const ownerId = authenticatedUserId(response);
    let deleted: boolean;
    try {
      deleted = await repository.deleteOwnedCharacter(request.params.characterId, ownerId);
    } catch (error) {
      if (error instanceof CampaignAccessError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      throw error;
    }
    if (!deleted) {
      response.status(404).json({ error: 'Ficha não encontrada.' });
      return;
    }
    response.status(204).send();
  });

  app.get('/api/adventures', async (_request, response) => {
    const ownerId = authenticatedUserId(response);
    response.json({
      adventures: await adventures.listAdventures(ownerId),
      storageMode: repository.storageMode,
    });
  });

  app.delete('/api/campaigns/:campaignId', async (request, response) => {
    await campaigns.deleteCampaign(
      request.params.campaignId,
      authenticatedUserId(response),
    );
    response.status(204).send();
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

  app.get('/api/campaigns/:campaignId/items', async (request, response) => {
    response.json({
      items: await repository.listCampaignItems(
        request.params.campaignId,
        authenticatedUserId(response),
      ),
    });
  });

  app.get('/api/campaigns/:campaignId/economy', async (request, response) => {
    response.json(await repository.getEconomySettings(
      request.params.campaignId,
      authenticatedUserId(response),
    ));
  });

  app.put('/api/campaigns/:campaignId/economy', async (request, response) => {
    if (!isRecord(request.body)) {
      response.status(400).json({ error: 'Informe as regras econômicas da campanha.' });
      return;
    }
    const rules = await repository.updateCampaignEconomyRules(
      request.params.campaignId,
      authenticatedUserId(response),
      request.body,
    );
    realtime.publish(request.params.campaignId, 'CAMPAIGN_ROSTER_UPDATED', { economyRules: rules });
    response.json({ rules });
  });

  app.get('/api/campaigns/:campaignId/catalog', async (request, response) => {
    const category = typeof request.query.category === 'string' ? request.query.category : undefined;
    response.json({
      entries: await repository.listCopyableGlobalCatalog(
        request.params.campaignId,
        authenticatedUserId(response),
        category,
      ),
    });
  });

  app.post('/api/campaigns/:campaignId/catalog/:entryId/copy', async (request, response) => {
    const item = await repository.copyGlobalCatalogEntry(
      request.params.campaignId,
      authenticatedUserId(response),
      request.params.entryId,
    );
    realtime.publish(request.params.campaignId, 'CAMPAIGN_ROSTER_UPDATED', { item });
    response.status(201).json({ item });
  });

  app.post('/api/campaigns/:campaignId/items', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.name !== 'string') {
      response.status(400).json({ error: 'Informe o nome do item.' });
      return;
    }
    const item = await repository.upsertCampaignItem(
      request.params.campaignId,
      authenticatedUserId(response),
      {
        name: request.body.name,
        id: typeof request.body.id === 'string' ? request.body.id : undefined,
        description: typeof request.body.description === 'string' ? request.body.description : '',
        category: typeof request.body.category === 'string' ? request.body.category : 'GERAL',
        weight: typeof request.body.weight === 'number' ? request.body.weight : undefined,
        weightGrams: typeof request.body.weightGrams === 'number' ? request.body.weightGrams : undefined,
        basePriceBronze: typeof request.body.basePriceBronze === 'string' ? request.body.basePriceBronze : undefined,
        maxStack: typeof request.body.maxStack === 'number' ? request.body.maxStack : 99,
        itemType: typeof request.body.itemType === 'string' ? request.body.itemType : 'GENERAL',
        liquidDensityGramsPerLiter: typeof request.body.liquidDensityGramsPerLiter === 'number'
          ? request.body.liquidDensityGramsPerLiter
          : undefined,
        availableQuantity: typeof request.body.availableQuantity === 'number'
          ? request.body.availableQuantity
          : undefined,
        properties: isRecord(request.body.properties) ? request.body.properties : undefined,
        mechanics: request.body.mechanics,
        isActive: request.body.isActive !== false,
      },
    );
    realtime.publish(request.params.campaignId, 'CAMPAIGN_ROSTER_UPDATED', { item });
    response.status(201).json({ item });
  });

  app.delete('/api/campaigns/:campaignId/items/:itemId', async (request, response) => {
    await repository.removeCampaignItem(
      request.params.campaignId,
      authenticatedUserId(response),
      request.params.itemId,
    );
    realtime.publish(
      request.params.campaignId,
      'CAMPAIGN_ROSTER_UPDATED',
      { itemId: request.params.itemId, removed: true },
    );
    response.json({ removed: true });
  });

  app.get('/api/campaigns/:campaignId/survival', async (request, response) => {
    response.json({
      rules: await repository.getSurvivalRules(
        request.params.campaignId,
        authenticatedUserId(response),
      ),
    });
  });

  app.put('/api/campaigns/:campaignId/survival', async (request, response) => {
    if (!isRecord(request.body)) {
      response.status(400).json({ error: 'Informe as regras de sobrevivência.' });
      return;
    }
    const rules = await repository.updateSurvivalRules(
      request.params.campaignId,
      authenticatedUserId(response),
      request.body,
    );
    realtime.publish(request.params.campaignId, 'CAMPAIGN_ROSTER_UPDATED', { survivalRules: rules });
    response.json({ rules });
  });

  app.post('/api/adventures/:sessionId/clock', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' || typeof request.body.durationMinutes !== 'number') {
      response.status(400).json({ error: 'Informe a ficha e a duração.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const state = await repository.advanceClock(
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.durationMinutes,
      typeof request.body.requestId === 'string' ? request.body.requestId : undefined,
    );
    realtime.publish(state.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, state.session.id);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/consume-food', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' || typeof request.body.itemId !== 'string') {
      response.status(400).json({ error: 'Informe a ficha e o alimento.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, ownerId);
    const state = await repository.consumeFood(
      adventure.campaign.id,
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.itemId,
      typeof request.body.quantity === 'number' ? request.body.quantity : 1,
      typeof request.body.requestId === 'string' ? request.body.requestId : undefined,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, adventure.session.id);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/consume-drink', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' || typeof request.body.itemId !== 'string' || typeof request.body.quantity !== 'number') {
      response.status(400).json({ error: 'Informe a ficha, o cantil e a quantidade.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, ownerId);
    const state = await repository.consumeDrink(
      adventure.campaign.id,
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.itemId,
      request.body.quantity,
      typeof request.body.requestId === 'string' ? request.body.requestId : undefined,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, adventure.session.id);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/refill-container', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' ||
      typeof request.body.itemId !== 'string' || typeof request.body.quantity !== 'number' ||
      !isRequestId(request.body.requestId)) {
      response.status(400).json({ error: 'Informe a ficha, o recipiente, a quantidade e um requestId válido.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, ownerId);
    const state = await repository.refillContainer(
      adventure.campaign.id,
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.itemId,
      request.body.quantity,
      typeof request.body.liquidType === 'string' ? request.body.liquidType : 'Água',
      request.body.requestId,
      request.body.contaminated === true,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, adventure.session.id);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/purchase', async (request, response) => {
    if (!isRecord(request.body) || typeof request.body.combatantId !== 'string' ||
      typeof request.body.itemId !== 'string' || typeof request.body.quantity !== 'number' ||
      !isRequestId(request.body.requestId)) {
      response.status(400).json({ error: 'Informe a ficha, o item, a quantidade e um requestId válido.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, ownerId);
    const state = await repository.purchaseItem(
      adventure.campaign.id,
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.itemId,
      request.body.quantity,
      request.body.requestId,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, adventure.session.id);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/inventory', async (request, response) => {
    if (
      !isRecord(request.body) ||
      typeof request.body.combatantId !== 'string' ||
      typeof request.body.itemId !== 'string' ||
      typeof request.body.quantity !== 'number'
    ) {
      response.status(400).json({ error: 'Informe a ficha, o item e a quantidade.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, ownerId);
    const state = await repository.updateCharacterInventory(
      adventure.campaign.id,
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.itemId,
      request.body.quantity,
      typeof request.body.state === 'string' ? request.body.state : 'NORMAL',
      typeof request.body.reason === 'string' ? request.body.reason : 'Alteração administrativa',
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, request.params.sessionId);
    response.json({ adventure: state });
  });

  app.post('/api/adventures/:sessionId/wallet', async (request, response) => {
    if (
      !isRecord(request.body) ||
      typeof request.body.combatantId !== 'string' ||
      typeof request.body.amountBronze !== 'string' ||
      typeof request.body.reason !== 'string' ||
      !isRequestId(request.body.requestId) ||
      (request.body.kind !== 'RECEIVE' && request.body.kind !== 'SPEND')
    ) {
      response.status(400).json({ error: 'Informe ficha, valor em bronzes, tipo, motivo e requestId.' });
      return;
    }
    const ownerId = authenticatedUserId(response);
    const adventure = await adventures.getAdventure(request.params.sessionId, ownerId);
    const state = await repository.updateCharacterWallet(
      adventure.campaign.id,
      request.params.sessionId,
      ownerId,
      request.body.combatantId,
      request.body.amountBronze,
      request.body.kind,
      request.body.reason,
      request.body.requestId,
    );
    realtime.publish(adventure.campaign.id, 'ADVENTURE_ACTION', { adventure: state }, request.params.sessionId);
    response.json({ adventure: state });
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
      request.body.action.trim().length < 1 ||
      request.body.action.trim().length > 2000
    ) {
      response.status(400).json({ error: 'Escreva a ação que deseja realizar.' });
      return;
    }

    const ownerId = authenticatedUserId(response);
    const combatantIds = Array.isArray(request.body.combatantIds)
      ? Array.from(new Set(request.body.combatantIds.filter(
          (combatantId): combatantId is string =>
            typeof combatantId === 'string' && combatantId.length > 0,
        )))
      : typeof request.body.combatantId === 'string'
        ? [request.body.combatantId]
        : [];
    if (combatantIds.length === 0 || combatantIds.length > 20) {
      response.status(400).json({ error: 'Selecione pelo menos uma ficha disponível.' });
      return;
    }
    const activeCombatantId = combatantIds[0];
    const requestId =
      typeof request.body.requestId === 'string' &&
      /^.{16,128}$/.test(request.body.requestId)
        ? request.body.requestId.trim()
        : randomUUID();
    const adventureState = await adventures.getAdventure(
      request.params.sessionId,
      ownerId,
    );
    for (const combatantId of combatantIds) {
      await adventures.assertCanControlCharacter(
        request.params.sessionId,
        ownerId,
        combatantId,
      );
    }
    const existing = await repository.getActionRequest(
      request.params.sessionId,
      adventureState.campaign.id,
      requestId,
      ownerId,
    );
    if (existing) {
      response.json({ adventure: existing });
      return;
    }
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
      if (combatantIds.length !== 1) {
        response.status(409).json({ error: 'Durante o combate, selecione apenas a ficha que possui o turno ativo.' });
        return;
      }
      reservedCombat = await combats.assertCanAct(
        request.params.sessionId,
        ownerId,
        activeCombatantId,
      );
      reservedCombat = await combats.reserveTurn(
        request.params.sessionId,
        ownerId,
        activeCombatantId,
        requestId,
      );
      combatEntry = {
        id: randomUUID(),
        round: reservedCombat.round,
        combatantId: activeCombatantId,
        combatantName:
          reservedCombat.combatants.find((item) => item.id === activeCombatantId)?.name ??
          'Combatente',
        actorUserId: ownerId,
        action: request.body.action.trim(),
        createdAt: new Date().toISOString(),
      };
    }
    try {
      const actionResult = await adventures.takeAction(
        request.params.sessionId,
        request.body.action,
        ownerId,
        activeCombatantId,
        combatantIds,
        requestId,
        reservedCombat && combatEntry
          ? {
              requestId,
              expectedVersion: reservedCombat.reservedVersion ?? reservedCombat.version,
              entry: combatEntry,
            }
          : undefined,
      );
      let state = actionResult.state;
      if (actionResult.combatMode === 'START') {
        const existing = await combats.getCombat(request.params.sessionId, ownerId);
        if (existing?.status !== 'ACTIVE') {
          const combat = await combats.startCombat(request.params.sessionId, ownerId);
          realtime.publish(
            combat.campaignId,
            'COMBAT_STARTED',
            { combat, adventure: state },
            combat.adventureId,
          );
        }
      } else if (actionResult.combatMode === 'END') {
        const existing = await combats.getCombat(request.params.sessionId, ownerId);
        if (existing?.status === 'ACTIVE') {
          const combat = await combats.endCombat(request.params.sessionId, ownerId);
          const updatedAdventure = await adventures.getAdventure(request.params.sessionId, ownerId);
          if (!updatedAdventure) throw new CampaignAccessError('A aventura não foi encontrada após encerrar o combate.', 404);
          state = updatedAdventure;
          const hasEligibleParticipant = combat.combatants.some((combatant) =>
            combatant.kind === 'PLAYER' &&
            combat.history.some((entry) => entry.combatantId === combatant.id));
          realtime.publish(
            combat.campaignId,
            'COMBAT_ENDED',
            {
              combat,
              adventure: state,
              experienceStatus: !state.progressionRules.enabled
                ? 'PROGRESSION_DISABLED'
                : !state.progressionRules.combatExperience
                  ? 'PENDING_CONFIGURATION'
                  : hasEligibleParticipant
                    ? 'AWARDED'
                    : 'NO_ELIGIBLE_PARTICIPANTS',
            },
            combat.adventureId,
          );
        }
      }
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
    if (error instanceof RangeError) {
      response.status(400).json({ error: error.message });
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
      if (error.code === 'P2028') {
        response.status(503).json({
          error: 'A criação da aventura demorou demais no banco. Tente novamente; nenhum estado parcial será mantido.',
        });
        return;
      }
      if (error.code === 'P2002') {
        response.status(409).json({ error: 'A operação conflitou com um registro já existente. Recarregue e tente novamente.' });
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
): {
  campaignName: string;
  characterId: string;
  characterIds: string[];
  mode: 'solo' | 'group';
  theme: string;
} | undefined {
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
  const requestedCharacterIds = value.characterIds;
  if (
    requestedCharacterIds !== undefined &&
    (!Array.isArray(requestedCharacterIds) ||
      requestedCharacterIds.some((characterId) =>
        typeof characterId !== 'string' || characterId.trim().length === 0))
  ) {
    return undefined;
  }
  const characterIds = requestedCharacterIds === undefined
    ? [value.characterId]
    : [...requestedCharacterIds];
  if (new Set(characterIds).size !== characterIds.length) {
    return undefined;
  }
  if (!characterIds.includes(value.characterId)) {
    characterIds.unshift(value.characterId);
  }
  if (characterIds.length === 0 || characterIds.length > 20) {
    return undefined;
  }
  return {
    campaignName: value.campaignName,
    characterId: value.characterId,
    characterIds,
    mode: value.mode === 'group' ? 'group' : 'solo',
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

function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 8 && value.trim().length <= 128;
}

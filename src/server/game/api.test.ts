import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import type { AuthVerifier } from '../auth.js';
import { defaultRules, type RuleAttribute, type RuleSkill } from '../../shared/game/rules.js';
import type { AiProvider } from './ai-provider.js';
import { createPlayerCharacter } from './engine.js';
import {
  MemoryGameRepository,
  type CampaignRosterView,
} from './repository.js';
import { Prisma } from '../../generated/prisma/client.js';

const validCharacter = {
  name: 'Ayla',
  attributes: {
    potencia: 2,
    reflexos: 2,
    vigor: 2,
    intelecto: 3,
    presenca: 1,
  },
  skills: {
    atletismo: 1,
    luta: 1,
    acrobacia: 1,
    furtividade: 1,
    pontaria: 1,
    percepcao: 1,
    sobrevivencia: 0,
    investigacao: 0,
    medicina: 0,
    conhecimento: 0,
    persuasao: 0,
    enganacao: 0,
    intimidacao: 0,
  },
};

async function withServer<T>(
  run: (baseUrl: string) => Promise<T>,
  repository = new MemoryGameRepository(),
  authVerifier: AuthVerifier = async () => ({ id: 'test-user' }),
  aiProvider?: AiProvider,
): Promise<T> {
  const server = createApp({
    repository,
    authVerifier,
    ...(aiProvider ? { aiProvider } : {}),
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;

  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('serves configurable default rules and reports temporary memory storage', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/rules/default`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.storageMode, 'memory');
    assert.equal(body.rules.slug, defaultRules.slug);
    assert.equal(body.rules.skills.length, 13);
  });
});

test('exposes default rule attributes to administrators and versions attribute edits', async () => {
  class GlobalAdminMemoryRepository extends MemoryGameRepository {
    override async isGlobalAdministrator(userId: string): Promise<boolean> {
      return userId === 'test-user';
    }
  }
  const repository = new GlobalAdminMemoryRepository();

  await withServer(async (baseUrl) => {
    const listResponse = await fetch(`${baseUrl}/api/admin/rules/attributes`);
    const listBody = await listResponse.json();
    assert.equal(listResponse.status, 200);
    assert.equal(listBody.attributes.length, 5);
    assert.equal(listBody.attributes.find((attribute: RuleAttribute) => attribute.code === 'potencia').name, 'Potência');

    const attributes = listBody.attributes.map((attribute: RuleAttribute) =>
      attribute.code === 'potencia'
        ? { ...attribute, description: 'Força e impacto físico, editados no painel.' }
        : attribute,
    );
    const updateResponse = await fetch(`${baseUrl}/api/admin/rules/attributes`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ attributes }),
    });
    const updateBody = await updateResponse.json();
    assert.equal(updateResponse.status, 200);
    assert.equal(updateBody.version, 2);

    const rulesResponse = await fetch(`${baseUrl}/api/rules/default`);
    const rulesBody = await rulesResponse.json();
    assert.equal(rulesBody.rules.attributes.find((attribute: RuleAttribute) => attribute.code === 'potencia').description,
      'Força e impacto físico, editados no painel.');
    assert.equal(rulesBody.rules.version, 2);

    const invalidAttributes = updateBody.attributes.map((attribute: RuleAttribute) =>
      attribute.code === 'potencia' ? { ...attribute, maxAtCreation: -1 } : attribute,
    );
    const invalidResponse = await fetch(`${baseUrl}/api/admin/rules/attributes`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ attributes: invalidAttributes }),
    });
    assert.equal(invalidResponse.status, 400);
    assert.equal((await repository.getDefaultRules()).version, 2);

    const newAttribute = {
      code: 'resolucao',
      name: 'Resolução',
      description: 'Capacidade de manter o foco.',
      minValue: 0,
      maxValue: 5,
      maxAtCreation: 3,
      sortOrder: 6,
    };
    const addResponse = await fetch(`${baseUrl}/api/admin/rules/attributes`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ attributes: [...updateBody.attributes, newAttribute] }),
    });
    assert.equal(addResponse.status, 200);
    const addedRules = await repository.getDefaultRules();
    assert.equal(addedRules.version, 3);
    assert.equal(addedRules.attributes.some((attribute) => attribute.code === 'resolucao'), true);
  }, repository);
});

test('denies access to default rule attributes for non-administrators', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/rules/attributes`);
    assert.equal(response.status, 403);
  });
});

test('exposes and versions default rule skills for administrators', async () => {
  class GlobalAdminMemoryRepository extends MemoryGameRepository {
    override async isGlobalAdministrator(userId: string): Promise<boolean> {
      return userId === 'test-user';
    }
  }
  const repository = new GlobalAdminMemoryRepository();

  await withServer(async (baseUrl) => {
    const listResponse = await fetch(`${baseUrl}/api/admin/rules/skills`);
    const listBody = await listResponse.json();
    assert.equal(listResponse.status, 200);
    assert.equal(listBody.skills.length, defaultRules.skills.length);

    const skills = listBody.skills.map((skill: RuleSkill) =>
      skill.code === 'atletismo'
        ? { ...skill, description: 'Escalar, correr e saltar, editado no painel.' }
        : skill,
    );
    const updateResponse = await fetch(`${baseUrl}/api/admin/rules/skills`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ skills }),
    });
    const updateBody = await updateResponse.json();
    assert.equal(updateResponse.status, 200);
    assert.equal(updateBody.version, 2);
    assert.equal(
      updateBody.skills.find((skill: RuleSkill) => skill.code === 'atletismo').description,
      'Escalar, correr e saltar, editado no painel.',
    );
  }, repository);
});

test('exposes and versions the default RPG rule configuration', async () => {
  class GlobalAdminMemoryRepository extends MemoryGameRepository {
    override async isGlobalAdministrator(userId: string): Promise<boolean> {
      return userId === 'test-user';
    }
  }
  const repository = new GlobalAdminMemoryRepository();

  await withServer(async (baseUrl) => {
    const listResponse = await fetch(`${baseUrl}/api/admin/rules/configuration`);
    const listBody = await listResponse.json();
    assert.equal(listResponse.status, 200);
    assert.equal(listBody.configuration.hpAttributeCode, 'vigor');

    const configuration = {
      ...listBody.configuration,
      creationAttributePoints: 12,
      hpBase: 12,
      criticalMargin: 6,
    };
    const updateResponse = await fetch(`${baseUrl}/api/admin/rules/configuration`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ configuration }),
    });
    const updateBody = await updateResponse.json();
    assert.equal(updateResponse.status, 200);
    assert.equal(updateBody.version, 2);
    assert.equal(updateBody.rules.creationAttributePoints, 12);
    assert.equal(updateBody.rules.hpBase, 12);
    assert.equal(updateBody.rules.criticalMargin, 6);
  }, repository);
});

test('requires a requestId for container refills', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures/session/refill-container`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ combatantId: 'character', itemId: 'container', quantity: 1 }),
    });

    assert.equal(response.status, 400);
  });
});

test('validates creation on the server and persists the resulting character', async () => {
  const repository = new MemoryGameRepository();

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/characters`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validCharacter),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.character.maxHp, 14);
    assert.equal(body.character.defense, 12);
    assert.equal(body.storageMode, 'memory');
    assert.deepEqual(
      await repository.getCombatant(body.character.id, 'test-user'),
      body.character,
    );
  }, repository);
});

test('rejects invalid point totals without creating a character', async () => {
  const repository = new MemoryGameRepository();

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/characters`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...validCharacter,
        attributes: { ...validCharacter.attributes, potencia: 4 },
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.ok(body.issues.some((issue: { field: string }) => issue.field === 'attributes.potencia'));
    assert.equal(await repository.getCombatant('anything', 'test-user'), undefined);
  }, repository);
});

test('requires authentication and scopes characters to their owner', async () => {
  const repository = new MemoryGameRepository();
  const authVerifier: AuthVerifier = async (token) =>
    token === 'owner-a' || token === 'owner-b' ? { id: token } : undefined;

  await withServer(async (baseUrl) => {
    const unauthenticated = await fetch(`${baseUrl}/api/characters`);
    assert.equal(unauthenticated.status, 401);

    const createdResponse = await fetch(`${baseUrl}/api/characters`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer owner-a',
        'content-type': 'application/json',
      },
      body: JSON.stringify(validCharacter),
    });
    assert.equal(createdResponse.status, 201);

    const ownerResponse = await fetch(`${baseUrl}/api/characters`, {
      headers: { authorization: 'Bearer owner-a' },
    });
    const otherOwnerResponse = await fetch(`${baseUrl}/api/characters`, {
      headers: { authorization: 'Bearer owner-b' },
    });
    const ownerBody = await ownerResponse.json();
    const otherOwnerBody = await otherOwnerResponse.json();

    assert.equal(ownerBody.characters.length, 1);
    assert.deepEqual(otherOwnerBody.characters, []);
  }, repository, authVerifier);
});

test('campaign invites are authenticated and participant administration is leader-only', async () => {
  const repository = new MemoryGameRepository();
  const character = createPlayerCharacter(defaultRules, validCharacter, 'campaign-api-hero');
  const playerCharacter = createPlayerCharacter(
    defaultRules,
    { ...validCharacter, name: 'Borin' },
    'campaign-api-player-hero',
  );
  assert.ok(character.character);
  assert.ok(playerCharacter.character);
  const leaderCharacter = character.character;
  const attachedPlayerCharacter = playerCharacter.character;
  await repository.createCombatant(leaderCharacter, defaultRules, 'leader-user');
  await repository.createCombatant(attachedPlayerCharacter, defaultRules, 'player-user');
  await repository.createAdventure({
    ownerId: 'leader-user',
    campaignId: 'campaign-api-test',
    sessionId: 'session-api-test',
    campaignName: 'Campanha de teste',
    theme: 'Aventura',
    characterId: character.character.id,
    characterIds: [character.character.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Aventura iniciada',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });
  const authVerifier: AuthVerifier = async (token) => {
    if (token === 'leader-token') return { id: 'leader-user' };
    if (token === 'player-token') return { id: 'player-user' };
    return undefined;
  };

  await withServer(async (baseUrl) => {
    const unauthenticated = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/participants`);
    assert.equal(unauthenticated.status, 401);

    const createdResponse = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/invites`, {
      method: 'POST',
      headers: { authorization: 'Bearer leader-token' },
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();

    const joinedResponse = await fetch(`${baseUrl}/api/campaign-invites/accept`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer player-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ token: created.token }),
    });
    assert.equal(joinedResponse.status, 200);

    const attachResponse = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/characters`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer player-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ characterId: attachedPlayerCharacter.id }),
    });
    assert.equal(attachResponse.status, 201);

    const rosterResponse = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/roster`, {
      headers: { authorization: 'Bearer leader-token' },
    });
    const rosterBody = await rosterResponse.json();
    assert.equal(rosterBody.roster.characters.length, 2);
    const leaderParticipant = rosterBody.roster.participants.find(
      (participant: { userId: string }) => participant.userId === 'leader-user',
    );
    const playerParticipant = rosterBody.roster.participants.find(
      (participant: { userId: string }) => participant.userId === 'player-user',
    );
    const configureResponse = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/roster`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer leader-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        assignments: [
          {
            combatantId: leaderCharacter.id,
            participantId: leaderParticipant.id,
          },
          {
            combatantId: attachedPlayerCharacter.id,
            participantId: playerParticipant.id,
          },
        ],
      }),
    });
    assert.equal(configureResponse.status, 200);

    const forgedExperience = await fetch(`${baseUrl}/api/adventures/session-api-test/experience`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer player-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        combatantId: leaderCharacter.id,
        amount: 100000,
        source: 'COMBAT',
        sourceId: 'client-forged-combat',
        operationId: 'player-operation',
        reason: 'Recompensa arbitrária',
        requestId: 'player-request',
      }),
    });
    assert.equal(forgedExperience.status, 403);

    const missingRequestId = await fetch(`${baseUrl}/api/adventures/session-api-test/experience`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer leader-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        combatantId: leaderCharacter.id,
        amount: 100,
        reason: 'Concessão do mestre',
        operationId: 'leader-operation-without-request',
      }),
    });
    assert.equal(missingRequestId.status, 400);

    const manualExperience = await fetch(`${baseUrl}/api/adventures/session-api-test/experience`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer leader-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        combatantId: leaderCharacter.id,
        amount: 100,
        reason: 'Concessão autorizada',
        operationId: 'leader-operation',
        requestId: 'leader-request',
        source: 'COMBAT',
        sourceId: 'client-forged-source',
      }),
    });
    const manualExperienceBody = await manualExperience.json();
    assert.equal(manualExperience.status, 200);
    assert.equal(manualExperienceBody.adventure.character.experience, 100);

    const forgedAttributeImprovement = await fetch(`${baseUrl}/api/adventures/session-api-test/attributes`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer player-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        combatantId: leaderCharacter.id,
        attributeCode: 'potencia',
        requestId: 'player-attribute-request',
      }),
    });
    assert.equal(forgedAttributeImprovement.status, 403);

    const attributeImprovementRequest = {
      combatantId: leaderCharacter.id,
      attributeCode: 'potencia',
      requestId: 'leader-attribute-request',
    };
    const attributeImprovement = await fetch(`${baseUrl}/api/adventures/session-api-test/attributes`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer leader-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify(attributeImprovementRequest),
    });
    const attributeImprovementBody = await attributeImprovement.json();
    assert.equal(attributeImprovement.status, 200);
    assert.equal(attributeImprovementBody.adventure.character.attributes.potencia, 3);
    assert.equal(attributeImprovementBody.adventure.character.advancementPoints, 0);

    const attributeImprovementReplay = await fetch(`${baseUrl}/api/adventures/session-api-test/attributes`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer leader-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify(attributeImprovementRequest),
    });
    const attributeReplayBody = await attributeImprovementReplay.json();
    assert.equal(attributeImprovementReplay.status, 200);
    assert.equal(attributeReplayBody.adventure.character.attributes.potencia, 3);
    assert.equal(attributeReplayBody.adventure.character.advancementPoints, 0);

    const unauthorizedAction = await fetch(`${baseUrl}/api/adventures/session-api-test/actions`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer player-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        action: 'Tento agir usando a ficha de outra pessoa.',
        combatantId: leaderCharacter.id,
      }),
    });
    assert.equal(unauthorizedAction.status, 403);

    const playerAction = await fetch(`${baseUrl}/api/adventures/session-api-test/actions`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer player-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        action: 'Borin examina a sala.',
        combatantId: attachedPlayerCharacter.id,
      }),
    });
    assert.equal(playerAction.status, 200);
    const actionBody = await playerAction.json();
    assert.equal(actionBody.adventure.character.id, attachedPlayerCharacter.id);
    assert.equal(
      actionBody.adventure.messages.at(-2).actorCombatantId,
      attachedPlayerCharacter.id,
    );

    const forbiddenResponse = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/invites`, {
      method: 'POST',
      headers: { authorization: 'Bearer player-token' },
    });
    assert.equal(forbiddenResponse.status, 403);

    const participantsResponse = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/participants`, {
      headers: { authorization: 'Bearer player-token' },
    });
    assert.equal(participantsResponse.status, 200);
    const participants = await participantsResponse.json();
    assert.equal(participants.participants.length, 2);

    const lockedRosterResponse = await fetch(`${baseUrl}/api/campaigns/campaign-api-test/roster`, {
      headers: { authorization: 'Bearer player-token' },
    });
    const lockedRoster = await lockedRosterResponse.json();
    assert.ok(lockedRoster.roster.finalizedAt);
    assert.equal(
      lockedRoster.roster.characters.find(
        (entry: { character: { id: string } }) => entry.character.id === attachedPlayerCharacter.id,
      ).controller.userId,
      'player-user',
    );
  }, repository, authVerifier, {
    async complete() {
      return JSON.stringify({
        narration: 'Borin examina a sala com cuidado.',
        summary: 'Borin examinou a sala.',
        events: [],
        mechanic: null,
        inventoryChanges: [],
      });
    },
  });
});

test('reports a stale database schema with a useful migration diagnostic', async () => {
  class StaleSchemaRepository extends MemoryGameRepository {
    override async getCampaignRoster(
      _campaignId: string,
      _userId: string,
    ): Promise<CampaignRosterView | undefined> {
      throw new Prisma.PrismaClientKnownRequestError(
        'The column does not exist.',
        {
          code: 'P2022',
          clientVersion: 'test',
          meta: {
            modelName: 'Campaign',
            column: 'characterAssignmentsLockedAt',
          },
        },
      );
    }
  }
  const repository = new StaleSchemaRepository();
  const character = createPlayerCharacter(defaultRules, validCharacter, 'stale-schema-character');
  assert.ok(character.character);
  await repository.createCombatant(character.character, defaultRules, 'test-user');
  await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'stale-schema-campaign',
    sessionId: 'stale-schema-session',
    campaignName: 'Campanha',
    theme: 'Aventura',
    characterId: character.character.id,
    characterIds: [character.character.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Início',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/campaigns/stale-schema-campaign/roster`);
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.match(body.error, /esquema do banco está desatualizado/);
  }, repository);
});

test('enforces a per-user daily AI quota in memory mode', async () => {
  const repository = new MemoryGameRepository();

  assert.equal(await repository.consumeAiQuota('owner-a', 2), true);
  assert.equal(await repository.consumeAiQuota('owner-a', 2), true);
  assert.equal(await repository.consumeAiQuota('owner-a', 2), false);
  assert.equal(await repository.consumeAiQuota('owner-b', 2), true);
});

test('limits AI-backed requests to five per minute per user', async () => {
  const repository = new MemoryGameRepository();

  await withServer(async (baseUrl) => {
    const request = () => fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'A aventura',
        characterId: 'missing-character',
        theme: 'Uma jornada de teste.',
      }),
    });

    for (let index = 0; index < 5; index += 1) {
      const response = await request();
      assert.equal(response.status, 400);
    }

    const limitedResponse = await request();
    assert.equal(limitedResponse.status, 429);
  }, repository);
});

test('exposes new Supabase-defined skills and accepts them during character creation', async () => {
  const customRules = structuredClone(defaultRules);
  customRules.skills.push({
    code: 'esquiva',
    name: 'Esquiva',
    description: 'Evitar golpes e perigos imediatos.',
    defaultAttributeCode: 'reflexos',
    minRank: 0,
    maxRank: 4,
    maxAtCreation: 2,
    sortOrder: 14,
  });
  const repository = new MemoryGameRepository(customRules);

  await withServer(async (baseUrl) => {
    const rulesResponse = await fetch(`${baseUrl}/api/rules/default`);
    const rulesBody = await rulesResponse.json();
    assert.equal(rulesBody.rules.skills.length, 14);

    const response = await fetch(`${baseUrl}/api/characters`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...validCharacter,
        skills: { ...validCharacter.skills, luta: 0, esquiva: 1 },
      }),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.character.skills.esquiva, 1);
  }, repository);
});

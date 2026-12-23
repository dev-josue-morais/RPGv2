import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import type { AuthVerifier } from '../auth.js';
import { defaultRules } from '../../shared/game/rules.js';
import { MemoryGameRepository } from './repository.js';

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
): Promise<T> {
  const server = createApp({
    repository,
    authVerifier,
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

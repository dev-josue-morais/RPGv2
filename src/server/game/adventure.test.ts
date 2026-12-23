import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import type { AiMessage, AiProvider } from './ai-provider.js';
import { AiProviderError } from './ai-provider.js';
import { createApp } from '../app.js';
import { defaultRules } from '../../shared/game/rules.js';
import { createPlayerCharacter } from './engine.js';
import { MemoryGameRepository } from './repository.js';

const draft = {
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
    acrobacia: 0,
    furtividade: 1,
    pontaria: 1,
    percepcao: 1,
    sobrevivencia: 0,
    investigacao: 0,
    medicina: 0,
    conhecimento: 0,
    persuasao: 1,
    enganacao: 0,
    intimidacao: 0,
  },
};

const opening = JSON.stringify({
  narration: 'A chuva cai sobre os portões de Valedouro.',
  summary: 'Ayla chega a Valedouro durante uma tempestade.',
  events: [{ type: 'LOCATION', title: 'Valedouro', description: 'Uma cidade sob chuva.' }],
  combatant: {
    name: 'Guarda Nilo',
    kind: 'NPC',
    description: 'Um sentinela vigia a entrada da cidade.',
    personality: 'Cauteloso e cansado.',
    objective: 'Manter a cidade segura.',
    level: 1,
    attributes: {
      potencia: 2,
      reflexos: 2,
      vigor: 2,
      intelecto: 1,
      presenca: 1,
    },
    skills: {
      atletismo: 1,
      luta: 1,
      acrobacia: 0,
      furtividade: 0,
      pontaria: 0,
      percepcao: 1,
      sobrevivencia: 0,
      investigacao: 0,
      medicina: 0,
      conhecimento: 0,
      persuasao: 0,
      enganacao: 1,
      intimidacao: 0,
    },
    armorBonus: 0,
    shieldBonus: 0,
  },
});

type AiReply = string | ((messages: AiMessage[]) => string);

class ScriptedAiProvider implements AiProvider {
  readonly requests: AiMessage[][] = [];

  constructor(private readonly replies: AiReply[]) {}

  async complete(messages: AiMessage[]): Promise<string> {
    this.requests.push(structuredClone(messages));
    const reply = this.replies.shift();
    if (reply === undefined) {
      throw new Error('No scripted AI reply remains.');
    }
    return typeof reply === 'function' ? reply(messages) : reply;
  }
}

async function withAdventureServer<T>(
  repository: MemoryGameRepository,
  aiProvider: AiProvider,
  run: (baseUrl: string) => Promise<T>,
): Promise<T> {
  const server = createApp({
    repository,
    aiProvider,
    authVerifier: async () => ({ id: 'test-user' }),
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

async function addCharacter(repository: MemoryGameRepository): Promise<string> {
  const result = createPlayerCharacter(defaultRules, draft, 'hero-ayla');
  assert.ok(result.character);
  await repository.createCombatant(result.character, defaultRules, 'test-user');
  return result.character.id;
}

function planReply(value: Record<string, unknown>): string {
  return JSON.stringify(value);
}

test('runs a campaign from its opening through checks, combat, inventory, and continued context', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  let attackPromptSummary = '';
  let inventoryPromptSummary = '';
  let inventoryPromptHasAttack = false;
  const ai = new ScriptedAiProvider([
    opening,
    planReply({
      narration: 'Nilo estreita os olhos ao ouvir seu pedido.',
      summary: 'Ayla pede passagem a Nilo, o guarda de Valedouro.',
      events: [],
      mechanic: {
        type: 'check',
        attributeCode: 'presenca',
        skillCode: 'persuasao',
        difficultyCode: 'routine',
        reason: 'Convencer Nilo a abrir os portões.',
      },
    }),
    planReply({
      narration: 'Com a passagem aberta, a aventura segue até a praça.',
      summary: 'Ayla convenceu Nilo e entrou em Valedouro.',
      events: [{ type: 'DECISION', title: 'Entrada em Valedouro', description: 'Nilo abriu os portões.' }],
    }),
    (messages) => {
      const context = JSON.parse(messages[1].content) as {
        player: { id: string };
        otherCombatants: Array<{ id: string }>;
        summary: string;
      };
      attackPromptSummary = context.summary;
      return planReply({
        narration: 'Ayla avança com a lâmina curta.',
        summary: 'Ayla entrou em combate com Nilo.',
        events: [],
        mechanic: {
          type: 'attack',
          attackerId: context.player.id,
          targetId: context.otherCombatants[0].id,
          weaponCode: 'short_blade',
          distance: 'ENGAGED',
        },
      });
    },
    planReply({
      narration: 'O confronto termina e a chuva começa a diminuir.',
      summary: 'Ayla enfrentou Nilo no portão de Valedouro.',
      events: [{ type: 'CONSEQUENCE', title: 'O confronto', description: 'A tensão no portão aumentou.' }],
    }),
    (messages) => {
      const context = JSON.parse(messages[1].content) as {
        summary: string;
        recentMessages: Array<{ content: string }>;
      };
      inventoryPromptSummary = context.summary;
      inventoryPromptHasAttack = context.recentMessages.some((message) =>
        message.content.includes('Ataco o guarda'),
      );
      return planReply({
        narration: 'Entre as pedras, Ayla encontra uma tocha seca.',
        summary: 'Ayla encontrou uma tocha após o confronto.',
        events: [{ type: 'REWARD', title: 'Tocha seca', description: 'Um recurso encontrado nas pedras.' }],
        inventoryChanges: [{ operation: 'ADD', name: 'Tocha seca', quantity: 1, reason: 'Encontrada no portão.' }],
      });
    },
    planReply({
      narration: 'A tocha agora está guardada para a próxima etapa da jornada.',
      summary: 'Ayla guarda uma tocha seca para explorar a cidade.',
      events: [],
    }),
  ]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const createResponse = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'As chuvas de Valedouro',
        characterId,
        theme: 'Fantasia de mistério em uma cidade antiga.',
      }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json() as {
      adventure: {
        campaign: { id: string };
        session: { id: string };
        combatants: unknown[];
      };
    };
    const sessionId = created.adventure.session.id;
    await repository.upsertCampaignItem(
      created.adventure.campaign.id,
      'test-user',
      {
        name: 'Tocha seca',
        description: 'Uma tocha seca encontrada nas pedras.',
        category: 'Equipamento',
        isActive: true,
      },
    );
    assert.equal(created.adventure.combatants.length, 2);
    assert.equal(await repository.getAdventure(sessionId, 'another-user'), undefined);
    assert.deepEqual(await repository.listAdventures('another-user'), []);

    const firstAction = await fetch(`${baseUrl}/api/adventures/${sessionId}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'Tento convencer o guarda a abrir os portões.', combatantId: characterId }),
    });
    assert.equal(firstAction.status, 200);
    const afterCheck = await firstAction.json() as {
      adventure: {
        messages: Array<{ role: string; mechanics: Array<{ type: string; dieResult?: number; total?: number; modifier?: number }> }>;
      };
    };
    const check = afterCheck.adventure.messages.at(-1)?.mechanics[0];
    assert.equal(check?.type, 'CHECK');
    assert.ok(check?.dieResult && check.dieResult >= 1 && check.dieResult <= 20);
    assert.equal(check?.total, (check?.dieResult ?? 0) + (check?.modifier ?? 0));

    const secondAction = await fetch(`${baseUrl}/api/adventures/${sessionId}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'Ataco o guarda com minha lâmina curta.', combatantId: characterId }),
    });
    assert.equal(secondAction.status, 200);
    const afterAttack = await secondAction.json() as {
      adventure: {
        combatants: Array<{ id: string; currentHp: number }>;
        messages: Array<{ mechanics: Array<{ type: string; targetHpAfter?: number }> }>;
      };
    };
    const attack = afterAttack.adventure.messages.at(-1)?.mechanics[0];
    assert.equal(attack?.type, 'ATTACK');
    const target = afterAttack.adventure.combatants.find((combatant) => combatant.id !== characterId);
    assert.equal(target?.currentHp, attack?.targetHpAfter);

    const thirdAction = await fetch(`${baseUrl}/api/adventures/${sessionId}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'Procuro algo útil nas pedras do portão.', combatantId: characterId }),
    });
    assert.equal(thirdAction.status, 200);

    const getResponse = await fetch(`${baseUrl}/api/adventures/${sessionId}`);
    const loaded = await getResponse.json() as {
      adventure: {
        messages: Array<{ role: string; mechanics: Array<{ type: string }> }>;
        inventory: Array<{ name: string; quantity: number }>;
        events: Array<{ title: string }>;
        session: { summary: string };
      };
    };
    assert.equal(loaded.adventure.messages.length, 8);
    assert.equal(loaded.adventure.messages[0].role, 'PLAYER');
    assert.equal(loaded.adventure.messages[1].role, 'GM');
    assert.ok(loaded.adventure.messages.some((message) =>
      message.mechanics.some((mechanic) => mechanic.type === 'ATTACK'),
    ));
    assert.deepEqual(loaded.adventure.inventory.map(({ name, quantity }) => ({ name, quantity })), [
      { name: 'Tocha seca', quantity: 1 },
    ]);
    assert.ok(loaded.adventure.events.some((event) => event.title === 'Guarda Nilo'));
    assert.equal(loaded.adventure.session.summary, 'Ayla guarda uma tocha seca para explorar a cidade.');
    assert.equal(attackPromptSummary, 'Ayla convenceu Nilo e entrou em Valedouro.');
    assert.equal(inventoryPromptSummary, 'Ayla enfrentou Nilo no portão de Valedouro.');
    assert.equal(inventoryPromptHasAttack, true);

    const listResponse = await fetch(`${baseUrl}/api/adventures`);
    const list = await listResponse.json() as { adventures: Array<{ sessionId: string }> };
    assert.ok(list.adventures.some((item) => item.sessionId === sessionId));
  });
});

test('returns a friendly error and creates no campaign after one malformed JSON repair', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);

  await withAdventureServer(
    repository,
    new ScriptedAiProvider(['not json', 'still not json']),
    async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'A jornada',
        characterId,
        theme: 'Aventura de fantasia.',
      }),
    });
    const body = await response.json() as { error: string };

    assert.equal(response.status, 502);
    assert.match(body.error, /formato esperado/);
    assert.deepEqual(await repository.listAdventures('test-user'), []);
    },
  );
});

test('returns an actionable friendly message when the provider is unavailable', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const unavailable: AiProvider = {
    async complete() {
      throw new AiProviderError('transport details', 'O Mestre IA está indisponível no momento. Tente novamente.');
    },
  };

  await withAdventureServer(repository, unavailable, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'A jornada',
        characterId,
        theme: 'Aventura de fantasia.',
      }),
    });
    const body = await response.json() as { error: string };

    assert.equal(response.status, 503);
    assert.match(body.error, /indisponível/);
    assert.ok(!JSON.stringify(body).includes('transport details'));
  });
});

test('does not execute or save a mechanical suggestion outside the active rules', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const invalidSuggestion = JSON.stringify({
    narration: 'Ayla procura uma saída.',
    summary: 'Ayla procura uma saída no mercado.',
    events: [],
    mechanic: {
      type: 'check',
      attributeCode: 'presenca',
      skillCode: 'skill_inventada',
      difficultyCode: 'routine',
      reason: 'Encontrar uma saída.',
    },
  });
  const ai = new ScriptedAiProvider([
    JSON.stringify({
      narration: 'Ayla chega ao mercado.',
      summary: 'Ayla está no mercado.',
      events: [],
      combatant: null,
    }),
    invalidSuggestion,
    invalidSuggestion,
  ]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'O mercado antigo',
        characterId,
        theme: 'Aventura de fantasia.',
      }),
    });
    const created = await response.json() as { adventure: { session: { id: string } } };
    const actionResponse = await fetch(
      `${baseUrl}/api/adventures/${created.adventure.session.id}/actions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'Procuro uma saída.', combatantId: characterId }),
      },
    );

    assert.equal(actionResponse.status, 502);
    const state = await repository.getAdventure(created.adventure.session.id, 'test-user');
    assert.equal(state?.state.messages.length, 2);
  });
});

test('supplies exact event, distance, and stat bounds to the AI', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const ai = new ScriptedAiProvider([
    opening,
    planReply({
      narration: 'Ayla segue pela estrada.',
      summary: 'Ayla segue pela estrada.',
      events: [],
      mechanic: null,
      combatant: null,
      inventoryChanges: [],
    }),
  ]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'A estrada antiga',
        characterId,
        theme: 'Uma jornada pela floresta.',
      }),
    });
    const created = await response.json() as { adventure: { session: { id: string } } };
    const actionResponse = await fetch(
      `${baseUrl}/api/adventures/${created.adventure.session.id}/actions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'Sigo pela estrada.', combatantId: characterId }),
      },
    );
    const context = JSON.parse(ai.requests[1][1].content) as {
      response: {
        events: { allowedTypes: string[] };
        mechanic: {
          allowedForms: Array<null | { type?: string; distanceValues?: string[] }>;
        };
        combatant: {
          valueBounds: {
            level: { integer: boolean; minimum: number; maximum: number };
            armorBonus: { integer: boolean; minimum: number; maximum: number };
            shieldBonus: { integer: boolean; minimum: number; maximum: number };
          };
        };
      };
      rules: {
        attributes: Array<{ code: string; minValue: number; maxValue: number }>;
        skills: Array<{ code: string; minRank: number; maxRank: number }>;
      };
    };

    assert.equal(actionResponse.status, 200);
    assert.deepEqual(context.response.events.allowedTypes, [
      'LOCATION',
      'NPC',
      'MONSTER',
      'MISSION',
      'DECISION',
      'CONSEQUENCE',
      'REWARD',
    ]);
    assert.deepEqual(context.response.mechanic.allowedForms[2], {
      type: 'attack',
      requiredFields: ['attackerId', 'targetId', 'weaponCode', 'distance'],
      distanceValues: ['ENGAGED', 'NEAR', 'FAR'],
      idsAndWeaponCodeMustComeFrom: 'supplied context and rules',
    });
    assert.deepEqual(context.response.combatant.valueBounds, {
      level: { integer: true, minimum: 1, maximum: 100 },
      armorBonus: { integer: true, minimum: 0, maximum: 3 },
      shieldBonus: { integer: true, minimum: 0, maximum: 1 },
    });
    assert.deepEqual(context.rules.attributes[0], {
      code: 'potencia',
      name: 'Potência',
      minValue: 0,
      maxValue: 5,
    });
    assert.equal(context.rules.skills[0].minRank, 0);
    assert.equal(context.rules.skills[0].maxRank, 4);
  });
});

test('repairs a missing check field before rolling or saving the action', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const ai = new ScriptedAiProvider([
    opening,
    planReply({
      narration: 'Ayla tenta convencer o guarda.',
      summary: 'Ayla conversa com o guarda.',
      events: [],
      mechanic: {
        type: 'check',
        skillCode: 'persuasao',
        difficultyCode: 'routine',
        reason: 'Convencer o guarda.',
      },
      combatant: null,
      inventoryChanges: [],
    }),
    planReply({
      narration: 'Ayla conversa com o guarda.',
      summary: 'Ayla conversa com o guarda.',
      events: [],
      mechanic: null,
      combatant: null,
      inventoryChanges: [],
    }),
  ]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'O portão',
        characterId,
        theme: 'Uma cidade murada.',
      }),
    });
    const created = await response.json() as { adventure: { session: { id: string } } };
    const actionResponse = await fetch(
      `${baseUrl}/api/adventures/${created.adventure.session.id}/actions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'Tento convencer o guarda.', combatantId: characterId }),
      },
    );
    const state = await repository.getAdventure(created.adventure.session.id, 'test-user');

    assert.equal(actionResponse.status, 200);
    assert.equal(ai.requests.length, 3);
    assert.match(
      ai.requests[2][ai.requests[2].length - 1].content,
      /attributeCode/,
    );
    assert.equal(state?.state.messages.length, 4);
    assert.deepEqual(state?.state.messages[3].mechanics, []);
  });
});

test('repairs an invalid NPC kind before creating the adventure', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const invalidOpening = planReply({
    narration: 'Ayla chega a uma vila.',
    summary: 'Ayla chega a uma vila.',
    events: [],
    combatant: {
      name: 'Guardião',
      kind: 'MONSTRO',
    },
  });
  const ai = new ScriptedAiProvider([
    invalidOpening,
    planReply({
      narration: 'Ayla chega a uma vila sem encontrar ninguém.',
      summary: 'Ayla chegou a uma vila.',
      events: [],
      combatant: null,
    }),
  ]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'A vila',
        characterId,
        theme: 'Uma vila isolada.',
      }),
    });

    assert.equal(response.status, 201);
    assert.equal(ai.requests.length, 2);
  });
});

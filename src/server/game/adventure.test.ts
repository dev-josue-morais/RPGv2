import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import type { AiMessage, AiProvider } from './ai-provider.js';
import { AiProviderError } from './ai-provider.js';
import { createApp } from '../app.js';
import { defaultRules } from '../../shared/game/rules.js';
import { pendingItemMechanics } from '../../shared/game/items.js';
import { defaultProgressionRules } from '../../shared/game/progression.js';
import { createPlayerCharacter } from './engine.js';
import { validateCreatureProposal } from './creature-validation.js';
import {
  MemoryGameRepository,
  PrismaGameRepository,
  type AdventureCombatantInput,
  type AdventureInventoryChange,
  type AppendAdventureTurnInput,
} from './repository.js';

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

function inventoryTurn(
  sessionId: string,
  combatantId: string,
  requestId: string,
  inventoryChanges: AdventureInventoryChange[],
): AppendAdventureTurnInput {
  return {
    ownerId: 'test-user',
    sessionId,
    activeCombatantId: combatantId,
    rules: defaultRules,
    playerAction: 'Examino os suprimentos.',
    narration: 'Os suprimentos são reorganizados.',
    summary: 'A equipe reorganizou os suprimentos.',
    events: [],
    mechanics: [],
    inventoryChanges,
    combatantUpdates: [],
    requestId,
  };
}

function persistedAdventureRecord(
  characterIds: string[],
  items: Array<Record<string, unknown>> = [],
  inventoryRows: Array<Record<string, unknown>> = [],
) {
  return {
    id: 'postgres-multi-session',
    theme: 'Uma jornada.',
    summary: 'A jornada começou.',
    currentScene: 'A jornada começa.',
    status: 'ACTIVE' as const,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    gameMinutes: 0,
    clockVersion: 1,
    campaign: {
      id: 'postgres-multi-campaign',
      name: 'Grupo persistente',
      currencyName: 'Moedas',
      ruleSet: defaultRules,
      combatants: characterIds.map((id) => ({
        id,
        name: id,
        kind: 'PLAYER' as const,
        level: 1,
        currentHp: 10,
        maxHp: 10,
        armorBonus: 0,
        shieldBonus: 0,
        attributes: defaultRules.attributes.map(({ code }) => ({ code, value: 1 })),
        skills: defaultRules.skills.map(({ code }) => ({ code, rank: 0 })),
        inventory: inventoryRows
          .filter((item) => item.combatantId === id)
          .map((item) => ({
            id: item.id as string,
            name: item.name as string,
            quantity: item.quantity as number,
            state: item.state as string,
            catalogItemId: item.catalogItemId as string | null,
            weightGrams: item.weightGrams as number | null,
            liquidDensityGramsPerLiter: item.liquidDensityGramsPerLiter as number | null,
            liquidQuantity: item.liquidQuantity as number | null,
            liquidCapacity: item.liquidCapacity as number | null,
            liquidType: item.liquidType as string | null,
            contaminated: item.contaminated as boolean,
          })),
        hunger: 100,
        thirst: 100,
        survivalDamageMinutes: 0,
        experience: 0,
        attributePoints: 0,
        skillPoints: 0,
      })),
      items,
      wallets: characterIds.map((combatantId) => ({
        combatantId,
        balanceBronze: 0n,
        movements: [],
      })),
      economyRules: null,
      economySettings: {
        diamondWeightGrams: 1,
        goldWeightGrams: 1,
        silverWeightGrams: 1,
        bronzeWeightGrams: 1,
        defaultSalePercent: 80,
        carryCapacityRules: null,
        version: 1,
      },
      survivalRules: null,
      survivalRulesVersion: 1,
      progressionRules: null,
      progressionRulesVersion: 1,
    },
    messages: [],
    events: [],
    creatureInstances: [],
  };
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
        maxStack: 99,
        itemType: 'GENERAL',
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
        attributes: Array<{ code: string; minValue: number; npcMaxValue: number }>;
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
      level: { integer: true, minimum: 1, maximum: 30 },
      armorBonus: { integer: true, minimum: 0, maximum: 3 },
      shieldBonus: { integer: true, minimum: 0, maximum: 1 },
    });
    assert.deepEqual(context.rules.attributes[0], {
      code: 'potencia',
      name: 'Potência',
      minValue: 0,
      npcMaxValue: 5,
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

test('persists campaign-scoped creature snapshots, isolates private context, and replays creation idempotently', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const openingWithoutCreature = planReply({
    narration: 'Ayla alcança a estrada.',
    summary: 'Ayla iniciou a viagem.',
    events: [],
    combatant: null,
  });
  const creatureTurn = planReply({
    narration: 'Uma curandeira aparece à margem da estrada.',
    summary: 'Ayla encontrou uma curandeira.',
    events: [],
    combatant: {
      name: 'Iria',
      kind: 'NPC',
      description: 'Uma curandeira viajante.',
      personality: 'Gentil e reservada.',
      objective: 'Encontrar sua família.',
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
        enganacao: 0,
        intimidacao: 0,
      },
      armorBonus: 0,
      shieldBonus: 0,
      details: {
        information: {
          public: 'Uma viajante prestativa.',
          masterPrivate: 'Iria é procurada por um inimigo.',
          aiContext: 'Iria evita falar sobre a família.',
        },
      },
    },
    inventoryChanges: [],
  });
  const ai = new ScriptedAiProvider([openingWithoutCreature, creatureTurn]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const createdResponse = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'A estrada',
        characterId,
        theme: 'Uma viagem.',
      }),
    });
    const created = await createdResponse.json() as {
      adventure: { session: { id: string } };
    };
    const requestId = 'creature-create-request-01';
    const actionResponse = await fetch(
      `${baseUrl}/api/adventures/${created.adventure.session.id}/actions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'Peço ajuda à viajante.',
          combatantId: characterId,
          requestId,
        }),
      },
    );
    const actionResult = await actionResponse.json() as {
      adventure: {
        creatureInstances: Array<{
          snapshot: {
            information: Record<string, unknown>;
            behavior: { kind: string };
          };
        }>;
      };
    };
    const replayResponse = await fetch(
      `${baseUrl}/api/adventures/${created.adventure.session.id}/actions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'Peço ajuda à viajante.',
          combatantId: characterId,
          requestId,
        }),
      },
    );
    const replay = await replayResponse.json() as {
      adventure: { creatureInstances: unknown[] };
    };
    const stored = await repository.getAdventure(created.adventure.session.id, 'test-user');
    const library = await repository.listCampaignCreatures(
      stored!.state.campaign.id,
      'test-user',
    );

    assert.equal(createdResponse.status, 201);
    assert.equal(actionResponse.status, 200);
    assert.equal(replayResponse.status, 200);
    assert.equal(ai.requests.length, 2);
    assert.equal(actionResult.adventure.creatureInstances.length, 1);
    assert.deepEqual(actionResult.adventure.creatureInstances[0].snapshot.information, {
      public: 'Uma viajante prestativa.',
    });
    assert.deepEqual(actionResult.adventure.creatureInstances[0].snapshot.behavior, { kind: 'NPC' });
    assert.equal('rewards' in actionResult.adventure.creatureInstances[0].snapshot, false);
    assert.equal(replay.adventure.creatureInstances.length, 1);
    assert.equal(library.length, 1);
    assert.equal(library[0].snapshot.information.public, 'Uma viajante prestativa.');
    assert.equal(stored?.creatureContexts[0].name, 'Iria');
    assert.equal(stored?.creatureContexts[0].aiContext, 'Iria evita falar sobre a família.');
    assert.equal(
      JSON.stringify(stored?.creatureContexts).includes('procurada por um inimigo'),
      false,
    );
    assert.equal(
      JSON.stringify(actionResult.adventure).includes('procurada por um inimigo'),
      false,
    );
    const firstSpawn = await repository.instantiateCampaignCreature(
      created.adventure.session.id,
      'test-user',
      library[0].id,
      'creature-spawn-request-01',
    );
    const spawnReplay = await repository.instantiateCampaignCreature(
      created.adventure.session.id,
      'test-user',
      library[0].id,
      'creature-spawn-request-01',
    );
    const secondSpawn = await repository.instantiateCampaignCreature(
      created.adventure.session.id,
      'test-user',
      library[0].id,
      'creature-spawn-request-02',
    );
    assert.equal(firstSpawn.state.creatureInstances.length, 2);
    assert.equal(spawnReplay.state.creatureInstances.length, 2);
    assert.equal(secondSpawn.state.creatureInstances.length, 3);
    assert.equal(new Set(secondSpawn.state.creatureInstances.map((instance) => instance.combatantId)).size, 3);
    assert.equal(new Set(secondSpawn.state.creatureInstances.map((instance) => instance.id)).size, 3);
    await assert.rejects(
      repository.listCampaignCreatures(stored!.state.campaign.id, 'other-user'),
      /Você não participa desta campanha/,
    );
    const otherRepository = new MemoryGameRepository();
    const otherCharacterId = await addCharacter(otherRepository);
    const otherAdventure = await otherRepository.createAdventure({
      ownerId: 'test-user',
      campaignId: 'creature-isolation-campaign',
      sessionId: 'creature-isolation-session',
      campaignName: 'Outra campanha',
      theme: 'Uma jornada diferente.',
      characterId: otherCharacterId,
      characterIds: [otherCharacterId],
      mode: 'solo',
      rules: defaultRules,
      playerMessage: 'Começa.',
      openingNarration: 'A jornada começa.',
      summary: 'Uma aventura independente.',
      events: [],
    });
    await assert.rejects(
      otherRepository.instantiateCampaignCreature(
        otherAdventure.state.session.id,
        'test-user',
        library[0].id,
        'cross-campaign-creature-request',
      ),
      /não existe na biblioteca desta campanha/,
    );
  });
});

test('serializes concurrent memory requests so one request creates only one creature instance', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const created = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'creature-race-campaign',
    sessionId: 'creature-race-session',
    campaignName: 'Encontro',
    theme: 'Uma estrada.',
    characterId,
    characterIds: [characterId],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A estrada começa.',
    summary: 'Ayla iniciou a viagem.',
    events: [],
  });
  const creatureData = JSON.parse(opening).combatant as Record<string, unknown>;
  const validated = validateCreatureProposal(
    creatureData,
    defaultRules,
    defaultProgressionRules,
    [],
    'racing-creature',
  );
  const requestId = 'creature-race-request-01';
  const combatant: AdventureCombatantInput = {
    sheet: validated.sheet,
    description: validated.snapshot.identity.description,
    personality: 'Cauteloso.',
    objective: 'Proteger a estrada.',
    requestId,
    snapshot: validated.snapshot,
  };
  const action = {
    ...inventoryTurn(created.state.session.id, characterId, requestId, []),
    newCombatant: combatant,
  };

  const results = await Promise.all([
    repository.appendAdventureTurn(action),
    repository.appendAdventureTurn(action),
  ]);
  const persisted = await repository.getAdventure(created.state.session.id, 'test-user');

  assert.equal(results[0].state.creatureInstances.length, 1);
  assert.equal(results[1].state.creatureInstances.length, 1);
  assert.equal(persisted?.state.creatureInstances.length, 1);
  assert.equal(persisted?.state.combatants.filter((item) => item.kind === 'NPC').length, 1);
});

test('aggregates repeated item additions and replays without spending stock twice', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const created = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'inventory-aggregate-campaign',
    sessionId: 'inventory-aggregate-session',
    campaignName: 'Estoque agregado',
    theme: 'Uma jornada.',
    characterId,
    characterIds: [characterId],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });
  const item = await repository.upsertCampaignItem(created.state.campaign.id, 'test-user', {
    name: 'Ração',
    description: 'Uma porção.',
    category: 'Alimento',
    maxStack: 10,
    itemType: 'FOOD',
    availableQuantity: 2,
    isActive: true,
  });
  const input = inventoryTurn(created.state.session.id, characterId, 'grant-rations-1', [
    { operation: 'ADD', catalogItemId: item.id, quantity: 1 },
    { operation: 'ADD', catalogItemId: item.id, quantity: 1 },
  ]);

  const first = await repository.appendAdventureTurn(input);
  const replay = await repository.appendAdventureTurn(input);

  assert.equal(first.state.combatantInventories[characterId][0].quantity, 2);
  assert.equal(replay.state.combatantInventories[characterId][0].quantity, 2);
  assert.equal(
    replay.state.campaignItems.find((candidate) => candidate.id === item.id)?.availableQuantity,
    0,
  );
});

test('the adventure service validates repeated AI additions against the aggregate stock request', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const ai = new ScriptedAiProvider([
    opening,
    planReply({
      narration: 'Ayla encontra duas porções de ração.',
      summary: 'Ayla encontrou duas porções de ração.',
      events: [],
      inventoryChanges: [
        { operation: 'ADD', name: 'Ração', quantity: 1, reason: 'Encontrada.' },
        { operation: 'ADD', name: 'Ração', quantity: 1, reason: 'Encontrada.' },
      ],
    }),
    planReply({
      narration: 'Ayla guarda as porções.',
      summary: 'Ayla guardou as duas porções.',
      events: [],
    }),
  ]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const createResponse = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'Rações da jornada',
        characterId,
        theme: 'Uma jornada.',
      }),
    });
    const created = await createResponse.json() as {
      adventure: { campaign: { id: string }; session: { id: string } };
    };
    const item = await repository.upsertCampaignItem(created.adventure.campaign.id, 'test-user', {
      name: 'Ração',
      description: 'Uma porção.',
      category: 'Alimento',
      maxStack: 10,
      itemType: 'FOOD',
      availableQuantity: 2,
      isActive: true,
    });
    const actionResponse = await fetch(
      `${baseUrl}/api/adventures/${created.adventure.session.id}/actions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'Procuro alimentos.', combatantId: characterId }),
      },
    );
    const result = await actionResponse.json() as {
      adventure: {
        inventory: Array<{ catalogItemId?: string; quantity: number }>;
        campaignItems: Array<{ id: string; availableQuantity?: number }>;
      };
    };

    assert.equal(actionResponse.status, 200);
    assert.equal(result.adventure.inventory.find((entry) => entry.catalogItemId === item.id)?.quantity, 2);
    assert.equal(result.adventure.campaignItems.find((entry) => entry.id === item.id)?.availableQuantity, 0);
  });
});

test('concurrent grants cannot exceed the remaining campaign stock', async () => {
  const repository = new MemoryGameRepository();
  const firstCharacterId = await addCharacter(repository);
  const secondCharacter = createPlayerCharacter(
    defaultRules,
    { ...draft, name: 'Borin' },
    'hero-borin',
  );
  assert.ok(secondCharacter.character);
  await repository.createCombatant(secondCharacter.character, defaultRules, 'test-user');
  const created = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'inventory-concurrent-campaign',
    sessionId: 'inventory-concurrent-session',
    campaignName: 'Estoque concorrente',
    theme: 'Uma jornada.',
    characterId: firstCharacterId,
    characterIds: [firstCharacterId, secondCharacter.character.id],
    mode: 'group',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });
  const item = await repository.upsertCampaignItem(created.state.campaign.id, 'test-user', {
    name: 'Tocha de reserva',
    description: 'Uma tocha.',
    category: 'Equipamento',
    maxStack: 10,
    itemType: 'GENERAL',
    availableQuantity: 1,
    isActive: true,
  });

  const results = await Promise.allSettled([
    repository.appendAdventureTurn(inventoryTurn(
      created.state.session.id,
      firstCharacterId,
      'torch-grant-a',
      [{ operation: 'ADD', catalogItemId: item.id, quantity: 1 }],
    )),
    repository.appendAdventureTurn(inventoryTurn(
      created.state.session.id,
      secondCharacter.character.id,
      'torch-grant-b',
      [{ operation: 'ADD', catalogItemId: item.id, quantity: 1 }],
    )),
  ]);
  const latest = await repository.getAdventure(created.state.session.id, 'test-user');
  const quantityGranted = Object.values(latest!.state.combatantInventories)
    .flat()
    .filter((inventoryItem) => inventoryItem.catalogItemId === item.id)
    .reduce((quantity, inventoryItem) => quantity + inventoryItem.quantity, 0);

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(quantityGranted, 1);
  assert.equal(
    latest?.state.campaignItems.find((candidate) => candidate.id === item.id)?.availableQuantity,
    0,
  );
});

test('rejects an aggregate item grant above stock without changing inventory', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const created = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'inventory-overstock-campaign',
    sessionId: 'inventory-overstock-session',
    campaignName: 'Estoque insuficiente',
    theme: 'Uma jornada.',
    characterId,
    characterIds: [characterId],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });
  const item = await repository.upsertCampaignItem(created.state.campaign.id, 'test-user', {
    name: 'Erva rara',
    description: 'Uma erva.',
    category: 'Alimento',
    maxStack: 10,
    itemType: 'FOOD',
    availableQuantity: 1,
    isActive: true,
  });

  await assert.rejects(repository.appendAdventureTurn(inventoryTurn(
    created.state.session.id,
    characterId,
    'rare-herb-overstock',
    [
      { operation: 'ADD', catalogItemId: item.id, quantity: 1 },
      { operation: 'ADD', catalogItemId: item.id, quantity: 1 },
    ],
  )));
  const latest = await repository.getAdventure(created.state.session.id, 'test-user');
  assert.deepEqual(latest?.state.combatantInventories[characterId], []);
  assert.equal(
    latest?.state.campaignItems.find((candidate) => candidate.id === item.id)?.availableQuantity,
    1,
  );
});

test('memory inventory can be removed entirely and rejects an unknown item ID', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const created = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'inventory-maintenance-campaign',
    sessionId: 'inventory-maintenance-session',
    campaignName: 'Inventário consistente',
    theme: 'Uma jornada.',
    characterId,
    characterIds: [characterId],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });
  const item = await repository.upsertCampaignItem(created.state.campaign.id, 'test-user', {
    name: 'Bandagem',
    description: 'Uma bandagem.',
    category: 'Equipamento',
    maxStack: 10,
    itemType: 'GENERAL',
    availableQuantity: 2,
    isActive: true,
  });
  await repository.appendAdventureTurn(inventoryTurn(
    created.state.session.id,
    characterId,
    'inventory-maintenance-grant',
    [{ operation: 'ADD', catalogItemId: item.id, quantity: 2 }],
  ));
  const afterRemoval = await repository.updateCharacterInventory(
    created.state.campaign.id,
    created.state.session.id,
    'test-user',
    characterId,
    item.id,
    0,
    'NORMAL',
    'Remoção total',
  );

  assert.deepEqual(afterRemoval.combatantInventories[characterId], []);
  await assert.rejects(repository.upsertCampaignItem(
    created.state.campaign.id,
    'test-user',
    {
      id: 'nonexistent-catalog-item',
      name: 'Item fantasma',
      description: '',
      category: 'Geral',
      maxStack: 1,
      itemType: 'GENERAL',
      isActive: true,
    },
  ), (error: unknown) =>
    error instanceof Error && 'statusCode' in error && error.statusCode === 404,
  );
});

test('configured initial kit is granted once to every selected player from campaign stock', async () => {
  const repository = new MemoryGameRepository();
  const bootstrapId = await addCharacter(repository);
  await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'initial-kit-campaign',
    sessionId: 'initial-kit-bootstrap-session',
    campaignName: 'Kit inicial',
    theme: 'Uma jornada.',
    characterId: bootstrapId,
    characterIds: [bootstrapId],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });
  const item = await repository.upsertCampaignItem('initial-kit-campaign', 'test-user', {
    name: 'Ração de viagem',
    description: 'Uma porção.',
    category: 'Alimento',
    maxStack: 10,
    itemType: 'FOOD',
    availableQuantity: 5,
    isActive: true,
  });
  await repository.updateSurvivalRules('initial-kit-campaign', 'test-user', {
    initialKitEnabled: true,
    initialKit: [{ catalogItemName: item.name, quantity: 2 }],
  });
  const selectedIds = ['kit-player-a', 'kit-player-b'];
  for (const [index, id] of selectedIds.entries()) {
    const player = createPlayerCharacter(
      defaultRules,
      { ...draft, name: `Kit Player ${index + 1}` },
      id,
    );
    assert.ok(player.character);
    await repository.createCombatant(player.character, defaultRules, 'test-user');
  }

  const created = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'initial-kit-campaign',
    sessionId: 'initial-kit-group-session',
    campaignName: 'Kit inicial',
    theme: 'Uma jornada em grupo.',
    characterId: selectedIds[0],
    characterIds: selectedIds,
    mode: 'group',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });

  for (const id of selectedIds) {
    assert.equal(
      created.state.combatantInventories[id].find((entry) => entry.catalogItemId === item.id)?.quantity,
      2,
    );
  }
  assert.equal(
    created.state.campaignItems.find((candidate) => candidate.id === item.id)?.availableQuantity,
    1,
  );
});

test('invalid character IDs are not silently dropped by adventure creation', async () => {
  const repository = new MemoryGameRepository();
  const characterId = await addCharacter(repository);
  const ai = new ScriptedAiProvider([opening]);

  await withAdventureServer(repository, ai, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/adventures`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        campaignName: 'IDs inválidos',
        characterId,
        characterIds: [characterId, null],
        theme: 'Uma jornada.',
      }),
    });

    assert.equal(response.status, 400);
    assert.equal(ai.requests.length, 0);
    assert.deepEqual(await repository.listAdventures('test-user'), []);
  });
});

test('PostgreSQL adventure creation associates every selected character and creates every wallet', async () => {
  const characterIds = ['pg-hero-a', 'pg-hero-b'];
  const writes: { linkedIds: string[]; walletCharacterIds: string[] } = {
    linkedIds: [],
    walletCharacterIds: [],
  };
  const transaction = {
    combatant: {
      findMany: async () => characterIds.map((id) => ({
        id,
        kind: 'PLAYER',
        campaignId: null,
        ruleSetId: defaultRules.id,
        ownerId: 'test-user',
      })),
      updateMany: async (args: { where: { id: { in: string[] } } }) => {
        writes.linkedIds = [...args.where.id.in];
        return { count: args.where.id.in.length };
      },
    },
    campaign: {
      create: async (args: { data: { id: string } }) => ({
        id: args.data.id,
        survivalRules: null,
      }),
    },
    campaignParticipant: { create: async () => undefined },
    characterWallet: {
      createMany: async (args: {
        data: Array<{ campaignId: string; combatantId: string; balanceBronze: bigint }>;
      }) => {
        writes.walletCharacterIds = args.data.map((wallet) => wallet.combatantId);
        return { count: args.data.length };
      },
    },
    campaignItem: { findMany: async () => [] },
    adventureSession: { create: async () => undefined },
    adventureMessage: { createMany: async () => undefined },
    storyEvent: { create: async () => undefined },
  };
  const repository = Object.create(PrismaGameRepository.prototype) as PrismaGameRepository;
  Object.defineProperty(repository, 'storageMode', { value: 'supabase' });
  Object.defineProperty(repository, 'prisma', {
    value: {
      $transaction: async (operation: (client: never) => Promise<unknown>) =>
        operation(transaction as never),
    },
  });
  Object.defineProperty(repository, 'loadAdventure', {
    value: async () => persistedAdventureRecord(characterIds) as never,
  });

  const result = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'postgres-multi-campaign',
    sessionId: 'postgres-multi-session',
    campaignName: 'Grupo persistente',
    theme: 'Uma jornada.',
    characterId: characterIds[0],
    characterIds,
    mode: 'group',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
  });

  assert.deepEqual(writes.linkedIds, characterIds);
  assert.deepEqual(writes.walletCharacterIds, characterIds);
  assert.deepEqual(result.state.combatants.map((character) => character.id), characterIds);
  assert.deepEqual(Object.keys(result.state.wallets).sort(), [...characterIds].sort());
});

test('PostgreSQL creates the campaign creature, immutable version, and adventure instance in one transaction', async () => {
  const characterId = 'pg-creature-player';
  const validated = validateCreatureProposal(
    JSON.parse(opening).combatant,
    defaultRules,
    defaultProgressionRules,
    [],
    'pg-creature-combatant',
  );
  const requestId = 'pg-creature-request-01';
  const creature: AdventureCombatantInput = {
    sheet: validated.sheet,
    description: validated.snapshot.identity.description,
    personality: 'Cauteloso.',
    objective: 'Proteger a passagem.',
    requestId,
    snapshot: validated.snapshot,
  };
  const writes: Array<{ kind: string; data: Record<string, unknown> }> = [];
  let transactionCount = 0;
  let storedRecord: ReturnType<typeof persistedAdventureRecord>;
  const transaction = {
    combatant: {
      findMany: async () => [{
        id: characterId,
        kind: 'PLAYER',
        campaignId: null,
        ruleSetId: defaultRules.id,
        ownerId: 'test-user',
      }],
      updateMany: async () => ({ count: 1 }),
      create: async (args: { data: Record<string, unknown> }) => {
        writes.push({ kind: 'combatant', data: args.data });
        return undefined;
      },
    },
    campaign: {
      create: async (args: { data: { id: string } }) => ({
        id: args.data.id,
        survivalRules: null,
      }),
    },
    campaignParticipant: { create: async () => undefined },
    characterWallet: { createMany: async () => ({ count: 1 }) },
    campaignItem: { findMany: async () => [] },
    adventureSession: { create: async () => undefined },
    campaignCreature: {
      create: async (args: { data: Record<string, unknown> }) => {
        writes.push({ kind: 'creature', data: args.data });
        return undefined;
      },
    },
    campaignCreatureVersion: {
      create: async (args: { data: Record<string, unknown> }) => {
        writes.push({ kind: 'version', data: args.data });
        return undefined;
      },
    },
    adventureCreatureInstance: {
      create: async (args: { data: Record<string, unknown> }) => {
        writes.push({ kind: 'instance', data: args.data });
        return undefined;
      },
    },
    gameAction: {
      create: async (args: { data: Record<string, unknown> }) => {
        writes.push({ kind: 'gameAction', data: args.data });
        return undefined;
      },
    },
    adventureMessage: { createMany: async () => ({ count: 2 }) },
    storyEvent: { create: async () => undefined },
  };
  const repository = Object.create(PrismaGameRepository.prototype) as PrismaGameRepository;
  Object.defineProperty(repository, 'storageMode', { value: 'supabase' });
  Object.defineProperty(repository, 'prisma', {
    value: {
      $transaction: async (operation: (client: never) => Promise<unknown>) => {
        transactionCount += 1;
        return operation(transaction as never);
      },
    },
  });
  storedRecord = persistedAdventureRecord([characterId]);

  const pendingLoad = async () => {
    const instanceWrite = writes.find((write) => write.kind === 'instance');
    assert.ok(instanceWrite);
    (storedRecord.creatureInstances as Array<Record<string, unknown>>).push({
      id: instanceWrite.data.id,
      campaignId: instanceWrite.data.campaignId,
      adventureId: instanceWrite.data.adventureId,
      creatureId: instanceWrite.data.creatureId,
      creatureVersionId: instanceWrite.data.creatureVersionId,
      combatantId: instanceWrite.data.combatantId,
      requestId: instanceWrite.data.requestId,
      snapshot: instanceWrite.data.snapshot,
      runtimeState: instanceWrite.data.runtimeState,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    return storedRecord;
  };
  Object.defineProperty(repository, 'loadAdventure', { value: pendingLoad });

  const result = await repository.createAdventure({
    ownerId: 'test-user',
    campaignId: 'postgres-multi-campaign',
    sessionId: 'postgres-multi-session',
    campaignName: 'Criatura transacional',
    theme: 'Uma jornada.',
    characterId,
    characterIds: [characterId],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começa.',
    openingNarration: 'A jornada começa.',
    summary: 'A jornada começou.',
    events: [],
    combatant: creature,
  });
  const creatureWrite = writes.find((write) => write.kind === 'creature');
  const versionWrite = writes.find((write) => write.kind === 'version');
  const instanceWrite = writes.find((write) => write.kind === 'instance');

  assert.equal(transactionCount, 1);
  assert.ok(creatureWrite && versionWrite && instanceWrite);
  assert.equal(versionWrite.data.creatureId, creatureWrite.data.id);
  assert.equal(instanceWrite.data.creatureId, creatureWrite.data.id);
  assert.equal(instanceWrite.data.creatureVersionId, versionWrite.data.id);
  assert.equal(instanceWrite.data.requestId, requestId);
  assert.equal(result.state.creatureInstances.length, 1);
  assert.equal('masterPrivate' in result.state.creatureInstances[0].snapshot.information, false);
});

test('PostgreSQL concurrent inventory grants use a conditional stock decrement', async () => {
  const characterIds = ['pg-stock-hero-a', 'pg-stock-hero-b'];
  const itemRow = {
    id: 'pg-stock-item',
    campaignId: 'postgres-multi-campaign',
    name: 'Tocha',
    description: 'Uma tocha.',
    category: 'Equipamento',
    weight: null,
    weightGrams: null,
    basePriceBronze: null,
    sellPercent: null,
    maxStack: 10,
    itemType: 'GENERAL',
    liquidDensityGramsPerLiter: null,
    globalEntryId: null,
    globalSourceVersion: null,
    catalogCopyId: null,
    mechanics: pendingItemMechanics,
    availableQuantity: 2,
    properties: null,
    isActive: true,
  };
  let stock = 2;
  const inventoryRows: Array<Record<string, unknown>> = [];
  const transaction = {
    adventureSession: {
      findUnique: async () => ({
        id: 'postgres-multi-session',
        campaignId: 'postgres-multi-campaign',
        status: 'ACTIVE',
        gameMinutes: 0,
        clockVersion: 1,
        campaign: {
          characterAssignmentsLockedAt: null,
          ruleSet: { version: defaultRules.version },
          survivalRules: { enabled: false },
        },
      }),
      update: async () => undefined,
    },
    campaignParticipant: {
      findUnique: async () => ({ id: 'pg-leader', role: 'LEADER', status: 'ACTIVE' }),
    },
    combatant: {
      findFirst: async (args: { where: { id: string } }) => ({ id: args.where.id }),
    },
    $queryRaw: async () => [],
    adventureActionRequest: {
      findUnique: async () => null,
      create: async () => undefined,
    },
    combatantUpdateMany: async () => ({ count: 1 }),
    campaignItem: {
      findMany: async () => [{ ...itemRow, availableQuantity: stock }],
      updateMany: async (args: {
        where: { availableQuantity: { gte: number } };
        data: { availableQuantity: { decrement: number } };
      }) => {
        if (stock < args.where.availableQuantity.gte) return { count: 0 };
        stock -= args.data.availableQuantity.decrement;
        return { count: 1 };
      },
    },
    adventureInventoryItem: {
      findMany: async (args: { where: { combatantId: string } }) =>
        inventoryRows.filter((item) => item.combatantId === args.where.combatantId),
      deleteMany: async (args: { where: { combatantId: string } }) => {
        for (let index = inventoryRows.length - 1; index >= 0; index -= 1) {
          if (inventoryRows[index].combatantId === args.where.combatantId) {
            inventoryRows.splice(index, 1);
          }
        }
        return { count: 0 };
      },
      createMany: async (args: { data: Array<Record<string, unknown>> }) => {
        inventoryRows.push(...args.data);
        return { count: args.data.length };
      },
    },
    adventureMessage: { createMany: async () => undefined },
    storyEvent: { create: async () => undefined },
    gameAction: { create: async () => undefined },
    adventureCombat: { findFirst: async () => null },
  };
  const repository = Object.create(PrismaGameRepository.prototype) as PrismaGameRepository;
  Object.defineProperty(repository, 'storageMode', { value: 'supabase' });
  Object.defineProperty(repository, 'prisma', {
    value: {
      $transaction: async (operation: (client: never) => Promise<unknown>) =>
        operation(transaction as never),
    },
  });
  Object.defineProperty(repository, 'loadAdventure', {
    value: async () =>
      persistedAdventureRecord(characterIds, [{ ...itemRow, availableQuantity: stock }], inventoryRows) as never,
  });
  const append = (combatantId: string, requestId: string) =>
    repository.appendAdventureTurn(inventoryTurn(
      'postgres-multi-session',
      combatantId,
      requestId,
      [
        { operation: 'ADD', catalogItemId: itemRow.id, quantity: 1 },
        { operation: 'ADD', catalogItemId: itemRow.id, quantity: 1 },
      ],
    ));

  const results = await Promise.allSettled([
    append(characterIds[0], 'pg-stock-request-a'),
    append(characterIds[1], 'pg-stock-request-b'),
  ]);
  const granted = inventoryRows.reduce(
    (quantity, item) => quantity + (item.quantity as number),
    0,
  );

  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(granted, 2);
  assert.equal(stock, 0);
});

test('PostgreSQL inventory removal deletes the zero-quantity row', async () => {
  const characterId = 'pg-remove-hero';
  const itemId = 'pg-remove-item';
  const itemRow = {
    id: itemId,
    campaignId: 'postgres-multi-campaign',
    name: 'Bandagem',
    description: 'Uma bandagem.',
    category: 'Equipamento',
    weight: null,
    weightGrams: null,
    basePriceBronze: null,
    sellPercent: null,
    maxStack: 10,
    itemType: 'GENERAL',
    liquidDensityGramsPerLiter: null,
    globalEntryId: null,
    globalSourceVersion: null,
    catalogCopyId: null,
    mechanics: pendingItemMechanics,
    availableQuantity: null,
    properties: null,
    isActive: true,
  };
  const inventoryRow = {
    id: 'pg-inventory-row',
    combatantId: characterId,
    catalogItemId: itemId,
    name: itemRow.name,
    quantity: 2,
    state: 'NORMAL',
    weightGrams: null,
    liquidDensityGramsPerLiter: null,
    liquidQuantity: null,
    liquidCapacity: null,
    liquidType: null,
    contaminated: false,
  };
  let rowExists = true;
  const transaction = {
    adventureSession: {
      findFirst: async () => ({ id: 'postgres-multi-session' }),
    },
    campaignItem: { findFirst: async () => itemRow },
    adventureInventoryItem: {
      findFirst: async () => rowExists ? inventoryRow : null,
      deleteMany: async () => {
        rowExists = false;
        return { count: 1 };
      },
    },
    itemMovement: { create: async () => undefined },
  };
  const repository = Object.create(PrismaGameRepository.prototype) as PrismaGameRepository;
  Object.defineProperty(repository, 'storageMode', { value: 'supabase' });
  Object.defineProperty(repository, 'prisma', {
    value: {
      campaignParticipant: {
        findFirst: async () => ({
          id: 'pg-leader',
          role: 'LEADER',
          campaignId: 'postgres-multi-campaign',
        }),
      },
      combatant: { findFirst: async () => ({ id: characterId }) },
      $transaction: async (operation: (client: never) => Promise<unknown>) =>
        operation(transaction as never),
    },
  });
  Object.defineProperty(repository, 'loadAdventure', {
    value: async () =>
      persistedAdventureRecord(
        [characterId],
        [itemRow],
        rowExists ? [inventoryRow] : [],
      ) as never,
  });

  const state = await repository.updateCharacterInventory(
    'postgres-multi-campaign',
    'postgres-multi-session',
    'test-user',
    characterId,
    itemId,
    0,
    'NORMAL',
    'Remoção total',
  );

  assert.equal(rowExists, false);
  assert.deepEqual(state.combatantInventories[characterId], []);
});

test('PostgreSQL item upsert rejects an unknown ID instead of reporting success', async () => {
  const repository = Object.create(PrismaGameRepository.prototype) as PrismaGameRepository;
  Object.defineProperty(repository, 'prisma', {
    value: {
      campaignParticipant: {
        findUnique: async () => ({ status: 'ACTIVE', role: 'LEADER' }),
      },
      campaignItem: { findFirst: async () => null },
    },
  });

  await assert.rejects(repository.upsertCampaignItem(
    'postgres-multi-campaign',
    'test-user',
    {
      id: 'missing-postgres-item',
      name: 'Item inexistente',
      description: '',
      category: 'Geral',
      maxStack: 1,
      itemType: 'GENERAL',
      isActive: true,
    },
  ), (error: unknown) =>
    error instanceof Error && 'statusCode' in error && error.statusCode === 404,
  );
});

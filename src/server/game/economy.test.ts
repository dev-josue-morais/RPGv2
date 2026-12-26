import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import type { AuthVerifier } from '../auth.js';
import {
  calculateCarryLoad,
  coinsFromBronze,
  salePriceInBronze,
} from '../../shared/game/economy.js';
import { createPlayerCharacter } from './engine.js';
import { defaultRules } from '../../shared/game/rules.js';
import { CampaignAccessError, MemoryGameRepository } from './repository.js';

const characterDraft = {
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

async function createTestAdventure() {
  const repository = new MemoryGameRepository();
  const result = createPlayerCharacter(defaultRules, characterDraft, 'economy-hero');
  assert.ok(result.character);
  const character = result.character;
  await repository.createCombatant(character, defaultRules, 'leader-user');
  const adventure = await repository.createAdventure({
    ownerId: 'leader-user',
    campaignId: 'economy-campaign',
    sessionId: 'economy-session',
    campaignName: 'Economia de teste',
    theme: 'Mercado',
    characterId: character.id,
    characterIds: [character.id],
    mode: 'solo',
    rules: defaultRules,
    playerMessage: 'Começar',
    openingNarration: 'A aventura começa.',
    summary: '',
    events: [],
  });
  return { repository, adventure, character };
}

test('converts bronze using the configured denominations and floors sale prices', () => {
  assert.deepEqual(coinsFromBronze(100_000n), {
    diamond: '0',
    gold: '10',
    silver: '0',
    bronze: '0',
  });
  assert.equal(salePriceInBronze(101n, 80), 80n);
  assert.equal(salePriceInBronze(1n, 80), 0n);
});

test('calculates load only when item weights and capacity rules are configured', () => {
  const coinWeights = { diamond: 5, gold: 10, silver: 8, bronze: 6 };
  const rules = {
    attributeCode: 'vigor',
    baseCapacityGrams: 1_000,
    gramsPerAttributePoint: 100,
    comfortablePercent: 50,
    elevatedPercent: 75,
    overloadedPercent: 100,
    allowOverload: false,
    maxLoadPercent: 100,
  };
  const load = calculateCarryLoad(
    [{ quantity: 1, weightGrams: 1_200 }],
    100n,
    coinWeights,
    { vigor: 2 },
    rules,
  );
  assert.equal(load.weightGrams, 1_208);
  assert.equal(load.capacityGrams, 1_200);
  assert.equal(load.status, 'OVER_CAPACITY');
  assert.equal(
    calculateCarryLoad(
      [{ quantity: 1 }],
      0n,
      coinWeights,
      { vigor: 2 },
      rules,
    ).status,
    'WEIGHT_INCOMPLETE',
  );
  assert.equal(
    calculateCarryLoad([], 0n, coinWeights, {}, undefined).status,
    'UNCONFIGURED',
  );
});

test('manual wallet adjustments are leader-only and idempotent by requestId', async () => {
  const { repository, adventure, character } = await createTestAdventure();
  const now = new Date();
  await repository.createCampaignInvite(
    adventure.state.campaign.id,
    'leader-user',
    'economy-invite-token',
    new Date(now.getTime() + 60_000),
    now,
  );
  await repository.acceptCampaignInvite('economy-invite-token', 'player-user', now);

  await assert.rejects(
    repository.updateCharacterWallet(
      adventure.state.campaign.id,
      adventure.state.session.id,
      'player-user',
      character.id,
      '1000',
      'RECEIVE',
      'Recompensa',
      'grant-0001',
    ),
    (error: unknown) => error instanceof CampaignAccessError && error.statusCode === 403,
  );

  const first = await repository.updateCharacterWallet(
    adventure.state.campaign.id,
    adventure.state.session.id,
    'leader-user',
    character.id,
    '1000',
    'RECEIVE',
    'Recompensa',
    'grant-0001',
  );
  const replay = await repository.updateCharacterWallet(
    adventure.state.campaign.id,
    adventure.state.session.id,
    'leader-user',
    character.id,
    '1000',
    'RECEIVE',
    'Recompensa',
    'grant-0001',
  );
  assert.equal(first.wallets[character.id].balanceBronze, '1000');
  assert.equal(replay.wallets[character.id].balanceBronze, '1000');
  await assert.rejects(
    repository.updateCharacterWallet(
      adventure.state.campaign.id,
      adventure.state.session.id,
      'leader-user',
      character.id,
      '2000',
      'RECEIVE',
      'Recompensa',
      'grant-0001',
    ),
    (error: unknown) => error instanceof CampaignAccessError && error.statusCode === 409,
  );
});

test('purchase request replay and concurrent duplicate requests cannot double charge', async () => {
  const { repository, adventure, character } = await createTestAdventure();
  const campaignId = adventure.state.campaign.id;
  const sessionId = adventure.state.session.id;
  const item = await repository.upsertCampaignItem(campaignId, 'leader-user', {
    name: 'Poção',
    description: '',
    category: 'CONSUMÍVEL',
    weightGrams: 20,
    basePriceBronze: '250',
    maxStack: 10,
    itemType: 'CONSUMABLE',
    availableQuantity: 5,
    isActive: true,
  });
  const funded = await repository.updateCharacterWallet(
    campaignId,
    sessionId,
    'leader-user',
    character.id,
    '1000',
    'RECEIVE',
    'Saldo inicial',
    'grant-0002',
  );
  assert.equal(funded.wallets[character.id].balanceBronze, '1000');

  const purchase = () => repository.purchaseItem(
    campaignId,
    sessionId,
    'leader-user',
    character.id,
    item.id,
    2,
    'purchase-0001',
  );
  const [first, replay] = await Promise.all([purchase(), purchase()]);
  assert.equal(first.wallets[character.id].balanceBronze, '500');
  assert.equal(replay.wallets[character.id].balanceBronze, '500');
  assert.equal(first.combatantInventories[character.id][0].quantity, 2);
  assert.equal(first.campaignItems[0].availableQuantity, 3);
  await assert.rejects(
    repository.purchaseItem(campaignId, sessionId, 'leader-user', character.id, item.id, 1, 'purchase-0001'),
    (error: unknown) => error instanceof CampaignAccessError && error.statusCode === 409,
  );
});

test('campaign item edits retain omitted properties and reject a max stack below carried quantity', async () => {
  const { repository, adventure, character } = await createTestAdventure();
  const campaignId = adventure.state.campaign.id;
  const sessionId = adventure.state.session.id;
  const item = await repository.upsertCampaignItem(campaignId, 'leader-user', {
    name: 'Elixir',
    description: 'Elixir antigo.',
    category: 'CONSUMÍVEL',
    basePriceBronze: '1',
    maxStack: 5,
    itemType: 'CONSUMABLE',
    availableQuantity: 3,
    properties: { kind: 'DRINK', hydration: 25, legacyMix: 'herbal' },
    isActive: true,
  });
  await repository.updateCharacterWallet(
    campaignId,
    sessionId,
    'leader-user',
    character.id,
    '10',
    'RECEIVE',
    'Saldo inicial',
    'grant-item-edit',
  );
  await repository.purchaseItem(
    campaignId,
    sessionId,
    'leader-user',
    character.id,
    item.id,
    2,
    'purchase-item-edit',
  );

  const { properties: _properties, mechanics: _mechanics, ...itemWithoutPayload } = item;
  const edited = await repository.upsertCampaignItem(campaignId, 'leader-user', {
    ...itemWithoutPayload,
    name: 'Elixir atualizado',
  });
  assert.deepEqual(edited.properties, item.properties);
  assert.deepEqual(edited.mechanics, item.mechanics);

  await assert.rejects(
    repository.upsertCampaignItem(campaignId, 'leader-user', {
      ...edited,
      maxStack: 1,
    }),
    (error: unknown) => error instanceof CampaignAccessError && error.statusCode === 409,
  );
});

test('different concurrent purchases cannot overspend or oversell stock', async () => {
  const { repository, adventure, character } = await createTestAdventure();
  const campaignId = adventure.state.campaign.id;
  const sessionId = adventure.state.session.id;
  const item = await repository.upsertCampaignItem(campaignId, 'leader-user', {
    name: 'Mapa',
    description: '',
    category: 'EQUIPAMENTO',
    basePriceBronze: '250',
    maxStack: 10,
    itemType: 'GENERAL',
    availableQuantity: 3,
    isActive: true,
  });
  await repository.updateCharacterWallet(
    campaignId,
    sessionId,
    'leader-user',
    character.id,
    '1000',
    'RECEIVE',
    'Saldo inicial',
    'grant-0003',
  );
  const buy = (requestId: string) => repository.purchaseItem(
    campaignId,
    sessionId,
    'leader-user',
    character.id,
    item.id,
    2,
    requestId,
  );
  const results = await Promise.allSettled([buy('purchase-0002'), buy('purchase-0003')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const state = await repository.getAdventure(sessionId, 'leader-user');
  assert.ok(state);
  assert.equal(state.state.wallets[character.id].balanceBronze, '500');
  assert.equal(state.state.combatantInventories[character.id][0].quantity, 2);
  assert.equal(state.state.campaignItems[0].availableQuantity, 1);
});

test('direct inventory API cannot grant stock; purchases remain the authorized acquisition path', async () => {
  const { repository, adventure, character } = await createTestAdventure();
  const campaignId = adventure.state.campaign.id;
  const sessionId = adventure.state.session.id;
  const item = await repository.upsertCampaignItem(campaignId, 'leader-user', {
    name: 'Ração',
    description: '',
    category: 'ALIMENTO',
    basePriceBronze: '100',
    maxStack: 5,
    itemType: 'CONSUMABLE',
    availableQuantity: 3,
    isActive: true,
  });
  await repository.updateCharacterWallet(
    campaignId,
    sessionId,
    'leader-user',
    character.id,
    '1000',
    'RECEIVE',
    'Saldo inicial',
    'grant-direct-inventory',
  );
  const authVerifier: AuthVerifier = async (token) =>
    token === 'leader-token' ? { id: 'leader-user' } : undefined;
  const server = createApp({ repository, authVerifier }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const post = (path: string, body: Record<string, unknown>) => fetch(
    `http://127.0.0.1:${address.port}/api/adventures/${sessionId}/${path}`,
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer leader-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );

  try {
    const directGrantFromEmpty = await post('inventory', {
      combatantId: character.id,
      itemId: item.id,
      quantity: 1,
    });
    assert.equal(directGrantFromEmpty.status, 409);

    const purchase = await post('purchase', {
      combatantId: character.id,
      itemId: item.id,
      quantity: 2,
      requestId: 'purchase-direct-inventory-a',
    });
    assert.equal(purchase.status, 200);

    const directGrant = await post('inventory', {
      combatantId: character.id,
      itemId: item.id,
      quantity: 3,
    });
    assert.equal(directGrant.status, 409);

    const reduction = await post('inventory', {
      combatantId: character.id,
      itemId: item.id,
      quantity: 1,
      reason: 'Uso de uma unidade',
    });
    assert.equal(reduction.status, 200);

    const secondPurchase = await post('purchase', {
      combatantId: character.id,
      itemId: item.id,
      quantity: 1,
      requestId: 'purchase-direct-inventory-b',
    });
    assert.equal(secondPurchase.status, 200);

    const state = await repository.getAdventure(sessionId, 'leader-user');
    assert.ok(state);
    assert.equal(state.state.combatantInventories[character.id][0].quantity, 2);
    assert.equal(state.state.campaignItems.find((campaignItem) => campaignItem.id === item.id)?.availableQuantity, 0);
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('wallet endpoint requires requestId and prevents players from granting money', async () => {
  const { repository, adventure, character } = await createTestAdventure();
  const now = new Date();
  await repository.createCampaignInvite(
    adventure.state.campaign.id,
    'leader-user',
    'economy-api-invite',
    new Date(now.getTime() + 60_000),
    now,
  );
  await repository.acceptCampaignInvite('economy-api-invite', 'player-user', now);
  const authVerifier: AuthVerifier = async (token) =>
    token === 'leader-token' ? { id: 'leader-user' } :
      token === 'player-token' ? { id: 'player-user' } : undefined;
  const server = createApp({ repository, authVerifier }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}/api/adventures/${adventure.state.session.id}/wallet`;
  const postWallet = (token: string, body: Record<string, unknown>) => fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  try {
    const withoutRequestId = await postWallet('leader-token', {
      combatantId: character.id,
      amountBronze: '1000',
      kind: 'RECEIVE',
      reason: 'Recompensa',
    });
    assert.equal(withoutRequestId.status, 400);
    const purchaseWithoutRequestId = await fetch(
      `http://127.0.0.1:${address.port}/api/adventures/${adventure.state.session.id}/purchase`,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer leader-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ combatantId: character.id, itemId: 'missing-item', quantity: 1 }),
      },
    );
    assert.equal(purchaseWithoutRequestId.status, 400);

    const playerGrant = await postWallet('player-token', {
      combatantId: character.id,
      amountBronze: '1000',
      kind: 'RECEIVE',
      reason: 'Recompensa',
      requestId: 'player-grant-1',
    });
    assert.equal(playerGrant.status, 403);

    const leaderGrant = await postWallet('leader-token', {
      combatantId: character.id,
      amountBronze: '1000',
      kind: 'RECEIVE',
      reason: 'Recompensa',
      requestId: 'leader-grant-1',
    });
    assert.equal(leaderGrant.status, 200);
    const body = await leaderGrant.json() as { adventure: typeof adventure.state };
    assert.equal(body.adventure.wallets[character.id].balanceBronze, '1000');
  } finally {
    server.close();
    await once(server, 'close');
  }
});

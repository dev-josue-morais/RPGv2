import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AiProviderError,
  OpenAiCompatibleProvider,
  createAiProviderFromEnvironment,
} from './ai-provider.js';

const config = {
  provider: 'openai-compatible',
  model: 'configured-model',
  apiKey: 'server-only-key',
  baseUrl: 'https://ai.example.test/v1/',
  timeoutMs: 30000,
};

test('uses configured provider URL and keeps its API key in the server request', async () => {
  let requestedUrl = '';
  let authorization = '';
  let requestedModel = '';
  const provider = new OpenAiCompatibleProvider(config, async (input, init) => {
    requestedUrl = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    const body = JSON.parse(String(init?.body)) as { model: string };
    requestedModel = body.model;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"narration":"abertura"}' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });

  const result = await provider.complete([{ role: 'user', content: 'test' }]);

  assert.equal(requestedUrl, 'https://ai.example.test/v1/chat/completions');
  assert.equal(authorization, 'Bearer server-only-key');
  assert.equal(requestedModel, 'configured-model');
  assert.equal(result, '{"narration":"abertura"}');
});

test('uses AI_API_URL when AI_BASE_URL is not set', async () => {
  const keys = [
    'AI_PROVIDER',
    'AI_MODEL',
    'AI_API_KEY',
    'AI_BASE_URL',
    'AI_API_URL',
    'AI_TIMEOUT_MS',
  ] as const;
  const originalValues = new Map(
    keys.map((key) => [key, process.env[key]]),
  );
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';

  process.env.AI_PROVIDER = 'openai-compatible';
  process.env.AI_MODEL = 'configured-model';
  process.env.AI_API_KEY = 'server-only-key';
  delete process.env.AI_BASE_URL;
  process.env.AI_API_URL = 'https://ai.example.test/v1';
  process.env.AI_TIMEOUT_MS = '30000';
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"narration":"ok"}' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  try {
    await createAiProviderFromEnvironment().complete([
      { role: 'user', content: 'test' },
    ]);
    assert.equal(requestedUrl, 'https://ai.example.test/v1/chat/completions');
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      const originalValue = originalValues.get(key);
      if (originalValue === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = originalValue;
      }
    }
  }
});

test('does not expose provider errors or credentials in its friendly failure', async () => {
  const provider = new OpenAiCompatibleProvider(config, async () => {
    throw new Error('server-only-key leaked by the transport');
  });

  await assert.rejects(
    provider.complete([{ role: 'user', content: 'test' }]),
    (error: unknown) => {
      assert.ok(error instanceof AiProviderError);
      assert.ok(!error.publicMessage.includes(config.apiKey));
      return true;
    },
  );
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AuthServiceUnavailableError,
  createSupabaseAuthVerifier,
} from './auth.js';
import { parseSignupResponse } from '../shared/auth-signup.js';

test('validates access tokens with the Supabase user endpoint', async () => {
  let requestUrl = '';
  let requestHeaders = new Headers();
  const verify = createSupabaseAuthVerifier({
    url: 'https://example.supabase.co',
    publishableKey: 'public-key',
    fetcher: async (input, init) => {
      requestUrl = String(input);
      requestHeaders = new Headers(init?.headers);
      return Response.json({ id: 'user-id' });
    },
  });

  assert.deepEqual(await verify('access-token'), { id: 'user-id' });
  assert.equal(requestUrl, 'https://example.supabase.co/auth/v1/user');
  assert.equal(requestHeaders.get('apikey'), 'public-key');
  assert.equal(requestHeaders.get('authorization'), 'Bearer access-token');
});

test('rejects invalid tokens without treating Supabase outages as anonymous users', async () => {
  const unauthorized = createSupabaseAuthVerifier({
    url: 'https://example.supabase.co',
    publishableKey: 'public-key',
    fetcher: async () => new Response(null, { status: 401 }),
  });
  const unavailable = createSupabaseAuthVerifier({
    url: 'https://example.supabase.co',
    publishableKey: 'public-key',
    fetcher: async () => {
      throw new Error('network failure');
    },
  });

  assert.equal(await unauthorized('expired-token'), undefined);
  await assert.rejects(unavailable('access-token'), AuthServiceUnavailableError);
});

test('accepts Supabase signup responses with or without email confirmation', () => {
  assert.deepEqual(
    parseSignupResponse({
      id: 'user-id',
      email: 'player@example.com',
      role: 'authenticated',
    }),
    {},
  );

  const session = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    user: { id: 'user-id' },
  };
  assert.deepEqual(parseSignupResponse(session), { session });
});

test('rejects malformed Supabase signup responses', () => {
  assert.throws(
    () => parseSignupResponse({ message: 'Unexpected payload' }),
    /resposta de cadastro inválida/,
  );
});

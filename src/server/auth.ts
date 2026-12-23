export interface AuthenticatedUser {
  id: string;
}

export type AuthVerifier = (
  accessToken: string | undefined,
) => Promise<AuthenticatedUser | undefined>;

export class AuthServiceUnavailableError extends Error {
  constructor() {
    super('A autenticação está temporariamente indisponível.');
    this.name = 'AuthServiceUnavailableError';
  }
}

export function createSupabaseAuthVerifier(
  options: {
    url?: string;
    publishableKey?: string;
    fetcher?: typeof fetch;
  } = {},
): AuthVerifier {
  const url = options.url ?? process.env.SUPABASE_URL;
  const publishableKey =
    options.publishableKey ?? process.env.SUPABASE_PUBLISHABLE_KEY;
  const fetcher = options.fetcher ?? fetch;

  return async (accessToken) => {
    if (!url || !publishableKey) {
      throw new AuthServiceUnavailableError();
    }
    if (!accessToken) {
      return undefined;
    }

    let response: Response;
    try {
      response = await fetcher(new URL('/auth/v1/user', url), {
        headers: {
          apikey: publishableKey,
          authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      throw new AuthServiceUnavailableError();
    }

    if (response.status === 401 || response.status === 403) {
      return undefined;
    }
    if (!response.ok) {
      throw new AuthServiceUnavailableError();
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new AuthServiceUnavailableError();
    }
    if (!isRecord(body) || typeof body.id !== 'string' || body.id.length === 0) {
      throw new AuthServiceUnavailableError();
    }

    return { id: body.id };
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

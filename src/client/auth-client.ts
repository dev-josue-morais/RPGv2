const sessionStorageKey = 'mestre-de-bolso-auth';

export interface AuthUser {
  id: string;
  email?: string;
}

interface SupabaseSession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user: AuthUser;
}

interface SupabaseConfig {
  url: string;
  publishableKey: string;
}

export function getAuthConfigurationError(): string | undefined {
  return getConfig()
    ? undefined
    : 'Configure VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY para habilitar o acesso.';
}

export async function getCurrentUser(): Promise<AuthUser | undefined> {
  const session = readSession();
  if (!session) {
    return undefined;
  }

  const response = await authRequest('/user', {
    headers: { authorization: `Bearer ${session.access_token}` },
  });
  if (response.status === 401 && session.refresh_token) {
    const refreshed = await refreshSession(session.refresh_token);
    if (!refreshed) {
      return undefined;
    }
    return refreshed.user;
  }
  if (!response.ok) {
    throw new Error('Não foi possível validar sua sessão. Tente novamente.');
  }

  const user = await response.json() as AuthUser;
  if (typeof user.id !== 'string' || user.id.length === 0) {
    throw new Error('O provedor retornou uma sessão inválida.');
  }
  return user;
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  const response = await authRequest('/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const session = await readSessionResponse(response);
  saveSession(session);
  return session.user;
}

export async function signUp(email: string, password: string): Promise<AuthUser | undefined> {
  const response = await authRequest('/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const body: unknown = await readJson(response);
  if (!response.ok) {
    throw new Error(readErrorMessage(body));
  }
  if (isSession(body)) {
    saveSession(body);
    return body.user;
  }
  if (isRecord(body) && isRecord(body.user) && typeof body.user.id === 'string') {
    return undefined;
  }
  throw new Error('O provedor retornou uma resposta de cadastro inválida.');
}

export async function signOut(): Promise<void> {
  const session = readSession();
  try {
    if (session) {
      const response = await authRequest('/logout', {
        method: 'POST',
        headers: { authorization: `Bearer ${session.access_token}` },
      });
      if (!response.ok && response.status !== 401) {
        throw new Error('Não foi possível encerrar a sessão no provedor.');
      }
    }
  } finally {
    sessionStorage.removeItem(sessionStorageKey);
  }
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const session = readSession();
  if (!session) {
    throw new Error('Sua sessão expirou. Entre novamente para continuar.');
  }
  const response = await fetch(input, withAuthorization(init, session.access_token));
  if (response.status !== 401 || !session.refresh_token) {
    return response;
  }

  const refreshed = await refreshSession(session.refresh_token);
  if (!refreshed) {
    throw new Error('Sua sessão expirou. Entre novamente para continuar.');
  }
  return fetch(input, withAuthorization(init, refreshed.access_token));
}

async function refreshSession(refreshToken: string): Promise<SupabaseSession | undefined> {
  const response = await authRequest('/token?grant_type=refresh_token', {
    method: 'POST',
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (response.status === 400 || response.status === 401) {
    sessionStorage.removeItem(sessionStorageKey);
    return undefined;
  }
  const session = await readSessionResponse(response);
  saveSession(session);
  return session;
}

async function readSessionResponse(response: Response): Promise<SupabaseSession> {
  const body: unknown = await readJson(response);
  if (!response.ok) {
    throw new Error(readErrorMessage(body));
  }
  if (!isSession(body)) {
    throw new Error('O provedor de autenticação retornou uma sessão inválida.');
  }
  return body;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error('O provedor de autenticação retornou uma resposta inválida.');
  }
}

function readErrorMessage(value: unknown): string {
  if (isRecord(value)) {
    if (typeof value.msg === 'string') return value.msg;
    if (typeof value.message === 'string') return value.message;
    if (typeof value.error_description === 'string') return value.error_description;
  }
  return 'Não foi possível concluir a autenticação.';
}

function authRequest(path: string, init: RequestInit): Promise<Response> {
  const config = getConfig();
  if (!config) {
    throw new Error(getAuthConfigurationError());
  }
  const headers = new Headers(init.headers);
  headers.set('apikey', config.publishableKey);
  headers.set('content-type', 'application/json');
  return fetch(new URL(`/auth/v1${path}`, config.url), { ...init, headers });
}

function getConfig(): SupabaseConfig | undefined {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  return url && publishableKey ? { url, publishableKey } : undefined;
}

function readSession(): SupabaseSession | undefined {
  const value = sessionStorage.getItem(sessionStorageKey);
  if (!value) {
    return undefined;
  }
  try {
    const session: unknown = JSON.parse(value);
    return isSession(session) ? session : undefined;
  } catch {
    return undefined;
  }
}

function saveSession(session: SupabaseSession): void {
  sessionStorage.setItem(sessionStorageKey, JSON.stringify(session));
}

function withAuthorization(init: RequestInit, accessToken: string): RequestInit {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${accessToken}`);
  return { ...init, headers };
}

function isSession(value: unknown): value is SupabaseSession {
  return (
    isRecord(value) &&
    typeof value.access_token === 'string' &&
    typeof value.refresh_token === 'string' &&
    isRecord(value.user) &&
    typeof value.user.id === 'string'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

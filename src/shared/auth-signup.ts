export interface SignupUser {
  id: string;
  email?: string;
}

export interface SignupSession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user: SignupUser;
}

export function parseSignupResponse(
  value: unknown,
): { session?: SignupSession } {
  if (isSession(value)) {
    return { session: value };
  }

  if (isRecord(value) && typeof value.id === 'string' && value.id.length > 0) {
    return {};
  }

  throw new Error('O provedor retornou uma resposta de cadastro inválida.');
}

function isSession(value: unknown): value is SignupSession {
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

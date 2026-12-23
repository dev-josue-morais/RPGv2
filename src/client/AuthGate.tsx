import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  getAuthConfigurationError,
  getCurrentUser,
  signIn,
  signOut,
  signUp,
  type AuthUser,
} from './auth-client';
import './auth-gate.css';

interface AuthGateProps {
  children: (user: AuthUser, onSignOut: () => void) => ReactNode;
}

export default function AuthGate({ children }: AuthGateProps) {
  const [user, setUser] = useState<AuthUser>();
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    void getCurrentUser()
      .then(setUser)
      .catch((sessionError: unknown) => {
        setError(sessionError instanceof Error
          ? sessionError.message
          : 'Não foi possível validar sua sessão.');
      })
      .finally(() => setChecking(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      if (mode === 'login') {
        setUser(await signIn(email, password));
      } else {
        const signedUpUser = await signUp(email, password);
        if (signedUpUser) {
          setUser(signedUpUser);
        } else {
          setMessage('Conta criada. Confirme seu e-mail e depois entre na conta.');
          setMode('login');
        }
      }
    } catch (submitError) {
      setError(submitError instanceof Error
        ? submitError.message
        : 'Não foi possível autenticar.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    try {
      await signOut();
    } catch (signOutError) {
      setError(signOutError instanceof Error
        ? signOutError.message
        : 'Não foi possível encerrar a sessão.');
    } finally {
      setUser(undefined);
    }
  }

  if (checking) {
    return <main className="auth-shell"><p>Verificando sua sessão…</p></main>;
  }

  if (user) {
    return <>{children(user, () => void handleSignOut())}</>;
  }

  const configurationError = getAuthConfigurationError();
  return (
    <main className="auth-shell">
      <section className="auth-card" aria-labelledby="auth-title">
        <span className="auth-kicker">MESTRE DE BOLSO</span>
        <h1 id="auth-title">{mode === 'login' ? 'Entre na sua conta' : 'Crie sua conta'}</h1>
        <p>Suas fichas e aventuras ficam vinculadas à sua conta.</p>
        {configurationError ? (
          <p className="auth-message" role="alert">{configurationError}</p>
        ) : (
          <form className="auth-form" onSubmit={(event) => void submit(event)}>
            <label>
              E-mail
              <input
                autoComplete="email"
                required
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <label>
              Senha
              <input
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                minLength={8}
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {error && <p className="auth-message" role="alert">{error}</p>}
            {message && <p className="auth-message" role="status">{message}</p>}
            <button type="submit" disabled={busy}>
              {busy
                ? 'Aguarde…'
                : mode === 'login'
                  ? 'Entrar'
                  : 'Criar conta'}
            </button>
            <button
              className="auth-mode-toggle"
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'signup' : 'login');
                setError(undefined);
                setMessage(undefined);
              }}
            >
              {mode === 'login' ? 'Ainda não tenho conta' : 'Já tenho uma conta'}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

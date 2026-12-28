import { useEffect, useState } from 'react';
import CharacterCreator from './CharacterCreator';
import AdventureLobby from './AdventureLobby';
import AdventureGame from './AdventureGame';
import type { AdventureState } from '../shared/game/adventure';
import AuthGate from './AuthGate';
import type { AuthUser } from './auth-client';
import { apiFetch } from './auth-client';
import AdminPanel from './AdminPanel';
import CharacterManager from './CharacterManager';

type AppScreen = 'home' | 'character' | 'characters' | 'lobby' | 'game' | 'admin';

function BrandMark() {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path
        d="M24 3.5 41 10v12.4c0 10.1-7.2 17.5-17 22.1C14.2 39.9 7 32.5 7 22.4V10l17-6.5Z"
        fill="currentColor"
      />
      <path
        d="m24 13 9 5.2v10.4L24 34l-9-5.4V18.2l9-5.2Z"
        stroke="#F5F1E8"
        strokeWidth="2"
      />
      <circle cx="20" cy="21" r="1.5" fill="#F5F1E8" />
      <circle cx="28" cy="21" r="1.5" fill="#F5F1E8" />
      <circle cx="24" cy="26" r="1.5" fill="#F5F1E8" />
    </svg>
  );
}

function CompassMark() {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="12" stroke="currentColor" strokeWidth="1.5" />
      <path d="m20.6 11.4-3 7.2-7.2 3 3-7.2 7.2-3Z" fill="currentColor" />
      <circle cx="16" cy="16" r="1.3" fill="#F5F1E8" />
    </svg>
  );
}

function App() {
  return (
    <AuthGate>
      {(user, onSignOut) => (
        <AuthenticatedApp user={user} onSignOut={onSignOut} />
      )}
    </AuthGate>
  );
}

function AuthenticatedApp({
  user,
  onSignOut,
}: {
  user: AuthUser;
  onSignOut: () => void;
}) {
  const [screen, setScreen] = useState<AppScreen>('home');
  const [lobbyMode, setLobbyMode] = useState<'new' | 'continue'>('new');
  const [activeAdventure, setActiveAdventure] = useState<AdventureState>();
  const [inviteNotice, setInviteNotice] = useState<string>();
  const [returnToGameAfterCharacter, setReturnToGameAfterCharacter] = useState(false);
  const [isAdministrator, setIsAdministrator] = useState(false);

  useEffect(() => {
    void apiFetch('/api/admin/status')
      .then(async (response) => {
        if (!response.ok) return;
        const body = await response.json() as { isAdministrator?: boolean };
        setIsAdministrator(body.isAdministrator === true);
      })
      .catch(() => setIsAdministrator(false));
  }, []);

  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith('#invite=')) {
      return;
    }

    const token = new URLSearchParams(hash.slice(1)).get('invite');
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    if (!token) {
      setInviteNotice('O link de convite não contém um código válido.');
      return;
    }

    let active = true;
    void apiFetch('/api/campaign-invites/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(readResponse<{ campaign: { campaignName: string } }>)
      .then(({ campaign }) => {
        if (active) {
          setInviteNotice(`Você entrou na campanha “${campaign.campaignName}”.`);
          setLobbyMode('continue');
          setScreen('lobby');
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setInviteNotice(error instanceof Error ? error.message : 'Não foi possível aceitar o convite.');
          setLobbyMode('continue');
          setScreen('lobby');
        }
      });

    return () => {
      active = false;
    };
  }, []);

  if (screen === 'admin') {
    return isAdministrator
      ? <AdminPanel onBack={() => setScreen('home')} onSignOut={onSignOut} />
      : (
          <main className="app-shell">
            <p>Acesso administrativo exclusivo.</p>
            <button type="button" onClick={() => setScreen('home')}>Voltar</button>
          </main>
        );
  }

  if (screen === 'character') {
    return (
      <CharacterCreator
        onBack={() => setScreen(returnToGameAfterCharacter ? 'game' : 'home')}
        backLabel={returnToGameAfterCharacter ? 'Voltar à campanha' : 'Voltar ao início'}
        onSignOut={onSignOut}
      />
    );
  }

  if (screen === 'characters') {
    return (
      <CharacterManager
        onBack={() => setScreen('home')}
        onCreateCharacter={() => {
          setReturnToGameAfterCharacter(false);
          setScreen('character');
        }}
        onSignOut={onSignOut}
      />
    );
  }

  if (screen === 'lobby') {
    return (
      <>
      {inviteNotice && (
        <div className="invite-notice" role="status">
          <span>{inviteNotice}</span>
          <button type="button" onClick={() => setInviteNotice(undefined)} aria-label="Fechar aviso">×</button>
        </div>
      )}
      <AdventureLobby
        mode={lobbyMode}
        onBack={() => setScreen('home')}
        onSignOut={onSignOut}
        onCreateCharacter={() => {
          setReturnToGameAfterCharacter(false);
          setScreen('character');
        }}
        onOpenAdventure={(adventure) => {
          setActiveAdventure(adventure);
          setScreen('game');
        }}
      />
      </>
    );
  }

  if (screen === 'game' && activeAdventure) {
    return (
      <AdventureGame
        initialAdventure={activeAdventure}
        currentUserId={user.id}
        onCreateCharacter={() => {
          setReturnToGameAfterCharacter(true);
          setScreen('character');
        }}
        onBack={() => setScreen('lobby')}
        onSignOut={onSignOut}
        onUpdate={setActiveAdventure}
      />
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Mestre de Bolso - início">
          <span className="brand-mark">
            <BrandMark />
          </span>
          <span className="brand-copy">
            <strong>MESTRE DE BOLSO</strong>
            <span>AVENTURAS À SUA MANEIRA</span>
          </span>
        </a>
        <div className="table-status">
          <span className="status-dot" />
          {user.email ?? 'CONTA CONECTADA'}
          <button className="account-signout" type="button" onClick={onSignOut}>
            Sair
          </button>
        </div>
      </header>

      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow">
            <span className="eyebrow-line" />
            UM MUNDO ESPERA POR VOCÊ
          </p>
          <h1 id="hero-title">
            Histórias épicas,
            <br />
            <em>na palma da mão.</em>
          </h1>
          <p className="hero-description">
            Reúna seus heróis, prepare os dados e descubra até onde a sua
            imaginação pode levar a aventura.
          </p>

          <div className="action-list" aria-label="Ações do jogo">
            <button
              className="primary-action"
              type="button"
              onClick={() => {
                setLobbyMode('new');
                setScreen('lobby');
              }}
            >
              <span className="action-symbol">✦</span>
              <span>Criar aventura</span>
              <span className="action-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
            <div className="secondary-actions">
              <button
                className="secondary-action"
                type="button"
                onClick={() => {
                  setLobbyMode('continue');
                  setScreen('lobby');
                }}
              >
                <span className="secondary-icon" aria-hidden="true">
                  ◷
                </span>
                Continuar aventura
                  <span className="soon-label">RETOMAR</span>
              </button>
              <button
                className="secondary-action secondary-action--enabled"
                type="button"
                  onClick={() => setScreen('character')}
              >
                <span className="secondary-icon" aria-hidden="true">
                  ♙
                </span>
                Criar personagem
                <span className="soon-label">COMEÇAR</span>
              </button>
              <button
                className="secondary-action"
                type="button"
                onClick={() => setScreen('characters')}
              >
                <span className="secondary-icon" aria-hidden="true">♟</span>
                Minhas fichas
                <span className="soon-label">GERENCIAR</span>
              </button>
              {isAdministrator && (
                <button
                  className="secondary-action"
                  type="button"
                  onClick={() => setScreen('admin')}
                >
                  <span className="secondary-icon" aria-hidden="true">⚙</span>
                  Administração do Mestre
                  <span className="soon-label">GLOBAL</span>
                </button>
              )}
            </div>
          </div>

          <p className="availability-note">
            <span className="note-sparkle" aria-hidden="true">
              ✧
            </span>
            Escreva suas ações livremente e descubra para onde a história leva.
          </p>
        </div>

        <div className="hero-art" role="img" aria-label="Ilustração de um mapa de fantasia">
          <div className="art-glow" />
          <div className="art-orbit art-orbit-one" />
          <div className="art-orbit art-orbit-two" />
          <div className="map-sheet">
            <div className="map-heading">
              <span>MAPA DE UMA NOVA JORNADA</span>
              <span className="map-heading-star">✳</span>
            </div>
            <div className="map-landscape">
              <div className="mountains" aria-hidden="true">
                <span className="mountain mountain-one" />
                <span className="mountain mountain-two" />
                <span className="mountain mountain-three" />
              </div>
              <svg className="journey-path" viewBox="0 0 340 190" fill="none" aria-hidden="true">
                <path
                  d="M36 155c35-30 47-8 71-32 19-19 2-38 28-51 25-13 30 18 54 2 22-15 2-35 33-46 20-7 34 3 45-9"
                  stroke="#B56B3D"
                  strokeDasharray="3 7"
                  strokeLinecap="round"
                  strokeWidth="2.5"
                />
                <circle cx="36" cy="155" r="5" fill="#B56B3D" />
                <circle cx="267" cy="19" r="5" fill="#B56B3D" />
              </svg>
              <span className="map-pin pin-village" aria-hidden="true">
                ⌂
              </span>
              <span className="map-pin pin-tower" aria-hidden="true">
                ♜
              </span>
              <span className="map-label label-village">Vila do Carvalho</span>
              <span className="map-label label-tower">Torre Antiga</span>
              <span className="map-coordinate">N 42° · E 17°</span>
            </div>
            <div className="map-footer">
              <span>O DESTINO É SEU PARA DESCOBRIR</span>
              <span className="map-scale">
                <i />
                <i />
                <i />
              </span>
            </div>
          </div>
          <div className="floating-note">
            <span className="note-icon">
              <CompassMark />
            </span>
            <span>
              <strong>Uma história só sua</strong>
              <small>Comece a escrever o próximo capítulo</small>
            </span>
          </div>
          <span className="art-star star-one" aria-hidden="true">
            ✦
          </span>
          <span className="art-star star-two" aria-hidden="true">
            ✧
          </span>
        </div>
      </section>

      <section className="promise-row" aria-label="O que vem por aí">
        <div className="promise-item">
          <span className="promise-number">01</span>
          <span>
            <strong>Crie seu herói</strong>
            <small>Um personagem com a sua cara</small>
          </span>
        </div>
        <span className="promise-divider" />
        <div className="promise-item">
          <span className="promise-number">02</span>
          <span>
            <strong>Escolha seu caminho</strong>
            <small>Cada decisão muda a história</small>
          </span>
        </div>
        <span className="promise-divider" />
        <div className="promise-item">
          <span className="promise-number">03</span>
          <span>
            <strong>Aventure-se junto</strong>
            <small>Uma mesa para jogar em grupo</small>
          </span>
        </div>
      </section>

      <footer className="footer">
        <span>FEITO PARA QUEM TEM UMA AVENTURA NA CABEÇA.</span>
        <span className="footer-dice" aria-hidden="true">
          ◈
        </span>
      </footer>
    </main>
  );
}

async function readResponse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : 'Não foi possível aceitar o convite.';
    throw new Error(message);
  }
  return body as T;
}

export default App;

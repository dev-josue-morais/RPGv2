import { useEffect, useState, type FormEvent } from 'react';
import type {
  AdventureListItem,
  AdventureState,
} from '../shared/game/adventure';
import type { CombatantSheet } from '../shared/game/characters';
import { apiFetch } from './auth-client';
import './adventure.css';

interface AdventureLobbyProps {
  mode: 'new' | 'continue';
  onBack: () => void;
  onSignOut: () => void;
  onCreateCharacter: () => void;
  onOpenAdventure: (adventure: AdventureState) => void;
}

interface CharactersResponse {
  characters: CombatantSheet[];
  storageMode: 'memory' | 'supabase';
}

export default function AdventureLobby({
  mode,
  onBack,
  onSignOut,
  onCreateCharacter,
  onOpenAdventure,
}: AdventureLobbyProps) {
  const [characters, setCharacters] = useState<CombatantSheet[]>([]);
  const [adventures, setAdventures] = useState<AdventureListItem[]>([]);
  const [storageMode, setStorageMode] = useState<'memory' | 'supabase'>();
  const [campaignName, setCampaignName] = useState('');
  const [characterId, setCharacterId] = useState('');
  const [theme, setTheme] = useState('');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string>();

  async function loadLobby(): Promise<void> {
    setLoading(true);
    setError(undefined);
    try {
      const [charactersResponse, adventuresResponse] = await Promise.all([
        apiFetch('/api/characters'),
        apiFetch('/api/adventures'),
      ]);
      const charactersBody = await readResponse<CharactersResponse>(charactersResponse);
      const adventuresBody = await readResponse<{
        adventures: AdventureListItem[];
        storageMode: 'memory' | 'supabase';
      }>(adventuresResponse);
      setCharacters(charactersBody.characters);
      setAdventures(adventuresBody.adventures);
      setStorageMode(charactersBody.storageMode);
      setCharacterId((current) =>
        charactersBody.characters.some((character) => character.id === current)
          ? current
          : charactersBody.characters[0]?.id ?? '',
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar as aventuras.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLobby();
  }, []);

  async function createAdventure(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setCreating(true);
    setError(undefined);
    try {
      const response = await apiFetch('/api/adventures', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ campaignName, characterId, theme }),
      });
      const body = await readResponse<{ adventure: AdventureState }>(response);
      onOpenAdventure(body.adventure);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Não foi possível iniciar a aventura.');
    } finally {
      setCreating(false);
    }
  }

  async function continueAdventure(sessionId: string): Promise<void> {
    setError(undefined);
    try {
      const response = await apiFetch(`/api/adventures/${encodeURIComponent(sessionId)}`);
      const body = await readResponse<{ adventure: AdventureState }>(response);
      onOpenAdventure(body.adventure);
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : 'Não foi possível abrir a aventura.');
    }
  }

  return (
    <main className="adventure-shell">
      <header className="adventure-header">
        <button className="adventure-back" type="button" onClick={onBack}>
          ← Início
        </button>
        <span className="adventure-brand">MESTRE DE BOLSO</span>
        <span className="adventure-header-note">MODO SOLO</span>
        <button className="account-signout" type="button" onClick={onSignOut}>Sair</button>
      </header>

      <section className="lobby-content">
        <p className="adventure-kicker">SUA PRÓXIMA JORNADA</p>
        <h1>{mode === 'new' ? 'Prepare uma aventura' : 'Retome sua jornada'}</h1>
        <p className="lobby-intro">
          Escolha um herói, descreva o mundo que deseja explorar e deixe a história ganhar vida.
        </p>

        {storageMode === 'memory' && (
          <p className="adventure-storage-note">
            Modo temporário: campanhas e personagens desaparecem quando o servidor reinicia.
            Configure o banco para guardar sua jornada.
          </p>
        )}

        {error && <p className="adventure-error" role="alert">{error}</p>}

        {loading ? (
          <p className="adventure-loading">Consultando o livro de aventuras…</p>
        ) : (
          <div className="lobby-grid">
            {mode === 'new' && (
              <form className="lobby-card" onSubmit={(event) => void createAdventure(event)}>
                <span className="adventure-step-label">NOVA CAMPANHA</span>
                <h2>Onde começa sua história?</h2>
                {characters.length === 0 ? (
                  <div className="empty-characters">
                    <p>Você ainda não tem um personagem livre para esta aventura.</p>
                    <button className="adventure-primary" type="button" onClick={onCreateCharacter}>
                      Criar personagem
                    </button>
                  </div>
                ) : (
                  <>
                    <label className="adventure-field">
                      Nome da aventura
                      <input
                        required
                        maxLength={60}
                        minLength={2}
                        value={campaignName}
                        onChange={(event) => setCampaignName(event.target.value)}
                        placeholder="Ex.: As Cinzas de Valedouro"
                      />
                    </label>
                    <label className="adventure-field">
                      Herói
                      <select
                        value={characterId}
                        onChange={(event) => setCharacterId(event.target.value)}
                        required
                      >
                        {characters.map((character) => (
                          <option key={character.id} value={character.id}>
                            {character.name} · HP {character.currentHp}/{character.maxHp}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="adventure-field">
                      Cenário ou tema
                      <textarea
                        required
                        minLength={3}
                        maxLength={1000}
                        rows={4}
                        value={theme}
                        onChange={(event) => setTheme(event.target.value)}
                        placeholder="Uma floresta antiga onde as estrelas começaram a cair…"
                      />
                    </label>
                    <button
                      className="adventure-primary"
                      type="submit"
                      disabled={creating || characters.length === 0}
                    >
                      {creating ? 'O mestre prepara a história…' : 'Começar aventura'}
                    </button>
                  </>
                )}
              </form>
            )}

            <section className="lobby-card">
              <span className="adventure-step-label">AVENTURAS ATIVAS</span>
              <h2>Continue de onde parou</h2>
              {adventures.length === 0 ? (
                <p className="lobby-empty">Suas aventuras em andamento aparecerão aqui.</p>
              ) : (
                <div className="adventure-list">
                  {adventures.map((adventure) => (
                    <button
                      className="adventure-list-item"
                      key={adventure.sessionId}
                      type="button"
                      onClick={() => void continueAdventure(adventure.sessionId)}
                    >
                      <span className="lobby-avatar" aria-hidden="true">
                        {adventure.characterName.slice(0, 1).toLocaleUpperCase()}
                      </span>
                      <span>
                        <strong>{adventure.campaignName}</strong>
                        <small>{adventure.characterName} · {adventure.theme}</small>
                      </span>
                      <span aria-hidden="true">→</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {mode === 'continue' && !loading && adventures.length === 0 && (
          <button
            className="adventure-link"
            type="button"
            onClick={characters.length > 0 ? onBack : onCreateCharacter}
          >
            {characters.length > 0
              ? 'Voltar ao início para criar uma aventura'
              : 'Criar seu primeiro personagem'}
          </button>
        )}
      </section>
    </main>
  );
}

async function readResponse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const message =
      isRecord(body) && typeof body.error === 'string'
        ? body.error
        : 'A solicitação não pôde ser concluída.';
    throw new Error(message);
  }
  return body as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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
  const [adventureMode, setAdventureMode] = useState<'solo' | 'group'>('solo');
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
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
      setSelectedCharacterIds((current) => {
        const available = charactersBody.characters
          .map((character) => character.id)
          .filter((id) => current.includes(id));
        return available.length > 0
          ? available
          : charactersBody.characters[0]
            ? [charactersBody.characters[0].id]
            : [];
      });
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
    if (selectedCharacterIds.length === 0) {
      setError('Selecione pelo menos uma ficha para começar.');
      return;
    }
    setCreating(true);
    setError(undefined);
    try {
      const response = await apiFetch('/api/adventures', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          campaignName,
          mode: adventureMode,
          characterId: selectedCharacterIds[0],
          characterIds: selectedCharacterIds,
          theme,
        }),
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

  async function deleteCampaign(adventure: AdventureListItem): Promise<void> {
    if (!window.confirm(`Excluir permanentemente a campanha "${adventure.campaignName}" e suas fichas vinculadas?`)) {
      return;
    }
    setError(undefined);
    try {
      const response = await apiFetch(`/api/campaigns/${encodeURIComponent(adventure.campaignId)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const body = await response.json() as { error?: string };
        throw new Error(body.error ?? 'Não foi possível excluir a campanha.');
      }
      await loadLobby();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Não foi possível excluir a campanha.');
    }
  }

  const activeAdventures = adventures.filter((adventure) => adventure.status === 'ACTIVE');
  const endedAdventures = adventures.filter((adventure) => adventure.status === 'ENDED');

  return (
    <main className="adventure-shell">
      <header className="adventure-header">
        <button className="adventure-back" type="button" onClick={onBack}>
          ← Início
        </button>
        <span className="adventure-brand">MESTRE DE BOLSO</span>
        <span className="adventure-header-note">
          {adventureMode === 'group' ? 'MODO GRUPO' : 'MODO SOLO'}
        </span>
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
                    <fieldset className="adventure-mode-picker">
                      <legend>Modo da aventura</legend>
                      <div>
                        <label>
                          <input
                            type="radio"
                            name="adventure-mode"
                            value="solo"
                            checked={adventureMode === 'solo'}
                            onChange={() => setAdventureMode('solo')}
                          />
                          <span>
                            <strong>Solo</strong>
                            <small>Você controla uma ou várias fichas.</small>
                          </span>
                        </label>
                        <label>
                          <input
                            type="radio"
                            name="adventure-mode"
                            value="group"
                            checked={adventureMode === 'group'}
                            onChange={() => setAdventureMode('group')}
                          />
                          <span>
                            <strong>Grupo</strong>
                            <small>Convide participantes e distribua as fichas.</small>
                          </span>
                        </label>
                      </div>
                    </fieldset>
                    <fieldset className="adventure-character-picker">
                      <legend>
                        {adventureMode === 'solo'
                          ? 'Fichas que você controla'
                          : 'Fichas iniciais do grupo'}
                      </legend>
                      <div>
                        {characters.map((character) => (
                          <label key={character.id}>
                            <input
                              type="checkbox"
                              checked={selectedCharacterIds.includes(character.id)}
                              onChange={(event) => {
                                setSelectedCharacterIds((current) => event.target.checked
                                  ? [...current, character.id]
                                  : current.filter((id) => id !== character.id));
                              }}
                            />
                            <span>
                              <strong>{character.name}</strong>
                              <small>HP {character.currentHp}/{character.maxHp}</small>
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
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
              {activeAdventures.length === 0 ? (
                <p className="lobby-empty">Suas aventuras em andamento aparecerão aqui.</p>
              ) : (
                <div className="adventure-list">
                  {activeAdventures.map((adventure) => (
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
            {endedAdventures.length > 0 && (
              <section className="lobby-card">
                <span className="adventure-step-label">CAMPANHAS ENCERRADAS</span>
                <h2>Histórico</h2>
                <div className="adventure-list">
                  {endedAdventures.map((adventure) => (
                    <div className="adventure-list-item adventure-list-item--ended" key={adventure.sessionId}>
                      <span className="lobby-avatar" aria-hidden="true">
                        {adventure.characterName.slice(0, 1).toLocaleUpperCase()}
                      </span>
                      <span>
                        <strong>{adventure.campaignName}</strong>
                        <small>{adventure.characterName} · {adventure.theme}</small>
                      </span>
                      <button
                        className="adventure-ended-delete"
                        type="button"
                        onClick={() => void deleteCampaign(adventure)}
                      >
                        Excluir
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {mode === 'continue' && !loading && activeAdventures.length === 0 && endedAdventures.length === 0 && (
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

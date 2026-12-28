import { useEffect, useState } from 'react';
import type { CombatantSheet } from '../shared/game/characters';
import { apiFetch } from './auth-client';

interface CharacterManagerProps {
  onBack: () => void;
  onSignOut: () => void;
  onCreateCharacter: () => void;
}

export default function CharacterManager({
  onBack,
  onSignOut,
  onCreateCharacter,
}: CharacterManagerProps) {
  const [characters, setCharacters] = useState<CombatantSheet[]>([]);
  const [error, setError] = useState('');
  const [deletingId, setDeletingId] = useState<string>();

  async function loadCharacters() {
    setError('');
    const response = await apiFetch('/api/characters/manage');
    const body = await response.json() as { characters?: CombatantSheet[]; error?: string };
    if (!response.ok) {
      throw new Error(body.error ?? 'Não foi possível carregar suas fichas.');
    }
    setCharacters(body.characters ?? []);
  }

  useEffect(() => {
    void loadCharacters().catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar suas fichas.');
    });
  }, []);

  async function deleteCharacter(character: CombatantSheet) {
    if (!window.confirm(`Excluir permanentemente a ficha "${character.name}"?`)) return;
    setDeletingId(character.id);
    setError('');
    try {
      const response = await apiFetch(`/api/characters/${encodeURIComponent(character.id)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const body = await response.json() as { error?: string };
        throw new Error(body.error ?? 'Não foi possível excluir a ficha.');
      }
      setCharacters((current) => current.filter((item) => item.id !== character.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível excluir a ficha.');
    } finally {
      setDeletingId(undefined);
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand character-manager-brand" type="button" onClick={onBack}>
          <span className="brand-copy"><strong>MESTRE DE BOLSO</strong></span>
        </button>
        <div className="table-status">
          <button className="account-signout" type="button" onClick={onSignOut}>Sair</button>
        </div>
      </header>
      <section className="character-manager">
        <div className="character-manager-heading">
          <div>
            <p className="eyebrow">SUAS FICHAS</p>
            <h1>Personagens</h1>
          </div>
          <button className="primary-action character-manager-create" type="button" onClick={onCreateCharacter}>
            Criar personagem
          </button>
        </div>
        {error && <p className="character-manager-error" role="alert">{error}</p>}
        {characters.length === 0 && !error ? (
          <p className="character-manager-empty">Você ainda não criou fichas.</p>
        ) : (
          <div className="character-manager-list">
            {characters.map((character) => (
              <article className="character-manager-card" key={character.id}>
                <div>
                  <h2>{character.name}</h2>
                  <p>Nível {character.level} · PV {character.currentHp}/{character.maxHp}</p>
                </div>
                <button
                  className="character-manager-delete"
                  type="button"
                  disabled={deletingId === character.id}
                  onClick={() => void deleteCharacter(character)}
                >
                  {deletingId === character.id ? 'Excluindo...' : 'Excluir'}
                </button>
              </article>
            ))}
          </div>
        )}
        <button className="character-manager-back" type="button" onClick={onBack}>Voltar ao início</button>
      </section>
    </main>
  );
}

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  AdventureMechanicDisplay,
  AdventureState,
} from '../shared/game/adventure';
import { apiFetch } from './auth-client';
import './adventure.css';

interface AdventureGameProps {
  initialAdventure: AdventureState;
  onBack: () => void;
  onSignOut: () => void;
  onUpdate: (adventure: AdventureState) => void;
}

export default function AdventureGame({
  initialAdventure,
  onBack,
  onSignOut,
  onUpdate,
}: AdventureGameProps) {
  const [adventure, setAdventure] = useState(initialAdventure);
  const [action, setAction] = useState('');
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string>();
  const [panel, setPanel] = useState<'sheet' | 'inventory'>();
  const historyEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    historyEnd.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [adventure.messages.length]);

  async function sendAction(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const playerAction = action.trim();
    if (!playerAction || sending || adventure.session.status !== 'ACTIVE') {
      return;
    }

    setSending(true);
    setError(undefined);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/actions`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: playerAction }),
        },
      );
      const body = await readResponse<{ adventure: AdventureState }>(response);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
      setAction('');
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Não foi possível enviar a ação.');
    } finally {
      setSending(false);
    }
  }

  async function endAdventure(): Promise<void> {
    setEnding(true);
    setError(undefined);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/end`,
        { method: 'POST' },
      );
      const body = await readResponse<{ adventure: AdventureState }>(response);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
    } catch (endError) {
      setError(endError instanceof Error ? endError.message : 'Não foi possível encerrar a aventura.');
    } finally {
      setEnding(false);
    }
  }

  const hpPercent = Math.max(
    0,
    Math.min(100, (adventure.character.currentHp / adventure.character.maxHp) * 100),
  );

  return (
    <main className="game-shell">
      <header className="game-header">
        <button className="adventure-back" type="button" onClick={onBack}>
          ← Aventuras
        </button>
        <div className="game-title">
          <span className="adventure-brand">MESTRE DE BOLSO</span>
          <strong>{adventure.campaign.name}</strong>
        </div>
        <button
          className="game-end-button"
          type="button"
          onClick={() => void endAdventure()}
          disabled={ending || adventure.session.status === 'ENDED'}
        >
          {adventure.session.status === 'ENDED' ? 'Aventura encerrada' : ending ? 'Encerrando…' : 'Encerrar'}
        </button>
        <button className="account-signout" type="button" onClick={onSignOut}>Sair</button>
      </header>

      <section className="game-statusbar">
        <div className="game-hero">
          <span className="game-avatar" aria-hidden="true">
            {adventure.character.name.slice(0, 1).toLocaleUpperCase()}
          </span>
          <span className="game-hero-name">
            <strong>{adventure.character.name}</strong>
            <small>Nível {adventure.character.level} · Defesa {adventure.character.defense}</small>
          </span>
        </div>
        <div className="game-hp" aria-label={`HP ${adventure.character.currentHp} de ${adventure.character.maxHp}`}>
          <span>
            <strong>HP</strong>
            {adventure.character.currentHp} / {adventure.character.maxHp}
          </span>
          <div className="hp-track">
            <span style={{ width: `${hpPercent}%` }} />
          </div>
        </div>
        <div className="game-panel-actions">
          <button
            type="button"
            className={panel === 'sheet' ? 'is-selected' : ''}
            onClick={() => setPanel(panel === 'sheet' ? undefined : 'sheet')}
          >
            Ficha
          </button>
          <button
            type="button"
            className={panel === 'inventory' ? 'is-selected' : ''}
            onClick={() => setPanel(panel === 'inventory' ? undefined : 'inventory')}
          >
            Inventário
          </button>
        </div>
      </section>

      {adventure.storageMode === 'memory' && (
        <p className="game-storage-warning">
          Esta aventura está em memória temporária. Configure Supabase para preservá-la após reiniciar o servidor.
        </p>
      )}
      {error && <p className="adventure-error game-error" role="alert">{error}</p>}

      <div className="game-layout">
        <section className="game-journal" aria-label="Diário da aventura">
          <div className="journal-heading">
            <div>
              <span className="adventure-kicker">DIÁRIO DA JORNADA</span>
              <h1>{adventure.session.theme}</h1>
            </div>
            <span className={`session-status${adventure.session.status === 'ENDED' ? ' is-ended' : ''}`}>
              {adventure.session.status === 'ENDED' ? 'ENCERRADA' : 'EM ANDAMENTO'}
            </span>
          </div>

          <div className="message-list" aria-live="polite">
            {adventure.messages.map((message) => (
              <article
                className={`story-message${message.role === 'PLAYER' ? ' is-player' : ''}`}
                key={message.id}
              >
                <span className="message-avatar" aria-hidden="true">
                  {message.role === 'PLAYER'
                    ? adventure.character.name.slice(0, 1).toLocaleUpperCase()
                    : '✦'}
                </span>
                <div className="message-content">
                  <span className="message-speaker">
                    {message.role === 'PLAYER' ? adventure.character.name : 'Mestre'}
                  </span>
                  <p>{message.content}</p>
                  {message.mechanics.map((mechanic, index) => (
                    <MechanicCard
                      key={`${message.id}-mechanic-${index}`}
                      mechanic={mechanic}
                    />
                  ))}
                </div>
              </article>
            ))}
            {sending && (
              <div className="master-thinking" role="status">
                <span className="thinking-sparkle">✦</span>
                O mestre observa o que acontece…
              </div>
            )}
            <div ref={historyEnd} />
          </div>

          {adventure.session.status === 'ACTIVE' ? (
            <form className="action-composer" onSubmit={(event) => void sendAction(event)}>
              <label htmlFor="player-action">O que você faz?</label>
              <textarea
                id="player-action"
                rows={3}
                maxLength={2000}
                value={action}
                onChange={(event) => setAction(event.target.value)}
                placeholder="Descreva livremente sua ação…"
                disabled={sending}
              />
              <div className="composer-footer">
                <span>A história responde às suas escolhas.</span>
                <button
                  className="adventure-primary"
                  type="submit"
                  disabled={sending || action.trim().length === 0}
                >
                  {sending ? 'Aguarde…' : 'Enviar ação'}
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="adventure-ended">
              <strong>Esta jornada chegou ao fim.</strong>
              <p>Seu diário continua disponível para consulta.</p>
            </div>
          )}
        </section>

        <aside className="game-sidebar">
          {panel && (
            <section className="game-detail-card" aria-label={panel === 'sheet' ? 'Ficha do personagem' : 'Inventário'}>
              <div className="sidebar-card-heading">
                <h2>{panel === 'sheet' ? 'Ficha do herói' : 'Inventário'}</h2>
                <button type="button" onClick={() => setPanel(undefined)} aria-label="Fechar painel">
                  ×
                </button>
              </div>
              {panel === 'sheet' ? (
                <>
                  <div className="sheet-block">
                    <h3>Atributos</h3>
                    {adventure.rules.attributes.map((attribute) => (
                      <p key={attribute.code}>
                        <span>{attribute.name}</span>
                        <strong>{adventure.character.attributes[attribute.code] ?? 0}</strong>
                      </p>
                    ))}
                  </div>
                  <div className="sheet-block">
                    <h3>Habilidades</h3>
                    {adventure.rules.skills.map((skill) => (
                      <p key={skill.code}>
                        <span>{skill.name}</span>
                        <strong>{adventure.character.skills[skill.code] ?? 0}</strong>
                      </p>
                    ))}
                  </div>
                </>
              ) : adventure.inventory.length > 0 ? (
                <ul className="inventory-list">
                  {adventure.inventory.map((item) => (
                    <li key={item.id}>
                      <span>{item.name}</span>
                      <strong>×{item.quantity}</strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="sidebar-empty">Sua mochila ainda está vazia.</p>
              )}
            </section>
          )}

          <section className="game-detail-card party-card">
            <div className="sidebar-card-heading">
              <h2>Na aventura</h2>
            </div>
            {adventure.combatants.map((combatant) => (
              <div className="combatant-row" key={combatant.id}>
                <span className="combatant-icon" aria-hidden="true">
                  {combatant.kind === 'PLAYER' ? '♙' : combatant.kind === 'MONSTER' ? '♜' : '♟'}
                </span>
                <span>
                  <strong>{combatant.name}</strong>
                  <small>{combatant.kind === 'PLAYER' ? 'HERÓI' : combatant.kind}</small>
                </span>
                <span className="combatant-hp">{combatant.currentHp}/{combatant.maxHp}</span>
              </div>
            ))}
          </section>

          <section className="game-detail-card events-card">
            <div className="sidebar-card-heading">
              <h2>Crônica</h2>
            </div>
            {adventure.events.length > 0 ? (
              <ol className="event-list">
                {[...adventure.events].reverse().slice(0, 8).map((storyEvent) => (
                  <li key={storyEvent.id}>
                    <span>{storyEvent.title}</span>
                    <small>{storyEvent.description}</small>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="sidebar-empty">Os acontecimentos importantes aparecerão aqui.</p>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}

function MechanicCard({ mechanic }: { mechanic: AdventureMechanicDisplay }) {
  if (mechanic.type === 'CHECK') {
    return (
      <div className="mechanic-card">
        <span className="mechanic-kicker">TESTE · {mechanic.difficultyName}</span>
        <strong>{mechanic.skillName} + {mechanic.attributeName}</strong>
        <span className="mechanic-roll">
          d20 <b>{mechanic.dieResult}</b> {mechanic.modifier >= 0 ? '+' : '−'} {Math.abs(mechanic.modifier)}
          {' = '}<b>{mechanic.total}</b> / {mechanic.targetNumber}
        </span>
        <span className={`mechanic-outcome outcome-${mechanic.outcome.toLowerCase()}`}>
          {outcomeLabel(mechanic.outcome)}
        </span>
        <small>{mechanic.reason}</small>
      </div>
    );
  }

  if (mechanic.type === 'ATTACK') {
    return (
      <div className="mechanic-card">
        <span className="mechanic-kicker">COMBATE · {mechanic.weaponName}</span>
        <strong>{mechanic.attackerName} → {mechanic.targetName}</strong>
        <span className="mechanic-roll">
          d20 <b>{mechanic.dieResult}</b> + {mechanic.modifier}
          {' = '}<b>{mechanic.total}</b> / {mechanic.targetNumber}
        </span>
        <span className={`mechanic-outcome outcome-${mechanic.outcome.toLowerCase()}`}>
          {mechanic.hit
            ? `${outcomeLabel(mechanic.outcome)} · ${mechanic.damage} de dano`
            : 'Ataque não acertou'}
        </span>
        <small>
          {mechanic.targetName}: HP após o ataque {mechanic.targetHpAfter}
          {mechanic.damageDice.length > 0 ? ` · dados de dano ${mechanic.damageDice.join(', ')}` : ''}
        </small>
      </div>
    );
  }

  return (
    <div className="mechanic-card inventory-mechanic">
      <span className="mechanic-kicker">INVENTÁRIO</span>
      <strong>{mechanic.operation === 'ADD' ? 'Item recebido' : 'Item usado'} · {mechanic.name} ×{mechanic.quantity}</strong>
      <small>{mechanic.reason}</small>
    </div>
  );
}

function outcomeLabel(outcome: string): string {
  const labels: Record<string, string> = {
    CRITICAL_FAILURE: 'Falha crítica',
    FAILURE: 'Falha',
    SUCCESS: 'Sucesso',
    CRITICAL_SUCCESS: 'Sucesso crítico',
  };
  return labels[outcome] ?? outcome;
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

import { useEffect, useMemo, useState } from 'react';
import {
  calculateDerivedStats,
  validateCharacterDraft,
  type CharacterDraft,
  type CombatantSheet,
} from '../shared/game/characters';
import type { GameRules } from '../shared/game/rules';
import { apiFetch } from './auth-client';
import './character-creator.css';

interface CharacterCreatorProps {
  onBack: () => void;
  backLabel?: string;
  onSignOut: () => void;
}

interface RulesResponse {
  rules: GameRules;
  storageMode: 'memory' | 'supabase';
}

interface CreateCharacterResponse {
  character: CombatantSheet;
  storageMode: 'memory' | 'supabase';
}

const steps = ['Identidade', 'Atributos', 'Habilidades', 'Revisão'];

export default function CharacterCreator({
  onBack,
  backLabel = 'Voltar ao início',
  onSignOut,
}: CharacterCreatorProps) {
  const [rules, setRules] = useState<GameRules>();
  const [storageMode, setStorageMode] = useState<'memory' | 'supabase'>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [savedCharacter, setSavedCharacter] = useState<CombatantSheet>();
  const [step, setStep] = useState(0);
  const [showStepValidation, setShowStepValidation] = useState(false);
  const [name, setName] = useState('');
  const [attributes, setAttributes] = useState<Record<string, number>>({});
  const [skills, setSkills] = useState<Record<string, number>>({});

  async function loadRules(): Promise<void> {
    setLoading(true);
    setLoadError(undefined);

    try {
      const response = await fetch('/api/rules/default');
      const body = (await response.json()) as RulesResponse | { error?: string };
      if (!response.ok || !('rules' in body)) {
        throw new Error('error' in body ? body.error : 'Não foi possível carregar as regras.');
      }

      setRules(body.rules);
      setStorageMode(body.storageMode);
      setAttributes(
        Object.fromEntries(
          body.rules.attributes.map((attribute) => [attribute.code, attribute.minValue]),
        ),
      );
      setSkills(
        Object.fromEntries(
          body.rules.skills.map((skill) => [skill.code, skill.minRank]),
        ),
      );
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Falha ao carregar as regras.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRules();
  }, []);

  const draft: CharacterDraft = { name, attributes, skills };
  const issues = useMemo(
    () => (rules ? validateCharacterDraft(rules, draft) : []),
    [rules, name, attributes, skills],
  );
  const attributePoints = Object.values(attributes).reduce((sum, value) => sum + value, 0);
  const skillPoints = Object.values(skills).reduce((sum, value) => sum + value, 0);
  const derivedStats = rules ? calculateDerivedStats(rules, attributes) : undefined;

  function changeValue(
    code: string,
    current: Record<string, number>,
    setter: (next: Record<string, number>) => void,
    direction: -1 | 1,
  ): void {
    if (!rules) {
      return;
    }

    const definition = [...rules.attributes, ...rules.skills].find((item) => item.code === code);
    if (!definition) {
      return;
    }

    const currentValue = current[code] ?? 0;
    const limit = direction > 0
      ? 'maxAtCreation' in definition
        ? definition.maxAtCreation
        : 0
      : 'minValue' in definition
        ? definition.minValue
        : 0;
    const budget = rules.attributes.some((attribute) => attribute.code === code)
      ? rules.creationAttributePoints
      : rules.creationSkillPoints;
    const total = Object.values(current).reduce((sum, value) => sum + value, 0);

    if (
      (direction > 0 && (currentValue >= limit || total >= budget)) ||
      (direction < 0 && currentValue <= limit)
    ) {
      return;
    }

    setter({ ...current, [code]: currentValue + direction });
  }

  async function saveCharacter(): Promise<void> {
    if (!rules || issues.length > 0) {
      setSaveError('Complete a distribuição de pontos válida antes de salvar.');
      return;
    }

    setSaving(true);
    setSaveError(undefined);
    try {
      const response = await apiFetch('/api/characters', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const body = (await response.json()) as CreateCharacterResponse | { error?: string };

      if (!response.ok || !('character' in body)) {
        throw new Error('error' in body ? body.error : 'Não foi possível salvar o personagem.');
      }

      setSavedCharacter(body.character);
      setStorageMode(body.storageMode);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Falha ao salvar o personagem.');
    } finally {
      setSaving(false);
    }
  }

  function startAnotherCharacter(): void {
    setSavedCharacter(undefined);
    setName('');
    setStep(0);
    setShowStepValidation(false);
    if (rules) {
      setAttributes(
        Object.fromEntries(
          rules.attributes.map((attribute) => [attribute.code, attribute.minValue]),
        ),
      );
      setSkills(
        Object.fromEntries(rules.skills.map((skill) => [skill.code, skill.minRank])),
      );
    }
  }

  if (loading) {
    return (
      <main className="creator-shell">
        <p className="creator-loading">Preparando as regras da aventura…</p>
      </main>
    );
  }

  if (loadError || !rules) {
    return (
      <main className="creator-shell">
        <header className="creator-header">
          <button className="creator-back" type="button" onClick={onBack}>
            ← {backLabel}
          </button>
          <span className="creator-brand">MESTRE DE BOLSO</span>
          <button className="account-signout" type="button" onClick={onSignOut}>Sair</button>
        </header>
        <section className="creator-error" role="alert">
          <span className="creator-kicker">REGRAS DA AVENTURA</span>
          <h1>Não foi possível preparar a ficha.</h1>
          <p>{loadError ?? 'As regras do jogo não estão disponíveis.'}</p>
          <button className="creator-primary" type="button" onClick={() => void loadRules()}>
            Tentar novamente
          </button>
        </section>
      </main>
    );
  }

  if (savedCharacter) {
    return (
      <main className="creator-shell">
        <header className="creator-header">
          <button className="creator-back" type="button" onClick={onBack}>
            ← {backLabel}
          </button>
          <span className="creator-brand">MESTRE DE BOLSO</span>
          <button className="account-signout" type="button" onClick={onSignOut}>Sair</button>
        </header>
        <section className="creator-success">
          <span className="creator-kicker">FICHA PRONTA</span>
          <h1>{savedCharacter.name}</h1>
          <p>Seu personagem já pode partir para a aventura.</p>
          <div className="review-stats">
            <div>
              <span>HP</span>
              <strong>{savedCharacter.currentHp}/{savedCharacter.maxHp}</strong>
            </div>
            <div>
              <span>DEFESA</span>
              <strong>{savedCharacter.defense}</strong>
            </div>
            <div>
              <span>NÍVEL</span>
              <strong>{savedCharacter.level}</strong>
            </div>
          </div>
          {storageMode === 'memory' && (
            <p className="storage-note">
              Modo local: esta ficha fica disponível enquanto o servidor estiver ligado.
              Configure o Supabase para persistência permanente.
            </p>
          )}
          <div className="creator-success-actions">
            <button className="creator-primary" type="button" onClick={onBack}>
              {backLabel}
            </button>
            <button className="creator-secondary" type="button" onClick={startAnotherCharacter}>
              Criar outro personagem
            </button>
          </div>
        </section>
      </main>
    );
  }

  const stepIssues = issues.filter((issue) => {
    if (step === 0) return issue.field === 'name';
    if (step === 1) return issue.field === 'attributes';
    if (step === 2) return issue.field === 'skills';
    return true;
  });

  function continueToNextStep(): void {
    if (stepIssues.length > 0) {
      setShowStepValidation(true);
      return;
    }

    setShowStepValidation(false);
    setStep((current) => current + 1);
  }

  return (
    <main className="creator-shell">
      <header className="creator-header">
        <button className="creator-back" type="button" onClick={onBack}>
          ← Início
        </button>
        <span className="creator-brand">MESTRE DE BOLSO</span>
        <span className="creator-header-note">NOVA FICHA</span>
        <button className="account-signout" type="button" onClick={onSignOut}>Sair</button>
      </header>

      <section className="creator-content" aria-labelledby="creator-title">
        <p className="creator-kicker">PREPARE-SE PARA A JORNADA</p>
        <h1 id="creator-title">Crie seu personagem</h1>
        <p className="creator-intro">
          Cada escolha dá forma ao herói que vai viver suas histórias.
        </p>

        <nav className="creator-steps" aria-label="Etapas da criação">
          {steps.map((label, index) => (
            <div
              className={`creator-step${index === step ? ' is-current' : ''}${index < step ? ' is-complete' : ''}`}
              key={label}
              aria-current={index === step ? 'step' : undefined}
            >
              <span>{index < step ? '✓' : `0${index + 1}`}</span>
              <small>{label}</small>
            </div>
          ))}
        </nav>

        <section className="creator-card">
          {step === 0 && (
            <div className="creator-form-step">
              <span className="creator-step-label">01 · IDENTIDADE</span>
              <h2>Como seu herói será chamado?</h2>
              <p>Você poderá escrever a história dele durante a aventura.</p>
              <label className="creator-field">
                Nome do personagem
                <input
                  autoFocus
                  maxLength={40}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Ex.: Ayla das Brumas"
                />
              </label>
              <p className="field-hint">Use de 2 a 40 caracteres.</p>
            </div>
          )}

          {step === 1 && (
            <div className="creator-form-step">
              <span className="creator-step-label">02 · ATRIBUTOS</span>
              <h2>Distribua seus pontos de atributo</h2>
              <p>Os atributos definem as capacidades naturais do personagem.</p>
              <div className="points-counter">
                <span>Pontos distribuídos</span>
                <strong>
                  {attributePoints} <small>/ {rules.creationAttributePoints}</small>
                </strong>
              </div>
              <div className="allocation-list">
                {rules.attributes.map((attribute) => (
                  <div className="allocation-row" key={attribute.code}>
                    <span className="allocation-copy">
                      <strong>{attribute.name}</strong>
                      <small>{attribute.description}</small>
                    </span>
                    <div className="stepper">
                      <button
                        type="button"
                        aria-label={`Diminuir ${attribute.name}`}
                        disabled={(attributes[attribute.code] ?? 0) <= attribute.minValue}
                        onClick={() =>
                          changeValue(attribute.code, attributes, setAttributes, -1)
                        }
                      >
                        −
                      </button>
                      <output aria-label={`${attribute.name}: ${attributes[attribute.code] ?? 0}`}>
                        {attributes[attribute.code] ?? 0}
                      </output>
                      <button
                        type="button"
                        aria-label={`Aumentar ${attribute.name}`}
                        disabled={
                          (attributes[attribute.code] ?? 0) >= attribute.maxAtCreation ||
                          attributePoints >= rules.creationAttributePoints
                        }
                        onClick={() =>
                          changeValue(attribute.code, attributes, setAttributes, 1)
                        }
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="creator-form-step">
              <span className="creator-step-label">03 · HABILIDADES</span>
              <h2>Escolha onde tem experiência</h2>
              <p>Habilidades ajudam em ações que exigem prática ou conhecimento.</p>
              <div className="points-counter">
                <span>Pontos distribuídos</span>
                <strong>
                  {skillPoints} <small>/ {rules.creationSkillPoints}</small>
                </strong>
              </div>
              <div className="allocation-list skill-allocation-list">
                {rules.skills.map((skill) => {
                  const attributeName =
                    rules.attributes.find(
                      (attribute) => attribute.code === skill.defaultAttributeCode,
                    )?.name ?? 'Atributo';

                  return (
                    <div className="allocation-row" key={skill.code}>
                      <span className="allocation-copy">
                        <strong>{skill.name}</strong>
                        <small>{attributeName} · {skill.description}</small>
                      </span>
                      <div className="stepper">
                        <button
                          type="button"
                          aria-label={`Diminuir ${skill.name}`}
                          disabled={(skills[skill.code] ?? 0) <= skill.minRank}
                          onClick={() => changeValue(skill.code, skills, setSkills, -1)}
                        >
                          −
                        </button>
                        <output aria-label={`${skill.name}: ${skills[skill.code] ?? 0}`}>
                          {skills[skill.code] ?? 0}
                        </output>
                        <button
                          type="button"
                          aria-label={`Aumentar ${skill.name}`}
                          disabled={
                            (skills[skill.code] ?? 0) >= skill.maxAtCreation ||
                            skillPoints >= rules.creationSkillPoints
                          }
                          onClick={() => changeValue(skill.code, skills, setSkills, 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {step === 3 && derivedStats && (
            <div className="creator-form-step">
              <span className="creator-step-label">04 · REVISÃO</span>
              <h2>Confira a ficha de {name.trim()}</h2>
              <p>Os valores derivados são calculados pelas regras do servidor.</p>
              <div className="review-stats">
                <div>
                  <span>HP MÁXIMO</span>
                  <strong>{derivedStats.maxHp}</strong>
                </div>
                <div>
                  <span>DEFESA</span>
                  <strong>{derivedStats.defense}</strong>
                </div>
                <div>
                  <span>NÍVEL</span>
                  <strong>{derivedStats.level}</strong>
                </div>
              </div>
              <div className="review-columns">
                <div>
                  <h3>Atributos</h3>
                  {rules.attributes.map((attribute) => (
                    <p key={attribute.code}>
                      <span>{attribute.name}</span>
                      <strong>{attributes[attribute.code] ?? 0}</strong>
                    </p>
                  ))}
                </div>
                <div>
                  <h3>Habilidades</h3>
                  {rules.skills.map((skill) => (
                    <p key={skill.code}>
                      <span>{skill.name}</span>
                      <strong>{skills[skill.code] ?? 0}</strong>
                    </p>
                  ))}
                </div>
              </div>
              {storageMode === 'memory' && (
                <p className="storage-note">
                  Supabase ainda não configurado. A ficha será salva temporariamente
                  durante esta execução local.
                </p>
              )}
            </div>
          )}

          {showStepValidation && stepIssues.length > 0 && (
            <ul className="creator-validation" role="alert">
              {stepIssues.map((issue) => (
                <li key={`${issue.field}-${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          )}
          {saveError && (
            <p className="creator-validation-message" role="alert">
              {saveError}
            </p>
          )}

          <div className="creator-navigation">
            <button
              className="creator-secondary"
              type="button"
              onClick={() => {
                if (step === 0) {
                  onBack();
                  return;
                }
                setShowStepValidation(false);
                setStep((current) => current - 1);
              }}
            >
              {step === 0 ? 'Cancelar' : 'Voltar'}
            </button>
            {step < steps.length - 1 ? (
              <button
                className="creator-primary"
                type="button"
                onClick={continueToNextStep}
              >
                Continuar <span aria-hidden="true">→</span>
              </button>
            ) : (
              <button
                className="creator-primary"
                type="button"
                disabled={saving || issues.length > 0}
                onClick={() => void saveCharacter()}
              >
                {saving ? 'Salvando…' : 'Concluir personagem'}
              </button>
            )}
          </div>
        </section>
      </section>
    </main>
  );
}

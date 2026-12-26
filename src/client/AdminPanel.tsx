import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from './auth-client';

interface CatalogEntry {
  id: string;
  category: string;
  slug: string;
  name: string;
  description: string;
  payload: Record<string, unknown>;
  version: number;
  isActive: boolean;
  weightGrams?: number;
  basePriceBronze?: string;
  sellPercent?: number;
  maxStack?: number;
  itemType?: string;
  liquidDensityGramsPerLiter?: number;
}

interface EconomySettings {
  coinWeightsGrams: { diamond: number; gold: number; silver: number; bronze: number };
  defaultSalePercent: number;
  version: number;
  carryCapacityRules?: {
    attributeCode: string;
    baseCapacityGrams: number;
    gramsPerAttributePoint: number;
    comfortablePercent: number;
    elevatedPercent: number;
    overloadedPercent: number;
    allowOverload: boolean;
    maxLoadPercent: number;
    consequences?: {
      movementPenaltyPercent?: number;
      physicalActionPenaltyPercent?: number;
      restrictNewItems?: boolean;
    };
  };
}

const categories = [
  'Regras do RPG',
  'Atributos',
  'Perícias',
  'Vantagens',
  'Desvantagens',
  'Itens',
  'Armas e armaduras',
  'Magias e poderes',
  'EXP e progressão',
  'NPCs',
  'Monstros',
  'Alimentos e bebidas',
  'Receitas e sobrevivência',
  'Economia',
];

export default function AdminPanel({ onBack, onSignOut }: { onBack: () => void; onSignOut: () => void }) {
  const [category, setCategory] = useState(categories[0]);
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [weightGrams, setWeightGrams] = useState('');
  const [basePriceBronze, setBasePriceBronze] = useState('');
  const [sellPercent, setSellPercent] = useState('');
  const [maxStack, setMaxStack] = useState('99');
  const [itemType, setItemType] = useState('GENERAL');
  const [liquidDensityGramsPerLiter, setLiquidDensityGramsPerLiter] = useState('');
  const [editingId, setEditingId] = useState<string>();
  const [economySettings, setEconomySettings] = useState<EconomySettings>({
    coinWeightsGrams: { diamond: 5, gold: 10, silver: 8, bronze: 6 },
    defaultSalePercent: 80,
    version: 1,
  });
  const [carryDraft, setCarryDraft] = useState({
    attributeCode: '',
    baseCapacityGrams: '',
    gramsPerAttributePoint: '',
    comfortablePercent: '',
    elevatedPercent: '',
    overloadedPercent: '',
    allowOverload: false,
    maxLoadPercent: '100',
    movementPenaltyPercent: '',
    physicalActionPenaltyPercent: '',
    restrictNewItems: false,
  });
  const [savingEconomy, setSavingEconomy] = useState(false);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  async function load(): Promise<void> {
    setLoading(true);
    setError(undefined);
    try {
      const response = await apiFetch(`/api/admin/catalog?category=${encodeURIComponent(category)}`);
      const body = await response.json() as { entries?: CatalogEntry[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Não foi possível carregar o catálogo.');
      setEntries(body.entries ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Falha ao carregar.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [category]);

  useEffect(() => {
    void loadEconomySettings();
  }, []);

  async function loadEconomySettings(): Promise<void> {
    try {
      const response = await apiFetch('/api/admin/economy');
      const body = await response.json() as { settings?: EconomySettings; error?: string };
      if (!response.ok || !body.settings) throw new Error(body.error ?? 'Não foi possível carregar a economia.');
      setEconomySettings(body.settings);
      const rules = body.settings.carryCapacityRules;
      if (rules) {
        setCarryDraft({
          attributeCode: rules.attributeCode,
          baseCapacityGrams: String(rules.baseCapacityGrams),
          gramsPerAttributePoint: String(rules.gramsPerAttributePoint),
          comfortablePercent: String(rules.comfortablePercent),
          elevatedPercent: String(rules.elevatedPercent),
          overloadedPercent: String(rules.overloadedPercent),
          allowOverload: rules.allowOverload,
          maxLoadPercent: String(rules.maxLoadPercent),
          movementPenaltyPercent: String(rules.consequences?.movementPenaltyPercent ?? ''),
          physicalActionPenaltyPercent: String(rules.consequences?.physicalActionPenaltyPercent ?? ''),
          restrictNewItems: rules.consequences?.restrictNewItems ?? false,
        });
      }
    } catch (settingsError) {
      setError(settingsError instanceof Error ? settingsError.message : 'Falha ao carregar.');
    }
  }

  async function saveEconomySettings(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSavingEconomy(true);
    setError(undefined);
    try {
      const attributeCode = carryDraft.attributeCode.trim();
      const carryCapacityRules = attributeCode
        ? {
            attributeCode,
            baseCapacityGrams: Number(carryDraft.baseCapacityGrams),
            gramsPerAttributePoint: Number(carryDraft.gramsPerAttributePoint),
            comfortablePercent: Number(carryDraft.comfortablePercent),
            elevatedPercent: Number(carryDraft.elevatedPercent),
            overloadedPercent: Number(carryDraft.overloadedPercent),
            allowOverload: carryDraft.allowOverload,
            maxLoadPercent: Number(carryDraft.allowOverload ? carryDraft.maxLoadPercent : 100),
            consequences: {
              ...(carryDraft.movementPenaltyPercent ? {
                movementPenaltyPercent: Number(carryDraft.movementPenaltyPercent),
              } : {}),
              ...(carryDraft.physicalActionPenaltyPercent ? {
                physicalActionPenaltyPercent: Number(carryDraft.physicalActionPenaltyPercent),
              } : {}),
              restrictNewItems: carryDraft.restrictNewItems,
            },
          }
        : null;
      const response = await apiFetch('/api/admin/economy', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          coinWeightsGrams: economySettings.coinWeightsGrams,
          defaultSalePercent: economySettings.defaultSalePercent,
          carryCapacityRules,
        }),
      });
      const body = await response.json() as { settings?: EconomySettings; error?: string };
      if (!response.ok || !body.settings) throw new Error(body.error ?? 'Não foi possível salvar a economia.');
      setEconomySettings(body.settings);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Falha ao salvar.');
    } finally {
      setSavingEconomy(false);
    }
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError(undefined);
    try {
      const response = await apiFetch('/api/admin/catalog', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          category,
          slug,
          name,
          description,
          payload: {},
          isActive: true,
          id: editingId,
          ...(['Itens', 'Armas e armaduras', 'Alimentos e bebidas'].includes(category)
            ? {
                weightGrams: weightGrams ? Number(weightGrams) : null,
                basePriceBronze: basePriceBronze || null,
                sellPercent: sellPercent ? Number(sellPercent) : null,
                maxStack: maxStack ? Number(maxStack) : null,
                itemType: itemType || null,
                liquidDensityGramsPerLiter: liquidDensityGramsPerLiter
                  ? Number(liquidDensityGramsPerLiter)
                  : null,
              }
            : {}),
        }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Não foi possível salvar.');
      setName('');
      setSlug('');
      setDescription('');
      setWeightGrams('');
      setBasePriceBronze('');
      setSellPercent('');
      setMaxStack('99');
      setItemType('GENERAL');
      setLiquidDensityGramsPerLiter('');
      setEditingId(undefined);
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Falha ao salvar.');
    }
  }

  async function deactivate(entry: CatalogEntry): Promise<void> {
    const response = await apiFetch(`/api/admin/catalog/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
    if (!response.ok) {
      setError('Não foi possível desativar o conteúdo.');
      return;
    }
    await load();
  }

  function editEntry(entry: CatalogEntry): void {
    setEditingId(entry.id);
    setName(entry.name);
    setSlug(entry.slug);
    setDescription(entry.description);
    setWeightGrams(entry.weightGrams === undefined ? '' : String(entry.weightGrams));
    setBasePriceBronze(entry.basePriceBronze ?? '');
    setSellPercent(entry.sellPercent === undefined ? '' : String(entry.sellPercent));
    setMaxStack(String(entry.maxStack ?? 99));
    setItemType(entry.itemType ?? 'GENERAL');
    setLiquidDensityGramsPerLiter(
      entry.liquidDensityGramsPerLiter === undefined ? '' : String(entry.liquidDensityGramsPerLiter),
    );
  }

  function duplicateEntry(entry: CatalogEntry): void {
    setEditingId(undefined);
    setName(`${entry.name} (cópia)`.slice(0, 80));
    setSlug(`${entry.slug}-copy`);
    setDescription(entry.description);
    setWeightGrams(entry.weightGrams === undefined ? '' : String(entry.weightGrams));
    setBasePriceBronze(entry.basePriceBronze ?? '');
    setSellPercent(entry.sellPercent === undefined ? '' : String(entry.sellPercent));
    setMaxStack(String(entry.maxStack ?? 99));
    setItemType(entry.itemType ?? 'GENERAL');
    setLiquidDensityGramsPerLiter(
      entry.liquidDensityGramsPerLiter === undefined ? '' : String(entry.liquidDensityGramsPerLiter),
    );
  }

  async function reactivate(entry: CatalogEntry): Promise<void> {
    setError(undefined);
    try {
      const response = await apiFetch('/api/admin/catalog', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...entry, isActive: true }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Não foi possível reativar o conteúdo.');
      await load();
    } catch (reactivationError) {
      setError(reactivationError instanceof Error ? reactivationError.message : 'Falha ao reativar.');
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <button type="button" className="adventure-back" onClick={onBack}>Voltar ao início</button>
        <strong>Administração do Mestre de Bolso</strong>
        <button type="button" className="account-signout" onClick={onSignOut}>Sair</button>
      </header>
      <section className="lobby-content">
        <p className="adventure-kicker">CATÁLOGO GLOBAL</p>
        <h1>Conteúdo autorizado do aplicativo</h1>
        <section className="lobby-card">
          <h2>Economia global</h2>
          <form className="adventure-field" onSubmit={(event) => void saveEconomySettings(event)}>
            <fieldset>
              <legend>Peso das moedas (gramas)</legend>
              {(['diamond', 'gold', 'silver', 'bronze'] as const).map((coin) => (
                <label key={coin}>
                  {({ diamond: 'Diamante', gold: 'Ouro', silver: 'Prata', bronze: 'Bronze' })[coin]}
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={economySettings.coinWeightsGrams[coin]}
                    onChange={(event) => setEconomySettings((current) => ({
                      ...current,
                      coinWeightsGrams: {
                        ...current.coinWeightsGrams,
                        [coin]: Number(event.target.value),
                      },
                    }))}
                  />
                </label>
              ))}
            </fieldset>
            <label>Percentual global de venda (%)
              <input
                type="number"
                min="0"
                max="100"
                step="1"
                value={economySettings.defaultSalePercent}
                onChange={(event) => setEconomySettings((current) => ({
                  ...current,
                  defaultSalePercent: Number(event.target.value),
                }))}
              />
            </label>
            <fieldset>
              <legend>Capacidade de carga (opcional; não há fórmula padrão)</legend>
              <label>Atributo usado
                <input
                  value={carryDraft.attributeCode}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, attributeCode: event.target.value }))}
                  placeholder="Código do atributo, por exemplo vigor"
                />
              </label>
              <label>Capacidade-base (g)
                <input type="number" min="0" step="1" value={carryDraft.baseCapacityGrams}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, baseCapacityGrams: event.target.value }))} />
              </label>
              <label>Gramas por ponto do atributo
                <input type="number" min="0" step="1" value={carryDraft.gramsPerAttributePoint}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, gramsPerAttributePoint: event.target.value }))} />
              </label>
              <label>Faixa confortável (%)
                <input type="number" min="0" max="100" step="1" value={carryDraft.comfortablePercent}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, comfortablePercent: event.target.value }))} />
              </label>
              <label>Faixa elevada (%)
                <input type="number" min="0" max="100" step="1" value={carryDraft.elevatedPercent}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, elevatedPercent: event.target.value }))} />
              </label>
              <label>Faixa sobrecarregada (%)
                <input type="number" min="0" max="100" step="1" value={carryDraft.overloadedPercent}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, overloadedPercent: event.target.value }))} />
              </label>
              <label>
                <input type="checkbox" checked={carryDraft.allowOverload}
                  onChange={(event) => setCarryDraft((current) => ({
                    ...current,
                    allowOverload: event.target.checked,
                    maxLoadPercent: event.target.checked ? (current.maxLoadPercent === '100' ? '150' : current.maxLoadPercent) : '100',
                  }))} />
                Permitir exceder 100% da capacidade
              </label>
              {carryDraft.allowOverload && (
                <label>Limite absoluto de carga (%)
                  <input type="number" min="101" step="1" value={carryDraft.maxLoadPercent}
                    onChange={(event) => setCarryDraft((current) => ({ ...current, maxLoadPercent: event.target.value }))} />
                </label>
              )}
              <label>Penalidade de movimento (%)
                <input type="number" min="0" max="100" step="1" value={carryDraft.movementPenaltyPercent}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, movementPenaltyPercent: event.target.value }))} />
              </label>
              <label>Penalidade de ações físicas (%)
                <input type="number" min="0" max="100" step="1" value={carryDraft.physicalActionPenaltyPercent}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, physicalActionPenaltyPercent: event.target.value }))} />
              </label>
              <label>
                <input type="checkbox" checked={carryDraft.restrictNewItems}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, restrictNewItems: event.target.checked }))} />
                Restringir novos itens acima da faixa elevada
              </label>
            </fieldset>
            <button className="adventure-primary" type="submit" disabled={savingEconomy}>
              {savingEconomy ? 'Salvando…' : 'Salvar economia global'}
            </button>
          </form>
        </section>
        <div className="lobby-grid">
          <section className="lobby-card">
            <h2>Categorias</h2>
            <div className="admin-category-list">
              {categories.map((item) => (
                <button
                  type="button"
                  key={item}
                  className={category === item ? 'is-selected' : ''}
                  onClick={() => setCategory(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </section>
          <section className="lobby-card">
            <h2>{category}</h2>
            {error && <p className="adventure-error" role="alert">{error}</p>}
            {loading ? <p>Carregando…</p> : (
              <div className="admin-entry-list">
                {entries.map((entry) => (
                  <div className="admin-entry" key={entry.id}>
                    <strong>{entry.name}</strong>
                    <small>v{entry.version} · {entry.isActive ? 'Ativo' : 'Inativo'}</small>
                    <p>{entry.description}</p>
                    {(entry.weightGrams !== undefined || entry.basePriceBronze !== undefined) && (
                      <small>
                        {entry.weightGrams === undefined ? 'Peso pendente' : `${entry.weightGrams} g`}
                        {entry.basePriceBronze === undefined ? ' · preço pendente' : ` · ${entry.basePriceBronze} bronzes`}
                        {entry.sellPercent === undefined ? '' : ` · venda ${entry.sellPercent}%`}
                        {entry.maxStack === undefined ? '' : ` · pilha ${entry.maxStack}`}
                      </small>
                    )}
                    <button type="button" onClick={() => editEntry(entry)}>Editar</button>
                    <button type="button" onClick={() => duplicateEntry(entry)}>Duplicar</button>
                    {entry.isActive && (
                      <button type="button" onClick={() => void deactivate(entry)}>Desativar</button>
                    )}
                    {!entry.isActive && (
                      <button type="button" onClick={() => void reactivate(entry)}>Reativar</button>
                    )}
                  </div>
                ))}
                {entries.length === 0 && <p>Nenhum conteúdo cadastrado.</p>}
              </div>
            )}
            <form className="adventure-field" onSubmit={(event) => void save(event)}>
              <label>Nome
                <input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={80} />
              </label>
              <label>Identificador
                <input value={slug} onChange={(event) => setSlug(event.target.value)} required pattern="[a-z0-9-]+" />
              </label>
              <label>Descrição
                <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={5000} />
              </label>
              {['Itens', 'Armas e armaduras', 'Alimentos e bebidas'].includes(category) && (
                <>
                  <label>Peso (g)
                    <input type="number" min="0" step="1" value={weightGrams}
                      onChange={(event) => setWeightGrams(event.target.value)} />
                  </label>
                  <label>Preço-base (bronzes)
                    <input inputMode="numeric" pattern="[0-9]*" value={basePriceBronze}
                      onChange={(event) => setBasePriceBronze(event.target.value)} />
                  </label>
                  <label>Percentual de venda (%)
                    <input type="number" min="0" max="100" step="1" value={sellPercent}
                      onChange={(event) => setSellPercent(event.target.value)} />
                  </label>
                  <label>Limite por pilha
                    <input type="number" min="1" step="1" value={maxStack}
                      onChange={(event) => setMaxStack(event.target.value)} />
                  </label>
                  <label>Tipo do item
                    <input value={itemType} onChange={(event) => setItemType(event.target.value)} maxLength={40} />
                  </label>
                  <label>Densidade do líquido (g/L, opcional)
                    <input type="number" min="1" step="1" value={liquidDensityGramsPerLiter}
                      onChange={(event) => setLiquidDensityGramsPerLiter(event.target.value)} />
                  </label>
                </>
              )}
              <button className="adventure-primary" type="submit">
                {editingId ? 'Salvar alterações' : 'Cadastrar'}
              </button>
            </form>
          </section>
        </div>
      </section>
    </main>
  );
}

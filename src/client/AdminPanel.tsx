import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from './auth-client';
import CatalogMechanicsEditor from './CatalogMechanicsEditor.js';
import { catalogFieldsForSave, preservedCatalogFields } from './catalog-entry-form.js';
import { pendingItemMechanics, type ItemKind, type ItemMechanics } from '../shared/game/items.js';
import type { RuleAttribute, RuleSkill } from '../shared/game/rules.js';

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
  mechanics?: unknown;
}

interface RuleConfiguration {
  creationAttributePoints: number;
  creationSkillPoints: number;
  startingLevel: number;
  hpBase: number;
  hpPerAttribute: number;
  hpPerLevel: number;
  hpAttributeCode: string;
  defenseBase: number;
  defenseAttributeCode: string;
  initiativeAttributeCode: string;
  initiativeSkillCode: string;
  criticalMargin: number;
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
const itemKindOptions: ItemKind[] = [
  'WEAPON', 'ARMOR', 'SHIELD', 'AMMUNITION', 'FOOD', 'DRINK', 'CONSUMABLE',
  'CONTAINER', 'BAG', 'TOOL', 'MATERIAL', 'ACCESSORY', 'MAGIC', 'TREASURE',
  'CLOTHING', 'GENERAL',
];

export default function AdminPanel({ onBack, onSignOut }: { onBack: () => void; onSignOut: () => void }) {
  const [category, setCategory] = useState(categories[0]);
  const [activeTab, setActiveTab] = useState('economy');
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [ruleAttributes, setRuleAttributes] = useState<RuleAttribute[]>([]);
  const [ruleSkills, setRuleSkills] = useState<RuleSkill[]>([]);
  const [ruleConfiguration, setRuleConfiguration] = useState<RuleConfiguration>();
  const [progressionThresholds, setProgressionThresholds] = useState('');
  const [rangeFrom, setRangeFrom] = useState('1');
  const [rangeTo, setRangeTo] = useState('3');
  const [rangeLimit, setRangeLimit] = useState('3');
  const [rangePointsPerLevel, setRangePointsPerLevel] = useState('1');
  const [skillPurchaseCost, setSkillPurchaseCost] = useState('1');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [weightGrams, setWeightGrams] = useState('');
  const [basePriceBronze, setBasePriceBronze] = useState('');
  const [sellPercent, setSellPercent] = useState('');
  const [maxStack, setMaxStack] = useState('99');
  const [itemType, setItemType] = useState('GENERAL');
  const [liquidDensityGramsPerLiter, setLiquidDensityGramsPerLiter] = useState('');
  const [payload, setPayload] = useState<Record<string, unknown>>({});
  const [mechanics, setMechanics] = useState<ItemMechanics>(pendingItemMechanics);
  const [isActive, setIsActive] = useState(true);
  const [editingId, setEditingId] = useState<string>();
  const [editingAttributeCode, setEditingAttributeCode] = useState<string>();
  const [editingSkillCode, setEditingSkillCode] = useState<string>();
  const [attributeMinValue, setAttributeMinValue] = useState('0');
  const [attributeMaxValue, setAttributeMaxValue] = useState('5');
  const [attributeMaxAtCreation, setAttributeMaxAtCreation] = useState('3');
  const [attributeSortOrder, setAttributeSortOrder] = useState('1');
  const [skillDefaultAttributeCode, setSkillDefaultAttributeCode] = useState('');
  const [skillMinRank, setSkillMinRank] = useState('0');
  const [skillMaxRank, setSkillMaxRank] = useState('4');
  const [skillMaxAtCreation, setSkillMaxAtCreation] = useState('2');
  const [skillSortOrder, setSkillSortOrder] = useState('1');
  const [economySettings, setEconomySettings] = useState<EconomySettings>({
    coinWeightsGrams: { diamond: 5, gold: 10, silver: 8, bronze: 6 },
    defaultSalePercent: 80,
    version: 1,
  });
  const [carryDraft, setCarryDraft] = useState({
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
      if (category === 'Atributos') {
        const response = await apiFetch('/api/admin/rules/attributes');
        const body = await response.json() as { attributes?: RuleAttribute[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? 'Não foi possível carregar os atributos das regras.');
        setRuleAttributes(body.attributes ?? []);
        if (editingAttributeCode === undefined) {
          setAttributeSortOrder(String((body.attributes ?? []).length + 1));
        }
        setEntries([]);
        return;
      }
      if (category === 'Perícias') {
        const response = await apiFetch('/api/admin/rules/skills');
        const body = await response.json() as { skills?: RuleSkill[]; attributes?: RuleAttribute[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? 'Não foi possível carregar as perícias das regras.');
        setRuleSkills(body.skills ?? []);
        setRuleAttributes(body.attributes ?? []);
        if (editingSkillCode === undefined) {
          setSkillSortOrder(String((body.skills ?? []).length + 1));
          setSkillDefaultAttributeCode(body.attributes?.[0]?.code ?? '');
        }
        setEntries([]);
        return;
      }
      if (category === 'Regras do RPG') {
        const response = await apiFetch('/api/admin/rules/configuration');
        const body = await response.json() as {
          configuration?: RuleConfiguration;
          attributes?: RuleAttribute[];
          skills?: RuleSkill[];
          error?: string;
        };
        if (!response.ok) throw new Error(body.error ?? 'Não foi possível carregar as regras do RPG.');
        setRuleConfiguration(body.configuration);
        setRuleAttributes(body.attributes ?? []);
        setRuleSkills(body.skills ?? []);
        setEntries([]);
        return;
      }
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
    if (activeTab !== 'economy') void load();
  }, [category, activeTab]);

  useEffect(() => {
    if (category !== 'EXP e progressão') return;
    const thresholdEntry = entries.find((entry) => entry.slug === 'limites-exp-acumulados');
    setProgressionThresholds(Array.isArray(thresholdEntry?.payload.experienceThresholds)
      ? thresholdEntry!.payload.experienceThresholds.join(', ')
      : '');
    if (typeof thresholdEntry?.payload.skillPurchaseCost === 'number') {
      setSkillPurchaseCost(String(thresholdEntry.payload.skillPurchaseCost));
    }
  }, [entries, category]);

  function selectCategory(nextCategory: string): void {
    if (nextCategory !== category) {
      setName('');
      setSlug('');
      setDescription('');
      setWeightGrams('');
      setBasePriceBronze('');
      setSellPercent('');
      setMaxStack('99');
      setItemType('GENERAL');
      setLiquidDensityGramsPerLiter('');
      setPayload({});
      setMechanics(pendingItemMechanics);
      setIsActive(true);
      setEditingId(undefined);
      setEditingAttributeCode(undefined);
      setEditingSkillCode(undefined);
      setAttributeMinValue('0');
      setAttributeMaxValue('5');
      setAttributeMaxAtCreation('3');
      setSkillDefaultAttributeCode('');
      setSkillMinRank('0');
      setSkillMaxRank('4');
      setSkillMaxAtCreation('2');
    }
    setCategory(nextCategory);
    setActiveTab(nextCategory);
  }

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
      const hasCarryCapacity = [
        carryDraft.baseCapacityGrams,
        carryDraft.gramsPerAttributePoint,
        carryDraft.comfortablePercent,
        carryDraft.elevatedPercent,
        carryDraft.overloadedPercent,
      ].some((value) => value.trim() !== '');
      const carryCapacityRules = hasCarryCapacity
        ? {
            attributeCode: 'potencia',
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
      if (category === 'Atributos') {
        const nextAttribute: RuleAttribute = {
          code: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          minValue: Number(attributeMinValue),
          maxValue: Number(attributeMaxValue),
          maxAtCreation: Number(attributeMaxAtCreation),
          sortOrder: Number(attributeSortOrder),
        };
        const attributes = editingAttributeCode
          ? ruleAttributes.map((attribute) => attribute.code === editingAttributeCode
              ? { ...nextAttribute, code: editingAttributeCode }
              : attribute)
          : [...ruleAttributes, nextAttribute];
        const response = await apiFetch('/api/admin/rules/attributes', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ attributes }),
        });
        const body = await response.json() as { attributes?: RuleAttribute[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? 'Não foi possível salvar os atributos.');
        setRuleAttributes(body.attributes ?? []);
        setEditingAttributeCode(undefined);
        setName('');
        setSlug('');
        setDescription('');
        setAttributeMinValue('0');
        setAttributeMaxValue('5');
        setAttributeMaxAtCreation('3');
        setAttributeSortOrder(String((body.attributes ?? []).length + 1));
        await load();
        return;
      }
      if (category === 'Perícias') {
        const nextSkill: RuleSkill = {
          code: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          defaultAttributeCode: skillDefaultAttributeCode,
          minRank: Number(skillMinRank),
          maxRank: Number(skillMaxRank),
          maxAtCreation: Number(skillMaxAtCreation),
          sortOrder: Number(skillSortOrder),
        };
        const skills = editingSkillCode
          ? ruleSkills.map((skill) => skill.code === editingSkillCode
              ? { ...nextSkill, code: editingSkillCode }
              : skill)
          : [...ruleSkills, nextSkill];
        const response = await apiFetch('/api/admin/rules/skills', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ skills }),
        });
        const body = await response.json() as { skills?: RuleSkill[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? 'Não foi possível salvar as perícias.');
        setRuleSkills(body.skills ?? []);
        setEditingSkillCode(undefined);
        setName('');
        setSlug('');
        setDescription('');
        setSkillMinRank('0');
        setSkillMaxRank('4');
        setSkillMaxAtCreation('2');
        setSkillSortOrder(String((body.skills ?? []).length + 1));
        await load();
        return;
      }
      if (category === 'Regras do RPG') {
        if (!ruleConfiguration) throw new Error('As regras do RPG ainda não foram carregadas.');
        const response = await apiFetch('/api/admin/rules/configuration', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ configuration: ruleConfiguration }),
        });
        const body = await response.json() as { error?: string };
        if (!response.ok) throw new Error(body.error ?? 'Não foi possível salvar as regras do RPG.');
        await load();
        return;
      }
      if (category === 'EXP e progressão') {
        return;
      }
      const catalogFields = catalogFieldsForSave(payload, mechanics);
      const response = await apiFetch('/api/admin/catalog', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          category,
          slug,
          name,
          description,
          ...catalogFields,
          isActive,
          id: editingId,
          ...(itemFormVisible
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
      setPayload({});
      setMechanics(pendingItemMechanics);
      setIsActive(true);
      setEditingId(undefined);
      setEditingAttributeCode(undefined);
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Falha ao salvar.');
    }
  }

  async function deactivate(entry: CatalogEntry): Promise<void> {
    if (category === 'EXP e progressão') {
      const response = await apiFetch(`/api/admin/progression/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
      if (!response.ok) {
        setError('Não foi possível excluir o registro de progressão.');
        return;
      }
      await load();
      return;
    }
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
    setPayload(preservedCatalogFields(entry).payload);
    setMechanics(entry.mechanics
      ? catalogFieldsForSave(entry.payload, entry.mechanics).mechanics
      : pendingItemMechanics);
    setIsActive(entry.isActive);
  }

  function editProgressionEntry(entry: CatalogEntry): void {
    setEditingId(entry.id);
    if (entry.slug === 'limites-exp-acumulados') return;
    setRangeFrom(String(typeof entry.payload.levelFrom === 'number' ? entry.payload.levelFrom : 1));
    setRangeTo(String(typeof entry.payload.levelTo === 'number' ? entry.payload.levelTo : 3));
    setRangeLimit(String(typeof entry.payload.limit === 'number' ? entry.payload.limit : 3));
    setRangePointsPerLevel(String(typeof entry.payload.pointsPerLevel === 'number' ? entry.payload.pointsPerLevel : 1));
    if (typeof entry.payload.skillPurchaseCost === 'number') {
      setSkillPurchaseCost(String(entry.payload.skillPurchaseCost));
    }
  }

  function editAttribute(attribute: RuleAttribute): void {
    setEditingAttributeCode(attribute.code);
    setEditingId(undefined);
    setName(attribute.name);
    setSlug(attribute.code);
    setDescription(attribute.description);
    setAttributeMinValue(String(attribute.minValue));
    setAttributeMaxValue(String(attribute.maxValue));
    setAttributeMaxAtCreation(String(attribute.maxAtCreation));
    setAttributeSortOrder(String(attribute.sortOrder));
  }

  function editSkill(skill: RuleSkill): void {
    setEditingSkillCode(skill.code);
    setEditingAttributeCode(undefined);
    setEditingId(undefined);
    setName(skill.name);
    setSlug(skill.code);
    setDescription(skill.description);
    setSkillDefaultAttributeCode(skill.defaultAttributeCode);
    setSkillMinRank(String(skill.minRank));
    setSkillMaxRank(String(skill.maxRank));
    setSkillMaxAtCreation(String(skill.maxAtCreation));
    setSkillSortOrder(String(skill.sortOrder));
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
    setPayload(preservedCatalogFields(entry).payload);
    setMechanics(entry.mechanics
      ? catalogFieldsForSave(entry.payload, entry.mechanics).mechanics
      : pendingItemMechanics);
    setIsActive(true);
  }

  function updateLegacyNumber(key: 'satiety' | 'hydration' | 'capacity', value: string): void {
    setPayload((current) => {
      const next = { ...current };
      if (value === '') delete next[key];
      else if (Number.isFinite(Number(value))) next[key] = Number(value);
      return next;
    });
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

  async function saveProgressionThresholds(): Promise<void> {
    setError(undefined);
    const thresholds = progressionThresholds
      .split(',')
      .map((value) => Number(value.trim()))
      .filter((value) => Number.isInteger(value));
    const cost = Number(skillPurchaseCost);
    if (thresholds.length !== 30) {
      setError('Informe os 30 limites acumulados de EXP separados por vírgula.');
      return;
    }
    if (!Number.isInteger(cost) || cost < 1) {
      setError('Informe um custo válido para comprar uma perícia.');
      return;
    }
    try {
      const thresholdEntry = entries.find((entry) => entry.slug === 'limites-exp-acumulados');
      const response = await apiFetch('/api/admin/catalog', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: thresholdEntry?.id,
          category: 'EXP e progressão',
          slug: 'limites-exp-acumulados',
          name: 'Limites acumulados de EXP',
          description: 'Limites acumulados que acionam a subida de nível.',
          payload: { experienceThresholds: thresholds, skillPurchaseCost: cost },
          isActive: true,
          version: thresholdEntry?.version ?? 1,
        }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Não foi possível salvar a configuração global.');
      await load();
    } catch (thresholdError) {
      setError(thresholdError instanceof Error ? thresholdError.message : 'Falha ao salvar a configuração global.');
    }
  }

  async function saveProgressionRange(): Promise<void> {
    setError(undefined);
    const levelFrom = Number(rangeFrom);
    const levelTo = Number(rangeTo);
    const limit = Number(rangeLimit);
    const pointsPerLevel = Number(rangePointsPerLevel);
    if (
      !Number.isInteger(levelFrom) || !Number.isInteger(levelTo) ||
      levelFrom < 1 || levelTo > 30 || levelTo < levelFrom ||
      !Number.isInteger(limit) || limit < 0 ||
      !Number.isInteger(pointsPerLevel) || pointsPerLevel < 0
    ) {
      setError('Revise os níveis, limites e custos da faixa.');
      return;
    }
    try {
      const response = await apiFetch('/api/admin/catalog', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: editingId,
          category: 'EXP e progressão',
          slug: `limite-niveis-${levelFrom}-${levelTo}`,
          name: `Limite dos níveis ${levelFrom}–${levelTo}`,
          description: `Limite de atributos: ${limit}; pontos por nível: ${pointsPerLevel}.`,
          payload: {
            levelFrom,
            levelTo,
            limit,
            pointsPerLevel,
          },
          isActive: true,
          version: editingId ? entries.find((entry) => entry.id === editingId)?.version ?? 1 : 1,
        }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Não foi possível salvar a faixa.');
      setEditingId(undefined);
      await load();
    } catch (rangeError) {
      setError(rangeError instanceof Error ? rangeError.message : 'Falha ao salvar a faixa.');
    }
  }

  const hasConfiguredMechanics = [
    mechanics.kind,
    mechanics.category,
    mechanics.subcategory,
    mechanics.stackLimit,
    mechanics.consumable,
    mechanics.equipment,
    mechanics.requirements,
    mechanics.weapon,
    mechanics.protection,
    mechanics.ammunition,
    mechanics.durability,
    mechanics.effects,
    mechanics.storage,
  ].some((property) => property.status !== 'PENDING');
  const itemFormVisible = ['Itens', 'Armas e armaduras', 'Alimentos e bebidas'].includes(category) ||
    (editingId !== undefined && !['EXP e progressão', 'Regras do RPG', 'Atributos', 'Perícias'].includes(category)) ||
    Object.keys(payload).length > 0 ||
    itemType !== 'GENERAL' ||
    hasConfiguredMechanics;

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
        <div className="admin-tab-picker">
          <label htmlFor="admin-section-select">Seção administrativa</label>
          <select
            id="admin-section-select"
            value={activeTab}
            onChange={(event) => {
              const nextTab = event.target.value;
              if (nextTab === 'economy') setActiveTab(nextTab);
              else selectCategory(nextTab);
            }}
          >
            <option value="economy">Economia global</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {item === 'Economia' ? 'Catálogo econômico' : item}
              </option>
            ))}
          </select>
        </div>
        {error && <p className="adventure-error" role="alert">{error}</p>}
        {activeTab === 'economy' ? (
        <section className="lobby-card admin-tab-panel">
          <h2>Economia global</h2>
          <form className="adventure-field" onSubmit={(event) => void saveEconomySettings(event)}>
            <fieldset>
              <legend>Peso das moedas (gramas)</legend>
              <div className="coin-weight-grid">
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
              </div>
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
              <legend>Capacidade de carga (opcional)</legend>
              <small>O atributo de carga é fixo: Potência (Força).</small>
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
              <label className="admin-checkbox-row">
                <input type="checkbox" checked={carryDraft.allowOverload}
                  onChange={(event) => setCarryDraft((current) => ({
                    ...current,
                    allowOverload: event.target.checked,
                    maxLoadPercent: event.target.checked ? (current.maxLoadPercent === '100' ? '150' : current.maxLoadPercent) : '100',
                  }))} />
                <span>Permitir exceder 100% da capacidade</span>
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
              <label className="admin-checkbox-row">
                <input type="checkbox" checked={carryDraft.restrictNewItems}
                  onChange={(event) => setCarryDraft((current) => ({ ...current, restrictNewItems: event.target.checked }))} />
                <span>Restringir novos itens acima da faixa elevada</span>
              </label>
            </fieldset>
            <button className="adventure-primary" type="submit" disabled={savingEconomy}>
              {savingEconomy ? 'Salvando…' : 'Salvar economia global'}
            </button>
          </form>
        </section>
        ) : (
          <section className="lobby-card admin-tab-panel">
            <h2>{category}</h2>
            <div className="admin-catalog-workspace">
              <section className="admin-catalog-list-section">
                <h3>Conteúdos cadastrados</h3>
            {loading ? <p>Carregando…</p> : (
              <div className="admin-entry-list">
                {category === 'Atributos'
                  ? ruleAttributes.map((attribute) => (
                      <div className="admin-entry" key={attribute.code}>
                        <strong>{attribute.name}</strong>
                        <small>{attribute.code} · mínimo {attribute.minValue} · máximo {attribute.maxValue} · máximo na criação {attribute.maxAtCreation}</small>
                        <p>{attribute.description}</p>
                        <button type="button" onClick={() => editAttribute(attribute)}>Editar</button>
                      </div>
                    ))
                  : category === 'Regras do RPG'
                    ? (ruleConfiguration ? (
                      <div className="admin-entry">
                        <strong>Configuração mecânica</strong>
                        <small>v{ruleConfiguration ? 'atual' : ''} · {ruleConfiguration.startingLevel} nível inicial · {ruleConfiguration.creationAttributePoints} pontos de atributos</small>
                        <p>HP, Defesa, Iniciativa e margem crítica do conjunto de regras.</p>
                        <button type="button" onClick={() => undefined}>Editando no formulário</button>
                      </div>
                    ) : <p>Nenhuma configuração carregada.</p>)
                  : category === 'Perícias'
                    ? ruleSkills.map((skill) => (
                        <div className="admin-entry" key={skill.code}>
                          <strong>{skill.name}</strong>
                          <small>{skill.code} · atributo {skill.defaultAttributeCode} · posto mínimo {skill.minRank} · máximo {skill.maxRank} · criação {skill.maxAtCreation}</small>
                          <p>{skill.description}</p>
                          <button type="button" onClick={() => editSkill(skill)}>Editar</button>
                        </div>
                      ))
                  : (category === 'EXP e progressão'
                      ? entries.filter((entry) => entry.slug !== 'limites-exp-acumulados')
                      : entries
                    ).map((entry) => (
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
                        <button type="button" onClick={() => category === 'EXP e progressão' ? editProgressionEntry(entry) : editEntry(entry)}>Editar</button>
                        {category !== 'EXP e progressão' && (
                          <button type="button" onClick={() => duplicateEntry(entry)}>Duplicar</button>
                        )}
                        {entry.isActive && (
                         <button type="button" onClick={() => void deactivate(entry)}>
                           {category === 'EXP e progressão' ? 'Excluir' : 'Desativar'}
                         </button>
                        )}
                        {!entry.isActive && category !== 'EXP e progressão' && (
                          <button type="button" onClick={() => void reactivate(entry)}>Reativar</button>
                        )}
                      </div>
                    ))}
                {category === 'Atributos' && ruleAttributes.length === 0 && <p>Nenhum atributo cadastrado.</p>}
                {category === 'Perícias' && ruleSkills.length === 0 && <p>Nenhuma perícia cadastrada.</p>}
                {category !== 'Atributos' && category !== 'Perícias' && category !== 'Regras do RPG' && entries.length === 0 && <p>Nenhum conteúdo cadastrado.</p>}
              </div>
            )}
              </section>
              <section className="admin-catalog-form-section">
                <h3>{category === 'Regras do RPG' ? 'Editar regras do RPG' : editingId || editingAttributeCode || editingSkillCode ? 'Editar conteúdo' : 'Adicionar conteúdo'}</h3>
            <form className="adventure-field" onSubmit={(event) => void save(event)}>
              {category !== 'Regras do RPG' && category !== 'EXP e progressão' && (
                <>
              <label>Nome
                <input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={80} />
              </label>
              <label>Identificador
                <input
                  value={slug}
                  onChange={(event) => setSlug(event.target.value)}
                  required
                  disabled={(category === 'Atributos' && editingAttributeCode !== undefined) ||
                    (category === 'Perícias' && editingSkillCode !== undefined)}
                  pattern={category === 'Atributos' || category === 'Perícias' ? '[a-z][a-z0-9_]*' : '[a-z0-9-]+'}
                />
              </label>
              <label>Descrição
                <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={5000} />
              </label>
                </>
              )}
              {category === 'Atributos' && (
                <>
                  <label>Valor mínimo
                    <input type="number" min="0" step="1" value={attributeMinValue}
                      onChange={(event) => setAttributeMinValue(event.target.value)} required />
                  </label>
                  <label>Valor máximo
                    <input type="number" min="0" step="1" value={attributeMaxValue}
                      onChange={(event) => setAttributeMaxValue(event.target.value)} required />
                  </label>
                  <label>Máximo permitido na criação
                    <input type="number" min="0" step="1" value={attributeMaxAtCreation}
                      onChange={(event) => setAttributeMaxAtCreation(event.target.value)} required />
                  </label>
                  <label>Ordem
                    <input type="number" min="0" step="1" value={attributeSortOrder}
                      onChange={(event) => setAttributeSortOrder(event.target.value)} required />
                  </label>
                  <small>Salvar cria uma nova versão padrão das regras; campanhas existentes permanecem na versão atual.</small>
                </>
              )}
              {category === 'Perícias' && (
                <>
                  <label>Atributo padrão
                    <select value={skillDefaultAttributeCode} onChange={(event) => setSkillDefaultAttributeCode(event.target.value)} required>
                      {ruleAttributes.map((attribute) => (
                        <option key={attribute.code} value={attribute.code}>{attribute.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>Posto mínimo
                    <input type="number" min="0" step="1" value={skillMinRank}
                      onChange={(event) => setSkillMinRank(event.target.value)} required />
                  </label>
                  <label>Posto máximo
                    <input type="number" min="0" step="1" value={skillMaxRank}
                      onChange={(event) => setSkillMaxRank(event.target.value)} required />
                  </label>
                  <label>Máximo permitido na criação
                    <input type="number" min="0" step="1" value={skillMaxAtCreation}
                      onChange={(event) => setSkillMaxAtCreation(event.target.value)} required />
                  </label>
                  <label>Ordem
                    <input type="number" min="0" step="1" value={skillSortOrder}
                      onChange={(event) => setSkillSortOrder(event.target.value)} required />
                  </label>
                  <small>Salvar cria uma nova versão padrão das regras; campanhas existentes permanecem na versão atual.</small>
                </>
              )}
              {category === 'Regras do RPG' && ruleConfiguration && (
                <>
                  <label>Pontos de atributos na criação
                    <input type="number" min="0" step="1" value={ruleConfiguration.creationAttributePoints}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, creationAttributePoints: Number(event.target.value) }))} />
                  </label>
                  <label>Pontos de perícias na criação
                    <input type="number" min="0" step="1" value={ruleConfiguration.creationSkillPoints}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, creationSkillPoints: Number(event.target.value) }))} />
                  </label>
                  <label>Nível inicial
                    <input type="number" min="1" step="1" value={ruleConfiguration.startingLevel}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, startingLevel: Number(event.target.value) }))} />
                  </label>
                  <label>HP base
                    <input type="number" min="1" step="1" value={ruleConfiguration.hpBase}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, hpBase: Number(event.target.value) }))} />
                  </label>
                  <label>HP por ponto do atributo
                    <input type="number" min="0" step="1" value={ruleConfiguration.hpPerAttribute}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, hpPerAttribute: Number(event.target.value) }))} />
                  </label>
                  <label>HP por nível
                    <input type="number" min="0" step="1" value={ruleConfiguration.hpPerLevel}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, hpPerLevel: Number(event.target.value) }))} />
                  </label>
                  <label>Atributo de HP
                    <select value={ruleConfiguration.hpAttributeCode}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, hpAttributeCode: event.target.value }))}>
                      {ruleAttributes.map((attribute) => <option key={attribute.code} value={attribute.code}>{attribute.name}</option>)}
                    </select>
                  </label>
                  <label>Defesa base
                    <input type="number" min="0" step="1" value={ruleConfiguration.defenseBase}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, defenseBase: Number(event.target.value) }))} />
                  </label>
                  <label>Atributo de Defesa
                    <select value={ruleConfiguration.defenseAttributeCode}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, defenseAttributeCode: event.target.value }))}>
                      {ruleAttributes.map((attribute) => <option key={attribute.code} value={attribute.code}>{attribute.name}</option>)}
                    </select>
                  </label>
                  <label>Atributo de Iniciativa
                    <select value={ruleConfiguration.initiativeAttributeCode}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, initiativeAttributeCode: event.target.value }))}>
                      {ruleAttributes.map((attribute) => <option key={attribute.code} value={attribute.code}>{attribute.name}</option>)}
                    </select>
                  </label>
                  <label>Perícia de Iniciativa
                    <select value={ruleConfiguration.initiativeSkillCode}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, initiativeSkillCode: event.target.value }))}>
                      {ruleSkills.map((skill) => <option key={skill.code} value={skill.code}>{skill.name}</option>)}
                    </select>
                  </label>
                  <label>Margem crítica
                    <input type="number" min="1" step="1" value={ruleConfiguration.criticalMargin}
                      onChange={(event) => setRuleConfiguration((current) => current && ({ ...current, criticalMargin: Number(event.target.value) }))} />
                  </label>
                  <small>Salvar cria uma nova versão padrão das regras; campanhas existentes permanecem na versão atual.</small>
                </>
              )}
              {category === 'EXP e progressão' && (
                <>
                  <fieldset>
                    <legend>Configuração global</legend>
                  <label>Limites acumulados de EXP (30 valores separados por vírgula)
                    <textarea value={progressionThresholds} onChange={(event) => setProgressionThresholds(event.target.value)} />
                  </label>
                  <label>Custo de pontos para comprar uma perícia
                    <input type="number" min="1" max="20" value={skillPurchaseCost} onChange={(event) => setSkillPurchaseCost(event.target.value)} />
                  </label>
                    <button className="adventure-primary" type="button" onClick={() => void saveProgressionThresholds()}>
                      Salvar configuração global
                    </button>
                  </fieldset>
                  <fieldset>
                    <legend>Faixas de níveis</legend>
                  <label>Nível inicial da faixa
                    <input type="number" min="1" max="30" value={rangeFrom} onChange={(event) => setRangeFrom(event.target.value)} />
                  </label>
                  <label>Nível final da faixa
                    <input type="number" min="1" max="30" value={rangeTo} onChange={(event) => setRangeTo(event.target.value)} />
                  </label>
                  <label>Limite de atributo
                    <input type="number" min="0" max="20" value={rangeLimit} onChange={(event) => setRangeLimit(event.target.value)} />
                  </label>
                  <label>Pontos de atributos/perícias por nível
                    <input type="number" min="0" max="20" value={rangePointsPerLevel} onChange={(event) => setRangePointsPerLevel(event.target.value)} />
                  </label>
                    <button className="adventure-primary" type="button" onClick={() => void saveProgressionRange()}>
                      {editingId ? 'Salvar faixa' : 'Adicionar faixa'}
                    </button>
                  </fieldset>
                </>
              )}
              {itemFormVisible && (
                <>
                  <label>Peso (g)
                    <input type="number" min="0" step="1" value={weightGrams}
                      onChange={(event) => setWeightGrams(event.target.value)} />
                  </label>
                  <label>Preço de compra (bronzes)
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
                    <select value={itemType} onChange={(event) => setItemType(event.target.value)}>
                      {!itemKindOptions.some((kindOption) => kindOption === itemType) && (
                        <option value={itemType}>Valor legado: {itemType}</option>
                      )}
                      {itemKindOptions.map((kindOption) => (
                        <option key={kindOption} value={kindOption}>{kindOption}</option>
                      ))}
                    </select>
                  </label>
                  <label>Densidade do líquido (g/L, opcional)
                    <input type="number" min="1" step="1" value={liquidDensityGramsPerLiter}
                      onChange={(event) => setLiquidDensityGramsPerLiter(event.target.value)} />
                  </label>
                  <fieldset>
                    <legend>Alimentação e propriedades legadas</legend>
                    <label>Tipo de propriedade legada
                      <select
                        value={typeof payload.kind === 'string' ? payload.kind : ''}
                        onChange={(event) => setPayload((current) => {
                          const next = { ...current };
                          if (event.target.value) next.kind = event.target.value;
                          else delete next.kind;
                          return next;
                        })}
                      >
                        <option value="">Não definido</option>
                        {typeof payload.kind === 'string' &&
                          !['FOOD', 'DRINK', 'CONTAINER'].includes(payload.kind) && (
                            <option value={payload.kind}>Legado: {payload.kind}</option>
                          )}
                        <option value="FOOD">Alimento</option>
                        <option value="DRINK">Bebida</option>
                        <option value="CONTAINER">Recipiente</option>
                      </select>
                    </label>
                    {(payload.kind === 'FOOD' || mechanics.kind.status === 'CONFIGURED' &&
                      mechanics.kind.value === 'FOOD' || 'satiety' in payload) && (
                      <label>Saciedade (propriedade legada)
                        <input
                          type="number"
                          step="any"
                          value={typeof payload.satiety === 'number' ? payload.satiety : ''}
                          onChange={(event) => updateLegacyNumber('satiety', event.target.value)}
                        />
                      </label>
                    )}
                    {(payload.kind === 'DRINK' || mechanics.kind.status === 'CONFIGURED' &&
                      mechanics.kind.value === 'DRINK' || 'hydration' in payload) && (
                      <label>Hidratação (propriedade legada)
                        <input
                          type="number"
                          step="any"
                          value={typeof payload.hydration === 'number' ? payload.hydration : ''}
                          onChange={(event) => updateLegacyNumber('hydration', event.target.value)}
                        />
                      </label>
                    )}
                    {(payload.kind === 'CONTAINER' || mechanics.kind.status === 'CONFIGURED' &&
                      mechanics.kind.value === 'CONTAINER' || 'capacity' in payload) && (
                      <label>Capacidade legada (unidades usadas pelo jogo)
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={typeof payload.capacity === 'number' ? payload.capacity : ''}
                          onChange={(event) => updateLegacyNumber('capacity', event.target.value)}
                        />
                      </label>
                    )}
                    <small>Outras propriedades JSON legadas são mantidas sem alteração.</small>
                  </fieldset>
                  <CatalogMechanicsEditor value={mechanics} onChange={setMechanics} />
                  <fieldset>
                    <legend>Disponibilidade e condição</legend>
                    <label>
                      <input type="checkbox" checked={isActive}
                        onChange={(event) => setIsActive(event.target.checked)} />
                      Disponível no catálogo
                    </label>
                    <small>
                      Disponibilidade no catálogo é global; quantidade em estoque é configurada por campanha.
                      O esquema configura durabilidade máxima e perda por uso, mas não define condição atual do item.
                    </small>
                  </fieldset>
                </>
              )}
              {category !== 'EXP e progressão' && (
              <button className="adventure-primary" type="submit">
                {category === 'Regras do RPG' || editingId || editingAttributeCode || editingSkillCode ? 'Salvar alterações' : 'Cadastrar'}
              </button>
              )}
            </form>
              </section>
            </div>
          </section>
        )}
      </section>
    </main>
  );
}

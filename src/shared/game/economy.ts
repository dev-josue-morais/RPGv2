export const bronzePerCoin = {
  diamond: 1_000_000n,
  gold: 10_000n,
  silver: 100n,
  bronze: 1n,
} as const;

export interface CoinWeightsGrams {
  diamond: number;
  gold: number;
  silver: number;
  bronze: number;
}

export interface CarryCapacityRules {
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
}

export interface GlobalEconomySettings {
  coinWeightsGrams: CoinWeightsGrams;
  defaultSalePercent: number;
  carryCapacityRules?: CarryCapacityRules;
  version: number;
}

export interface CampaignEconomyRules {
  salePercent?: number;
  carryCapacityRules?: CarryCapacityRules;
}

export interface CoinBreakdown {
  diamond: string;
  gold: string;
  silver: string;
  bronze: string;
}

export interface CarryLoad {
  weightGrams: number;
  capacityGrams?: number;
  occupancyPercent?: number;
  status:
    | 'UNCONFIGURED'
    | 'WEIGHT_INCOMPLETE'
    | 'COMFORTABLE'
    | 'ELEVATED'
    | 'OVERLOADED'
    | 'OVER_CAPACITY';
  unknownWeightItems: number;
}

export interface CarriedItemWeight {
  quantity: number;
  weightGrams?: number;
  liquidQuantity?: number;
  liquidDensityGramsPerLiter?: number;
}

export const defaultCoinWeightsGrams: CoinWeightsGrams = {
  diamond: 5,
  gold: 10,
  silver: 8,
  bronze: 6,
};

export function parseBronzeAmount(value: unknown): bigint {
  const maxPostgresBigint = 9_223_372_036_854_775_807n;
  if (typeof value === 'bigint') {
    if (value < 0n || value > maxPostgresBigint) {
      throw new RangeError('O valor em bronzes está fora do intervalo permitido.');
    }
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError('Informe uma quantidade inteira e segura de bronzes.');
    }
    return BigInt(value);
  }
  if (typeof value === 'string' && /^\d{1,19}$/.test(value)) {
    const parsed = BigInt(value);
    if (parsed <= maxPostgresBigint) return parsed;
  }
  throw new RangeError('Informe uma quantidade inteira válida de bronzes.');
}

export function coinsFromBronze(balance: bigint): CoinBreakdown {
  if (balance < 0n) throw new RangeError('O saldo não pode ser negativo.');
  let remaining = balance;
  const diamond = remaining / bronzePerCoin.diamond;
  remaining %= bronzePerCoin.diamond;
  const gold = remaining / bronzePerCoin.gold;
  remaining %= bronzePerCoin.gold;
  const silver = remaining / bronzePerCoin.silver;
  remaining %= bronzePerCoin.silver;
  return {
    diamond: diamond.toString(),
    gold: gold.toString(),
    silver: silver.toString(),
    bronze: remaining.toString(),
  };
}

export function salePriceInBronze(basePrice: bigint, percent: number): bigint {
  if (basePrice < 0n || !Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError('Preço-base ou percentual de venda inválido.');
  }
  return (basePrice * BigInt(percent)) / 100n;
}

export function coinWeightGrams(balanceBronze: bigint, weights: CoinWeightsGrams): number {
  const coins = coinsFromBronze(balanceBronze);
  return safeWeight(
    BigInt(coins.diamond) * BigInt(weights.diamond) +
    BigInt(coins.gold) * BigInt(weights.gold) +
    BigInt(coins.silver) * BigInt(weights.silver) +
    BigInt(coins.bronze) * BigInt(weights.bronze),
  );
}

export function calculateCarryLoad(
  items: readonly CarriedItemWeight[],
  balanceBronze: bigint,
  coinWeights: CoinWeightsGrams,
  attributes: Record<string, number>,
  rules?: CarryCapacityRules,
): CarryLoad {
  let weightGrams = coinWeightGrams(balanceBronze, coinWeights);
  let unknownWeightItems = 0;
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 0) {
      throw new RangeError('A quantidade carregada deve ser um inteiro não negativo.');
    }
    if (!Number.isInteger(item.weightGrams) || (item.weightGrams ?? -1) < 0) {
      if (item.quantity > 0) unknownWeightItems += 1;
    } else {
      weightGrams += (item.weightGrams ?? 0) * item.quantity;
    }
    const liquidQuantity = item.liquidQuantity ?? 0;
    if (!Number.isFinite(liquidQuantity) || liquidQuantity < 0) {
      throw new RangeError('A quantidade de líquido deve ser não negativa.');
    }
    if (liquidQuantity > 0) {
      const density = item.liquidDensityGramsPerLiter;
      if (!Number.isInteger(density) || density === undefined || density <= 0) {
        unknownWeightItems += 1;
      } else {
        weightGrams += Math.ceil(liquidQuantity * density);
      }
    }
  }
  if (!Number.isSafeInteger(weightGrams) || weightGrams < 0) {
    throw new RangeError('O peso total excede o limite numérico seguro.');
  }
  if (!rules) return { weightGrams, status: 'UNCONFIGURED', unknownWeightItems };
  if (unknownWeightItems > 0) return { weightGrams, status: 'WEIGHT_INCOMPLETE', unknownWeightItems };
  const attributeValue = attributes[rules.attributeCode];
  if (!Number.isFinite(attributeValue)) return { weightGrams, status: 'UNCONFIGURED', unknownWeightItems };
  const capacityGrams = Math.max(
    0,
    rules.baseCapacityGrams + rules.gramsPerAttributePoint * attributeValue,
  );
  if (!Number.isSafeInteger(capacityGrams)) {
    throw new RangeError('A capacidade excede o limite numérico seguro.');
  }
  const occupancyPercent = capacityGrams === 0
    ? (weightGrams === 0 ? 0 : Number.POSITIVE_INFINITY)
    : safeOccupancyPercent(weightGrams, capacityGrams);
  const maximumPercent = rules.allowOverload ? rules.maxLoadPercent : 100;
  let status: CarryLoad['status'];
  if (occupancyPercent > maximumPercent) status = 'OVER_CAPACITY';
  else if (occupancyPercent > rules.overloadedPercent) status = 'OVERLOADED';
  else if (occupancyPercent > rules.elevatedPercent) status = 'ELEVATED';
  else status = 'COMFORTABLE';
  return { weightGrams, capacityGrams, occupancyPercent, status, unknownWeightItems };
}

export function normalizeCarryCapacityRules(value: unknown): CarryCapacityRules | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) ||
    typeof value.attributeCode !== 'string' || !value.attributeCode.trim() ||
    !isNonnegativeInteger(value.baseCapacityGrams) ||
    !isNonnegativeInteger(value.gramsPerAttributePoint) ||
    !isPercentage(value.comfortablePercent) ||
    !isPercentage(value.elevatedPercent) ||
    !isPercentage(value.overloadedPercent) ||
    typeof value.allowOverload !== 'boolean' ||
    !isLoadLimitPercent(value.maxLoadPercent) ||
    !(value.comfortablePercent < value.elevatedPercent &&
      value.elevatedPercent < value.overloadedPercent &&
      value.overloadedPercent <= 100) ||
    (value.allowOverload ? value.maxLoadPercent <= 100 : value.maxLoadPercent !== 100)) {
    throw new RangeError('A configuração de capacidade de carga é inválida.');
  }
  const consequences = value.consequences;
  if (consequences !== undefined && !isRecord(consequences)) {
    throw new RangeError('As consequências de carga são inválidas.');
  }
  if (isRecord(consequences)) {
    for (const key of ['movementPenaltyPercent', 'physicalActionPenaltyPercent'] as const) {
      if (consequences[key] !== undefined && !isPercentage(consequences[key])) {
        throw new RangeError('As consequências de carga são inválidas.');
      }
    }
    if (consequences.restrictNewItems !== undefined && typeof consequences.restrictNewItems !== 'boolean') {
      throw new RangeError('As consequências de carga são inválidas.');
    }
  }
  const normalizedConsequences: NonNullable<CarryCapacityRules['consequences']> = {};
  if (isRecord(consequences)) {
    if (typeof consequences.movementPenaltyPercent === 'number') {
      normalizedConsequences.movementPenaltyPercent = consequences.movementPenaltyPercent;
    }
    if (typeof consequences.physicalActionPenaltyPercent === 'number') {
      normalizedConsequences.physicalActionPenaltyPercent = consequences.physicalActionPenaltyPercent;
    }
    if (typeof consequences.restrictNewItems === 'boolean') {
      normalizedConsequences.restrictNewItems = consequences.restrictNewItems;
    }
  }
  return {
    attributeCode: value.attributeCode.trim(),
    baseCapacityGrams: value.baseCapacityGrams,
    gramsPerAttributePoint: value.gramsPerAttributePoint,
    comfortablePercent: value.comfortablePercent,
    elevatedPercent: value.elevatedPercent,
    overloadedPercent: value.overloadedPercent,
    allowOverload: value.allowOverload,
    maxLoadPercent: value.maxLoadPercent,
    ...(Object.keys(normalizedConsequences).length > 0
      ? { consequences: normalizedConsequences }
      : {}),
  };
}

export function normalizeCampaignEconomyRules(value: unknown): CampaignEconomyRules {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new RangeError('As regras econômicas da campanha são inválidas.');
  const rules: CampaignEconomyRules = {};
  if (value.salePercent !== undefined) {
    if (!isPercentage(value.salePercent)) throw new RangeError('O percentual de venda deve estar entre 0 e 100.');
    rules.salePercent = value.salePercent;
  }
  const capacity = normalizeCarryCapacityRules(value.carryCapacityRules);
  if (capacity) rules.carryCapacityRules = capacity;
  return rules;
}

export function normalizeGlobalEconomySettings(value: unknown): GlobalEconomySettings {
  if (!isRecord(value) || !isRecord(value.coinWeightsGrams) ||
    !isNonnegativeInteger(value.coinWeightsGrams.diamond) ||
    !isNonnegativeInteger(value.coinWeightsGrams.gold) ||
    !isNonnegativeInteger(value.coinWeightsGrams.silver) ||
    !isNonnegativeInteger(value.coinWeightsGrams.bronze) ||
    !isPercentage(value.defaultSalePercent) ||
    !isPositiveSafeInteger(value.version)) {
    throw new RangeError('As configurações globais da economia são inválidas.');
  }
  return {
    coinWeightsGrams: {
      diamond: value.coinWeightsGrams.diamond,
      gold: value.coinWeightsGrams.gold,
      silver: value.coinWeightsGrams.silver,
      bronze: value.coinWeightsGrams.bronze,
    },
    defaultSalePercent: value.defaultSalePercent,
    carryCapacityRules: normalizeCarryCapacityRules(value.carryCapacityRules),
    version: value.version,
  };
}

function safeWeight(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('O peso das moedas excede o limite numérico seguro.');
  return Number(value);
}

function safeOccupancyPercent(weightGrams: number, capacityGrams: number): number {
  const weight = BigInt(weightGrams);
  const capacity = BigInt(capacityGrams);
  const percent = (weight * 100n + capacity - 1n) / capacity;
  return percent > BigInt(Number.MAX_SAFE_INTEGER)
    ? Number.MAX_SAFE_INTEGER
    : Number(percent);
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPercentage(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
}

function isLoadLimitPercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 100 && value <= 1000;
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

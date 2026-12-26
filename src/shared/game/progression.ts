export const experienceThresholds: readonly number[] = [
  0, 100, 300, 600, 1000, 1500, 2100, 2800, 3600, 4500,
  5500, 6600, 7800, 9100, 10500, 12000, 13600, 15300, 17100, 19000,
  21000, 23100, 25300, 27600, 30000, 32500, 35100, 37800, 40600, 43500,
] as const;

export interface ProgressionRules {
  enabled: boolean;
  maxLevel: number;
  experienceThresholds: number[];
  attributeLimits: Array<{
    levelFrom: number;
    levelTo: number;
    limit: number;
    pointsPerLevel: number;
    skillPurchaseCost: number;
  }>;
  combatExperience?: {
    amount: number;
    distribution: 'EACH_ELIGIBLE' | 'SPLIT_EQUALLY';
  };
}

export const defaultProgressionRules: ProgressionRules = {
  enabled: true,
  maxLevel: 30,
  experienceThresholds: [...experienceThresholds],
  attributeLimits: [
    { levelFrom: 1, levelTo: 3, limit: 3, pointsPerLevel: 1, skillPurchaseCost: 1 },
    { levelFrom: 4, levelTo: 7, limit: 4, pointsPerLevel: 1, skillPurchaseCost: 1 },
    { levelFrom: 8, levelTo: 11, limit: 5, pointsPerLevel: 1, skillPurchaseCost: 1 },
    { levelFrom: 12, levelTo: 15, limit: 6, pointsPerLevel: 1, skillPurchaseCost: 1 },
    { levelFrom: 16, levelTo: 19, limit: 7, pointsPerLevel: 1, skillPurchaseCost: 1 },
    { levelFrom: 20, levelTo: 23, limit: 8, pointsPerLevel: 1, skillPurchaseCost: 1 },
    { levelFrom: 24, levelTo: 27, limit: 9, pointsPerLevel: 1, skillPurchaseCost: 1 },
    { levelFrom: 28, levelTo: 30, limit: 10, pointsPerLevel: 1, skillPurchaseCost: 1 },
  ],
};

export function normalizeProgressionRules(value: Partial<ProgressionRules> | null | undefined): ProgressionRules {
  const source = value ?? {};
  let combatExperience: ProgressionRules['combatExperience'];
  if (source.combatExperience !== undefined) {
    const reward = source.combatExperience;
    if (
      !reward ||
      !Number.isInteger(reward.amount) ||
      reward.amount <= 0 ||
      reward.amount > 100000 ||
      (reward.distribution !== 'EACH_ELIGIBLE' && reward.distribution !== 'SPLIT_EQUALLY')
    ) {
      throw new RangeError('A configuração de EXP de combate é inválida.');
    }
    combatExperience = { amount: reward.amount, distribution: reward.distribution };
  }
  const thresholds = Array.isArray(source.experienceThresholds)
    ? source.experienceThresholds.slice(0, 30).map((value, index) =>
        typeof value === 'number' && Number.isInteger(value) && value >= 0
          ? value
          : experienceThresholds[index])
    : [...experienceThresholds];
  for (let index = 1; index < thresholds.length; index += 1) {
    thresholds[index] = Math.max(thresholds[index - 1] + 1, thresholds[index]);
  }
  while (thresholds.length < 30) thresholds.push(experienceThresholds[thresholds.length]);
  thresholds[0] = 0;
  const limits = Array.isArray(source.attributeLimits) && source.attributeLimits.length > 0
    ? source.attributeLimits
        .map((item) => ({
          levelFrom: Math.max(1, Math.min(30, Math.trunc(item.levelFrom))),
          levelTo: Math.max(1, Math.min(30, Math.trunc(item.levelTo))),
          limit: Math.max(0, Math.min(20, Math.trunc(item.limit))),
          pointsPerLevel: clampInteger(item.pointsPerLevel, 1, 0, 20),
          skillPurchaseCost: clampInteger(item.skillPurchaseCost, 1, 1, 20),
        }))
        .filter((item) => item.levelTo >= item.levelFrom)
        .slice(0, 30)
    : defaultProgressionRules.attributeLimits;
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : true,
    maxLevel: 30,
    experienceThresholds: thresholds,
    attributeLimits: limits,
    ...(combatExperience ? { combatExperience } : {}),
  };
}

export function levelForExperience(experience: number, rules: ProgressionRules): number {
  let level = 1;
  for (let index = 1; index < rules.experienceThresholds.length; index += 1) {
    if (experience >= rules.experienceThresholds[index]) level = index + 1;
  }
  return Math.min(rules.maxLevel, level);
}

export function attributeLimitForLevel(level: number, rules: ProgressionRules): number {
  const limit = rules.attributeLimits.find((item) => level >= item.levelFrom && level <= item.levelTo);
  return limit?.limit ?? 3;
}

export function progressionPointsForLevel(level: number, rules: ProgressionRules): number {
  return rules.attributeLimits.find((item) => level >= item.levelFrom && level <= item.levelTo)?.pointsPerLevel ?? 0;
}

export function skillPurchaseCostForLevel(level: number, rules: ProgressionRules): number {
  return rules.attributeLimits.find((item) => level >= item.levelFrom && level <= item.levelTo)?.skillPurchaseCost ?? 1;
}

export function progressionPointsBetween(fromLevel: number, toLevel: number, rules: ProgressionRules): number {
  let points = 0;
  for (let level = fromLevel + 1; level <= toLevel; level += 1) {
    points += progressionPointsForLevel(level, rules);
  }
  return points;
}

export function nextLevelExperience(experience: number, level: number, rules: ProgressionRules): number | undefined {
  if (level >= 30) return undefined;
  return rules.experienceThresholds[level];
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

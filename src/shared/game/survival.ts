export interface SurvivalRules {
  enabled: boolean;
  hungerPerHour: number;
  thirstPerHour: number;
  attentionThreshold: number;
  criticalThreshold: number;
  consequenceMinutes: number;
  consequenceDamage: number;
  restingHungerRecovery: number;
  restingThirstRecovery: number;
  defaultActionMinutes: number;
  maxActionMinutes: number;
  survivalRulesVersion: number;
  initialKitEnabled: boolean;
  initialKit: Array<{ catalogItemName: string; quantity: number }>;
}

export const defaultSurvivalRules: SurvivalRules = {
  enabled: true,
  hungerPerHour: 4,
  thirstPerHour: 8,
  attentionThreshold: 60,
  criticalThreshold: 25,
  consequenceMinutes: 120,
  consequenceDamage: 1,
  restingHungerRecovery: 10,
  restingThirstRecovery: 15,
  defaultActionMinutes: 10,
  maxActionMinutes: 1440,
  survivalRulesVersion: 1,
  initialKitEnabled: true,
  initialKit: [
    { catalogItemName: 'Pão', quantity: 2 },
    { catalogItemName: 'Cantil pequeno', quantity: 1 },
  ],
};

export function normalizeSurvivalRules(value: Partial<SurvivalRules> | null | undefined): SurvivalRules {
  const base = defaultSurvivalRules;
  const source = value ?? {};
  const integer = (candidate: unknown, fallback: number, min: number, max: number) =>
    typeof candidate === 'number' && Number.isInteger(candidate)
      ? Math.max(min, Math.min(max, candidate))
      : fallback;
  const attention = integer(source.attentionThreshold, base.attentionThreshold, 1, 99);
  const critical = integer(source.criticalThreshold, base.criticalThreshold, 1, attention - 1);
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : base.enabled,
    hungerPerHour: integer(source.hungerPerHour, base.hungerPerHour, 0, 100),
    thirstPerHour: integer(source.thirstPerHour, base.thirstPerHour, 0, 100),
    attentionThreshold: attention,
    criticalThreshold: critical,
    consequenceMinutes: integer(source.consequenceMinutes, base.consequenceMinutes, 1, 10080),
    consequenceDamage: integer(source.consequenceDamage, base.consequenceDamage, 0, 100),
    restingHungerRecovery: integer(source.restingHungerRecovery, base.restingHungerRecovery, 0, 100),
    restingThirstRecovery: integer(source.restingThirstRecovery, base.restingThirstRecovery, 0, 100),
    defaultActionMinutes: integer(source.defaultActionMinutes, base.defaultActionMinutes, 1, 1440),
    maxActionMinutes: integer(source.maxActionMinutes, base.maxActionMinutes, 1, 10080),
    survivalRulesVersion: integer(source.survivalRulesVersion, base.survivalRulesVersion, 1, 100000),
    initialKitEnabled: typeof source.initialKitEnabled === 'boolean'
      ? source.initialKitEnabled
      : base.initialKitEnabled,
    initialKit: Array.isArray(source.initialKit)
      ? source.initialKit
          .filter((item): item is { catalogItemName: string; quantity: number } =>
            Boolean(item) && typeof item.catalogItemName === 'string' && typeof item.quantity === 'number')
          .map((item) => ({
            catalogItemName: item.catalogItemName.trim().slice(0, 60),
            quantity: Math.max(1, Math.min(99, Math.trunc(item.quantity))),
          }))
          .filter((item) => item.catalogItemName.length > 0)
          .slice(0, 30)
      : base.initialKit,
  };
}

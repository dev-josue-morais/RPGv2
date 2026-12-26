import type { GameRules } from './rules.js';
import { getAttributeValue } from './rules.js';

export interface CharacterDraft {
  name: string;
  attributes: Record<string, number>;
  skills: Record<string, number>;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface DerivedStats {
  level: number;
  maxHp: number;
  defense: number;
}

export interface CombatantSheet {
  id: string;
  name: string;
  kind: 'PLAYER' | 'NPC' | 'MONSTER';
  level: number;
  attributes: Record<string, number>;
  skills: Record<string, number>;
  armorBonus: number;
  shieldBonus: number;
  currentHp: number;
  maxHp: number;
  defense: number;
  hunger?: number;
  thirst?: number;
  experience?: number;
  advancementPoints?: number;
  /** @deprecated Legacy unshared attribute-purchase balance. */
  attributePoints?: number;
  /** @deprecated Legacy unshared skill-purchase balance. */
  skillPoints?: number;
}

export function validateCharacterDraft(
  rules: GameRules,
  draft: CharacterDraft,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const name = typeof draft.name === 'string' ? draft.name.trim() : '';

  if (name.length < 2 || name.length > 40) {
    issues.push({ field: 'name', message: 'O nome deve ter entre 2 e 40 caracteres.' });
  }

  validateAllocations(
    rules.attributes.map((attribute) => ({
      code: attribute.code,
      name: attribute.name,
      minValue: attribute.minValue,
      maxAtCreation: attribute.maxAtCreation,
    })),
    draft.attributes,
    rules.creationAttributePoints,
    'attributes',
    'atributos',
    issues,
  );
  validateAllocations(
    rules.skills.map((skill) => ({
      code: skill.code,
      name: skill.name,
      minValue: skill.minRank,
      maxAtCreation: skill.maxAtCreation,
    })),
    draft.skills,
    rules.creationSkillPoints,
    'skills',
    'habilidades',
    issues,
  );

  return issues;
}

function validateAllocations(
  definitions: Array<{ code: string; name: string; minValue: number; maxAtCreation: number }>,
  values: Record<string, number>,
  pointBudget: number,
  field: string,
  label: string,
  issues: ValidationIssue[],
): void {
  const allowedCodes = new Set(definitions.map((definition) => definition.code));

  for (const code of Object.keys(values)) {
    if (!allowedCodes.has(code)) {
      issues.push({ field: `${field}.${code}`, message: `Opção de ${label} inválida.` });
    }
  }

  let total = 0;

  for (const definition of definitions) {
    const value = values[definition.code];

    if (!Number.isInteger(value)) {
      issues.push({
        field: `${field}.${definition.code}`,
        message: `Informe um valor inteiro para ${definition.name}.`,
      });
      continue;
    }

    if (value < definition.minValue || value > definition.maxAtCreation) {
      issues.push({
        field: `${field}.${definition.code}`,
        message: `${definition.name} deve ficar entre ${definition.minValue} e ${definition.maxAtCreation} na criação.`,
      });
      continue;
    }

    total += value;
  }

  if (total !== pointBudget) {
    issues.push({
      field,
      message: `Distribua exatamente ${pointBudget} pontos em ${label}; atualmente há ${total}.`,
    });
  }
}

export function calculateDerivedStats(
  rules: GameRules,
  attributes: Record<string, number>,
  level = rules.startingLevel,
  armorBonus = 0,
  shieldBonus = 0,
): DerivedStats {
  const vigor = getAttributeValue(attributes, rules.hpAttributeCode);
  const reflexes = getAttributeValue(attributes, rules.defenseAttributeCode);

  return {
    level,
    maxHp:
      rules.hpBase +
      rules.hpPerAttribute * vigor +
      rules.hpPerLevel * (level - rules.startingLevel),
    defense: rules.defenseBase + reflexes + armorBonus + shieldBonus,
  };
}

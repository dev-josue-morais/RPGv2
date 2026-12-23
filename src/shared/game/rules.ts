export type AttackStyle = 'MELEE' | 'RANGED';
export type RangeBand = 'ENGAGED' | 'NEAR' | 'FAR';

export interface RuleAttribute {
  code: string;
  name: string;
  description: string;
  minValue: number;
  maxValue: number;
  maxAtCreation: number;
  sortOrder: number;
}

export interface RuleSkill {
  code: string;
  name: string;
  description: string;
  defaultAttributeCode: string;
  minRank: number;
  maxRank: number;
  maxAtCreation: number;
  sortOrder: number;
}

export interface RuleDifficulty {
  code: string;
  name: string;
  targetNumber: number;
  sortOrder: number;
}

export interface RuleWeapon {
  code: string;
  name: string;
  attackStyle: AttackStyle;
  attackAttributeCode: string;
  attackSkillCode: string;
  rangeBand: RangeBand;
  damageDice: number;
  damageDieSides: number;
  sortOrder: number;
}

export interface GameRules {
  id: string;
  slug: string;
  name: string;
  version: number;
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
  attributes: RuleAttribute[];
  skills: RuleSkill[];
  difficulties: RuleDifficulty[];
  weapons: RuleWeapon[];
}

export const defaultRules: GameRules = {
  id: 'mestre-de-bolso-default',
  slug: 'mestre-de-bolso-default',
  name: 'Regras padrão',
  version: 1,
  creationAttributePoints: 10,
  creationSkillPoints: 6,
  startingLevel: 1,
  hpBase: 10,
  hpPerAttribute: 2,
  hpPerLevel: 2,
  hpAttributeCode: 'vigor',
  defenseBase: 10,
  defenseAttributeCode: 'reflexos',
  initiativeAttributeCode: 'reflexos',
  initiativeSkillCode: 'percepcao',
  criticalMargin: 5,
  attributes: [
    { code: 'potencia', name: 'Potência', description: 'Força e impacto físico.', minValue: 0, maxValue: 5, maxAtCreation: 3, sortOrder: 1 },
    { code: 'reflexos', name: 'Reflexos', description: 'Coordenação, velocidade e pontaria.', minValue: 0, maxValue: 5, maxAtCreation: 3, sortOrder: 2 },
    { code: 'vigor', name: 'Vigor', description: 'Saúde e resistência física.', minValue: 0, maxValue: 5, maxAtCreation: 3, sortOrder: 3 },
    { code: 'intelecto', name: 'Intelecto', description: 'Raciocínio, memória e conhecimento.', minValue: 0, maxValue: 5, maxAtCreation: 3, sortOrder: 4 },
    { code: 'presenca', name: 'Presença', description: 'Influência, autocontrole e leitura social.', minValue: 0, maxValue: 5, maxAtCreation: 3, sortOrder: 5 },
  ],
  skills: [
    { code: 'atletismo', name: 'Atletismo', description: 'Escalar, correr e saltar.', defaultAttributeCode: 'potencia', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 1 },
    { code: 'luta', name: 'Luta', description: 'Atacar e se defender em combate corpo a corpo.', defaultAttributeCode: 'potencia', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 2 },
    { code: 'acrobacia', name: 'Acrobacia', description: 'Equilíbrio, giros e movimentos precisos.', defaultAttributeCode: 'reflexos', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 3 },
    { code: 'furtividade', name: 'Furtividade', description: 'Mover-se sem chamar atenção.', defaultAttributeCode: 'reflexos', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 4 },
    { code: 'pontaria', name: 'Pontaria', description: 'Acertar alvos com armas à distância.', defaultAttributeCode: 'reflexos', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 5 },
    { code: 'percepcao', name: 'Percepção', description: 'Notar detalhes, sinais e perigos.', defaultAttributeCode: 'reflexos', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 6 },
    { code: 'sobrevivencia', name: 'Sobrevivência', description: 'Orientar-se e encontrar recursos na natureza.', defaultAttributeCode: 'intelecto', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 7 },
    { code: 'investigacao', name: 'Investigação', description: 'Buscar pistas e ligar evidências.', defaultAttributeCode: 'intelecto', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 8 },
    { code: 'medicina', name: 'Medicina', description: 'Tratar ferimentos e estabilizar aliados.', defaultAttributeCode: 'intelecto', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 9 },
    { code: 'conhecimento', name: 'Conhecimento', description: 'Recordar informações e fatos.', defaultAttributeCode: 'intelecto', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 10 },
    { code: 'persuasao', name: 'Persuasão', description: 'Negociar, argumentar e convencer.', defaultAttributeCode: 'presenca', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 11 },
    { code: 'enganacao', name: 'Enganação', description: 'Blefar e ocultar a verdade.', defaultAttributeCode: 'presenca', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 12 },
    { code: 'intimidacao', name: 'Intimidação', description: 'Pressionar ou ameaçar alguém.', defaultAttributeCode: 'presenca', minRank: 0, maxRank: 4, maxAtCreation: 2, sortOrder: 13 },
  ],
  difficulties: [
    { code: 'simple', name: 'Simples', targetNumber: 8, sortOrder: 1 },
    { code: 'routine', name: 'Rotineira', targetNumber: 11, sortOrder: 2 },
    { code: 'challenging', name: 'Desafiadora', targetNumber: 14, sortOrder: 3 },
    { code: 'difficult', name: 'Difícil', targetNumber: 17, sortOrder: 4 },
    { code: 'very_difficult', name: 'Muito difícil', targetNumber: 20, sortOrder: 5 },
    { code: 'exceptional', name: 'Excepcional', targetNumber: 23, sortOrder: 6 },
  ],
  weapons: [
    { code: 'unarmed', name: 'Desarmado', attackStyle: 'MELEE', attackAttributeCode: 'potencia', attackSkillCode: 'luta', rangeBand: 'ENGAGED', damageDice: 1, damageDieSides: 4, sortOrder: 1 },
    { code: 'short_blade', name: 'Lâmina curta', attackStyle: 'MELEE', attackAttributeCode: 'potencia', attackSkillCode: 'luta', rangeBand: 'ENGAGED', damageDice: 1, damageDieSides: 6, sortOrder: 2 },
    { code: 'bow', name: 'Arco', attackStyle: 'RANGED', attackAttributeCode: 'reflexos', attackSkillCode: 'pontaria', rangeBand: 'FAR', damageDice: 1, damageDieSides: 6, sortOrder: 3 },
  ],
};

export function getAttributeValue(
  values: Record<string, number>,
  attributeCode: string,
): number {
  return values[attributeCode] ?? 0;
}

export function getSkillRank(values: Record<string, number>, skillCode: string): number {
  return values[skillCode] ?? 0;
}

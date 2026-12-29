import type { ItemCategory, ItemMechanics } from './items.js';

export interface InitialWeaponCatalogEntry {
  name: string;
  description: string;
  category: ItemCategory;
  itemType: 'WEAPON';
  slug: string;
  weightGrams: number;
  basePriceBronze: string;
  mechanics: ItemMechanics;
  sellPercent: number;
  maxStack: number;
  isActive: boolean;
}

type WeaponTier = 'WEAK' | 'MEDIUM' | 'STRONG' | 'SIMPLE';

interface WeaponSpec {
  name: string;
  description: string;
  category: 'MELEE_WEAPONS' | 'RANGED_WEAPONS';
  tier: WeaponTier;
  subcategory: string;
  damageExpression: string;
  damageType: 'perfurante' | 'cortante' | 'impactante';
  handsRequired: 1 | 2;
  weightGrams: number;
  basePriceBronze: string;
}

const notApplicable = { status: 'NOT_APPLICABLE' } as const;
const pending = { status: 'PENDING' } as const;

function weaponMechanics(spec: WeaponSpec): ItemMechanics {
  const ammunitionType = spec.category === 'RANGED_WEAPONS' && spec.subcategory === 'Arco'
    ? { status: 'CONFIGURED', value: 'FLECHAS' } as const
    : spec.category === 'RANGED_WEAPONS' && spec.subcategory === 'Besta'
      ? { status: 'CONFIGURED', value: 'VIROTES' } as const
      : notApplicable;
  return {
    version: 1,
    kind: { status: 'CONFIGURED', value: 'WEAPON' },
    category: { status: 'CONFIGURED', value: spec.category },
    subcategory: { status: 'CONFIGURED', value: spec.subcategory },
    stackLimit: { status: 'CONFIGURED', value: 1 },
    consumable: { status: 'CONFIGURED', value: false },
    equipment: {
      status: 'CONFIGURED',
      value: {
        slots: spec.handsRequired === 2 ? ['TWO_HANDS'] : ['MAIN_HAND'],
        handsRequired: spec.handsRequired,
      },
    },
    requirements: notApplicable,
    weapon: {
      status: 'CONFIGURED',
      value: {
        damageExpression: spec.damageExpression,
        damageType: spec.damageType,
        range: spec.category === 'MELEE_WEAPONS' ? 'ENGAGED' : 'FAR',
        ammunitionType,
      },
    },
    protection: notApplicable,
    ammunition: notApplicable,
    durability: pending,
    effects: notApplicable,
    storage: notApplicable,
  };
}

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const weaponSpecs: WeaponSpec[] = [
  { name: 'Adaga simples', description: 'Uma pequena lâmina de fabricação rudimentar, leve e fácil de ocultar.', category: 'MELEE_WEAPONS', tier: 'WEAK', subcategory: 'Adaga', damageExpression: '1d4', damageType: 'perfurante', handsRequired: 1, weightGrams: 350, basePriceBronze: '120' },
  { name: 'Adaga', description: 'Uma arma de lâmina curta, equilibrada e versátil, adequada para combate próximo.', category: 'MELEE_WEAPONS', tier: 'MEDIUM', subcategory: 'Adaga', damageExpression: '1d6', damageType: 'perfurante', handsRequired: 1, weightGrams: 450, basePriceBronze: '300' },
  { name: 'Adaga superior', description: 'Uma adaga de excelente acabamento, com lâmina resistente e equilíbrio preciso.', category: 'MELEE_WEAPONS', tier: 'STRONG', subcategory: 'Adaga', damageExpression: '1d8', damageType: 'perfurante', handsRequired: 1, weightGrams: 550, basePriceBronze: '700' },
  { name: 'Espada simples', description: 'Uma espada de fabricação básica, com acabamento modesto e lâmina funcional.', category: 'MELEE_WEAPONS', tier: 'WEAK', subcategory: 'Espada', damageExpression: '1d6', damageType: 'cortante', handsRequired: 1, weightGrams: 950, basePriceBronze: '250' },
  { name: 'Espada', description: 'Uma espada de tamanho convencional, equilibrada e confiável para combate.', category: 'MELEE_WEAPONS', tier: 'MEDIUM', subcategory: 'Espada', damageExpression: '1d8', damageType: 'cortante', handsRequired: 1, weightGrams: 1100, basePriceBronze: '600' },
  { name: 'Espada superior', description: 'Uma espada de qualidade elevada, com lâmina resistente e excelente equilíbrio.', category: 'MELEE_WEAPONS', tier: 'STRONG', subcategory: 'Espada', damageExpression: '1d10', damageType: 'cortante', handsRequired: 1, weightGrams: 1250, basePriceBronze: '1400' },
  { name: 'Espada longa simples', description: 'Uma espada de lâmina alongada, de construção básica e alcance adequado para combate.', category: 'MELEE_WEAPONS', tier: 'WEAK', subcategory: 'Espada longa', damageExpression: '1d8', damageType: 'cortante', handsRequired: 1, weightGrams: 1250, basePriceBronze: '350' },
  { name: 'Espada longa', description: 'Uma espada de lâmina longa, projetada para oferecer alcance e versatilidade.', category: 'MELEE_WEAPONS', tier: 'MEDIUM', subcategory: 'Espada longa', damageExpression: '1d10', damageType: 'cortante', handsRequired: 1, weightGrams: 1400, basePriceBronze: '850' },
  { name: 'Espada longa superior', description: 'Uma espada longa de fabricação refinada, com grande resistência e equilíbrio.', category: 'MELEE_WEAPONS', tier: 'STRONG', subcategory: 'Espada longa', damageExpression: '1d12', damageType: 'cortante', handsRequired: 1, weightGrams: 1550, basePriceBronze: '1900' },
  { name: 'Espada de duas mãos simples', description: 'Uma espada grande e pesada, de construção rudimentar, que exige o uso das duas mãos.', category: 'MELEE_WEAPONS', tier: 'WEAK', subcategory: 'Espada de duas mãos', damageExpression: '1d10', damageType: 'cortante', handsRequired: 2, weightGrams: 2300, basePriceBronze: '500' },
  { name: 'Espada de duas mãos', description: 'Uma espada de grande porte, capaz de desferir golpes poderosos utilizando as duas mãos.', category: 'MELEE_WEAPONS', tier: 'MEDIUM', subcategory: 'Espada de duas mãos', damageExpression: '1d12', damageType: 'cortante', handsRequired: 2, weightGrams: 2600, basePriceBronze: '1200' },
  { name: 'Espada de duas mãos superior', description: 'Uma espada de grande porte, reforçada e bem equilibrada, projetada para combates intensos.', category: 'MELEE_WEAPONS', tier: 'STRONG', subcategory: 'Espada de duas mãos', damageExpression: '2d6', damageType: 'cortante', handsRequired: 2, weightGrams: 2900, basePriceBronze: '2600' },
  { name: 'Lança simples', description: 'Uma haste de madeira com ponta metálica básica, utilizada para golpes perfurantes.', category: 'MELEE_WEAPONS', tier: 'WEAK', subcategory: 'Lança', damageExpression: '1d6', damageType: 'perfurante', handsRequired: 1, weightGrams: 1500, basePriceBronze: '200' },
  { name: 'Lança', description: 'Uma arma de haste com ponta resistente, adequada para combate e manutenção de distância.', category: 'MELEE_WEAPONS', tier: 'MEDIUM', subcategory: 'Lança', damageExpression: '1d8', damageType: 'perfurante', handsRequired: 1, weightGrams: 1700, basePriceBronze: '500' },
  { name: 'Lança superior', description: 'Uma lança reforçada, com haste resistente e ponta de excelente qualidade.', category: 'MELEE_WEAPONS', tier: 'STRONG', subcategory: 'Lança', damageExpression: '1d10', damageType: 'perfurante', handsRequired: 1, weightGrams: 1900, basePriceBronze: '1100' },
  { name: 'Bastão simples', description: 'Um bastão de madeira resistente, utilizado para defesa pessoal e golpes contundentes.', category: 'MELEE_WEAPONS', tier: 'SIMPLE', subcategory: 'Bastão', damageExpression: '1d4', damageType: 'impactante', handsRequired: 1, weightGrams: 800, basePriceBronze: '50' },
  { name: 'Machado simples', description: 'Um machado de construção básica, com cabo de madeira e lâmina funcional.', category: 'MELEE_WEAPONS', tier: 'WEAK', subcategory: 'Machado', damageExpression: '1d6', damageType: 'cortante', handsRequired: 1, weightGrams: 1400, basePriceBronze: '300' },
  { name: 'Machado', description: 'Um machado de combate com lâmina resistente, adequado para golpes poderosos.', category: 'MELEE_WEAPONS', tier: 'MEDIUM', subcategory: 'Machado', damageExpression: '1d8', damageType: 'cortante', handsRequired: 1, weightGrams: 1600, basePriceBronze: '700' },
  { name: 'Machado superior', description: 'Um machado de fabricação refinada, com lâmina reforçada e estrutura resistente.', category: 'MELEE_WEAPONS', tier: 'STRONG', subcategory: 'Machado', damageExpression: '1d10', damageType: 'cortante', handsRequired: 1, weightGrams: 1800, basePriceBronze: '1500' },
  { name: 'Arco simples e flechas', description: 'Um arco de construção básica acompanhado de flechas comuns, adequado para disparos à distância.', category: 'RANGED_WEAPONS', tier: 'WEAK', subcategory: 'Arco', damageExpression: '1d6', damageType: 'perfurante', handsRequired: 2, weightGrams: 800, basePriceBronze: '300' },
  { name: 'Arco e flechas', description: 'Um arco equilibrado acompanhado de flechas resistentes, oferecendo precisão e alcance adequados.', category: 'RANGED_WEAPONS', tier: 'MEDIUM', subcategory: 'Arco', damageExpression: '1d8', damageType: 'perfurante', handsRequired: 2, weightGrams: 900, basePriceBronze: '700' },
  { name: 'Arco superior e flechas', description: 'Um arco reforçado de excelente qualidade, acompanhado de flechas bem confeccionadas.', category: 'RANGED_WEAPONS', tier: 'STRONG', subcategory: 'Arco', damageExpression: '1d10', damageType: 'perfurante', handsRequired: 2, weightGrams: 1000, basePriceBronze: '1600' },
  { name: 'Besta simples', description: 'Uma besta de construção rudimentar, utilizada para disparar virotes à distância.', category: 'RANGED_WEAPONS', tier: 'WEAK', subcategory: 'Besta', damageExpression: '1d8', damageType: 'perfurante', handsRequired: 2, weightGrams: 2200, basePriceBronze: '700' },
  { name: 'Besta', description: 'Uma besta resistente e equilibrada, capaz de realizar disparos potentes.', category: 'RANGED_WEAPONS', tier: 'MEDIUM', subcategory: 'Besta', damageExpression: '1d10', damageType: 'perfurante', handsRequired: 2, weightGrams: 2400, basePriceBronze: '1600' },
  { name: 'Besta superior', description: 'Uma besta de fabricação refinada, com estrutura reforçada e mecanismo de disparo preciso.', category: 'RANGED_WEAPONS', tier: 'STRONG', subcategory: 'Besta', damageExpression: '1d12', damageType: 'perfurante', handsRequired: 2, weightGrams: 2600, basePriceBronze: '3500' },
  { name: 'Adaga de arremesso simples', description: 'Uma pequena lâmina de construção básica, projetada para ser lançada contra alvos.', category: 'RANGED_WEAPONS', tier: 'WEAK', subcategory: 'Adaga de arremesso', damageExpression: '1d4', damageType: 'perfurante', handsRequired: 1, weightGrams: 300, basePriceBronze: '150' },
  { name: 'Adaga de arremesso', description: 'Uma lâmina equilibrada, desenvolvida para arremessos precisos.', category: 'RANGED_WEAPONS', tier: 'MEDIUM', subcategory: 'Adaga de arremesso', damageExpression: '1d6', damageType: 'perfurante', handsRequired: 1, weightGrams: 400, basePriceBronze: '350' },
  { name: 'Adaga de arremesso superior', description: 'Uma lâmina de excelente acabamento, com equilíbrio adequado para arremessos precisos e consistentes.', category: 'RANGED_WEAPONS', tier: 'STRONG', subcategory: 'Adaga de arremesso', damageExpression: '1d8', damageType: 'perfurante', handsRequired: 1, weightGrams: 500, basePriceBronze: '800' },
];

export const initialWeaponCatalog: InitialWeaponCatalogEntry[] = weaponSpecs.map((spec) => ({
  name: spec.name,
  description: spec.description,
  category: spec.category,
  itemType: 'WEAPON',
  slug: slugify(spec.name),
  weightGrams: spec.weightGrams,
  basePriceBronze: spec.basePriceBronze,
  mechanics: weaponMechanics(spec),
  sellPercent: 50,
  maxStack: 1,
  isActive: true,
}));

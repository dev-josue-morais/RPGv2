import type { ItemMechanics } from './items.js';
import { pendingItemMechanics } from './items.js';

export type InitialAbilityKind = 'SPELL' | 'POWER';

export interface InitialAbilityEffect {
  type: string;
  [key: string]: string | number | boolean;
}

export interface InitialAbilityDefinition {
  name: string;
  description: string;
  kind: InitialAbilityKind;
  category: string;
  catalogCategory: 'Magias' | 'Poderes';
  slug: string;
  activation: 'ACTIVE' | 'PASSIVE';
  target: 'AREA' | 'SINGLE' | 'SELF' | 'OBJECT' | 'ENVIRONMENT';
  range?: 'DISTANCE' | 'TOUCH' | 'SELF';
  duration?: 'INSTANT' | 'TEMPORARY';
  effect: InitialAbilityEffect;
  cost: { status: 'PENDING' };
  requirements: { status: 'PENDING' };
  serverExecution: 'NOT_IMPLEMENTED';
  mechanics: ItemMechanics;
  isActive: boolean;
}

function slugify(value: string): string {
  return value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function ability(
  name: string,
  description: string,
  kind: InitialAbilityKind,
  category: string,
  activation: 'ACTIVE' | 'PASSIVE',
  target: InitialAbilityDefinition['target'],
  effect: InitialAbilityEffect,
  range?: InitialAbilityDefinition['range'],
  duration?: InitialAbilityDefinition['duration'],
): InitialAbilityDefinition {
  return {
    name,
    description,
    kind,
    category,
    catalogCategory: kind === 'SPELL' ? 'Magias' : 'Poderes',
    slug: slugify(name),
    activation,
    target,
    range,
    duration,
    effect,
    cost: { status: 'PENDING' },
    requirements: { status: 'PENDING' },
    serverExecution: 'NOT_IMPLEMENTED',
    mechanics: structuredClone(pendingItemMechanics),
    isActive: true,
  };
}

export const initialSpellCatalog: InitialAbilityDefinition[] = [
  ability('Bola de Fogo', 'Dispara uma esfera de fogo que explode ao atingir seu destino.', 'SPELL', 'ATTACK', 'ACTIVE', 'AREA', { type: 'DAMAGE', damage_type: 'FIRE', damage_expression: '2d6' }, 'DISTANCE', 'INSTANT'),
  ability('Raio Arcano', 'Dispara um projétil de energia mágica contra um alvo.', 'SPELL', 'ATTACK', 'ACTIVE', 'SINGLE', { type: 'DAMAGE', damage_type: 'MAGIC', damage_expression: '1d8' }, 'DISTANCE', 'INSTANT'),
  ability('Toque Curativo', 'Canaliza energia restauradora por meio do toque.', 'SPELL', 'HEALING', 'ACTIVE', 'SINGLE', { type: 'HEAL', healing_expression: '1d8' }, 'TOUCH', 'INSTANT'),
  ability('Escudo Arcano', 'Cria uma barreira mágica que protege seu alvo.', 'SPELL', 'DEFENSE', 'ACTIVE', 'SELF', { type: 'DEFENSE', value: 2 }, 'SELF', 'TEMPORARY'),
  ability('Luz Mágica', 'Cria uma fonte de luz mágica que ilumina o ambiente.', 'SPELL', 'UTILITY', 'ACTIVE', 'OBJECT', { type: 'ILLUMINATION' }, 'TOUCH', 'TEMPORARY'),
  ability('Detectar Magia', 'Permite perceber a presença de manifestações mágicas próximas.', 'SPELL', 'DETECTION', 'ACTIVE', 'AREA', { type: 'DETECTION', detection_type: 'MAGIC' }, 'DISTANCE', 'TEMPORARY'),
  ability('Passos Leves', 'Reduz o ruído produzido pelos movimentos do personagem.', 'SPELL', 'MOVEMENT', 'ACTIVE', 'SELF', { type: 'CONDITION', condition: 'SILENT_MOVEMENT' }, 'SELF', 'TEMPORARY'),
  ability('Imobilizar', 'Tenta restringir os movimentos de uma criatura.', 'SPELL', 'CONTROL', 'ACTIVE', 'SINGLE', { type: 'CONDITION', condition: 'IMMOBILIZED' }, 'DISTANCE', 'TEMPORARY'),
];

export const initialPowerCatalog: InitialAbilityDefinition[] = [
  ability('Ataque Poderoso', 'Executa um ataque concentrando força adicional no golpe.', 'POWER', 'COMBAT', 'ACTIVE', 'SINGLE', { type: 'DAMAGE_MODIFIER', damage_bonus: 2 }),
  ability('Defesa Aprimorada', 'Adota uma postura defensiva para dificultar ataques contra si.', 'POWER', 'DEFENSE', 'ACTIVE', 'SELF', { type: 'DEFENSE', value: 2 }),
  ability('Reflexos Rápidos', 'Possui reflexos acima da média, reagindo rapidamente a situações de perigo.', 'POWER', 'PASSIVE', 'PASSIVE', 'SELF', { type: 'ATTRIBUTE_BONUS', attribute: 'AGILITY', value: 1 }),
  ability('Resistência Aprimorada', 'Possui maior resistência física.', 'POWER', 'PASSIVE', 'PASSIVE', 'SELF', { type: 'ATTRIBUTE_BONUS', attribute: 'ENDURANCE', value: 1 }),
  ability('Rastreamento', 'Utiliza conhecimentos de sobrevivência para identificar e seguir rastros.', 'POWER', 'SURVIVAL', 'ACTIVE', 'ENVIRONMENT', { type: 'SKILL_BONUS', skill: 'TRACKING', value: 2 }),
  ability('Furtividade', 'Utiliza técnicas de movimentação e ocultação para evitar ser percebido.', 'POWER', 'UTILITY', 'ACTIVE', 'SELF', { type: 'SKILL_BONUS', skill: 'STEALTH', value: 2 }),
  ability('Golpe Preciso', 'Concentra o ataque em um ponto vulnerável do adversário.', 'POWER', 'COMBAT', 'ACTIVE', 'SINGLE', { type: 'ATTACK_MODIFIER', attack_bonus: 2 }),
  ability('Vigor', 'Possui maior capacidade de suportar esforço físico.', 'POWER', 'PASSIVE', 'PASSIVE', 'SELF', { type: 'ATTRIBUTE_BONUS', attribute: 'STRENGTH', value: 1 }),
];

export const initialAbilityCatalog: InitialAbilityDefinition[] = [
  ...initialSpellCatalog,
  ...initialPowerCatalog,
];

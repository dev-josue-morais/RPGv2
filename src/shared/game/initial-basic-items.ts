import type { ItemCategory, ItemKind, ItemMechanics } from './items.js';

export interface InitialBasicCatalogEntry {
  name: string;
  description: string;
  category: ItemCategory;
  itemType: ItemKind;
  slug: string;
  weightGrams: number;
  basePriceBronze: string;
  mechanics: ItemMechanics;
  payload: Record<string, unknown>;
  sellPercent: number;
  maxStack: number;
  isActive: boolean;
}

interface BasicSpec {
  name: string;
  description: string;
  category: ItemCategory;
  kind: ItemKind;
  maxStack: number;
  weightGrams: number;
  basePriceBronze: string;
  subcategory: string;
  consumable: boolean;
  ammunitionType?: 'FLECHAS' | 'VIROTES';
  storageCapacityMilliliters?: number;
  equipmentSlot?: 'BACK';
  payload?: Record<string, unknown>;
  restoreHunger?: number;
  restoreThirst?: number;
  contaminated?: boolean;
}

const notApplicable = { status: 'NOT_APPLICABLE' } as const;
const pending = { status: 'PENDING' } as const;

function slugify(value: string): string {
  return value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function mechanicsFor(spec: BasicSpec): ItemMechanics {
  return {
    version: 1,
    kind: { status: 'CONFIGURED', value: spec.kind },
    category: { status: 'CONFIGURED', value: spec.category },
    subcategory: { status: 'CONFIGURED', value: spec.subcategory },
    stackLimit: { status: 'CONFIGURED', value: spec.maxStack },
    consumable: { status: 'CONFIGURED', value: spec.consumable },
    equipment: spec.equipmentSlot
      ? { status: 'CONFIGURED', value: { slots: [spec.equipmentSlot], handsRequired: 0 } }
      : notApplicable,
    requirements: notApplicable,
    weapon: notApplicable,
    protection: notApplicable,
    ammunition: spec.ammunitionType
      ? { status: 'CONFIGURED', value: { ammunitionType: spec.ammunitionType, capacity: spec.maxStack } }
      : notApplicable,
    durability: pending,
    effects: spec.restoreHunger !== undefined
      ? {
          status: 'CONFIGURED',
          value: [{ kind: 'RESTORE_HUNGER', amount: spec.restoreHunger }],
        }
      : spec.restoreThirst !== undefined
        ? {
            status: 'CONFIGURED',
            value: [{ kind: 'RESTORE_THIRST', amount: spec.restoreThirst }],
          }
        : notApplicable,
    storage: spec.storageCapacityMilliliters
      ? {
          status: 'CONFIGURED',
          value: {
            maximumWeightGrams: 0,
            maximumVolumeMilliliters: spec.storageCapacityMilliliters,
            liquidCapacityMilliliters: spec.storageCapacityMilliliters,
          },
        }
      : notApplicable,
  };
}

const specs: BasicSpec[] = [
  { name: 'Flechas', description: 'Conjunto de flechas utilizadas em arcos.', category: 'AMMUNITION', kind: 'AMMUNITION', maxStack: 50, weightGrams: 20, basePriceBronze: '1', subcategory: 'Flechas', consumable: true, ammunitionType: 'FLECHAS' },
  { name: 'Virotes', description: 'Conjunto de virotes utilizados em bestas.', category: 'AMMUNITION', kind: 'AMMUNITION', maxStack: 50, weightGrams: 25, basePriceBronze: '2', subcategory: 'Virotes', consumable: true, ammunitionType: 'VIROTES' },
  { name: 'Mochila', description: 'Mochila resistente para transportar equipamentos e suprimentos.', category: 'CONTAINERS', kind: 'BAG', maxStack: 1, weightGrams: 900, basePriceBronze: '500', subcategory: 'Mochila', consumable: false, equipmentSlot: 'BACK' },
  { name: 'Cantil', description: 'Recipiente reutilizável para transportar água.', category: 'CONTAINERS', kind: 'CONTAINER', maxStack: 1, weightGrams: 350, basePriceBronze: '250', subcategory: 'Recipiente', consumable: false, storageCapacityMilliliters: 1000, payload: { kind: 'CONTAINER', capacity: 1, liquidType: 'Água' } },
  { name: 'Corda', description: 'Corda resistente para escaladas, amarrações e outras atividades.', category: 'TRAVEL', kind: 'TOOL', maxStack: 2, weightGrams: 1200, basePriceBronze: '300', subcategory: 'Cordagem', consumable: false },
  { name: 'Corda fina', description: 'Corda leve e fina para amarrações e trabalhos delicados.', category: 'TRAVEL', kind: 'TOOL', maxStack: 3, weightGrams: 500, basePriceBronze: '180', subcategory: 'Cordagem', consumable: false },
  { name: 'Saco de dormir', description: 'Equipamento utilizado para dormir durante viagens e acampamentos.', category: 'EXPLORATION', kind: 'GENERAL', maxStack: 1, weightGrams: 1800, basePriceBronze: '800', subcategory: 'Acampamento', consumable: false },
  { name: 'Cobertor', description: 'Cobertor utilizado para proteção contra o frio durante o descanso.', category: 'EXPLORATION', kind: 'GENERAL', maxStack: 2, weightGrams: 900, basePriceBronze: '350', subcategory: 'Acampamento', consumable: false },
  { name: 'Tocha', description: 'Fonte portátil de iluminação que precisa ser acesa e possui duração limitada.', category: 'EXPLORATION', kind: 'CONSUMABLE', maxStack: 10, weightGrams: 500, basePriceBronze: '25', subcategory: 'Iluminação', consumable: true },
  { name: 'Lamparina', description: 'Equipamento reutilizável de iluminação que utiliza óleo combustível.', category: 'EXPLORATION', kind: 'GENERAL', maxStack: 1, weightGrams: 700, basePriceBronze: '600', subcategory: 'Iluminação', consumable: false },
  { name: 'Óleo para lamparina', description: 'Combustível utilizado para manter lamparinas acesas.', category: 'EXPLORATION', kind: 'CONSUMABLE', maxStack: 10, weightGrams: 500, basePriceBronze: '100', subcategory: 'Combustível', consumable: true },
  { name: 'Kit de pederneira e aço', description: 'Conjunto utilizado para produzir faíscas e iniciar fogueiras.', category: 'EXPLORATION', kind: 'TOOL', maxStack: 1, weightGrams: 300, basePriceBronze: '400', subcategory: 'Acendimento', consumable: false },
  { name: 'Lenha', description: 'Pedaços de madeira utilizados como combustível para fogueiras.', category: 'EXPLORATION', kind: 'MATERIAL', maxStack: 20, weightGrams: 1000, basePriceBronze: '30', subcategory: 'Combustível', consumable: true },
  { name: 'Gravetos', description: 'Pequenos galhos secos utilizados para iniciar fogueiras.', category: 'EXPLORATION', kind: 'MATERIAL', maxStack: 30, weightGrams: 100, basePriceBronze: '5', subcategory: 'Combustível', consumable: true },
  { name: 'Panela', description: 'Utensílio utilizado para preparar alimentos durante viagens e acampamentos.', category: 'EXPLORATION', kind: 'TOOL', maxStack: 1, weightGrams: 800, basePriceBronze: '450', subcategory: 'Utensílio', consumable: false },
  { name: 'Caneca', description: 'Recipiente reutilizável para beber líquidos.', category: 'EXPLORATION', kind: 'TOOL', maxStack: 2, weightGrams: 200, basePriceBronze: '80', subcategory: 'Utensílio', consumable: false },
  { name: 'Prato de madeira', description: 'Utensílio simples utilizado para servir alimentos.', category: 'EXPLORATION', kind: 'TOOL', maxStack: 2, weightGrams: 250, basePriceBronze: '60', subcategory: 'Utensílio', consumable: false },
  { name: 'Talheres', description: 'Conjunto simples de utensílios para alimentação.', category: 'EXPLORATION', kind: 'TOOL', maxStack: 1, weightGrams: 150, basePriceBronze: '100', subcategory: 'Utensílio', consumable: false },
  { name: 'Ração de viagem', description: 'Porção de alimento preparado para consumo durante viagens.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 20, weightGrams: 400, basePriceBronze: '150', subcategory: 'Suprimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Pão', description: 'Alimento básico feito de massa preparada e assada.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 20, weightGrams: 250, basePriceBronze: '40', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Carne', description: 'Representa qualquer tipo de carne utilizada como alimento.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 20, weightGrams: 500, basePriceBronze: '300', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Peixe', description: 'Representa qualquer tipo de peixe utilizado como alimento.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 20, weightGrams: 500, basePriceBronze: '280', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Fruta', description: 'Representa qualquer fruta comestível.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 30, weightGrams: 200, basePriceBronze: '30', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Legumes', description: 'Representa diferentes legumes utilizados na alimentação.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 30, weightGrams: 300, basePriceBronze: '40', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Ovos', description: 'Alimento de origem animal.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 20, weightGrams: 600, basePriceBronze: '120', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Queijo', description: 'Alimento derivado do leite.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 20, weightGrams: 400, basePriceBronze: '250', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Mel', description: 'Alimento natural de origem animal.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 20, weightGrams: 500, basePriceBronze: '300', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Nozes e castanhas', description: 'Representa diferentes oleaginosas comestíveis.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 30, weightGrams: 300, basePriceBronze: '180', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Sopa', description: 'Refeição líquida preparada com ingredientes alimentícios.', category: 'FOOD_AND_DRINK', kind: 'FOOD', maxStack: 10, weightGrams: 500, basePriceBronze: '100', subcategory: 'Alimento', consumable: true, payload: { kind: 'FOOD' } },
  { name: 'Água', description: 'Água própria para consumo.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '10', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Água', potable: true } },
  { name: 'Água contaminada', description: 'Água imprópria para consumo direto.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '0', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Água contaminada', potable: false, contaminated: true } },
  { name: 'Leite', description: 'Bebida de origem animal.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '80', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Leite', potable: true } },
  { name: 'Suco', description: 'Representa qualquer suco de fruta.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '100', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Suco', potable: true } },
  { name: 'Chá', description: 'Representa qualquer bebida preparada por infusão.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '100', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Chá', potable: true } },
  { name: 'Vinho', description: 'Bebida fermentada armazenada em recipiente.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '300', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Vinho', potable: true } },
  { name: 'Cerveja', description: 'Bebida fermentada armazenada em recipiente.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '250', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Cerveja', potable: true } },
  { name: 'Hidromel', description: 'Bebida fermentada produzida a partir de mel.', category: 'FOOD_AND_DRINK', kind: 'DRINK', maxStack: 20, weightGrams: 1000, basePriceBronze: '350', subcategory: 'Bebida', consumable: true, payload: { kind: 'DRINK', liquidType: 'Hidromel', potable: true } },
  { name: 'Saco de farinha', description: 'Farinha utilizada no preparo de alimentos.', category: 'FOOD_AND_DRINK', kind: 'CONSUMABLE', maxStack: 5, weightGrams: 1000, basePriceBronze: '200', subcategory: 'Ingrediente', consumable: true },
  { name: 'Sal', description: 'Sal utilizado no preparo e conservação de alimentos.', category: 'FOOD_AND_DRINK', kind: 'CONSUMABLE', maxStack: 10, weightGrams: 500, basePriceBronze: '80', subcategory: 'Ingrediente', consumable: true },
  { name: 'Kit de pesca', description: 'Conjunto de ferramentas e acessórios básicos para pesca.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 1000, basePriceBronze: '600', subcategory: 'Pesca', consumable: false },
  { name: 'Armadilha simples', description: 'Armadilha básica que pode ser preparada para capturar pequenos animais.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 2, weightGrams: 800, basePriceBronze: '500', subcategory: 'Caça', consumable: false },
  { name: 'Martelo', description: 'Ferramenta utilizada para golpear, montar e reparar objetos.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 1200, basePriceBronze: '350', subcategory: 'Construção', consumable: false },
  { name: 'Serrote', description: 'Ferramenta utilizada para cortar madeira.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 1000, basePriceBronze: '500', subcategory: 'Construção', consumable: false },
  { name: 'Pá', description: 'Ferramenta utilizada para cavar e movimentar terra.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 1500, basePriceBronze: '400', subcategory: 'Escavação', consumable: false },
  { name: 'Picareta', description: 'Ferramenta utilizada para quebrar pedras e trabalhar em escavações.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 1800, basePriceBronze: '600', subcategory: 'Escavação', consumable: false },
  { name: 'Machado de lenhador', description: 'Ferramenta destinada ao corte de árvores e madeira.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 1600, basePriceBronze: '650', subcategory: 'Lenhador', consumable: false },
  { name: 'Faca de trabalho', description: 'Faca utilitária para tarefas gerais, preparação de alimentos e trabalhos manuais.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 300, basePriceBronze: '250', subcategory: 'Utilitária', consumable: false },
  { name: 'Kit de ferramentas', description: 'Conjunto de ferramentas básicas para pequenos reparos e trabalhos manuais.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 2500, basePriceBronze: '1200', subcategory: 'Reparo', consumable: false },
  { name: 'Kit de costura', description: 'Conjunto de agulhas, linhas e acessórios para reparos em tecidos e materiais semelhantes.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 350, basePriceBronze: '300', subcategory: 'Costura', consumable: false },
  { name: 'Alicate', description: 'Ferramenta utilizada para segurar, dobrar e manipular pequenas peças.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 400, basePriceBronze: '350', subcategory: 'Reparo', consumable: false },
  { name: 'Gazuas', description: 'Conjunto de ferramentas delicadas utilizadas para tentar abrir fechaduras.', category: 'TOOLS_AND_PROFESSIONS', kind: 'TOOL', maxStack: 1, weightGrams: 200, basePriceBronze: '900', subcategory: 'Arrombamento', consumable: false },
  { name: 'Madeira', description: 'Material bruto utilizado em construções, fabricação e reparos.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 50, weightGrams: 1000, basePriceBronze: '40', subcategory: 'Madeira', consumable: true },
  { name: 'Couro', description: 'Material utilizado na fabricação e reparação de equipamentos e objetos.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 20, weightGrams: 500, basePriceBronze: '250', subcategory: 'Animal', consumable: true },
  { name: 'Tecido', description: 'Material utilizado em trabalhos manuais e fabricação de objetos.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 20, weightGrams: 300, basePriceBronze: '180', subcategory: 'Têxtil', consumable: true },
  { name: 'Ferro', description: 'Material metálico utilizado na fabricação e reparação de objetos.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 30, weightGrams: 1000, basePriceBronze: '300', subcategory: 'Metal', consumable: true },
  { name: 'Pedra', description: 'Material bruto utilizado em construções e fabricação de objetos.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 30, weightGrams: 1500, basePriceBronze: '20', subcategory: 'Mineral', consumable: true },
  { name: 'Pregos', description: 'Peças metálicas utilizadas para fixação e construção.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 50, weightGrams: 500, basePriceBronze: '100', subcategory: 'Metal', consumable: true },
  { name: 'Linha', description: 'Material utilizado em costura e trabalhos manuais.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 20, weightGrams: 100, basePriceBronze: '50', subcategory: 'Costura', consumable: true },
  { name: 'Ervas comuns', description: 'Ervas encontradas na natureza, que podem ser utilizadas em preparações e atividades de sobrevivência.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 20, weightGrams: 100, basePriceBronze: '40', subcategory: 'Botânico', consumable: true },
  { name: 'Pano', description: 'Pedaço de tecido utilizado em limpeza, reparos e trabalhos manuais.', category: 'MATERIALS', kind: 'MATERIAL', maxStack: 20, weightGrams: 200, basePriceBronze: '60', subcategory: 'Têxtil', consumable: true },
];

export const initialBasicCatalog: InitialBasicCatalogEntry[] = specs.map((spec) => ({
  name: spec.name,
  description: spec.description,
  category: spec.category,
  itemType: spec.kind,
  slug: slugify(spec.name),
  weightGrams: spec.weightGrams,
  basePriceBronze: spec.basePriceBronze,
  mechanics: mechanicsFor(spec),
  payload: spec.payload ?? {},
  sellPercent: 50,
  maxStack: spec.maxStack,
  isActive: true,
}));

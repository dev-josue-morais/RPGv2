import { PrismaPg } from '@prisma/adapter-pg';
import { defaultRules } from '../src/shared/game/rules.js';
import { defaultProgressionRules } from '../src/shared/game/progression.js';
import { pendingItemMechanics } from '../src/shared/game/items.js';
import { Prisma, PrismaClient } from '@prisma/client';

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('Configure DATABASE_URL antes de executar a seed.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function seedDefaultRules(): Promise<void> {
  let ruleSet = await prisma.ruleSet.findUnique({
    where: { slug: defaultRules.slug },
  });

  if (!ruleSet) {
    ruleSet = await prisma.ruleSet.create({
      data: {
      id: defaultRules.id,
      slug: defaultRules.slug,
      name: defaultRules.name,
      version: defaultRules.version,
      isDefault: true,
      creationAttributePoints: defaultRules.creationAttributePoints,
      creationSkillPoints: defaultRules.creationSkillPoints,
      startingLevel: defaultRules.startingLevel,
      hpBase: defaultRules.hpBase,
      hpPerAttribute: defaultRules.hpPerAttribute,
      hpPerLevel: defaultRules.hpPerLevel,
      hpAttributeCode: defaultRules.hpAttributeCode,
      defenseBase: defaultRules.defenseBase,
      defenseAttributeCode: defaultRules.defenseAttributeCode,
      initiativeAttributeCode: defaultRules.initiativeAttributeCode,
      initiativeSkillCode: defaultRules.initiativeSkillCode,
      criticalMargin: defaultRules.criticalMargin,
      },
    });
  }

  await prisma.ruleSetAttribute.createMany({
    data: defaultRules.attributes.map((attribute) => ({
      ruleSetId: ruleSet.id,
      ...attribute,
    })),
    skipDuplicates: true,
  });

  await prisma.ruleSetSkill.createMany({
    data: defaultRules.skills.map((skill) => ({
      ruleSetId: ruleSet.id,
      ...skill,
    })),
    skipDuplicates: true,
  });

  await prisma.ruleSetDifficulty.createMany({
    data: defaultRules.difficulties.map((difficulty) => ({
      ruleSetId: ruleSet.id,
      ...difficulty,
    })),
    skipDuplicates: true,
  });

  await prisma.ruleSetWeapon.createMany({
    data: defaultRules.weapons.map((weapon) => ({
      ruleSetId: ruleSet.id,
      ...weapon,
    })),
    skipDuplicates: true,
  });

  const accumulatedProgressionEntry = await prisma.globalCatalogEntry.findUnique({
    where: {
      category_slug: {
        category: 'EXP e progressão',
        slug: 'limites-exp-acumulados',
      },
    },
  });
  if (!accumulatedProgressionEntry) {
    await prisma.globalCatalogEntry.create({
      data: {
        category: 'EXP e progressão',
        slug: 'limites-exp-acumulados',
        name: 'Limites acumulados de EXP',
        description: 'Limites acumulados que acionam a subida de nível.',
        payload: {
          experienceThresholds: [...defaultProgressionRules.experienceThresholds],
          skillPurchaseCost: defaultProgressionRules.skillPurchaseCost,
        },
        mechanics: jsonValue(pendingItemMechanics),
        version: 1,
        isActive: true,
      },
    });
  }
  await Promise.all(defaultProgressionRules.attributeLimits.map((limit) =>
    (async () => {
      const slug = `limite-niveis-${limit.levelFrom}-${limit.levelTo}`;
      const existing = await prisma.globalCatalogEntry.findUnique({
        where: {
          category_slug: {
            category: 'EXP e progressão',
            slug,
          },
        },
      });
      if (existing) return;
      await prisma.globalCatalogEntry.create({
        data: {
          category: 'EXP e progressão',
          slug,
          name: `Limite dos níveis ${limit.levelFrom}–${limit.levelTo}`,
          description: `Limite de atributos: ${limit.limit}.`,
          payload: limit,
          mechanics: jsonValue(pendingItemMechanics),
          version: 1,
          isActive: true,
        },
      });
    })(),
  ));

  console.log(`Regras padrão prontas: ${ruleSet.slug}`);
}

seedDefaultRules()
  .catch((error: unknown) => {
    console.error('Falha ao carregar as regras padrão.', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

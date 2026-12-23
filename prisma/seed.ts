import { PrismaPg } from '@prisma/adapter-pg';
import { defaultRules } from '../src/shared/game/rules.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('Configure DATABASE_URL antes de executar a seed.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function seedDefaultRules(): Promise<void> {
  const ruleSet = await prisma.ruleSet.upsert({
    where: { slug: defaultRules.slug },
    create: {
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
    update: {},
  });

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

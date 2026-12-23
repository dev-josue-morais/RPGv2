-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "CombatantKind" AS ENUM ('PLAYER', 'NPC', 'MONSTER');

-- CreateTable
CREATE TABLE "rule_sets" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "creationAttributePoints" INTEGER NOT NULL,
    "creationSkillPoints" INTEGER NOT NULL,
    "startingLevel" INTEGER NOT NULL DEFAULT 1,
    "hpBase" INTEGER NOT NULL DEFAULT 10,
    "hpPerAttribute" INTEGER NOT NULL DEFAULT 2,
    "hpPerLevel" INTEGER NOT NULL DEFAULT 2,
    "hpAttributeCode" TEXT NOT NULL DEFAULT 'vigor',
    "defenseBase" INTEGER NOT NULL DEFAULT 10,
    "defenseAttributeCode" TEXT NOT NULL DEFAULT 'reflexos',
    "initiativeAttributeCode" TEXT NOT NULL DEFAULT 'reflexos',
    "initiativeSkillCode" TEXT NOT NULL DEFAULT 'percepcao',
    "criticalMargin" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rule_sets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_set_attributes" (
    "id" TEXT NOT NULL,
    "ruleSetId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "minValue" INTEGER NOT NULL DEFAULT 0,
    "maxValue" INTEGER NOT NULL DEFAULT 5,
    "maxAtCreation" INTEGER NOT NULL DEFAULT 3,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "rule_set_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_set_skills" (
    "id" TEXT NOT NULL,
    "ruleSetId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "defaultAttributeCode" TEXT NOT NULL,
    "minRank" INTEGER NOT NULL DEFAULT 0,
    "maxRank" INTEGER NOT NULL DEFAULT 4,
    "maxAtCreation" INTEGER NOT NULL DEFAULT 2,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "rule_set_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_set_difficulties" (
    "id" TEXT NOT NULL,
    "ruleSetId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "targetNumber" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "rule_set_difficulties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_set_weapons" (
    "id" TEXT NOT NULL,
    "ruleSetId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "attackStyle" TEXT NOT NULL,
    "attackAttributeCode" TEXT NOT NULL,
    "attackSkillCode" TEXT NOT NULL,
    "rangeBand" TEXT NOT NULL,
    "damageDice" INTEGER NOT NULL DEFAULT 1,
    "damageDieSides" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "rule_set_weapons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ruleSetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combatants" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "CombatantKind" NOT NULL DEFAULT 'PLAYER',
    "level" INTEGER NOT NULL DEFAULT 1,
    "currentHp" INTEGER NOT NULL,
    "maxHp" INTEGER NOT NULL,
    "armorBonus" INTEGER NOT NULL DEFAULT 0,
    "shieldBonus" INTEGER NOT NULL DEFAULT 0,
    "ruleSetId" TEXT NOT NULL,
    "campaignId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "combatants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combatant_attributes" (
    "id" TEXT NOT NULL,
    "combatantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "combatant_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combatant_skills" (
    "id" TEXT NOT NULL,
    "combatantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "combatant_skills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "game_actions" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT,
    "combatantId" TEXT,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "rulesetVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dice_rolls" (
    "id" TEXT NOT NULL,
    "gameActionId" TEXT NOT NULL,
    "combatantId" TEXT,
    "purpose" TEXT NOT NULL,
    "dice" JSONB NOT NULL,
    "modifier" INTEGER NOT NULL DEFAULT 0,
    "targetNumber" INTEGER,
    "total" INTEGER,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dice_rolls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rule_sets_slug_key" ON "rule_sets"("slug");

-- CreateIndex
CREATE INDEX "rule_set_attributes_ruleSetId_isActive_sortOrder_idx" ON "rule_set_attributes"("ruleSetId", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "rule_set_attributes_ruleSetId_code_key" ON "rule_set_attributes"("ruleSetId", "code");

-- CreateIndex
CREATE INDEX "rule_set_skills_ruleSetId_isActive_sortOrder_idx" ON "rule_set_skills"("ruleSetId", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "rule_set_skills_ruleSetId_code_key" ON "rule_set_skills"("ruleSetId", "code");

-- CreateIndex
CREATE INDEX "rule_set_difficulties_ruleSetId_isActive_sortOrder_idx" ON "rule_set_difficulties"("ruleSetId", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "rule_set_difficulties_ruleSetId_code_key" ON "rule_set_difficulties"("ruleSetId", "code");

-- CreateIndex
CREATE INDEX "rule_set_weapons_ruleSetId_isActive_sortOrder_idx" ON "rule_set_weapons"("ruleSetId", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "rule_set_weapons_ruleSetId_code_key" ON "rule_set_weapons"("ruleSetId", "code");

-- CreateIndex
CREATE INDEX "combatants_campaignId_kind_idx" ON "combatants"("campaignId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "combatant_attributes_combatantId_code_key" ON "combatant_attributes"("combatantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "combatant_skills_combatantId_code_key" ON "combatant_skills"("combatantId", "code");

-- CreateIndex
CREATE INDEX "game_actions_campaignId_createdAt_idx" ON "game_actions"("campaignId", "createdAt");

-- CreateIndex
CREATE INDEX "game_actions_combatantId_createdAt_idx" ON "game_actions"("combatantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "dice_rolls_gameActionId_key" ON "dice_rolls"("gameActionId");

-- CreateIndex
CREATE INDEX "dice_rolls_combatantId_createdAt_idx" ON "dice_rolls"("combatantId", "createdAt");

-- AddForeignKey
ALTER TABLE "rule_set_attributes" ADD CONSTRAINT "rule_set_attributes_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "rule_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_set_skills" ADD CONSTRAINT "rule_set_skills_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "rule_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_set_difficulties" ADD CONSTRAINT "rule_set_difficulties_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "rule_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_set_weapons" ADD CONSTRAINT "rule_set_weapons_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "rule_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "rule_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combatants" ADD CONSTRAINT "combatants_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "rule_sets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combatants" ADD CONSTRAINT "combatants_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combatant_attributes" ADD CONSTRAINT "combatant_attributes_combatantId_fkey" FOREIGN KEY ("combatantId") REFERENCES "combatants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combatant_skills" ADD CONSTRAINT "combatant_skills_combatantId_fkey" FOREIGN KEY ("combatantId") REFERENCES "combatants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_actions" ADD CONSTRAINT "game_actions_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "game_actions" ADD CONSTRAINT "game_actions_combatantId_fkey" FOREIGN KEY ("combatantId") REFERENCES "combatants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dice_rolls" ADD CONSTRAINT "dice_rolls_gameActionId_fkey" FOREIGN KEY ("gameActionId") REFERENCES "game_actions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dice_rolls" ADD CONSTRAINT "dice_rolls_combatantId_fkey" FOREIGN KEY ("combatantId") REFERENCES "combatants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

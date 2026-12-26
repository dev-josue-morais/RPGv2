BEGIN;

ALTER TABLE "campaigns"
  ADD COLUMN "survivalRules" JSONB,
  ADD COLUMN "survivalRulesVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "survivalKit" JSONB;

ALTER TABLE "combatants"
  ADD COLUMN "hunger" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN "thirst" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN "survivalDamageMinutes" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "adventure_sessions"
  ADD COLUMN "gameMinutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "clockVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "adventure_inventory_items"
  ADD COLUMN "liquidQuantity" DOUBLE PRECISION,
  ADD COLUMN "liquidCapacity" DOUBLE PRECISION,
  ADD COLUMN "liquidType" TEXT,
  ADD COLUMN "contaminated" BOOLEAN NOT NULL DEFAULT false;

COMMIT;

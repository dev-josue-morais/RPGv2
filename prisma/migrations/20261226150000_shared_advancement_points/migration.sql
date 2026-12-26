BEGIN;

ALTER TABLE "combatants"
  ADD COLUMN "advancementPoints" INTEGER;

UPDATE "combatants"
SET "advancementPoints" = GREATEST(0, "attributePoints") + GREATEST(0, "skillPoints")
WHERE "advancementPoints" IS NULL;

ALTER TABLE "combatants"
  ALTER COLUMN "advancementPoints" SET DEFAULT 0,
  ALTER COLUMN "advancementPoints" SET NOT NULL;

COMMIT;

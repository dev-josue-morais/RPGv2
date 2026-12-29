BEGIN;

ALTER TABLE "campaigns"
  DROP COLUMN IF EXISTS "survivalRules",
  DROP COLUMN IF EXISTS "survivalRulesVersion",
  DROP COLUMN IF EXISTS "survivalKit";

ALTER TABLE "combatants"
  DROP COLUMN IF EXISTS "hunger",
  DROP COLUMN IF EXISTS "thirst",
  DROP COLUMN IF EXISTS "survivalDamageMinutes";

ALTER TABLE "adventure_sessions"
  DROP COLUMN IF EXISTS "gameMinutes",
  DROP COLUMN IF EXISTS "clockVersion";

COMMIT;

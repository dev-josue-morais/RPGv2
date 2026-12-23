-- Remove the legacy adventure explicitly authorized for deletion.
BEGIN;

DELETE FROM "game_actions"
WHERE "campaignId" IN (
  SELECT "campaignId"
  FROM "adventure_sessions"
  WHERE "id" = 'a9a684ed-2325-4e11-bb9c-696f815d7103'
)
OR "combatantId" IN (
  SELECT "id"
  FROM "combatants"
  WHERE "campaignId" IN (
    SELECT "campaignId"
    FROM "adventure_sessions"
    WHERE "id" = 'a9a684ed-2325-4e11-bb9c-696f815d7103'
  )
);

DELETE FROM "combatants"
WHERE "campaignId" IN (
  SELECT "campaignId"
  FROM "adventure_sessions"
  WHERE "id" = 'a9a684ed-2325-4e11-bb9c-696f815d7103'
);

DELETE FROM "campaigns"
WHERE "id" IN (
  SELECT "campaignId"
  FROM "adventure_sessions"
  WHERE "id" = 'a9a684ed-2325-4e11-bb9c-696f815d7103'
);

ALTER TABLE "campaigns" ADD COLUMN "ownerId" TEXT;
ALTER TABLE "combatants" ADD COLUMN "ownerId" TEXT;

CREATE TABLE "ai_usage_counters" (
  "ownerId" TEXT NOT NULL,
  "usageDate" DATE NOT NULL,
  "requests" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ai_usage_counters_pkey" PRIMARY KEY ("ownerId", "usageDate"),
  CONSTRAINT "ai_usage_counters_requests_check" CHECK ("requests" >= 0)
);

COMMIT;

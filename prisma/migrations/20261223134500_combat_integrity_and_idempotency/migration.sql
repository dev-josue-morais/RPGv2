BEGIN;

ALTER TABLE "adventure_combats"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "reservedByUserId" TEXT,
  ADD COLUMN "reservedCombatantId" TEXT,
  ADD COLUMN "reservedRequestId" TEXT,
  ADD COLUMN "reservedVersion" INTEGER,
  ADD COLUMN "reservedAt" TIMESTAMP(3);

ALTER TABLE "adventure_combats"
  ADD CONSTRAINT "adventure_combats_round_positive"
  CHECK ("round" >= 1),
  ADD CONSTRAINT "adventure_combats_version_positive"
  CHECK ("version" >= 1),
  ADD CONSTRAINT "adventure_combats_reservation_consistent"
  CHECK (
    ("reservedByUserId" IS NULL AND "reservedCombatantId" IS NULL AND "reservedRequestId" IS NULL AND "reservedVersion" IS NULL AND "reservedAt" IS NULL)
    OR
    ("reservedByUserId" IS NOT NULL AND "reservedCombatantId" IS NOT NULL AND "reservedRequestId" IS NOT NULL AND "reservedVersion" IS NOT NULL AND "reservedAt" IS NOT NULL)
  );

DROP INDEX IF EXISTS "adventure_combats_sessionId_key";
CREATE UNIQUE INDEX "adventure_sessions_id_campaignId_key"
  ON "adventure_sessions"("id", "campaignId");
CREATE INDEX "adventure_combats_sessionId_status_idx"
  ON "adventure_combats"("sessionId", "status");
CREATE UNIQUE INDEX "adventure_combats_one_active_per_session"
  ON "adventure_combats"("sessionId")
  WHERE "status" = 'ACTIVE';

ALTER TABLE "adventure_combats"
  DROP CONSTRAINT IF EXISTS "adventure_combats_sessionId_fkey",
  DROP CONSTRAINT IF EXISTS "adventure_combats_campaignId_fkey",
  ADD CONSTRAINT "adventure_combats_sessionId_campaignId_fkey"
    FOREIGN KEY ("sessionId", "campaignId")
    REFERENCES "adventure_sessions"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "adventure_action_requests" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "adventureId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "adventure_action_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "adventure_action_requests_adventure_campaign_fkey"
    FOREIGN KEY ("adventureId", "campaignId")
    REFERENCES "adventure_sessions"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "adventure_action_requests_campaignId_requestId_key"
  ON "adventure_action_requests"("campaignId", "requestId");
CREATE INDEX "adventure_action_requests_adventureId_requestId_idx"
  ON "adventure_action_requests"("adventureId", "requestId");

COMMIT;

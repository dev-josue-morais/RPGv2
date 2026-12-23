BEGIN;

CREATE TYPE "AdventureCombatStatus" AS ENUM ('ACTIVE', 'ENDED');

CREATE TABLE "adventure_combats" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "status" "AdventureCombatStatus" NOT NULL DEFAULT 'ACTIVE',
  "round" INTEGER NOT NULL DEFAULT 1,
  "activeCombatantId" TEXT,
  "initiativeOrder" JSONB NOT NULL,
  "state" JSONB NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3),
  CONSTRAINT "adventure_combats_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "adventure_combats_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "adventure_sessions"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "adventure_combats_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "adventure_combats_sessionId_key"
  ON "adventure_combats"("sessionId");
CREATE INDEX "adventure_combats_campaignId_status_idx"
  ON "adventure_combats"("campaignId", "status");

CREATE TABLE "adventure_combat_actions" (
  "id" TEXT NOT NULL,
  "combatId" TEXT NOT NULL,
  "combatantId" TEXT,
  "actorUserId" TEXT NOT NULL,
  "round" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "adventure_combat_actions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "adventure_combat_actions_combatId_fkey"
    FOREIGN KEY ("combatId") REFERENCES "adventure_combats"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "adventure_combat_actions_combatantId_fkey"
    FOREIGN KEY ("combatantId") REFERENCES "combatants"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "adventure_combat_actions_combatId_createdAt_idx"
  ON "adventure_combat_actions"("combatId", "createdAt");

COMMIT;

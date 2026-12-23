BEGIN;

DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM "campaigns" WHERE "ownerId" IS NULL) THEN
    RAISE EXCEPTION
      'Cannot backfill campaign participants: at least one campaign has no ownerId. Resolve ownership before applying this migration.';
  END IF;
END
$migration$;

CREATE TYPE "CampaignParticipantRole" AS ENUM ('LEADER', 'PLAYER');
CREATE TYPE "CampaignParticipantStatus" AS ENUM ('ACTIVE', 'REMOVED');
CREATE TYPE "CampaignInviteStatus" AS ENUM ('PENDING', 'USED', 'EXPIRED', 'CANCELLED');

CREATE TABLE "campaign_participants" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" "CampaignParticipantRole" NOT NULL,
  "status" "CampaignParticipantStatus" NOT NULL DEFAULT 'ACTIVE',
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "campaign_participants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_participants_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "campaign_invites" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "createdByParticipantId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "status" "CampaignInviteStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "usedByUserId" TEXT,
  "cancelledAt" TIMESTAMP(3),
  CONSTRAINT "campaign_invites_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_invites_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_invites_createdByParticipantId_fkey"
    FOREIGN KEY ("createdByParticipantId") REFERENCES "campaign_participants"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "campaign_participants_campaignId_userId_key"
  ON "campaign_participants"("campaignId", "userId");
CREATE INDEX "campaign_participants_userId_status_idx"
  ON "campaign_participants"("userId", "status");
CREATE INDEX "campaign_participants_campaignId_role_status_idx"
  ON "campaign_participants"("campaignId", "role", "status");
CREATE UNIQUE INDEX "campaign_participants_one_active_leader_key"
  ON "campaign_participants"("campaignId")
  WHERE "role" = 'LEADER' AND "status" = 'ACTIVE';

CREATE UNIQUE INDEX "campaign_invites_tokenHash_key"
  ON "campaign_invites"("tokenHash");
CREATE INDEX "campaign_invites_campaignId_status_createdAt_idx"
  ON "campaign_invites"("campaignId", "status", "createdAt");
CREATE INDEX "campaign_invites_expiresAt_status_idx"
  ON "campaign_invites"("expiresAt", "status");

INSERT INTO "campaign_participants" (
  "id", "campaignId", "userId", "role", "status", "joinedAt", "createdAt", "updatedAt"
)
SELECT
  'legacy_leader_' || "id",
  "id",
  "ownerId",
  'LEADER',
  'ACTIVE',
  "createdAt",
  "createdAt",
  CURRENT_TIMESTAMP
FROM "campaigns"
ON CONFLICT ("campaignId", "userId") DO NOTHING;

ALTER TABLE "campaigns" ALTER COLUMN "ownerId" SET NOT NULL;

CREATE FUNCTION public."enforce_campaign_active_leader"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  affected_campaign_ids TEXT[];
  campaign_to_check TEXT;
  active_leader_count INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    affected_campaign_ids := ARRAY[OLD."campaignId"];
  ELSIF TG_OP = 'UPDATE' THEN
    affected_campaign_ids := ARRAY[OLD."campaignId", NEW."campaignId"];
  ELSE
    affected_campaign_ids := ARRAY[NEW."campaignId"];
  END IF;

  FOREACH campaign_to_check IN ARRAY affected_campaign_ids LOOP
    IF EXISTS (SELECT 1 FROM "campaigns" WHERE "id" = campaign_to_check) THEN
      SELECT COUNT(*)
      INTO active_leader_count
      FROM "campaign_participants"
      WHERE "campaignId" = campaign_to_check
        AND "role" = 'LEADER'
        AND "status" = 'ACTIVE';

      IF active_leader_count <> 1 THEN
        RAISE EXCEPTION
          'Campaign % must have exactly one active leader.', campaign_to_check
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  RETURN NULL;
END
$function$;

CREATE CONSTRAINT TRIGGER "campaign_participants_exactly_one_active_leader"
AFTER INSERT OR UPDATE OR DELETE ON "campaign_participants"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public."enforce_campaign_active_leader"();

COMMIT;

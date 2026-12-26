BEGIN;

ALTER TABLE "combatants"
  ADD COLUMN "experience" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "attributePoints" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "skillPoints" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "advantagePoints" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "progressionHistory" JSONB;

ALTER TABLE "campaigns"
  ADD COLUMN "progressionRules" JSONB,
  ADD COLUMN "progressionRulesVersion" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "global_administrators" (
  "userId" TEXT NOT NULL,
  "grantedBy" TEXT,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "global_administrators_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "global_catalog_entries" (
  "id" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "version" INTEGER NOT NULL DEFAULT 1,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "global_catalog_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "global_catalog_entries_category_slug_key" ON "global_catalog_entries"("category", "slug");
CREATE INDEX "global_catalog_entries_category_isActive_idx" ON "global_catalog_entries"("category", "isActive");

CREATE TABLE "campaign_catalog_copies" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "globalEntryId" TEXT,
  "category" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "sourceVersion" INTEGER NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "campaign_catalog_copies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_catalog_copies_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_catalog_copies_globalEntryId_fkey"
    FOREIGN KEY ("globalEntryId") REFERENCES "global_catalog_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "campaign_catalog_copies_campaignId_category_name_key"
  ON "campaign_catalog_copies"("campaignId", "category", "name");
CREATE INDEX "campaign_catalog_copies_campaignId_category_isActive_idx"
  ON "campaign_catalog_copies"("campaignId", "category", "isActive");

CREATE TABLE "administrative_audit" (
  "id" TEXT NOT NULL,
  "administratorUserId" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "targetType" TEXT NOT NULL,
  "targetId" TEXT,
  "previousValue" JSONB,
  "newValue" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "administrative_audit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "administrative_audit_administratorUserId_createdAt_idx"
  ON "administrative_audit"("administratorUserId", "createdAt");
CREATE INDEX "administrative_audit_targetType_targetId_idx"
  ON "administrative_audit"("targetType", "targetId");

CREATE TABLE "experience_awards" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "source" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "experience_awards_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "experience_awards_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "experience_awards_campaignId_requestId_key"
  ON "experience_awards"("campaignId", "requestId");
CREATE UNIQUE INDEX "experience_awards_campaignId_combatantId_source_sourceId_key"
  ON "experience_awards"("campaignId", "combatantId", "source", "sourceId");
CREATE INDEX "experience_awards_combatantId_createdAt_idx"
  ON "experience_awards"("combatantId", "createdAt");

COMMIT;

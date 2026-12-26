CREATE TYPE "CreatureLootKind" AS ENUM ('GUARANTEED', 'PROBABILISTIC', 'MATERIAL');

CREATE TABLE "campaign_creatures" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "kind" "CombatantKind" NOT NULL,
    "name" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'AI',
    "createdByUserId" TEXT,
    "creationRequestId" TEXT NOT NULL,
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "campaign_creatures_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "campaign_creatures_kind_check" CHECK ("kind" IN ('NPC', 'MONSTER')),
    CONSTRAINT "campaign_creatures_source_check" CHECK ("source" IN ('AI', 'MANUAL')),
    CONSTRAINT "campaign_creatures_request_id_check" CHECK (length("creationRequestId") BETWEEN 1 AND 200),
    CONSTRAINT "campaign_creatures_current_version_check" CHECK ("currentVersion" > 0)
);

CREATE TABLE "campaign_creature_versions" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "creatureId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "progressionRules" JSONB NOT NULL,
    "requestId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'AI',
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "campaign_creature_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "campaign_creature_versions_version_check" CHECK ("version" > 0),
    CONSTRAINT "campaign_creature_versions_snapshot_check" CHECK (jsonb_typeof("snapshot") = 'object'),
    CONSTRAINT "campaign_creature_versions_progression_rules_check" CHECK (jsonb_typeof("progressionRules") = 'object'),
    CONSTRAINT "campaign_creature_versions_source_check" CHECK ("source" IN ('AI', 'MANUAL')),
    CONSTRAINT "campaign_creature_versions_request_id_check" CHECK (length("requestId") BETWEEN 1 AND 200)
);

CREATE TABLE "adventure_creature_instances" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "adventureId" TEXT NOT NULL,
    "creatureId" TEXT NOT NULL,
    "creatureVersionId" TEXT NOT NULL,
    "combatantId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'AI',
    "createdByUserId" TEXT,
    "snapshot" JSONB NOT NULL,
    "runtimeState" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "adventure_creature_instances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "adventure_creature_instances_snapshot_check" CHECK (jsonb_typeof("snapshot") = 'object'),
    CONSTRAINT "adventure_creature_instances_runtime_state_check" CHECK (jsonb_typeof("runtimeState") = 'object'),
    CONSTRAINT "adventure_creature_instances_source_check" CHECK ("source" IN ('AI', 'MANUAL')),
    CONSTRAINT "adventure_creature_instances_request_id_check" CHECK (length("requestId") BETWEEN 1 AND 200)
);

CREATE TABLE "campaign_creature_loot_entries" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "creatureId" TEXT NOT NULL,
    "creatureVersionId" TEXT NOT NULL,
    "campaignItemId" TEXT NOT NULL,
    "kind" "CreatureLootKind" NOT NULL,
    "quantityMin" INTEGER NOT NULL,
    "quantityMax" INTEGER NOT NULL,
    "chanceBasisPoints" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "campaign_creature_loot_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "campaign_creature_loot_entries_quantity_check" CHECK ("quantityMin" > 0 AND "quantityMax" >= "quantityMin"),
    CONSTRAINT "campaign_creature_loot_entries_chance_check" CHECK (
        ("kind" = 'PROBABILISTIC' AND "chanceBasisPoints" IS NOT NULL AND "chanceBasisPoints" BETWEEN 0 AND 10000)
        OR ("kind" <> 'PROBABILISTIC' AND "chanceBasisPoints" IS NULL)
    )
);

CREATE UNIQUE INDEX "campaign_creatures_id_campaignId_key" ON "campaign_creatures"("id", "campaignId");
CREATE UNIQUE INDEX "campaign_creatures_campaignId_creationRequestId_key" ON "campaign_creatures"("campaignId", "creationRequestId");
CREATE INDEX "campaign_creatures_campaignId_kind_updatedAt_idx" ON "campaign_creatures"("campaignId", "kind", "updatedAt");

CREATE UNIQUE INDEX "campaign_creature_versions_id_creatureId_campaignId_key" ON "campaign_creature_versions"("id", "creatureId", "campaignId");
CREATE UNIQUE INDEX "campaign_creature_versions_creatureId_version_key" ON "campaign_creature_versions"("creatureId", "version");
CREATE UNIQUE INDEX "campaign_creature_versions_campaignId_requestId_key" ON "campaign_creature_versions"("campaignId", "requestId");
CREATE INDEX "campaign_creature_versions_campaignId_creatureId_createdAt_idx" ON "campaign_creature_versions"("campaignId", "creatureId", "createdAt");

CREATE UNIQUE INDEX "adventure_creature_instances_combatantId_key" ON "adventure_creature_instances"("combatantId");
CREATE UNIQUE INDEX "adventure_creature_instances_campaignId_requestId_key" ON "adventure_creature_instances"("campaignId", "requestId");
CREATE UNIQUE INDEX "adventure_creature_instances_id_campaignId_key" ON "adventure_creature_instances"("id", "campaignId");
CREATE UNIQUE INDEX "adventure_creature_instances_combatantId_campaignId_key" ON "adventure_creature_instances"("combatantId", "campaignId");
CREATE INDEX "adventure_creature_instances_adventureId_campaignId_idx" ON "adventure_creature_instances"("adventureId", "campaignId");
CREATE INDEX "adventure_creature_instances_creatureId_creatureVersionId_idx" ON "adventure_creature_instances"("creatureId", "creatureVersionId");

CREATE UNIQUE INDEX "campaign_creature_loot_entries_creatureVersionId_campaignItemId_kind_key" ON "campaign_creature_loot_entries"("creatureVersionId", "campaignItemId", "kind");
CREATE INDEX "campaign_creature_loot_entries_campaignId_creatureVersionId_idx" ON "campaign_creature_loot_entries"("campaignId", "creatureVersionId");

ALTER TABLE "campaign_creatures" ADD CONSTRAINT "campaign_creatures_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_creature_versions" ADD CONSTRAINT "campaign_creature_versions_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_creature_versions" ADD CONSTRAINT "campaign_creature_versions_creatureId_campaignId_fkey" FOREIGN KEY ("creatureId", "campaignId") REFERENCES "campaign_creatures"("id", "campaignId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "adventure_creature_instances" ADD CONSTRAINT "adventure_creature_instances_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "adventure_creature_instances" ADD CONSTRAINT "adventure_creature_instances_adventureId_campaignId_fkey" FOREIGN KEY ("adventureId", "campaignId") REFERENCES "adventure_sessions"("id", "campaignId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "adventure_creature_instances" ADD CONSTRAINT "adventure_creature_instances_creatureId_campaignId_fkey" FOREIGN KEY ("creatureId", "campaignId") REFERENCES "campaign_creatures"("id", "campaignId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "adventure_creature_instances" ADD CONSTRAINT "adventure_creature_instances_creatureVersionId_creatureId_campaignId_fkey" FOREIGN KEY ("creatureVersionId", "creatureId", "campaignId") REFERENCES "campaign_creature_versions"("id", "creatureId", "campaignId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "adventure_creature_instances" ADD CONSTRAINT "adventure_creature_instances_combatantId_campaignId_fkey" FOREIGN KEY ("combatantId", "campaignId") REFERENCES "combatants"("id", "campaignId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_creature_loot_entries" ADD CONSTRAINT "campaign_creature_loot_entries_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_creature_loot_entries" ADD CONSTRAINT "campaign_creature_loot_entries_creatureId_campaignId_fkey" FOREIGN KEY ("creatureId", "campaignId") REFERENCES "campaign_creatures"("id", "campaignId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_creature_loot_entries" ADD CONSTRAINT "campaign_creature_loot_entries_creatureVersionId_creatureId_campaignId_fkey" FOREIGN KEY ("creatureVersionId", "creatureId", "campaignId") REFERENCES "campaign_creature_versions"("id", "creatureId", "campaignId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_creature_loot_entries" ADD CONSTRAINT "campaign_creature_loot_entries_campaignItemId_campaignId_fkey" FOREIGN KEY ("campaignItemId", "campaignId") REFERENCES "campaign_items"("id", "campaignId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "reject_campaign_creature_version_mutation"() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'UPDATE' OR pg_trigger_depth() <= 1 THEN
        RAISE EXCEPTION 'Campaign creature version data is immutable';
    END IF;
    RETURN OLD;
END;
$$;

CREATE TRIGGER "campaign_creature_versions_immutable"
BEFORE UPDATE OR DELETE ON "campaign_creature_versions"
FOR EACH ROW EXECUTE FUNCTION "reject_campaign_creature_version_mutation"();

CREATE TRIGGER "campaign_creature_loot_entries_immutable"
BEFORE UPDATE OR DELETE ON "campaign_creature_loot_entries"
FOR EACH ROW EXECUTE FUNCTION "reject_campaign_creature_version_mutation"();

CREATE FUNCTION "reject_adventure_creature_snapshot_mutation"() RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    version_snapshot JSONB;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT "snapshot" INTO version_snapshot
        FROM "campaign_creature_versions"
        WHERE "id" = NEW."creatureVersionId"
          AND "creatureId" = NEW."creatureId"
          AND "campaignId" = NEW."campaignId"
        FOR KEY SHARE;
        IF version_snapshot IS NULL OR version_snapshot IS DISTINCT FROM NEW."snapshot" THEN
            RAISE EXCEPTION 'Adventure creature snapshot must match its immutable version';
        END IF;
        RETURN NEW;
    END IF;
    IF NEW."campaignId" IS DISTINCT FROM OLD."campaignId"
       OR NEW."adventureId" IS DISTINCT FROM OLD."adventureId"
       OR NEW."creatureId" IS DISTINCT FROM OLD."creatureId"
       OR NEW."creatureVersionId" IS DISTINCT FROM OLD."creatureVersionId"
       OR NEW."combatantId" IS DISTINCT FROM OLD."combatantId"
       OR NEW."requestId" IS DISTINCT FROM OLD."requestId"
       OR NEW."snapshot" IS DISTINCT FROM OLD."snapshot" THEN
        RAISE EXCEPTION 'Adventure creature instance snapshots are immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "adventure_creature_instances_snapshot_immutable"
BEFORE INSERT OR UPDATE ON "adventure_creature_instances"
FOR EACH ROW EXECUTE FUNCTION "reject_adventure_creature_snapshot_mutation"();

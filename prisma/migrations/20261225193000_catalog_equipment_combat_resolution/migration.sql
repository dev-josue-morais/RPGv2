BEGIN;

ALTER TABLE "campaigns"
  ADD COLUMN "combatRules" JSONB NOT NULL DEFAULT
  '{"version":1,"mode":"STATIC","protectedRegions":{"status":"PENDING"},"protectionCombination":{"status":"PENDING"},"movement":{"status":"PENDING"}}'::JSONB;
ALTER TABLE "campaigns"
  ADD CONSTRAINT "campaigns_combatRules_valid"
    CHECK (
      jsonb_typeof("combatRules") = 'object'
      AND "combatRules"->>'version' = '1'
      AND "combatRules"->>'mode' IN ('STATIC', 'BODY_REGION')
      AND COALESCE("combatRules"->'protectedRegions'->>'status' IN
        ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("combatRules"->'protectionCombination'->>'status' IN
        ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("combatRules"->'movement'->>'status' IN
        ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
    );

ALTER TABLE "global_catalog_entries"
  ADD COLUMN "mechanics" JSONB;
ALTER TABLE "campaign_catalog_copies"
  ADD COLUMN "mechanics" JSONB;
ALTER TABLE "campaign_items"
  ADD COLUMN "mechanics" JSONB;

UPDATE "global_catalog_entries"
SET "mechanics" = '{"version":1,"kind":{"status":"PENDING"},"category":{"status":"PENDING"},"subcategory":{"status":"PENDING"},"stackLimit":{"status":"PENDING"},"consumable":{"status":"PENDING"},"equipment":{"status":"PENDING"},"requirements":{"status":"PENDING"},"weapon":{"status":"PENDING"},"protection":{"status":"PENDING"},"ammunition":{"status":"PENDING"},"durability":{"status":"PENDING"},"effects":{"status":"PENDING"},"storage":{"status":"PENDING"}}'::JSONB;
UPDATE "campaign_catalog_copies"
SET "mechanics" = COALESCE(
  (SELECT "mechanics" FROM "global_catalog_entries" WHERE "id" = "campaign_catalog_copies"."globalEntryId"),
  '{"version":1,"kind":{"status":"PENDING"},"category":{"status":"PENDING"},"subcategory":{"status":"PENDING"},"stackLimit":{"status":"PENDING"},"consumable":{"status":"PENDING"},"equipment":{"status":"PENDING"},"requirements":{"status":"PENDING"},"weapon":{"status":"PENDING"},"protection":{"status":"PENDING"},"ammunition":{"status":"PENDING"},"durability":{"status":"PENDING"},"effects":{"status":"PENDING"},"storage":{"status":"PENDING"}}'::JSONB
);
UPDATE "campaign_items"
SET "mechanics" = COALESCE(
  (SELECT "mechanics" FROM "global_catalog_entries" WHERE "id" = "campaign_items"."globalEntryId"),
  '{"version":1,"kind":{"status":"PENDING"},"category":{"status":"PENDING"},"subcategory":{"status":"PENDING"},"stackLimit":{"status":"PENDING"},"consumable":{"status":"PENDING"},"equipment":{"status":"PENDING"},"requirements":{"status":"PENDING"},"weapon":{"status":"PENDING"},"protection":{"status":"PENDING"},"ammunition":{"status":"PENDING"},"durability":{"status":"PENDING"},"effects":{"status":"PENDING"},"storage":{"status":"PENDING"}}'::JSONB
);
ALTER TABLE "global_catalog_entries"
  ALTER COLUMN "mechanics" SET NOT NULL;
ALTER TABLE "campaign_catalog_copies"
  ALTER COLUMN "mechanics" SET NOT NULL;
ALTER TABLE "campaign_items"
  ALTER COLUMN "mechanics" SET NOT NULL;
ALTER TABLE "global_catalog_entries"
  ADD CONSTRAINT "global_catalog_entries_mechanics_valid"
    CHECK (
      jsonb_typeof("mechanics") = 'object'
      AND "mechanics"->>'version' = '1'
      AND COALESCE("mechanics"->'kind'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'category'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'subcategory'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'stackLimit'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'consumable'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'equipment'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'requirements'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'weapon'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'protection'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'ammunition'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'durability'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'effects'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'storage'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
    );
ALTER TABLE "campaign_catalog_copies"
  ADD CONSTRAINT "campaign_catalog_copies_mechanics_valid"
    CHECK (
      jsonb_typeof("mechanics") = 'object'
      AND "mechanics"->>'version' = '1'
      AND COALESCE("mechanics"->'kind'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'category'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'subcategory'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'stackLimit'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'consumable'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'equipment'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'requirements'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'weapon'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'protection'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'ammunition'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'durability'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'effects'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'storage'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
    );
ALTER TABLE "campaign_items"
  ADD CONSTRAINT "campaign_items_mechanics_valid"
    CHECK (
      jsonb_typeof("mechanics") = 'object'
      AND "mechanics"->>'version' = '1'
      AND COALESCE("mechanics"->'kind'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'category'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'subcategory'->>'status' IN ('PENDING', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'stackLimit'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'consumable'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'equipment'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'requirements'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'weapon'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'protection'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'ammunition'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'durability'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'effects'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
      AND COALESCE("mechanics"->'storage'->>'status' IN ('PENDING', 'NOT_APPLICABLE', 'CONFIGURED'), FALSE)
    );

ALTER TABLE "adventure_combats"
  ADD CONSTRAINT "adventure_combats_id_campaignId_key" UNIQUE ("id", "campaignId");
ALTER TABLE "adventure_inventory_items"
  ADD CONSTRAINT "adventure_inventory_items_id_combatantId_catalogItemId_key"
    UNIQUE ("id", "combatantId", "catalogItemId");

CREATE TABLE "combat_equipment" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "inventoryItemId" TEXT NOT NULL,
  "campaignItemId" TEXT NOT NULL,
  "propertiesSnapshot" JSONB NOT NULL,
  "equippedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "combat_equipment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "combat_equipment_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_equipment_combatantId_campaignId_fkey"
    FOREIGN KEY ("combatantId", "campaignId") REFERENCES "combatants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_equipment_inventoryItemId_combatantId_campaignItemId_fkey"
    FOREIGN KEY ("inventoryItemId", "combatantId", "campaignItemId")
    REFERENCES "adventure_inventory_items"("id", "combatantId", "catalogItemId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_equipment_campaignItemId_campaignId_fkey"
    FOREIGN KEY ("campaignItemId", "campaignId") REFERENCES "campaign_items"("id", "campaignId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "combat_equipment_snapshot_object"
    CHECK (jsonb_typeof("propertiesSnapshot") = 'object' AND "propertiesSnapshot"->>'version' = '1')
);
CREATE UNIQUE INDEX "combat_equipment_inventoryItemId_key"
  ON "combat_equipment"("inventoryItemId");
CREATE UNIQUE INDEX "combat_equipment_id_campaignId_combatantId_key"
  ON "combat_equipment"("id", "campaignId", "combatantId");
CREATE UNIQUE INDEX "combat_equipment_inventoryItemId_combatantId_campaignItemId_key"
  ON "combat_equipment"("inventoryItemId", "combatantId", "campaignItemId");
CREATE INDEX "combat_equipment_campaignId_combatantId_idx"
  ON "combat_equipment"("campaignId", "combatantId");

CREATE TABLE "equipment_slot_claims" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "slot" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "equipment_slot_claims_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "equipment_slot_claims_equipmentId_campaignId_combatantId_fkey"
    FOREIGN KEY ("equipmentId", "campaignId", "combatantId")
    REFERENCES "combat_equipment"("id", "campaignId", "combatantId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "equipment_slot_claims_slot_valid"
    CHECK ("slot" IN ('HEAD', 'TORSO', 'SHOULDERS', 'HANDS', 'ARMS', 'LEGS', 'FEET',
      'MAIN_HAND', 'OFF_HAND', 'BACK', 'WAIST', 'NECK', 'RING', 'ACCESSORY')),
  CONSTRAINT "equipment_slot_claims_position_positive" CHECK ("position" > 0)
);
CREATE UNIQUE INDEX "equipment_slot_claims_combatantId_slot_position_key"
  ON "equipment_slot_claims"("combatantId", "slot", "position");
CREATE INDEX "equipment_slot_claims_campaignId_combatantId_idx"
  ON "equipment_slot_claims"("campaignId", "combatantId");

CREATE TABLE "adventure_combat_distances" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatId" TEXT NOT NULL,
  "firstCombatantId" TEXT NOT NULL,
  "secondCombatantId" TEXT NOT NULL,
  "distanceBand" TEXT NOT NULL,
  "updatedByUserId" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "adventure_combat_distances_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "adventure_combat_distances_combatId_campaignId_fkey"
    FOREIGN KEY ("combatId", "campaignId") REFERENCES "adventure_combats"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "adventure_combat_distances_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "adventure_combat_distances_firstCombatantId_campaignId_fkey"
    FOREIGN KEY ("firstCombatantId", "campaignId") REFERENCES "combatants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "adventure_combat_distances_secondCombatantId_campaignId_fkey"
    FOREIGN KEY ("secondCombatantId", "campaignId") REFERENCES "combatants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "adventure_combat_distances_pair_ordered"
    CHECK ("firstCombatantId" < "secondCombatantId"),
  CONSTRAINT "adventure_combat_distances_band_valid"
    CHECK ("distanceBand" IN ('ENGAGED', 'NEAR', 'FAR')),
  CONSTRAINT "adventure_combat_distances_version_positive" CHECK ("version" > 0)
);
CREATE UNIQUE INDEX "adventure_combat_distances_combatId_firstCombatantId_secondCombatantId_key"
  ON "adventure_combat_distances"("combatId", "firstCombatantId", "secondCombatantId");
CREATE INDEX "adventure_combat_distances_campaignId_combatId_idx"
  ON "adventure_combat_distances"("campaignId", "combatId");

CREATE TABLE "combat_resolutions" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "originKey" TEXT NOT NULL,
  "originType" TEXT NOT NULL,
  "attackerId" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "weaponEquipmentId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING_REGION',
  "attackSnapshot" JSONB NOT NULL,
  "resultSnapshot" JSONB,
  "selectedRegion" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "combat_resolutions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "combat_resolutions_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_resolutions_combatId_campaignId_fkey"
    FOREIGN KEY ("combatId", "campaignId") REFERENCES "adventure_combats"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_resolutions_attackerId_campaignId_fkey"
    FOREIGN KEY ("attackerId", "campaignId") REFERENCES "combatants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_resolutions_targetId_campaignId_fkey"
    FOREIGN KEY ("targetId", "campaignId") REFERENCES "combatants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_resolutions_weaponEquipmentId_campaignId_attackerId_fkey"
    FOREIGN KEY ("weaponEquipmentId", "campaignId", "attackerId")
    REFERENCES "combat_equipment"("id", "campaignId", "combatantId")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "combat_resolutions_requestId_valid"
    CHECK (length("requestId") BETWEEN 8 AND 128 AND "requestId" = btrim("requestId")),
  CONSTRAINT "combat_resolutions_originKey_valid"
    CHECK (length("originKey") BETWEEN 8 AND 200 AND "originKey" = btrim("originKey")),
  CONSTRAINT "combat_resolutions_distinct_combatants" CHECK ("attackerId" <> "targetId"),
  CONSTRAINT "combat_resolutions_originType_valid"
    CHECK ("originType" IN ('ATTACK', 'GM_MANUAL')),
  CONSTRAINT "combat_resolutions_status_valid"
    CHECK ("status" IN ('PENDING_REGION', 'PENDING_COVERAGE', 'PENDING_COMBINATION',
      'READY_TO_APPLY', 'COMPLETED', 'CANCELLED', 'MISSED')),
  CONSTRAINT "combat_resolutions_version_positive" CHECK ("version" > 0),
  CONSTRAINT "combat_resolutions_snapshots_object"
    CHECK (
      jsonb_typeof("attackSnapshot") = 'object'
      AND ("resultSnapshot" IS NULL OR jsonb_typeof("resultSnapshot") = 'object')
    )
);
CREATE UNIQUE INDEX "combat_resolutions_campaignId_requestId_key"
  ON "combat_resolutions"("campaignId", "requestId");
CREATE UNIQUE INDEX "combat_resolutions_campaignId_originKey_key"
  ON "combat_resolutions"("campaignId", "originKey");
CREATE UNIQUE INDEX "combat_resolutions_id_campaignId_key"
  ON "combat_resolutions"("id", "campaignId");
CREATE INDEX "combat_resolutions_combatId_status_createdAt_idx"
  ON "combat_resolutions"("combatId", "status", "createdAt");
CREATE INDEX "combat_resolutions_campaignId_status_updatedAt_idx"
  ON "combat_resolutions"("campaignId", "status", "updatedAt");
CREATE UNIQUE INDEX "combat_resolutions_one_open_per_combat_key"
  ON "combat_resolutions"("combatId")
  WHERE "status" IN ('PENDING_REGION', 'PENDING_COVERAGE', 'PENDING_COMBINATION', 'READY_TO_APPLY');

CREATE TABLE "combat_region_suggestion_attempts" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "resolutionId" TEXT NOT NULL,
  "attemptNumber" INTEGER NOT NULL,
  "source" TEXT NOT NULL,
  "result" TEXT NOT NULL,
  "suggestedRegion" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "combat_region_suggestion_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "combat_region_suggestion_attempts_resolutionId_campaignId_fkey"
    FOREIGN KEY ("resolutionId", "campaignId") REFERENCES "combat_resolutions"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_region_suggestion_attempts_number_positive" CHECK ("attemptNumber" > 0),
  CONSTRAINT "combat_region_suggestion_attempts_source_valid"
    CHECK ("source" IN ('AI', 'MASTER')),
  CONSTRAINT "combat_region_suggestion_attempts_result_valid"
    CHECK ("result" IN ('VALID_REGION', 'INVALID_REGION', 'ERROR', 'MANUAL_SELECTED', 'CANCELLED')),
  CONSTRAINT "combat_region_suggestion_attempts_region_valid"
    CHECK ("suggestedRegion" IS NULL OR "suggestedRegion" IN
      ('HEAD', 'TORSO', 'LEFT_ARM', 'RIGHT_ARM', 'LEFT_LEG', 'RIGHT_LEG'))
);
CREATE UNIQUE INDEX "combat_region_suggestion_attempts_resolutionId_attemptNumber_key"
  ON "combat_region_suggestion_attempts"("resolutionId", "attemptNumber");
CREATE INDEX "combat_region_suggestion_attempts_campaignId_createdAt_idx"
  ON "combat_region_suggestion_attempts"("campaignId", "createdAt");

CREATE TABLE "combat_turn_action_usages" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "round" INTEGER NOT NULL,
  "actionType" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "actionCost" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "combat_turn_action_usages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "combat_turn_action_usages_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_turn_action_usages_combatId_campaignId_fkey"
    FOREIGN KEY ("combatId", "campaignId") REFERENCES "adventure_combats"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_turn_action_usages_combatantId_campaignId_fkey"
    FOREIGN KEY ("combatantId", "campaignId") REFERENCES "combatants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_turn_action_usages_round_positive" CHECK ("round" > 0),
  CONSTRAINT "combat_turn_action_usages_requestId_valid"
    CHECK (length("requestId") BETWEEN 8 AND 128 AND "requestId" = btrim("requestId")),
  CONSTRAINT "combat_turn_action_usages_actionCost_positive" CHECK ("actionCost" > 0)
);
CREATE UNIQUE INDEX "combat_turn_action_usages_campaignId_requestId_key"
  ON "combat_turn_action_usages"("campaignId", "requestId");
CREATE INDEX "combat_turn_action_usages_combatId_round_combatantId_idx"
  ON "combat_turn_action_usages"("combatId", "round", "combatantId");

CREATE TABLE "campaign_realtime_cursors" (
  "campaignId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "campaign_realtime_cursors_pkey" PRIMARY KEY ("campaignId"),
  CONSTRAINT "campaign_realtime_cursors_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_realtime_cursors_sequence_nonnegative" CHECK ("sequence" >= 0)
);

CREATE TABLE "combat_realtime_outbox" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "aggregateId" TEXT NOT NULL,
  "aggregateVersion" INTEGER NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "combat_realtime_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "combat_realtime_outbox_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "combat_realtime_outbox_sequence_positive" CHECK ("sequence" > 0),
  CONSTRAINT "combat_realtime_outbox_aggregateVersion_positive" CHECK ("aggregateVersion" > 0),
  CONSTRAINT "combat_realtime_outbox_status_valid"
    CHECK ("status" IN ('PENDING', 'SENDING', 'DELIVERED', 'DEAD')),
  CONSTRAINT "combat_realtime_outbox_attemptCount_nonnegative" CHECK ("attemptCount" >= 0)
);
CREATE UNIQUE INDEX "combat_realtime_outbox_eventId_key"
  ON "combat_realtime_outbox"("eventId");
CREATE UNIQUE INDEX "combat_realtime_outbox_campaignId_sequence_key"
  ON "combat_realtime_outbox"("campaignId", "sequence");
CREATE UNIQUE INDEX "combat_realtime_outbox_campaignId_aggregateId_aggregateVersion_eventType_key"
  ON "combat_realtime_outbox"("campaignId", "aggregateId", "aggregateVersion", "eventType");
CREATE INDEX "combat_realtime_outbox_status_availableAt_idx"
  ON "combat_realtime_outbox"("status", "availableAt");
CREATE INDEX "combat_realtime_outbox_campaignId_sequence_idx"
  ON "combat_realtime_outbox"("campaignId", "sequence");

COMMIT;

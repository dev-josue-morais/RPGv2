DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'combatant_attributes'
      AND c.conname = 'combatant_attributes_combatantId_fkey'
      AND c.confdeltype = 'c'
  ) THEN
    RAISE EXCEPTION 'combatant_attributes_combatantId_fkey must use ON DELETE CASCADE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'combatant_skills'
      AND c.conname = 'combatant_skills_combatantId_fkey'
      AND c.confdeltype = 'c'
  ) THEN
    RAISE EXCEPTION 'combatant_skills_combatantId_fkey must use ON DELETE CASCADE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'adventure_inventory_items'
      AND c.conname = 'adventure_inventory_items_combatantId_fkey'
      AND c.confdeltype = 'c'
  ) THEN
    RAISE EXCEPTION 'adventure_inventory_items_combatantId_fkey must use ON DELETE CASCADE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'character_wallets'
      AND c.conname = 'character_wallets_combatantId_fkey'
      AND c.confdeltype = 'c'
  ) THEN
    RAISE EXCEPTION 'character_wallets_combatantId_fkey must use ON DELETE CASCADE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'campaign_character_assignments'
      AND c.conname = 'campaign_character_assignments_combatantId_campaignId_fkey'
      AND c.confdeltype = 'c'
  ) THEN
    RAISE EXCEPTION 'campaign_character_assignments_combatantId_campaignId_fkey must use ON DELETE CASCADE';
  END IF;
END $$;

-- This reset intentionally removes roster assignments even in campaigns whose
-- roster lock normally makes those assignments immutable.
ALTER TABLE "campaign_character_assignments"
  DISABLE TRIGGER "campaign_character_assignments_guard";

DELETE FROM "campaign_character_assignments"
WHERE "combatantId" IN (
  SELECT "id" FROM "combatants" WHERE "kind" = 'PLAYER'
);

DELETE FROM "combatants" WHERE "kind" = 'PLAYER';

ALTER TABLE "campaign_character_assignments"
  ENABLE TRIGGER "campaign_character_assignments_guard";

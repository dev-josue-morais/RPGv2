ALTER TABLE "combatants"
  DROP CONSTRAINT IF EXISTS "combatants_campaignId_fkey";

ALTER TABLE "combatants"
  ADD CONSTRAINT "combatants_campaignId_fkey"
  FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION public."mark_campaign_delete_for_character_cascade"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM set_config('rpg.campaign_delete', 'true', true);
  RETURN OLD;
END
$function$;

DROP TRIGGER IF EXISTS "campaigns_mark_delete_for_character_cascade"
  ON "campaigns";
CREATE TRIGGER "campaigns_mark_delete_for_character_cascade"
BEFORE DELETE ON "campaigns"
FOR EACH ROW
EXECUTE FUNCTION public."mark_campaign_delete_for_character_cascade"();

CREATE OR REPLACE FUNCTION public."guard_active_character_delete"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD."campaignId" IS NOT NULL
     AND coalesce(current_setting('rpg.campaign_delete', true), '') <> 'true' THEN
    RAISE EXCEPTION 'Character is assigned to an active campaign and cannot be deleted.'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END
$function$;

DROP TRIGGER IF EXISTS "combatants_guard_active_character_delete"
  ON "combatants";
CREATE TRIGGER "combatants_guard_active_character_delete"
BEFORE DELETE ON "combatants"
FOR EACH ROW
EXECUTE FUNCTION public."guard_active_character_delete"();

CREATE OR REPLACE FUNCTION public."guard_campaign_character_assignment"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  campaign_to_check TEXT;
  locked_at TIMESTAMP(3);
  combatant_kind "CombatantKind";
  combatant_campaign_id TEXT;
  participant_status "CampaignParticipantStatus";
BEGIN
  IF TG_OP = 'DELETE'
     AND coalesce(current_setting('rpg.campaign_delete', true), '') = 'true' THEN
    RETURN OLD;
  END IF;

  campaign_to_check := CASE WHEN TG_OP = 'DELETE' THEN OLD."campaignId" ELSE NEW."campaignId" END;
  SELECT "characterAssignmentsLockedAt"
    INTO locked_at
    FROM "campaigns"
    WHERE "id" = campaign_to_check
    FOR UPDATE;

  IF locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Character assignments for campaign % are finalized.', campaign_to_check
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD."campaignId" IS DISTINCT FROM NEW."campaignId" THEN
    SELECT "characterAssignmentsLockedAt"
      INTO locked_at
      FROM "campaigns"
      WHERE "id" = OLD."campaignId"
      FOR UPDATE;
    IF locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Character assignments for campaign % are finalized.', OLD."campaignId"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    SELECT "kind", "campaignId"
      INTO combatant_kind, combatant_campaign_id
      FROM "combatants"
      WHERE "id" = NEW."combatantId";
    IF combatant_kind IS DISTINCT FROM 'PLAYER'::"CombatantKind"
       OR combatant_campaign_id IS DISTINCT FROM NEW."campaignId" THEN
      RAISE EXCEPTION 'Only player characters belonging to this campaign can be assigned.'
        USING ERRCODE = '23514';
    END IF;

    SELECT "status"
      INTO participant_status
      FROM "campaign_participants"
      WHERE "id" = NEW."participantId"
        AND "campaignId" = NEW."campaignId";
    IF participant_status IS DISTINCT FROM 'ACTIVE'::"CampaignParticipantStatus" THEN
      RAISE EXCEPTION 'Character controllers must be active campaign participants.'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  RETURN OLD;
END
$function$;

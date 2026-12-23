BEGIN;

ALTER TABLE "campaigns"
  ADD COLUMN "characterAssignmentsLockedAt" TIMESTAMP(3);
ALTER TABLE "adventure_messages"
  ADD COLUMN "actorCombatantId" TEXT;
ALTER TABLE "adventure_messages"
  ADD CONSTRAINT "adventure_messages_actorCombatantId_fkey"
  FOREIGN KEY ("actorCombatantId") REFERENCES "combatants"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "adventure_messages_actorCombatantId_idx"
  ON "adventure_messages"("actorCombatantId");

CREATE UNIQUE INDEX "combatants_id_campaignId_key"
  ON "combatants"("id", "campaignId");
CREATE UNIQUE INDEX "campaign_participants_id_campaignId_key"
  ON "campaign_participants"("id", "campaignId");

CREATE TABLE "campaign_character_assignments" (
  "id" TEXT NOT NULL,
  "campaignId" TEXT NOT NULL,
  "combatantId" TEXT NOT NULL,
  "participantId" TEXT NOT NULL,
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "campaign_character_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_character_assignments_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_character_assignments_combatantId_campaignId_fkey"
    FOREIGN KEY ("combatantId", "campaignId") REFERENCES "combatants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_character_assignments_participantId_campaignId_fkey"
    FOREIGN KEY ("participantId", "campaignId") REFERENCES "campaign_participants"("id", "campaignId")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "campaign_character_assignments_combatantId_key"
  ON "campaign_character_assignments"("combatantId");
CREATE INDEX "campaign_character_assignments_campaignId_participantId_idx"
  ON "campaign_character_assignments"("campaignId", "participantId");

CREATE FUNCTION public."guard_campaign_character_assignment"()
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

CREATE TRIGGER "campaign_character_assignments_guard"
BEFORE INSERT OR UPDATE OR DELETE ON "campaign_character_assignments"
FOR EACH ROW
EXECUTE FUNCTION public."guard_campaign_character_assignment"();

CREATE FUNCTION public."guard_campaign_character_roster_lock"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  player_character_count INTEGER;
  assignment_count INTEGER;
  inactive_controller_count INTEGER;
BEGIN
  IF OLD."characterAssignmentsLockedAt" IS NOT NULL
    AND NEW."characterAssignmentsLockedAt" IS DISTINCT FROM OLD."characterAssignmentsLockedAt" THEN
    RAISE EXCEPTION 'Character assignments for campaign % cannot be unlocked or changed.', OLD."id"
      USING ERRCODE = '23514';
  END IF;

  IF OLD."characterAssignmentsLockedAt" IS NULL
    AND NEW."characterAssignmentsLockedAt" IS NOT NULL THEN
    SELECT COUNT(*)
      INTO player_character_count
      FROM "combatants"
      WHERE "campaignId" = NEW."id"
        AND "kind" = 'PLAYER';
    SELECT COUNT(*)
      INTO assignment_count
      FROM "campaign_character_assignments"
      WHERE "campaignId" = NEW."id";
    SELECT COUNT(*)
      INTO inactive_controller_count
      FROM "campaign_character_assignments" AS assignment
      JOIN "campaign_participants" AS participant
        ON participant."id" = assignment."participantId"
       AND participant."campaignId" = assignment."campaignId"
      WHERE assignment."campaignId" = NEW."id"
        AND participant."status" <> 'ACTIVE';

    IF player_character_count = 0
      OR assignment_count <> player_character_count
      OR inactive_controller_count <> 0 THEN
      RAISE EXCEPTION 'Every player character must be assigned to an active participant before finalizing campaign %.', NEW."id"
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER "campaign_character_roster_lock_guard"
BEFORE UPDATE OF "characterAssignmentsLockedAt" ON "campaigns"
FOR EACH ROW
EXECUTE FUNCTION public."guard_campaign_character_roster_lock"();

CREATE FUNCTION public."guard_campaign_player_character_addition"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  locked_at TIMESTAMP(3);
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."kind" = 'PLAYER' AND OLD."campaignId" IS NOT NULL THEN
    SELECT "characterAssignmentsLockedAt"
      INTO locked_at
      FROM "campaigns"
      WHERE "id" = OLD."campaignId"
      FOR UPDATE;
    IF locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Finalized player characters cannot be moved or changed.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW."kind" = 'PLAYER' AND NEW."campaignId" IS NOT NULL THEN
    SELECT "characterAssignmentsLockedAt"
      INTO locked_at
      FROM "campaigns"
      WHERE "id" = NEW."campaignId"
      FOR UPDATE;
    IF locked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Player characters cannot be added after campaign assignments are finalized.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END
$function$;

CREATE TRIGGER "campaign_player_character_addition_guard"
BEFORE INSERT OR UPDATE OF "campaignId", "kind" ON "combatants"
FOR EACH ROW
EXECUTE FUNCTION public."guard_campaign_player_character_addition"();

COMMIT;

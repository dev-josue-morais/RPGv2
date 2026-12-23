export type RealtimeEventType =
  | 'ADVENTURE_SNAPSHOT'
  | 'ADVENTURE_ACTION'
  | 'ADVENTURE_ENDED'
  | 'COMBAT_STARTED'
  | 'COMBAT_TURN_ADVANCED'
  | 'COMBAT_ACTION'
  | 'COMBAT_ENDED'
  | 'CAMPAIGN_PARTICIPANT_JOINED'
  | 'CAMPAIGN_PARTICIPANT_REMOVED'
  | 'CAMPAIGN_ROSTER_UPDATED';

export interface RealtimeEvent {
  id: string;
  campaignId: string;
  adventureId?: string;
  type: RealtimeEventType;
  occurredAt: string;
  sequence: number;
  payload: Record<string, unknown>;
}

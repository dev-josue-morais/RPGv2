import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import type { RealtimeEvent, RealtimeEventType } from '../../shared/game/realtime.js';

interface RealtimeSubscription {
  userId: string;
  send: (event: RealtimeEvent) => void;
  close: () => void;
}

export class CampaignRealtime {
  private readonly sequences = new Map<string, number>();
  private readonly subscriptions = new Map<string, Set<RealtimeSubscription>>();
  private readonly recentEvents = new Map<string, RealtimeEvent[]>();

  publish(
    campaignId: string,
    type: RealtimeEventType,
    payload: Record<string, unknown>,
    adventureId?: string,
  ): RealtimeEvent {
    const sequence = (this.sequences.get(campaignId) ?? 0) + 1;
    this.sequences.set(campaignId, sequence);
    const event: RealtimeEvent = {
      id: randomUUID(),
      campaignId,
      adventureId,
      type,
      occurredAt: new Date().toISOString(),
      sequence,
      payload,
    };
    const recent = this.recentEvents.get(campaignId) ?? [];
    recent.push(event);
    if (recent.length > 200) recent.shift();
    this.recentEvents.set(campaignId, recent);
    for (const subscription of this.subscriptions.get(campaignId) ?? []) {
      subscription.send(event);
    }
    return event;
  }

  subscribe(
    campaignId: string,
    userId: string,
    response: Response,
  ): () => void {
    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    const subscription: RealtimeSubscription = {
      userId,
      send: (event) => writeSse(response, event),
      close: () => response.end(),
    };
    let subscriptions = this.subscriptions.get(campaignId);
    if (!subscriptions) {
      subscriptions = new Set();
      this.subscriptions.set(campaignId, subscriptions);
    }
    subscriptions.add(subscription);
    response.write(`: connected\nretry: 3000\n\n`);

    return () => {
      subscriptions?.delete(subscription);
      if (subscriptions?.size === 0) this.subscriptions.delete(campaignId);
    };
  }

  getSequence(campaignId: string): number {
    return this.sequences.get(campaignId) ?? 0;
  }

  disconnectUser(campaignId: string, userId: string): void {
    const subscriptions = this.subscriptions.get(campaignId);
    if (!subscriptions) return;
    for (const subscription of subscriptions) {
      if (subscription.userId === userId) {
        subscription.close();
        subscriptions.delete(subscription);
      }
    }
    if (subscriptions.size === 0) this.subscriptions.delete(campaignId);
  }
}

function writeSse(response: Response, event: RealtimeEvent): void {
  response.write(`id: ${event.id}\n`);
  response.write(`event: ${event.type}\n`);
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

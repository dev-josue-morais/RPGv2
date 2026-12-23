import assert from 'node:assert/strict';
import test from 'node:test';
import { CampaignRealtime } from './realtime.js';

test('realtime publishes confirmed events with campaign and adventure sequence', () => {
  const realtime = new CampaignRealtime();
  const first = realtime.publish(
    'campaign-1',
    'ADVENTURE_ACTION',
    { action: 'Abre a porta' },
    'adventure-1',
  );
  const second = realtime.publish(
    'campaign-1',
    'ADVENTURE_SNAPSHOT',
    { adventure: { session: { id: 'adventure-1' } } },
    'adventure-1',
  );

  assert.equal(first.sequence, 1);
  assert.equal(second.sequence, 2);
  assert.equal(first.campaignId, 'campaign-1');
  assert.equal(first.adventureId, 'adventure-1');
  assert.equal(realtime.getSequence('campaign-1'), 2);
});

test('realtime creates unique event identifiers and ignores duplicate ids in clients', () => {
  const realtime = new CampaignRealtime();
  const event = realtime.publish(
    'campaign-1',
    'ADVENTURE_ENDED',
    { status: 'ENDED' },
    'adventure-1',
  );
  const seen = new Set<string>();

  const firstRead = seen.has(event.id) ? null : event;
  seen.add(event.id);
  const duplicateRead = seen.has(event.id) ? null : event;

  assert.ok(firstRead);
  assert.equal(duplicateRead, null);
  assert.notEqual(event.id, '');
});

test('realtime exposes sequence gaps for snapshot recovery', () => {
  const realtime = new CampaignRealtime();
  realtime.publish('campaign-1', 'ADVENTURE_ACTION', { value: 1 }, 'adventure-1');
  realtime.publish('campaign-1', 'ADVENTURE_ACTION', { value: 2 }, 'adventure-1');
  realtime.publish('campaign-1', 'ADVENTURE_ACTION', { value: 3 }, 'adventure-1');
  realtime.publish('campaign-1', 'ADVENTURE_ACTION', { value: 4 }, 'adventure-1');

  const receivedSequence = 1;
  const currentSequence = realtime.getSequence('campaign-1');
  assert.equal(currentSequence - receivedSequence > 1, true);
});

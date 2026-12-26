import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts } from '../src/console/page/alerts.js';

const SECOND = 1000;

interface Given {
  /** Ids of the interpellations waiting. */
  pending?: number[];
  /** Ids of the messages to the owner, most recent first; null: a bot that does not know them. */
  owner?: number[] | null;
  /** Raiders with a card: how far their profile and their proposals are. */
  raiders?: Record<string, { profile: string; proposals?: string }>;
  /** False when the console makes no proposals. */
  proposing?: boolean;
}

let synchronizations = 0;

/** An event of the console after a new synchronization with the bot. */
function state({ pending = [], owner = [], raiders = {}, proposing = true }: Given = {}) {
  const byRaider = (value: (r: { profile: string; proposals?: string }) => string | undefined) =>
    Object.fromEntries(Object.entries(raiders).flatMap(([id, r]) => (value(r) ? [[id, { status: value(r)! }]] : [])));
  return {
    connected: true,
    state: {
      now: new Date(++synchronizations * SECOND).toISOString(),
      pending: pending.map((id) => ({ id })),
      ...(owner && { owner: { messages: owner.map((id) => ({ id })) } }),
      raiders: Object.keys(raiders).map((raiderId) => ({ raiderId })),
    },
    raiderProfiles: byRaider((r) => r.profile),
    ...(proposing && { raiderProposals: byRaider((r) => r.proposals) }),
  };
}
const LOST = { connected: false, raiderProfiles: {} };

test('what is there when the page opens gives no sound; what comes next does, once', () => {
  const alerts = createAlerts();
  assert.equal(alerts.receive(state({ pending: [1], owner: [10] }), 0), null);
  assert.equal(alerts.receive(state({ pending: [1], owner: [10] }), 3 * SECOND), null);

  assert.equal(alerts.receive(state({ pending: [1, 2], owner: [10] }), 6 * SECOND), 'interpellation');
  assert.equal(alerts.receive(state({ pending: [1, 2], owner: [10] }), 9 * SECOND), null);
  assert.equal(alerts.receive(state({ pending: [2], owner: [11, 10] }), 12 * SECOND), 'owner');
  assert.equal(alerts.receive(state({ pending: [2], owner: [11, 10] }), 15 * SECOND), null);
});

test('a raider card gives one sound, when its proposals end, whether Claude proposed something or not', () => {
  for (const outcome of ['ready', 'failed']) {
    const alerts = createAlerts();
    alerts.receive(state(), 0);
    const steps = [{ profile: 'reading' }, { profile: 'ready' }, { profile: 'ready', proposals: 'waiting' }];
    for (const dave of steps) assert.equal(alerts.receive(state({ raiders: { dave } }), 1), null);
    assert.equal(alerts.receive(state({ raiders: { dave: { profile: 'ready', proposals: outcome } } }), 2), 'raider');

    // « Autres propositions », or another raid of the same raider: the card is still the same.
    for (const dave of [...steps, { profile: 'ready', proposals: 'ready' }]) {
      assert.equal(alerts.receive(state({ raiders: { dave } }), 3), null);
    }
  }
});

test('a raider card gives its sound when the profile is gone or cannot be read, or is read by a console without proposals', () => {
  for (const [profile, proposing] of [['gone', true], ['failed', true], ['ready', false]] as const) {
    const alerts = createAlerts();
    alerts.receive(state({ proposing }), 0);
    assert.equal(alerts.receive(state({ proposing, raiders: { dave: { profile: 'reading' } } }), 1), null);
    assert.equal(alerts.receive(state({ proposing, raiders: { dave: { profile } } }), 2), 'raider', profile);
    assert.equal(alerts.receive(state({ proposing, raiders: { dave: { profile } } }), 3), null);
  }
});

test('a card there at the opening gives no sound, even if its proposals end later; a new card after it was dealt with does', () => {
  const alerts = createAlerts();
  const dave = { profile: 'ready', proposals: 'ready' };
  alerts.receive(state({ raiders: { dave: { profile: 'reading' } } }), 0);
  assert.equal(alerts.receive(state({ raiders: { dave } }), 1), null);
  alerts.receive(state(), 2);
  assert.equal(alerts.receive(state({ raiders: { dave } }), 3), 'raider');
});

test('of several events that come together, only the most urgent gives a sound, and the others never do', () => {
  const alerts = createAlerts();
  const dave = { profile: 'gone' };
  alerts.receive(state(), 0);
  assert.equal(alerts.receive(state({ pending: [1], owner: [10], raiders: { dave } }), 1), 'interpellation');
  assert.equal(alerts.receive(state({ pending: [1], owner: [10], raiders: { dave } }), 2), null);
  assert.equal(alerts.receive(state({ owner: [11, 10], raiders: { dave, erin: dave } }), 3), 'owner');
  assert.equal(alerts.receive(state({ owner: [11, 10], raiders: { dave, erin: dave } }), 4), null);
});

test('a type switched off leaves its place to the next one, and does not come back once switched on', () => {
  const off = new Set(['interpellation']);
  const alerts = createAlerts((type: string) => !off.has(type));
  alerts.receive(state(), 0);
  assert.equal(alerts.receive(state({ pending: [1], owner: [10] }), 1), 'owner');
  assert.equal(alerts.receive(state({ pending: [1, 2], owner: [10] }), 2), null);
  off.clear();
  assert.equal(alerts.receive(state({ pending: [1, 2], owner: [10] }), 3), null);
  assert.equal(alerts.receive(state({ pending: [1, 2, 3], owner: [10] }), 4), 'interpellation');
});

test('15 seconds without a state give one sound, wherever the failure comes from', () => {
  const alerts = createAlerts();
  alerts.receive(state(), 0);
  assert.equal(alerts.receive(LOST, 3 * SECOND), null);
  assert.equal(alerts.elapse(14 * SECOND), null);
  assert.equal(alerts.elapse(15 * SECOND), 'outage');
  assert.equal(alerts.elapse(16 * SECOND), null);
  assert.equal(alerts.receive(LOST, 40 * SECOND), null);

  assert.equal(alerts.receive(state(), 60 * SECOND), null, 'no sound when it is back');
  assert.equal(alerts.elapse(74 * SECOND), null);
  assert.equal(alerts.receive(LOST, 75 * SECOND), 'outage', 'another outage');
});

test('an old state sent again, because proposals have come, does not put off the outage', () => {
  const alerts = createAlerts();
  const last = state();
  alerts.receive(last, 0);
  assert.equal(alerts.receive(last, 10 * SECOND), null);
  assert.equal(alerts.elapse(15 * SECOND), 'outage');
  assert.equal(alerts.receive(last, 16 * SECOND), null);
  assert.equal(alerts.elapse(40 * SECOND), null, 'still the same outage');
});

test('a short failure gives no sound', () => {
  const alerts = createAlerts();
  alerts.receive(state(), 0);
  alerts.receive(LOST, 3 * SECOND);
  assert.equal(alerts.receive(state(), 12 * SECOND), null);
  assert.equal(alerts.elapse(16 * SECOND), null);
});

test('a page that was never connected stays silent; its first state is the reference', () => {
  const alerts = createAlerts();
  assert.equal(alerts.receive(LOST, 0), null);
  assert.equal(alerts.elapse(60 * SECOND), null);
  assert.equal(alerts.receive(state({ pending: [1], owner: [10] }), 61 * SECOND), null);
});

test('what came during an outage is new when the bot is back, even a restarted one', () => {
  const alerts = createAlerts();
  alerts.receive(state({ pending: [1], owner: [10] }), 0);
  alerts.receive(LOST, 3 * SECOND);
  assert.equal(alerts.receive(state({ pending: [1], owner: [11, 10] }), 6 * SECOND), 'owner');
  alerts.receive(LOST, 9 * SECOND);
  assert.equal(alerts.receive(state({ owner: [] }), 12 * SECOND), null);
  assert.equal(alerts.receive(state({ owner: [12] }), 15 * SECOND), 'owner');
});

test('a bot that does not know the messages to the owner still gives the other sounds', () => {
  const alerts = createAlerts();
  alerts.receive(state({ owner: null }), 0);
  assert.equal(alerts.receive(state({ owner: null, pending: [1] }), 1), 'interpellation');
});

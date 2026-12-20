import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore } from './support/harness.ts';

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

test('a sub is recorded with its viewer, date and tier, even outside a stream', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.core.handle({ type: 'sub', viewer: alice, tier: '1000' });

  assert.deepEqual(
    await bot.sql('SELECT type, received_at, viewer_id, viewer_login, quantity, tier FROM supports'),
    [{ type: 'sub', received_at: '2026-01-05T20:00:00.000Z', viewer_id: '1001', viewer_login: 'alice', quantity: 1, tier: '1000' }],
  );
});

test('a resub is recorded with its tier and cumulative months', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.core.handle({ type: 'resub', viewer: alice, tier: 'Prime', cumulativeMonths: 14 });

  assert.deepEqual(
    await bot.sql('SELECT type, viewer_id, quantity, cumulative_months, tier FROM supports'),
    [{ type: 'resub', viewer_id: '1001', quantity: 1, cumulative_months: 14, tier: 'Prime' }],
  );
});

const bob = { id: '1002', login: 'bob', displayName: 'Bob' };

test('a single gift is recorded under its gifter with one sub', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.core.handle({ type: 'gift', gifter: bob, count: 1, tier: '1000', partOfBatch: false });

  assert.deepEqual(await bot.sql('SELECT type, viewer_id, viewer_login, anonymous, quantity, tier FROM supports'), [
    { type: 'gift', viewer_id: '1002', viewer_login: 'bob', anonymous: 0, quantity: 1, tier: '1000' },
  ]);
});

test('a batch of gifts counts once, not once more per recipient', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.core.handle({ type: 'gift', gifter: bob, count: 3, tier: '1000', partOfBatch: false });
  for (let i = 0; i < 3; i++) {
    await bot.core.handle({ type: 'gift', gifter: bob, count: 1, tier: '1000', partOfBatch: true });
  }

  assert.deepEqual(await bot.sql('SELECT type, viewer_id, quantity FROM supports'), [
    { type: 'gift', viewer_id: '1002', quantity: 3 },
  ]);
});

test('an anonymous gift is recorded as anonymous, without viewer', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.core.handle({ type: 'gift', gifter: null, count: 5, tier: '1000', partOfBatch: false });

  assert.deepEqual(await bot.sql('SELECT type, viewer_id, viewer_login, anonymous, quantity FROM supports'), [
    { type: 'gift', viewer_id: null, viewer_login: null, anonymous: 1, quantity: 5 },
  ]);
});

test('every gift notice keeps its raw tags, counted or not, to check the batch rule by hand', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  const batch = { 'msg-id': 'submysterygift', 'msg-param-community-gift-id': '42', 'msg-param-mass-gift-count': '1' };
  const part = { 'msg-id': 'subgift', 'msg-param-community-gift-id': '42', 'msg-param-recipient-user-name': 'carol' };

  await bot.core.handle({ type: 'gift', gifter: bob, count: 1, tier: '1000', partOfBatch: false, rawTags: batch });
  await bot.core.handle({ type: 'gift', gifter: bob, count: 1, tier: '1000', partOfBatch: true, rawTags: part });

  const rows = await bot.sql('SELECT received_at, counted, raw_tags FROM gift_notices ORDER BY id');
  assert.deepEqual(
    rows.map((r) => ({ ...r, raw_tags: JSON.parse(r.raw_tags as string) })),
    [
      { received_at: '2026-01-05T20:00:00.000Z', counted: 1, raw_tags: batch },
      { received_at: '2026-01-05T20:00:00.000Z', counted: 0, raw_tags: part },
    ],
  );
});

test('bits are recorded with their amount', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.core.handle({ type: 'bits', viewer: alice, amount: 250 });

  assert.deepEqual(await bot.sql('SELECT type, viewer_id, viewer_login, amount FROM supports'), [
    { type: 'bits', viewer_id: '1001', viewer_login: 'alice', amount: 250 },
  ]);
});

const streamelements = { id: '100135110', login: 'streamelements', displayName: 'StreamElements' };

test("a tip announced by streamelements is recorded with its donor and amount; streamelements stays ignored", async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.observe(true);

  await bot.message(streamelements, 'dave_99 just tipped $15.50 PogChamp');

  assert.deepEqual(await bot.sql('SELECT type, viewer_id, viewer_login, amount FROM supports'), [
    { type: 'tip', viewer_id: null, viewer_login: 'dave_99', amount: 15.5 },
  ]);
  assert.deepEqual(await bot.sql('SELECT * FROM presences'), []);
});

test('a tip from a donor already seen in chat is tied to their Twitch id', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.message(alice, 'hi');

  await bot.message(streamelements, 'Alice just tipped $5 PogChamp');

  assert.deepEqual(await bot.sql('SELECT viewer_id, viewer_login, amount FROM supports'), [
    { viewer_id: '1001', viewer_login: 'alice', amount: 5 },
  ]);
});

test('only streamelements can announce a tip, and its other messages are not tips', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.message(alice, 'bob just tipped $100.00 PogChamp');
  await bot.message(streamelements, 'Follow the channel!');

  assert.deepEqual(await bot.sql('SELECT * FROM supports'), []);
});

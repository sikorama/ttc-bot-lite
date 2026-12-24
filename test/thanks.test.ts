import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore } from './support/harness.ts';

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };
const bob = { id: '1002', login: 'bob', displayName: 'Bob' };

interface ThanksData {
  periodStart: string | null;
  periodEnd: string;
  supports: Record<string, unknown>[];
  mods: Record<string, unknown>[];
}

test('without any thanks published, the thanks data covers every support since the start of the data, by viewer and type', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.core.handle({ type: 'sub', viewer: alice, tier: '1000' });
  await bot.core.handle({ type: 'bits', viewer: alice, amount: 100 });
  await bot.core.handle({ type: 'bits', viewer: alice, amount: 50 });
  await bot.core.handle({ type: 'gift', gifter: bob, count: 3, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'gift', gifter: bob, count: 1, tier: '1000', partOfBatch: true });
  await bot.core.handle({ type: 'gift', gifter: null, count: 5, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'gift', gifter: null, count: 2, tier: '1000', partOfBatch: false });
  await bot.clock.advanceMinutes(60);

  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.equal(data.periodStart, null);
  assert.equal(data.periodEnd, '2026-01-05T21:00:00.000Z');
  assert.deepEqual(data.supports, [
    { platform: 'twitch', viewerId: null, login: null, displayName: null, anonymous: true, type: 'gift', count: 2, quantity: 7, amount: null },
    { platform: 'twitch', viewerId: '1001', login: 'alice', displayName: 'Alice', anonymous: false, type: 'bits', count: 2, quantity: null, amount: 150 },
    { platform: 'twitch', viewerId: '1001', login: 'alice', displayName: 'Alice', anonymous: false, type: 'sub', count: 1, quantity: 1, amount: null },
    { platform: 'twitch', viewerId: '1002', login: 'bob', displayName: 'Bob', anonymous: false, type: 'gift', count: 1, quantity: 3, amount: null },
  ]);
});

test('the thanks data lists the mods seen in the chat, not the other viewers', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.message({ ...bob, badges: ['moderator'] }, 'hello');
  await bot.message(alice, 'hi');
  await bot.message({ id: '1003', login: 'carol', displayName: 'Carol', badges: ['subscriber', 'moderator'] }, 'yo');
  await bot.clock.advanceMinutes(1);

  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.deepEqual(data.mods, [
    { viewerId: '1002', login: 'bob', displayName: 'Bob' },
    { viewerId: '1003', login: 'carol', displayName: 'Carol' },
  ]);
});

test('the broadcaster is not among the mods of the thanks data', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.message({ id: '1000', login: 'thetangerineclub', displayName: 'TheTangerineClub', badges: ['broadcaster'] }, 'hi all');
  await bot.message({ ...bob, badges: ['moderator'] }, 'hello');
  await bot.clock.advanceMinutes(1);

  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.deepEqual(data.mods, [{ viewerId: '1002', login: 'bob', displayName: 'Bob' }]);
});

test('publishing a thanks posts its text on Discord and records it with its type, period and publication date', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.core.handle({ type: 'sub', viewer: alice, tier: '1000' });
  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;
  await bot.clock.advanceMinutes(10);

  await bot.core.callTool('publish_production', {
    type: 'thanks',
    text: 'Thanks Alice for the sub!',
    periodStart: data.periodStart,
    periodEnd: data.periodEnd,
  });

  assert.deepEqual(bot.discord.sent, [{ at: Date.parse('2026-01-05T20:10:00Z'), text: 'Thanks Alice for the sub!' }]);
  assert.deepEqual(await bot.sql('SELECT type, period_start, period_end, published_at, text FROM productions'), [
    {
      type: 'thanks',
      period_start: null,
      period_end: '2026-01-05T20:00:00.000Z',
      published_at: '2026-01-05T20:10:00.000Z',
      text: 'Thanks Alice for the sub!',
    },
  ]);
});

test('after a thanks is published, the thanks data covers only what came after its period', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.core.handle({ type: 'sub', viewer: alice, tier: '1000' });
  await bot.message({ ...bob, badges: ['moderator'] }, 'hello');
  await bot.clock.advanceMinutes(1);
  const first = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;
  await bot.clock.advanceMinutes(5);
  // Received while the thanks is being reviewed: it belongs to the next one.
  await bot.core.handle({ type: 'bits', viewer: alice, amount: 100 });
  await bot.clock.advanceMinutes(5);
  await bot.core.callTool('publish_production', {
    type: 'thanks',
    text: 'Thanks Alice and Bob!',
    periodStart: first.periodStart,
    periodEnd: first.periodEnd,
  });
  await bot.clock.advanceMinutes(60);
  await bot.message({ id: '1003', login: 'carol', displayName: 'Carol', badges: ['moderator'] }, 'yo');
  await bot.clock.advanceMinutes(1);

  const next = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.equal(next.periodStart, '2026-01-05T20:01:00.000Z');
  assert.equal(next.periodEnd, '2026-01-05T21:12:00.000Z');
  assert.deepEqual(next.supports, [
    { platform: 'twitch', viewerId: '1001', login: 'alice', displayName: 'Alice', anonymous: false, type: 'bits', count: 1, quantity: null, amount: 100 },
  ]);
  assert.deepEqual(next.mods, [{ viewerId: '1003', login: 'carol', displayName: 'Carol' }]);
});

test('a monthly ranking published in between does not move the start of the next thanks', async () => {
  const bot = await startTestCore('2026-02-01T10:00:00Z');
  await bot.core.handle({ type: 'sub', viewer: alice, tier: '1000' });

  await bot.core.callTool('publish_production', {
    type: 'monthly_ranking',
    text: 'January ranking',
    periodStart: '2026-01-01T00:00:00Z',
    periodEnd: '2026-02-01T00:00:00Z',
  });
  await bot.clock.advanceMinutes(1);
  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.equal(data.periodStart, null);
  assert.equal(data.supports.length, 1);
});

test('publishing refuses an unknown production type, posting nothing', async () => {
  const bot = await startTestCore();

  await assert.rejects(
    bot.core.callTool('publish_production', { type: 'stream_summary', text: 'x', periodEnd: '2026-01-05T20:00:00Z' }),
    /type must be one of thanks, monthly_ranking/,
  );
  assert.deepEqual(bot.discord.sent, []);
  assert.deepEqual(await bot.sql('SELECT id FROM productions'), []);
});

test('a tip from a login never seen in the chat is listed under that login', async () => {
  const bot = await startTestCore();
  await bot.message({ id: '9', login: 'streamelements' }, 'dave just tipped $5.00 PogChamp');
  await bot.clock.advanceMinutes(1);

  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.deepEqual(data.supports, [
    { platform: 'twitch', viewerId: null, login: 'dave', displayName: null, anonymous: false, type: 'tip', count: 1, quantity: null, amount: 5 },
  ]);
});

test('a support received at the end of the period of a published thanks belongs to the next thanks', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  const first = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;
  await bot.core.handle({ type: 'sub', viewer: alice, tier: '1000' }); // at first.periodEnd
  await bot.core.callTool('publish_production', { type: 'thanks', text: 'Thanks!', periodStart: null, periodEnd: first.periodEnd });
  await bot.clock.advanceMinutes(1);

  const next = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.deepEqual(first.supports, []);
  assert.equal(next.periodStart, first.periodEnd);
  assert.deepEqual(next.supports.map((s) => [s.login, s.type]), [['alice', 'sub']]);
});

test('supports from an ignored bot are left out of the thanks data', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.core.handle({ type: 'bits', viewer: { id: '66', login: 'nightbot', displayName: 'Nightbot' }, amount: 1 });
  await bot.core.handle({ type: 'bits', viewer: alice, amount: 10 });
  await bot.clock.advanceMinutes(1);

  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.deepEqual(data.supports.map((s) => s.login), ['alice']);
});

test('a tip is credited to the viewer most recently seen under its login', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.message({ id: '501', login: 'dave' }, 'hi'); // an old account, since renamed
  await bot.clock.advanceMinutes(10);
  await bot.message({ id: '502', login: 'Dave' }, 'hello');
  await bot.clock.advanceMinutes(10);
  await bot.message({ id: '9', login: 'streamelements' }, 'Dave just tipped $5.00 PogChamp');
  await bot.clock.advanceMinutes(1);

  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.deepEqual(data.supports.map((s) => s.viewerId), ['502']);
});

test('the subs Twitch adds to a batch of gifts are left out of the thanks data', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  const twitch = { id: '12826', login: 'twitch', displayName: 'Twitch' };
  await bot.core.handle({ type: 'gift', gifter: bob, count: 5, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'gift', gifter: twitch, count: 2, tier: '1000', partOfBatch: false });
  await bot.clock.advanceMinutes(1);

  const data = (await bot.core.callTool('get_thanks_data', {})) as ThanksData;

  assert.deepEqual(data.supports.map((s) => [s.login, s.quantity]), [['bob', 5]]);
});

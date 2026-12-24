import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore } from './support/harness.ts';

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };
const bob = { id: '1002', login: 'bob', displayName: 'Bob' };
const carol = { id: '1003', login: 'carol', displayName: 'Carol' };
const twitch = { id: '12826', login: 'twitch', displayName: 'Twitch' };

interface Ranked {
  viewerId: string | null;
  login: string;
  displayName: string | null;
  total: number;
}

interface MonthlyRanking {
  month: string;
  periodStart: string;
  periodEnd: string;
  supports: { subs: Ranked[]; gifts: Ranked[]; bits: Ranked[]; tips: Ranked[] };
  presences: Ranked[];
}

test('the monthly ranking ranks viewers by support category, over the requested calendar month only (UTC)', async () => {
  const bot = await startTestCore('2026-01-31T23:59:00Z');
  await bot.core.handle({ type: 'bits', viewer: carol, amount: 1000 }); // January
  await bot.clock.advanceMinutes(1); // 2026-02-01T00:00Z
  await bot.core.handle({ type: 'sub', viewer: alice, tier: '1000' });
  await bot.core.handle({ type: 'resub', viewer: bob, tier: '1000', cumulativeMonths: 7 });
  await bot.core.handle({ type: 'resub', viewer: alice, tier: '1000', cumulativeMonths: 2 });
  await bot.core.handle({ type: 'gift', gifter: bob, count: 5, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'gift', gifter: alice, count: 1, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'gift', gifter: alice, count: 2, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'gift', gifter: twitch, count: 9, tier: '1000', partOfBatch: false }); // added by Twitch
  await bot.core.handle({ type: 'bits', viewer: alice, amount: 100 });
  await bot.core.handle({ type: 'bits', viewer: bob, amount: 300 });
  await bot.message({ id: '9', login: 'streamelements' }, 'dave just tipped $5.00 PogChamp');
  await bot.message({ id: '9', login: 'streamelements' }, 'alice just tipped $2.50 PogChamp');
  await bot.message({ id: '9', login: 'streamelements' }, 'dave just tipped $1.00 PogChamp');
  await bot.clock.advanceMinutes(28 * 24 * 60); // 2026-03-01T00:00Z
  await bot.core.handle({ type: 'bits', viewer: carol, amount: 2000 }); // March

  const ranking = (await bot.core.callTool('get_monthly_ranking', { month: '2026-02' })) as MonthlyRanking;

  assert.equal(ranking.month, '2026-02');
  assert.equal(ranking.periodStart, '2026-02-01T00:00:00.000Z');
  assert.equal(ranking.periodEnd, '2026-03-01T00:00:00.000Z');
  assert.deepEqual(ranking.supports, {
    subs: [
      { viewerId: '1001', login: 'alice', displayName: 'Alice', total: 2 },
      { viewerId: '1002', login: 'bob', displayName: 'Bob', total: 1 },
    ],
    gifts: [
      { viewerId: '1002', login: 'bob', displayName: 'Bob', total: 5 },
      { viewerId: '1001', login: 'alice', displayName: 'Alice', total: 3 },
    ],
    bits: [
      { viewerId: '1002', login: 'bob', displayName: 'Bob', total: 300 },
      { viewerId: '1001', login: 'alice', displayName: 'Alice', total: 100 },
    ],
    tips: [
      { viewerId: null, login: 'dave', displayName: null, total: 6 },
      { viewerId: '1001', login: 'alice', displayName: 'Alice', total: 2.5 },
    ],
  });
});

test('the monthly ranking ranks viewers by number of streams with a presence, a stream counting for the month it started in', async () => {
  const bot = await startTestCore('2026-01-31T23:00:00Z');
  const stream = async (...viewers: (typeof alice)[]) => {
    await bot.observe(true);
    for (const viewer of viewers) await bot.message(viewer, 'hi');
    await bot.stayOnline(60);
    await bot.message(bob, 'still there'); // after midnight for the first stream
    await bot.clock.advanceMinutes(16);
    await bot.observe(false);
    await bot.clock.advanceMinutes(24 * 60);
  };
  await stream(alice); // started in January
  await stream(alice, carol);
  await stream(alice, carol);
  await stream(alice);

  const ranking = (await bot.core.callTool('get_monthly_ranking', { month: '2026-02' })) as MonthlyRanking;

  assert.deepEqual(ranking.presences, [
    { viewerId: '1001', login: 'alice', displayName: 'Alice', total: 3 },
    { viewerId: '1002', login: 'bob', displayName: 'Bob', total: 3 },
    { viewerId: '1003', login: 'carol', displayName: 'Carol', total: 2 },
  ]);
});

test('anonymous gifts and ignored bots are not ranked', async () => {
  const bot = await startTestCore('2026-02-10T20:00:00Z');
  await bot.core.handle({ type: 'gift', gifter: null, count: 10, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'gift', gifter: alice, count: 1, tier: '1000', partOfBatch: false });
  await bot.core.handle({ type: 'bits', viewer: { id: '50', login: 'nightbot', displayName: 'Nightbot' }, amount: 500 });

  const ranking = (await bot.core.callTool('get_monthly_ranking', { month: '2026-02' })) as MonthlyRanking;

  assert.deepEqual(ranking.supports.gifts, [{ viewerId: '1001', login: 'alice', displayName: 'Alice', total: 1 }]);
  assert.deepEqual(ranking.supports.bits, []);
});

test('the monthly ranking refuses a month that is not YYYY-MM', async () => {
  const bot = await startTestCore();

  await assert.rejects(bot.core.callTool('get_monthly_ranking', { month: '2026-13' }), /month must be a calendar month, YYYY-MM/);
});

test('a reviewed ranking is published as a monthly_ranking production covering the month', async () => {
  const bot = await startTestCore('2026-03-02T10:00:00Z');
  const ranking = (await bot.core.callTool('get_monthly_ranking', { month: '2026-02' })) as MonthlyRanking;

  await bot.core.callTool('publish_production', {
    type: 'monthly_ranking',
    text: 'February ranking',
    periodStart: ranking.periodStart,
    periodEnd: ranking.periodEnd,
  });

  assert.deepEqual(bot.discord.sent, [{ at: Date.parse('2026-03-02T10:00:00Z'), text: 'February ranking' }]);
  assert.deepEqual(await bot.sql('SELECT type, period_start, period_end FROM productions'), [
    { type: 'monthly_ranking', period_start: '2026-02-01T00:00:00.000Z', period_end: '2026-03-01T00:00:00.000Z' },
  ]);
});

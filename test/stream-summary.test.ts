import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore, type TestBot } from './support/harness.ts';

async function bot(start = '2026-01-05T20:00:00Z') {
  const bot = await startTestCore(start);
  // These tests look at the stream summary only, not at salutations.
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  return bot;
}

/** Goes offline long enough for the stream to close (15 minutes). */
async function closeStream(b: TestBot): Promise<void> {
  for (let i = 0; i < 15; i++) {
    await b.clock.advanceMinutes(1);
    await b.observe(false);
  }
}

function summaries(b: TestBot): string[] {
  return b.discord.sent.map((s) => s.text);
}

test('a stream without support, raid or presence gets a short summary with its duration', async () => {
  const b = await bot();
  await b.observe(true);
  await b.stayOnline(135); // 22:15, last seen online

  await closeStream(b);

  assert.deepEqual(summaries(b), [
    '**Stream summary, 2026-01-05 (2h 15m)**: no support, no raid, nobody present.',
  ]);
});

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };
const bob = { id: '1002', login: 'bob', displayName: 'Bob' };

test('the summary counts the viewers present, without naming them', async () => {
  const b = await bot();
  await b.observe(true);
  await b.message(bob, 'hello');
  await b.clock.advanceMinutes(5);
  await b.message(alice, 'hi');
  await b.message(bob, 'again');
  await b.stayOnline(40);

  await closeStream(b);

  assert.deepEqual(summaries(b), [
    ['**Stream summary, 2026-01-05 (45m)**', '', '**Supports**: none', '**Raids**: none', '**Present**: 2 viewers'].join('\n'),
  ]);
});

const dave = { id: '3001', login: 'dave_streams', displayName: 'Dave_Streams' };
const erin = { id: '3002', login: 'erin', displayName: 'Erin' };
const twitch = { id: '12826', login: 'twitch', displayName: 'Twitch' };

test('the summary lists the raids received during the stream only', async () => {
  const b = await bot();
  await b.core.callTool('set_switch', { name: 'raid_shoutout', on: false });
  await b.core.handle({ type: 'raid', raider: erin, viewerCount: 3 }); // before the stream
  await b.clock.advanceMinutes(10);
  await b.observe(true);
  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });
  await b.stayOnline(60);

  await closeStream(b);

  assert.deepEqual(summaries(b), [
    [
      '**Stream summary, 2026-01-05 (1h 0m)**',
      '',
      '**Supports**: none',
      '**Raids (1)**: Dave\\_Streams (12 viewers)',
      '**Present**: 0 viewers',
    ].join('\n'),
  ]);
});

test('the summary gives the supports from the start of the stream to its closing, by type and by viewer, with anonymous gifts', async () => {
  const b = await bot();
  await b.core.handle({ type: 'bits', viewer: erin, amount: 1000 }); // before the stream
  await b.clock.advanceMinutes(10);
  await b.observe(true);
  await b.core.handle({ type: 'sub', viewer: alice, tier: '1000' });
  await b.core.handle({ type: 'resub', viewer: bob, tier: '1000', cumulativeMonths: 14 });
  await b.core.handle({ type: 'gift', gifter: bob, count: 3, tier: '1000', partOfBatch: false });
  await b.core.handle({ type: 'gift', gifter: bob, count: 1, tier: '1000', partOfBatch: false });
  await b.core.handle({ type: 'gift', gifter: null, count: 5, tier: '1000', partOfBatch: false });
  await b.core.handle({ type: 'gift', gifter: twitch, count: 2, tier: '1000', partOfBatch: false }); // added by Twitch
  await b.core.handle({ type: 'bits', viewer: alice, amount: 100 });
  await b.core.handle({ type: 'bits', viewer: alice, amount: 400 });
  await b.core.handle({ type: 'bits', viewer: bob, amount: 1000 });
  await b.core.handle({ type: 'resub', viewer: dave, tier: '1000', cumulativeMonths: 30 });
  await b.message({ id: '9', login: 'StreamElements' }, 'carol just tipped $5.50 PogChamp');
  await b.stayOnline(30); // last seen online
  await b.clock.advanceMinutes(1);
  await b.core.handle({ type: 'sub', viewer: erin, tier: '1000' }); // offline, before the stream closes

  await closeStream(b);

  assert.deepEqual(summaries(b), [
    [
      '**Stream summary, 2026-01-05 (30m)**',
      '',
      '**Supports**',
      '- **Subs (2)**: Alice, Erin',
      '- **Resubs (2)**: Dave\\_Streams (30 months), Bob (14 months)',
      '- **Gifted subs (9)**: anonymous ×5, Bob ×4',
      '- **Bits (1,500)**: Bob 1000, Alice 500',
      '- **Tips ($5.50)**: carol $5.50',
      '',
      '**Raids**: none',
      '**Present**: 0 viewers',
    ].join('\n'),
  ]);
});

test('a stream closed at startup recovery gets its summary, once', async () => {
  const b = await bot();
  await b.observe(true);
  await b.message(alice, 'hi');
  await b.stayOnline(50);
  await b.clock.advanceMinutes(20); // the bot was down

  await b.restart();
  await b.observe(false);
  await b.clock.advanceMinutes(20);
  await b.observe(false);
  await b.restart();

  assert.deepEqual(summaries(b), [
    ['**Stream summary, 2026-01-05 (50m)**', '', '**Supports**: none', '**Raids**: none', '**Present**: 1 viewer'].join('\n'),
  ]);
});

test('a summary Discord refuses is posted at a later try, once', async () => {
  const b = await bot();
  await b.observe(true);
  await b.message(alice, 'hi');
  await b.stayOnline(50);
  b.discord.refuseNext('HTTP 500');

  await closeStream(b);
  assert.deepEqual(summaries(b), []);
  assert.ok(b.logs.some((line) => line.includes('Stream summary not posted') && line.includes('HTTP 500')));

  await b.clock.advanceMinutes(10);
  await b.clock.advanceMinutes(60);
  assert.equal(summaries(b).length, 1);
  assert.match(summaries(b)[0]!, /^\*\*Stream summary, 2026-01-05 \(50m\)\*\*/);
});

test('a long summary Discord refuses midway is finished at a later try, without posting its start again', async () => {
  const b = await bot();
  await b.observe(true);
  await b.message(alice, 'hi');
  await b.stayOnline(50);
  b.discord.refuseNext('HTTP 500', '**Present**: 1 viewer');

  await closeStream(b);
  await b.clock.advanceMinutes(10);

  assert.deepEqual(summaries(b), ['**Present**: 1 viewer']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore, type TestBot } from './support/harness.ts';

async function bot(start = '2026-01-05T20:00:00Z') {
  const bot = await startTestCore(start);
  // These tests look at the stream report only, not at salutations.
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

function reports(b: TestBot): string[] {
  return b.discord.sent.map((s) => s.text);
}

test('a stream without support, raid or presence gets a short report with its duration', async () => {
  const b = await bot();
  await b.observe(true);
  await b.clock.advanceMinutes(135);
  await b.observe(true); // 22:15, last seen online

  await closeStream(b);

  assert.deepEqual(reports(b), [
    'Stream report, 2026-01-05 (2h 15m): no support, no raid, nobody present.',
  ]);
});

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };
const bob = { id: '1002', login: 'bob', displayName: 'Bob' };

test('the report counts and lists the viewers present, in order of arrival', async () => {
  const b = await bot();
  await b.observe(true);
  await b.message(bob, 'hello');
  await b.clock.advanceMinutes(5);
  await b.message(alice, 'hi');
  await b.message(bob, 'again');
  await b.clock.advanceMinutes(40);
  await b.observe(true);

  await closeStream(b);

  assert.deepEqual(reports(b), [
    ['Stream report, 2026-01-05 (45m)', 'Supports: none', 'Raids: none', 'Present (2): Bob, Alice'].join('\n'),
  ]);
});

const dave = { id: '3001', login: 'dave_streams', displayName: 'Dave_Streams' };
const erin = { id: '3002', login: 'erin', displayName: 'Erin' };

test('the report lists the raids received during the stream only', async () => {
  const b = await bot();
  await b.core.callTool('set_switch', { name: 'raid_shoutout', on: false });
  await b.core.handle({ type: 'raid', raider: erin, viewerCount: 3 }); // before the stream
  await b.clock.advanceMinutes(10);
  await b.observe(true);
  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });
  await b.clock.advanceMinutes(60);
  await b.observe(true);

  await closeStream(b);

  assert.deepEqual(reports(b), [
    ['Stream report, 2026-01-05 (1h 0m)', 'Supports: none', 'Raids: Dave_Streams (12 viewers)', 'Present (0)'].join('\n'),
  ]);
});

test('the report gives the supports of the stream by type and by viewer, with anonymous gifts', async () => {
  const b = await bot();
  await b.core.handle({ type: 'bits', viewer: erin, amount: 1000 }); // before the stream
  await b.clock.advanceMinutes(10);
  await b.observe(true);
  await b.core.handle({ type: 'sub', viewer: alice, tier: '1000' });
  await b.core.handle({ type: 'resub', viewer: bob, tier: '1000', cumulativeMonths: 14 });
  await b.core.handle({ type: 'gift', gifter: bob, count: 3, tier: '1000', partOfBatch: false });
  await b.core.handle({ type: 'gift', gifter: bob, count: 1, tier: '1000', partOfBatch: false });
  await b.core.handle({ type: 'gift', gifter: null, count: 5, tier: '1000', partOfBatch: false });
  await b.core.handle({ type: 'bits', viewer: alice, amount: 100 });
  await b.core.handle({ type: 'bits', viewer: alice, amount: 400 });
  await b.message({ id: '9', login: 'StreamElements' }, 'carol just tipped $5.50 PogChamp');
  await b.clock.advanceMinutes(30);
  await b.observe(true); // last seen online
  await b.clock.advanceMinutes(1);
  await b.core.handle({ type: 'sub', viewer: erin, tier: '1000' }); // after the end of the stream

  await closeStream(b);

  assert.deepEqual(reports(b), [
    [
      'Stream report, 2026-01-05 (30m)',
      'Supports:',
      '- Subs: Alice',
      '- Resubs: Bob (14 months)',
      '- Gifts: Bob ×4, anonymous ×5',
      '- Bits: Alice 500',
      '- Tips: carol $5.50',
      'Raids: none',
      'Present (0)',
    ].join('\n'),
  ]);
});

test('a stream closed at startup recovery gets its report, once', async () => {
  const b = await bot();
  await b.observe(true);
  await b.message(alice, 'hi');
  await b.clock.advanceMinutes(50);
  await b.observe(true);
  await b.clock.advanceMinutes(20); // the bot was down

  await b.restart();
  await b.observe(false);
  await b.clock.advanceMinutes(20);
  await b.observe(false);
  await b.restart();

  assert.deepEqual(reports(b), [
    ['Stream report, 2026-01-05 (50m)', 'Supports: none', 'Raids: none', 'Present (1): Alice'].join('\n'),
  ]);
});

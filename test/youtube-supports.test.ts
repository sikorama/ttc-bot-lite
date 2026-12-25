import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore, type TestBot } from './support/harness.ts';
import type { YoutubeLive, YoutubeSupport } from '../src/core/ports.ts';

let nextId = 1;
function support(type: YoutubeSupport['type'], name: string, more: Partial<YoutubeSupport> = {}): YoutubeSupport {
  return {
    id: `s${nextId++}`,
    type,
    name,
    channelId: `UC-${name}`,
    receivedAt: Date.parse('2026-01-05T20:10:00Z'),
    amount: null,
    currency: null,
    quantity: null,
    months: null,
    gift: null,
    ...more,
  };
}

const superChat = (name: string, currency: string, amount: number) => support('superChat', name, { currency, amount });
const live = (videoId: string, supports: YoutubeLive['supports']): YoutubeLive => ({ videoId, supports });

/** A half-hour stream from 20:00, closed at 20:45, whose summary has been posted. */
async function afterStream(b: TestBot): Promise<void> {
  await b.observe(true);
  await b.stayOnline(30);
  for (let i = 0; i < 15; i++) {
    await b.clock.advanceMinutes(1);
    await b.observe(false);
  }
}

const youtubeMessages = (b: TestBot) => b.discord.sent.map((s) => s.text).filter((t) => t.includes('YouTube'));

test('after the stream summary, the supports of every YouTube live of the stream are posted in one message', async () => {
  const b = await startTestCore();
  b.youtube.lives = [
    live('v1', [superChat('ann', '$', 25), superChat('ben_b', '€', 5), superChat('ann', '$', 50)]),
    live('v2', [superChat('cat', '$', 5), superChat('dan', '¥', 800)]),
  ];

  await afterStream(b);
  await b.clock.advanceMinutes(1);

  assert.equal(b.discord.sent.length, 2);
  assert.match(b.discord.sent[0]!.text, /^\*\*Stream summary/);
  assert.equal(
    b.discord.sent[1]!.text,
    [
      '**YouTube supports, 2026-01-05**',
      '',
      '- **Super Chats ($80.00, €5.00, ¥800)**: ann $75.00, cat $5.00, ben\\_b €5.00, dan ¥800',
    ].join('\n'),
  );
  assert.deepEqual(b.youtube.asked, [{ from: '2026-01-05T20:00:00.000Z', to: '2026-01-05T20:30:00.000Z' }]);
});

test('each type of YouTube support has its line, with its total', async () => {
  const b = await startTestCore();
  b.youtube.lives = [
    live('v1', [
      support('jewels', 'ann', { gift: 'Star', quantity: 1 }),
      support('jewels', 'ben', { gift: 'Star', quantity: 10 }),
      support('jewels', 'ben', { gift: 'Heart', quantity: 1 }),
      support('jewels', 'ben', { gift: 'Heart', quantity: 1 }),
      support('member', 'cat'),
      support('upgrade', 'dan'),
      support('membershipGift', 'eve', { quantity: 5 }),
      support('milestone', 'fay', { months: 6 }),
      support('milestone', 'gus', { months: 14 }),
      support('superSticker', 'ann', { currency: 'CHF', amount: 2 }),
    ]),
  ];

  await afterStream(b);
  await b.clock.advanceMinutes(1);

  assert.equal(
    youtubeMessages(b)[0],
    [
      '**YouTube supports, 2026-01-05**',
      '',
      '- **New members (1)**: cat',
      '- **Upgrades (1)**: dan',
      '- **Milestones (2)**: gus (14 months), fay (6 months)',
      '- **Gifted memberships (5)**: eve ×5',
      '- **Super Stickers (CHF 2.00)**: ann CHF 2.00',
      '- **Jewels gifts (13)**: ben (Star ×10, Heart ×2), ann (Star)',
    ].join('\n'),
  );
});

test('while a live cannot be read, the bot tries again every hour, then posts one complete message', async () => {
  const b = await startTestCore();
  const readable = live('v1', [superChat('ann', '$', 5)]);

  await afterStream(b);
  await b.clock.advanceMinutes(1); // no live found yet
  b.youtube.lives = [readable, live('v2', null)];
  await b.clock.advanceMinutes(59);
  assert.equal(b.youtube.asked.length, 1);
  await b.clock.advanceMinutes(1);
  assert.equal(b.youtube.asked.length, 2);
  b.youtube.failure = 'HTTP 503';
  await b.clock.advanceMinutes(60);
  assert.deepEqual(youtubeMessages(b), []);

  b.youtube.failure = undefined;
  b.youtube.lives = [readable, live('v2', [superChat('ben', '$', 7)])];
  await b.clock.advanceMinutes(60);
  await b.clock.advanceMinutes(300);

  assert.equal(youtubeMessages(b).length, 1);
  assert.match(youtubeMessages(b)[0]!, /\(\$12\.00\)\*\*: ben \$7\.00, ann \$5\.00$/);
  assert.equal(b.youtube.asked.length, 4);
});

test('a chat replay available almost two days after the stream is still posted', async () => {
  const b = await startTestCore();
  b.youtube.lives = [live('v1', null)];

  await afterStream(b);
  await b.clock.advanceMinutes(47 * 60);
  assert.deepEqual(youtubeMessages(b), []);
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)])];
  await b.clock.advanceMinutes(60);

  assert.equal(youtubeMessages(b).length, 1);
});

test('after 48 hours without a complete reading, the bot gives up, posts nothing and says so in its log', async () => {
  const b = await startTestCore();
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)]), live('v2', null)];

  await afterStream(b);
  await b.clock.advanceMinutes(48 * 60);
  const asked = b.youtube.asked.length;
  await b.clock.advanceMinutes(600);

  assert.equal(asked, 48);
  assert.equal(b.youtube.asked.length, asked);
  assert.deepEqual(youtubeMessages(b), []);
  assert.match(b.logs.at(-1)!, /gave up.*v2/i);
});

test('a stream without YouTube support gets no message', async () => {
  const b = await startTestCore();
  b.youtube.lives = [live('v1', [])];

  await afterStream(b);
  await b.clock.advanceMinutes(300);

  assert.deepEqual(youtubeMessages(b), []);
  assert.equal(b.youtube.asked.length, 1);
});

test('a message Discord refuses is sent at the next try', async () => {
  const b = await startTestCore();
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)])];

  await afterStream(b);
  b.discord.refuseNext('HTTP 500');
  await b.clock.advanceMinutes(1);
  assert.deepEqual(youtubeMessages(b), []);
  await b.clock.advanceMinutes(60);

  assert.equal(youtubeMessages(b).length, 1);
});

test('a reading still waiting resumes after a restart of the bot, and a finished one does not', async () => {
  const b = await startTestCore();
  await afterStream(b);
  await b.clock.advanceMinutes(5);

  b.clock.dropTimers();
  await b.restart();
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)])];
  await b.clock.advanceMinutes(10);
  assert.equal(youtubeMessages(b).length, 1);

  b.clock.dropTimers();
  await b.restart();
  await b.clock.advanceMinutes(60);
  assert.equal(youtubeMessages(b).length, 1);
});

test('the thanks data gives the YouTube supports with their platform and currency; the monthly ranking leaves them out', async () => {
  const b = await startTestCore();
  b.youtube.lives = [
    live('v1', [superChat('ann', '$', 5), superChat('ann', '$', 6), support('jewels', 'ben', { gift: 'Star', quantity: 3 })]),
  ];
  await afterStream(b);
  await b.clock.advanceMinutes(1);

  const data = (await b.core.callTool('get_thanks_data', {})) as { supports: unknown[] };
  assert.deepEqual(data.supports, [
    { platform: 'youtube', name: 'ann', type: 'superChat', count: 2, quantity: null, amount: 11, currency: '$', gift: null },
    { platform: 'youtube', name: 'ben', type: 'jewels', count: 1, quantity: 3, amount: null, currency: null, gift: 'Star' },
  ]);
  const ranking = (await b.core.callTool('get_monthly_ranking', { month: '2026-01' })) as { supports: Record<string, unknown[]> };
  assert.deepEqual(Object.values(ranking.supports).flat(), []);
});

interface Reading {
  text: string | null;
  unreadable: string[];
  published: boolean;
}

test('read_youtube_supports reads a past stream again without counting twice, and posts only on request', async () => {
  const b = await startTestCore();
  b.youtube.failure = 'down';
  await afterStream(b);
  await b.clock.advanceMinutes(600);
  b.youtube.failure = undefined;
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)])];

  const read = (await b.core.callTool('read_youtube_supports', {})) as Reading;
  assert.match(read.text!, /ann \$5\.00/);
  assert.equal(read.published, false);
  assert.deepEqual(youtubeMessages(b), []);

  const [stream] = await b.sql('SELECT id FROM streams');
  const posted = (await b.core.callTool('read_youtube_supports', { streamId: stream!.id, publish: true })) as Reading;
  assert.equal(posted.published, true);
  assert.deepEqual(youtubeMessages(b), [read.text]);
});

test('read_youtube_supports names the lives it cannot read, and refuses to post an incomplete list', async () => {
  const b = await startTestCore();
  await afterStream(b);
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)]), live('v2', null)];

  const read = (await b.core.callTool('read_youtube_supports', {})) as Reading;
  assert.deepEqual(read.unreadable, ['https://www.youtube.com/watch?v=v2']);
  await assert.rejects(b.core.callTool('read_youtube_supports', { publish: true }), /v2/);
  await assert.rejects(b.core.callTool('read_youtube_supports', { streamId: 99 }), /stream/i);
  assert.deepEqual(youtubeMessages(b), []);
});

test('a reading published by the tool is not posted again by the automatic one', async () => {
  const b = await startTestCore();
  await afterStream(b);
  await b.clock.advanceMinutes(2);
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)])];

  await b.core.callTool('read_youtube_supports', { publish: true });
  await b.clock.advanceMinutes(60);

  assert.equal(youtubeMessages(b).length, 1);
});

test('a stream summary Discord refuses does not cancel the YouTube reading', async () => {
  const b = await startTestCore();
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)])];
  await b.observe(true);
  await b.stayOnline(30);
  await b.clock.advanceMinutes(15);
  b.discord.refuseNext('HTTP 500');
  await b.observe(false);

  await b.clock.advanceMinutes(1);

  assert.equal(youtubeMessages(b).length, 1);
});

test('one YouTube live running through two streams gives each stream its own supports', async () => {
  const b = await startTestCore(); // first stream from 20:00, closed at 20:45
  await afterStream(b);
  await b.clock.advanceMinutes(5); // second stream from 20:50, closed at 21:35
  const at = (time: string) => ({ currency: '$', amount: 5, receivedAt: Date.parse(`2026-01-05T${time}:00Z`) });
  await b.observe(true);
  await b.stayOnline(30);
  b.youtube.lives = [
    live('v1', [
      support('superChat', 'early', at('19:55')),
      support('superChat', 'first', at('20:35')),
      support('superChat', 'second', at('20:55')),
    ]),
  ];
  for (let i = 0; i < 40; i++) {
    await b.clock.advanceMinutes(1);
    await b.observe(false);
  }

  const messages = youtubeMessages(b);
  assert.equal(messages.length, 2);
  assert.ok(messages.some((m) => m.endsWith(': early $5.00, first $5.00')));
  assert.ok(messages.some((m) => m.endsWith(': second $5.00')));
});

test('the tool and the automatic reading, running together, post the message once', async () => {
  const b = await startTestCore();
  b.youtube.lives = [live('v1', [superChat('ann', '$', 5)])];
  await afterStream(b);

  const [tool] = await Promise.allSettled([
    b.core.callTool('read_youtube_supports', { publish: true }),
    b.clock.advanceMinutes(1),
  ]);

  assert.equal(youtubeMessages(b).length, 1);
  if (tool.status === 'rejected') assert.match(String(tool.reason), /already/);
});

test('a reading left waiting by a long stop of the bot is tried once, and its failure is logged', async () => {
  const b = await startTestCore();
  await afterStream(b);
  b.clock.dropTimers();
  await b.clock.advanceMinutes(72 * 60);
  await b.restart();
  await b.clock.advanceMinutes(300);

  assert.equal(b.youtube.asked.length, 1);
  assert.match(b.logs.at(-1)!, /gave up/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { startCore } from '../src/core/core.ts';
import { ToolError } from '../src/core/feature.ts';
import { features } from '../src/features/index.ts';
import { BOT_LOGIN, FakeChat, FakeClock, FakeDiscord, FakeTwitch, FakeYoutube, startTestCore, type TestBot } from './support/harness.ts';

const dave = { id: '777', login: 'dave_streams', displayName: 'Dave_Streams' };
const erin = { id: '778', login: 'erin', displayName: 'Erin' };

interface Card {
  raiderId: string;
  login: string;
  displayName: string;
  raidedAt: string;
  viewerCount: number;
}

async function raid(b: TestBot, raider: typeof dave, viewerCount = 12): Promise<void> {
  await b.clock.advanceMinutes(1);
  await b.core.handle({ type: 'raid', raider, viewerCount });
}

/** The raider cards the console receives. */
async function cards(b: TestBot): Promise<Card[]> {
  return ((await b.core.callTool('sync_console', {})) as { raiders: Card[] }).raiders;
}

/** Matches a ToolError with that message. */
const refusal = (message: RegExp) => (error: unknown) => error instanceof ToolError && message.test(error.message);

const logins = async (b: TestBot) => (await cards(b)).map((c) => c.login);

test('each raider has one card, that of their last raid, the most recent first', async () => {
  const b = await startTestCore();
  assert.deepEqual(await cards(b), []);

  await raid(b, dave, 5);
  await raid(b, erin, 8);
  await raid(b, { ...dave, login: 'dave_live', displayName: 'Dave_Live' }, 42);

  assert.deepEqual(await cards(b), [
    { raiderId: '777', login: 'dave_live', displayName: 'Dave_Live', raidedAt: '2026-01-05T20:03:00.000Z', viewerCount: 42 },
    { raiderId: '778', login: 'erin', displayName: 'Erin', raidedAt: '2026-01-05T20:02:00.000Z', viewerCount: 8 },
  ]);
});

test('a personal line that has #twitch, in any case, ends the card; one without it does not', async () => {
  const b = await startTestCore();
  await raid(b, dave);

  await b.core.callTool('add_salutation_line', { login: 'dave_streams', text: 'Shall we dance, #name?' });
  assert.deepEqual(await logins(b), ['dave_streams']);

  await b.core.callTool('add_salutation_line', { login: 'Dave_Streams', text: 'Dance with #name: #Twitch' });
  assert.deepEqual(await logins(b), []);
});

test('a raid gives a card even with its shoutout switched off; a !so gives none', async () => {
  const b = await startTestCore();
  await b.core.callTool('set_switch', { name: 'raid_shoutout', on: false });
  await raid(b, dave);
  await b.message({ id: '2001', login: 'mia', badges: ['moderator'] }, '!so @erin');

  assert.deepEqual(await logins(b), ['dave_streams']);
});

test('an ignored card goes away for all the raids so far, and comes back at the next raid of that raider', async () => {
  const b = await startTestCore();
  await raid(b, dave);
  await raid(b, dave);
  await raid(b, erin);

  await b.core.callTool('ignore_raider', { raider_id: '777' });
  assert.deepEqual(await logins(b), ['erin']);
  await b.restart();
  assert.deepEqual(await logins(b), ['erin']);
  assert.deepEqual(await b.sql('SELECT count(*) AS raids FROM raids WHERE ignored_at IS NOT NULL'), [{ raids: 2 }]);

  await raid(b, dave);
  assert.deepEqual(await logins(b), ['dave_streams', 'erin']);
});

test('a raider the bot does not know is refused', async () => {
  const b = await startTestCore();
  await raid(b, dave);

  for (const raiderId of [undefined, 777, '999']) {
    await assert.rejects(async () => b.core.callTool('ignore_raider', { raider_id: raiderId }), refusal(/raider_id/));
  }
  assert.deepEqual(await logins(b), ['dave_streams']);
});

test('the raids recorded before the raider cards existed give cards too', async () => {
  const db = new Database(':memory:');
  const clock = new FakeClock(Date.parse('2026-12-23T22:00:00Z'));
  const deps = { clock, chat: new FakeChat(clock), discord: new FakeDiscord(clock), youtube: new FakeYoutube(), twitch: new FakeTwitch(), log() {}, db, botLogin: BOT_LOGIN };
  const before = await startCore({ ...deps, features: features.filter((f) => f.name !== 'raiders') });
  await before.handle({ type: 'raid', raider: dave, viewerCount: 12 });

  const core = await startCore(deps);

  const { raiders } = (await core.callTool('sync_console', {})) as { raiders: Card[] };
  assert.deepEqual(raiders.map((c) => c.login), ['dave_streams']);
});

const personal = async (b: TestBot, login: string) =>
  ((await b.core.callTool('list_salutation_lines', { login })) as { text: string }[]).map((l) => l.text);

test('several lines are saved at once for a raider, each once, without a word in the chat, and end the card', async () => {
  const b = await startTestCore();
  await b.observe(true);
  await b.core.callTool('set_switch', { name: 'raid_shoutout', on: false });
  await raid(b, { ...dave, login: 'Dave_Streams' });

  await b.core.callTool('save_raider_lines', {
    raider_id: '777',
    lines: [' Banjo time with #name: #twitch ', 'Banjo time with #name: #twitch', 'Go #follow #atname #TWITCH #icon'],
  });

  assert.deepEqual(await personal(b, 'dave_streams'), ['Banjo time with #name: #twitch', 'Go #follow #atname #TWITCH #icon']);
  assert.deepEqual(await cards(b), []);
  assert.deepEqual(b.chat.sent, []);
});

test('a raider who first speaks after the lines are saved can be greeted with one of them', async () => {
  const b = await startTestCore();
  await b.observe(true);
  await raid(b, dave);
  await b.core.callTool('save_raider_lines', { raider_id: '777', lines: ['Banjo time with #name: #twitch'] });

  await b.message(dave, 'hi all');

  assert.equal(b.chat.sent.at(-1)!.text, 'Banjo time with Dave_Streams: https://twitch.tv/dave_streams');
});

test('one line that cannot be used refuses them all, with the reason', async () => {
  const b = await startTestCore();
  await raid(b, dave);
  const good = 'Banjo time with #name: #twitch';
  const cases: [unknown, RegExp][] = [
    ['Banjo time with #name', /#twitch/],
    ['Banjo time\nwith #name: #twitch', /single line/],
    [`#twitch ${'x'.repeat(293)}`, /300 characters/],
    ['/ban #name #twitch', /start with/],
    ['!so #name #twitch', /start with/],
    ['\\ban #name #twitch', /start with/],
    ['.me likes #name #twitch', /start with/],
    ['#icon /ban #name #twitch', /start with/],
    ['  ', /#twitch/],
    [12, /string/],
  ];

  for (const [bad, reason] of cases) {
    await assert.rejects(async () => b.core.callTool('save_raider_lines', { raider_id: '777', lines: [good, bad] }), refusal(reason), String(bad));
  }
  for (const lines of [undefined, [], good]) {
    await assert.rejects(async () => b.core.callTool('save_raider_lines', { raider_id: '777', lines }), refusal(/lines must be/));
  }
  await assert.rejects(async () => b.core.callTool('save_raider_lines', { raider_id: '999', lines: [good] }), refusal(/raider_id/));

  assert.deepEqual(await personal(b, 'dave_streams'), []);
  assert.deepEqual(await logins(b), ['dave_streams']);

  await b.core.callTool('save_raider_lines', { raider_id: '777', lines: [`#twitch ${'x'.repeat(292)}`] });
  assert.deepEqual(await logins(b), []);
});

const BANJO = { bio: 'Banjo from Lima, every night', category: 'Music', title: 'Late banjo', tags: ['banjo', 'chill'] };

test("a raider's profile is read on Twitch, and written neither in the database nor in the log", async () => {
  const b = await startTestCore();
  await raid(b, dave);
  b.twitch.profiles.set('777', BANJO);

  assert.deepEqual(await b.core.callTool('get_raider_profile', { raider_id: '777' }), { exists: true, ...BANJO });

  assert.ok(!b.db.serialize().includes(BANJO.bio));
  assert.ok(!b.logs.join('\n').includes(BANJO.bio));
});

test('a channel that no longer exists, and Twitch out of reach, are told apart', async () => {
  const b = await startTestCore();
  await raid(b, dave);
  assert.deepEqual(await b.core.callTool('get_raider_profile', { raider_id: '777' }), { exists: false });

  b.twitch.failure = Promise.reject(new Error('HTTP 503'));
  await assert.rejects(async () => b.core.callTool('get_raider_profile', { raider_id: '777' }), refusal(/Twitch.*HTTP 503/));
  await assert.rejects(async () => b.core.callTool('get_raider_profile', { raider_id: '999' }), refusal(/raider_id/));
  assert.deepEqual(b.twitch.asked, ['777', '777']);
});

test('the console synchronizes without waiting for Twitch, nor asking it anything', async () => {
  const b = await startTestCore();
  await raid(b, dave);
  b.twitch.failure = new Promise(() => {});

  assert.deepEqual(await logins(b), ['dave_streams']);
  assert.deepEqual(b.twitch.asked, []);
});

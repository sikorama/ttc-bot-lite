import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore } from './support/harness.ts';

const mod = { id: '2001', login: 'mia', displayName: 'Mia', badges: ['moderator'] };
const viewer = { id: '2002', login: 'vic', displayName: 'Vic' };

async function bot() {
  const bot = await startTestCore();
  // These tests look at shoutouts only, not at salutations.
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  return bot;
}

function texts(b: { chat: { sent: { text: string }[] } }): string[] {
  return b.chat.sent.map((s) => s.text);
}

test("a mod's !so @streamer recommends the streamer's channel with the default line", async () => {
  const b = await bot();

  await b.message(mod, '!so @Dave_Streams');

  const [line, ...rest] = texts(b);
  assert.deepEqual(rest, []);
  // Default line '#follow #twitch #icon': a follow phrase, the channel link, maybe an emoticon.
  assert.match(line!, /^(\S.*)?follow https:\/\/twitch\.tv\/dave_streams( |$)/);
});

test("a viewer who is not a mod cannot trigger a shoutout; the broadcaster can", async () => {
  const b = await bot();

  await b.message(viewer, '!so @dave_streams');
  assert.deepEqual(texts(b), []);

  await b.message({ id: '2000', login: 'owner', badges: ['broadcaster'] }, '!so dave_streams');
  assert.equal(texts(b).length, 1);
});

test("the shoutout takes the streamer's personal line, #twitch giving their channel link", async () => {
  const b = await bot();
  await b.core.callTool('add_salutation_line', { login: 'dave_streams', text: 'Go see #atname at #twitch now!' });

  await b.message(mod, '!so @Dave_Streams');

  assert.deepEqual(texts(b), ['Go see @Dave_Streams at https://twitch.tv/dave_streams  now!']);
});

test('#name in a !so shoutout is the display name of a known streamer without @, else the login as typed; #atname is the mention', async () => {
  const b = await bot();
  await b.message({ id: '3001', login: 'dave_streams', displayName: 'Dave_Streams' }, 'hi');
  await b.core.callTool('add_salutation_line', { login: 'dave_streams', text: 'Go see #name (#atname)' });
  await b.core.callTool('add_salutation_line', { login: 'erin', text: 'Go see #name (#atname)' });

  await b.message(mod, '!so @DAVE_STREAMS');
  await b.message(mod, '!so Erin');

  assert.deepEqual(texts(b), ['Go see Dave_Streams (@Dave_Streams)', 'Go see Erin (@Erin)']);
});

test('the !so shoutout switch turns !so off', async () => {
  const b = await bot();
  await b.core.callTool('set_switch', { name: 'so_shoutout', on: false });

  await b.message(mod, '!so @dave_streams');

  assert.deepEqual(texts(b), []);
});

const dave = { id: '777', login: 'dave_streams', displayName: 'Dave_Streams' };

test('a raid is recorded with raider, viewer count and date, and gives a shoutout of the raider', async () => {
  const b = await bot();
  await b.core.callTool('add_salutation_line', { login: 'dave_streams', text: 'Thanks #atname, see #twitch' });

  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 42 });

  assert.deepEqual(await b.sql('SELECT raider_id, raider_login, viewer_count, raided_at FROM raids'), [
    { raider_id: '777', raider_login: 'dave_streams', viewer_count: 42, raided_at: '2026-01-05T20:00:00.000Z' },
  ]);
  assert.deepEqual(texts(b), ['Thanks @Dave_Streams, see https://twitch.tv/dave_streams']);
});

test('the raid shoutout switch turns the raid shoutout off, not the record nor !so', async () => {
  const b = await bot();
  await b.core.callTool('set_switch', { name: 'raid_shoutout', on: false });

  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 3 });
  assert.deepEqual(texts(b), []);
  assert.deepEqual(await b.sql('SELECT raider_login, viewer_count FROM raids'), [
    { raider_login: 'dave_streams', viewer_count: 3 },
  ]);

  await b.message(mod, '!so @dave_streams');
  assert.equal(texts(b).length, 1);
});

test('a raid during a stream is attached to that stream', async () => {
  const b = await bot();
  await b.observe(true);

  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 5 });

  assert.deepEqual(await b.sql('SELECT r.stream_id = s.id AS attached FROM raids r, streams s'), [{ attached: 1 }]);
});

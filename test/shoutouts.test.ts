import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolError } from '../src/core/feature.ts';
import { startTestCore } from './support/harness.ts';

const mod = { id: '2001', login: 'mia', displayName: 'Mia', badges: ['moderator'] };
const dave = { id: '777', login: 'dave_streams', displayName: 'Dave_Streams' };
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

/** The shoutout lines of a new bot, as given to Dave_Streams; #follow and #icon stand for any phrase and emoticon. */
const DAVE_LINK = 'https://twitch\\.tv/dave_streams';
const NEW_BOT_SHOUTOUTS = [
  `Go say hi to Dave_Streams, and .*follow: ${DAVE_LINK}( .*)?`,
  `Dave_Streams is a friend of the club, .*follow! ${DAVE_LINK}( .*)?`,
  `Good people, good vibes: Dave_Streams! .*follow ${DAVE_LINK}( .*)?`,
  `Do yourself a favor and visit Dave_Streams: ${DAVE_LINK}( .*)?`,
  `Have you met Dave_Streams\\? .*follow: ${DAVE_LINK}( .*)?`,
  `One more tab won't hurt: Dave_Streams is right here ${DAVE_LINK}( .*)?`,
  `My circuits recommend Dave_Streams! .*follow ${DAVE_LINK}( .*)?`,
].map((line) => new RegExp(`^${line}$`));

/** Which of the shoutout lines of a new bot the text comes from; -1 for none. */
function newBotShoutout(text: string): number {
  return NEW_BOT_SHOUTOUTS.findIndex((line) => line.test(text));
}

test("a mod's !so @streamer recommends a streamer without a personal line with one of the shoutout lines", async () => {
  const b = await bot();

  await b.message(mod, '!so @Dave_Streams');

  assert.equal(texts(b).length, 1);
  assert.notEqual(newBotShoutout(texts(b)[0]!), -1, texts(b)[0]);
});

test('a shoutout leaves out the personal lines without a link to the channel, on !so and on a raid', async () => {
  const b = await bot();
  await b.core.callTool('add_salutation_line', { login: 'dave_streams', text: 'Shall we dance, #name?' });

  for (let i = 0; i < 10; i++) {
    await b.message(mod, '!so @Dave_Streams');
    await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });
  }
  assert.equal(texts(b).length, 20);
  for (const text of texts(b)) assert.notEqual(newBotShoutout(text), -1, text);

  await b.core.callTool('add_salutation_line', { login: 'dave_streams', text: 'Dance with #name: #Twitch' });
  await b.message(mod, '!so @Dave_Streams');
  assert.equal(texts(b).at(-1), 'Dance with Dave_Streams: https://twitch.tv/dave_streams');
});

test('the same shoutout line is not sent twice in a row, even for different streamers', async () => {
  const b = await bot();

  for (let i = 0; i < 30; i++) {
    await b.message(mod, '!so @Dave_Streams');
    await b.core.handle({ type: 'raid', raider: { id: '778', login: 'erin', displayName: 'Erin' }, viewerCount: 8 });
  }

  const lines = texts(b).map((text) => newBotShoutout(text.replaceAll('Erin', 'Dave_Streams').replaceAll('/erin', '/dave_streams')));
  assert.equal(lines.length, 60);
  assert.ok(!lines.includes(-1));
  assert.deepEqual(lines.filter((line, i) => line === lines[i - 1]), []);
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
  await b.core.callTool('add_salutation_line', { login: 'dave_streams', text: 'Go see #name (#atname) #twitch' });
  await b.core.callTool('add_salutation_line', { login: 'erin', text: 'Go see #name (#atname) #twitch' });

  await b.message(mod, '!so @DAVE_STREAMS');
  await b.message(mod, '!so Erin');

  assert.deepEqual(texts(b), [
    'Go see Dave_Streams (@Dave_Streams) https://twitch.tv/dave_streams',
    'Go see Erin (@Erin) https://twitch.tv/erin',
  ]);
});

test('the !so shoutout switch turns !so off', async () => {
  const b = await bot();
  await b.core.callTool('set_switch', { name: 'so_shoutout', on: false });

  await b.message(mod, '!so @dave_streams');

  assert.deepEqual(texts(b), []);
});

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

interface ShoutoutLine {
  id: number;
  text: string;
}

test('shoutout lines are listed, added and deleted through the MCP', async () => {
  const b = await bot();
  const list = async () => (await b.core.callTool('list_shoutout_lines', {})) as ShoutoutLine[];
  const installed = await list();
  assert.equal(installed.length, 7);

  const added = (await b.core.callTool('add_shoutout_line', { text: '  Meet #name at #twitch ' })) as ShoutoutLine;
  assert.equal(added.text, 'Meet #name at #twitch');
  assert.deepEqual(await list(), [...installed, added]);

  for (const { id } of installed) {
    assert.deepEqual(await b.core.callTool('delete_shoutout_line', { id }), { deleted: true });
  }
  await b.message(mod, '!so @Dave_Streams');
  await b.message(mod, '!so @Dave_Streams');
  assert.deepEqual(texts(b), Array(2).fill('Meet Dave_Streams at https://twitch.tv/dave_streams'));
});

test('a shoutout line without a link, and the deletion of the last line, are refused', async () => {
  const b = await bot();
  const list = async () => (await b.core.callTool('list_shoutout_lines', {})) as ShoutoutLine[];
  const installed = await list();

  for (const text of [undefined, 12, '  ', 'Go see #name']) {
    await assert.rejects(async () => b.core.callTool('add_shoutout_line', { text }), ToolError);
  }
  await assert.rejects(async () => b.core.callTool('delete_shoutout_line', { id: 9999 }), ToolError);
  await assert.rejects(async () => b.core.callTool('delete_shoutout_line', { id: 'x' }), ToolError);
  assert.deepEqual(await list(), installed);

  const [last, ...others] = installed;
  for (const { id } of others) await b.core.callTool('delete_shoutout_line', { id });
  await assert.rejects(async () => b.core.callTool('delete_shoutout_line', { id: last!.id }), /last shoutout line/);
  assert.deepEqual(await list(), [last]);
});

/** A bot during a stream that greets; `personal` are the personal lines of Dave; the only English line is « Hello #name ». */
async function greetingBot(personal: string[]) {
  const b = await startTestCore();
  await b.observe(true);
  for (const { id } of (await b.core.callTool('list_salutation_lines', { language: 'en' })) as { id: number }[]) {
    await b.core.callTool('delete_salutation_line', { id });
  }
  await b.core.callTool('add_salutation_line', { language: 'en', text: 'Hello #name' });
  for (const text of personal) await b.core.callTool('add_salutation_line', { login: 'dave_streams', text });
  return b;
}

test('a raider is greeted at their first message, though they just had a shoutout, with another personal line', async () => {
  // Several times: the line of the shoutout is drawn at random.
  for (let i = 0; i < 10; i++) {
    const b = await greetingBot(['One: #twitch', 'Two: #twitch']);

    await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });
    await b.message(dave, 'hi all');

    assert.deepEqual(texts(b).sort(), ['One: https://twitch.tv/dave_streams', 'Two: https://twitch.tv/dave_streams']);
  }
});

test('a raider whose only personal line was their shoutout is greeted as a viewer without a personal line', async () => {
  const b = await greetingBot(['One: #twitch']);

  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });
  await b.message(dave, 'hi all');

  assert.deepEqual(texts(b), ['One: https://twitch.tv/dave_streams', 'Hello Dave_Streams']);
});

test('during a temporary scenario, that raider gets a line of the scenario', async () => {
  const b = await greetingBot(['One: #twitch']);
  await b.core.callTool('create_scenario', { name: 'noel' });
  const scenarios = (await b.core.callTool('list_scenarios', {})) as { name: string; themes: { id: number; name: string }[] }[];
  const theme = scenarios.find((s) => s.name === 'noel')!.themes.find((t) => t.name === 'salutations')!;
  await b.core.callTool('add_reply_line', { theme_id: theme.id, text: 'Merry #name' });
  await b.core.callTool('activate_scenario', { name: 'noel', ends_at: '2026-01-06T07:00:00Z' });

  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });
  await b.message(dave, 'hi all');

  assert.deepEqual(texts(b), ['One: https://twitch.tv/dave_streams', 'Merry Dave_Streams']);
});

test('a personal line without a link, left out of the shoutout, still greets the streamer', async () => {
  const b = await greetingBot(['Shall we dance, #name?']);

  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });
  await b.message(dave, 'hi all');

  assert.notEqual(newBotShoutout(texts(b)[0]!), -1, texts(b)[0]);
  assert.deepEqual(texts(b).slice(1), ['Shall we dance, Dave_Streams?']);
});

test('the same holds after a !so, whatever the case of the login, and for that streamer only', async () => {
  const b = await greetingBot(['One: #twitch']);
  await b.core.callTool('add_salutation_line', { login: 'vic', text: 'One: #twitch' });
  await b.core.callTool('set_switch', { name: 'salutations', on: false });
  await b.message(mod, '!so @DAVE_Streams');
  await b.core.callTool('set_switch', { name: 'salutations', on: true });

  await b.message(viewer, 'hi');
  await b.clock.advance(10_000);
  await b.message(dave, 'hi all');

  assert.deepEqual(texts(b).slice(1), ['One: https://twitch.tv/vic', 'Hello Dave_Streams']);
});

test('8 hours after the shoutout, its line can greet the streamer again', async () => {
  const b = await greetingBot(['One: #twitch']);
  await b.core.handle({ type: 'raid', raider: dave, viewerCount: 12 });

  await b.stayOnline(8 * 60);
  await b.message(dave, 'hi all');

  assert.deepEqual(texts(b), Array(2).fill('One: https://twitch.tv/dave_streams'));
});

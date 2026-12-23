import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { importCities } from '../src/features/geocoding.ts';
import { startTestCore, type TestBot } from './support/harness.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/worldcities-sample.csv', import.meta.url));

const HOUR = 60 * 60_000;
const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

/** A bot during a stream, whose only English line is `line`. */
async function liveBot(line = 'Hello #atname') {
  const bot = await startTestCore();
  await bot.observe(true);
  await onlyLines(bot, { language: 'en' }, [line]);
  return bot;
}

/** Replaces the lines of a language or a viewer, through the MCP tools. */
async function onlyLines(bot: TestBot, owner: { language?: string; login?: string }, texts: string[]) {
  const lines = (await bot.core.callTool('list_salutation_lines', owner)) as { id: number }[];
  for (const line of lines) await bot.core.callTool('delete_salutation_line', { id: line.id });
  for (const text of texts) await bot.core.callTool('add_salutation_line', { ...owner, text });
}

function texts(bot: TestBot): string[] {
  return bot.chat.sent.map((s) => s.text);
}

test("a viewer's first message is greeted; another within 8 hours of the salutation is not", async () => {
  const bot = await liveBot();

  await bot.message(alice, 'hi');
  await bot.clock.advance(8 * HOUR - 1);
  await bot.message(alice, 'still here');

  assert.deepEqual(texts(bot), ['Hello @Alice']);
});

test('a viewer is greeted again once 8 hours have passed since the salutation', async () => {
  const bot = await liveBot();

  await bot.message(alice, 'hi');
  await bot.clock.advance(8 * HOUR);
  await bot.message(alice, 'back again');

  assert.deepEqual(texts(bot), ['Hello @Alice', 'Hello @Alice']);
});

test('the line is personal if the viewer has one, else of the language of their country, else English', async () => {
  const bot = await liveBot();
  await onlyLines(bot, { language: 'fr' }, ['Salut #atname']);
  await onlyLines(bot, { login: 'Bob' }, ['Bob is in the house']);
  const bob = { id: '1002', login: 'bob', displayName: 'Bob' };
  const claire = { id: '1003', login: 'claire', displayName: 'Claire' };
  const jan = { id: '1004', login: 'jan', displayName: 'Jan' };
  const dora = { id: '1005', login: 'dora', displayName: 'Dora' };
  importCities(bot.db, SAMPLE, bot.clock.now());

  await bot.message(bob, '!from France');
  await bot.message(claire, '!from France');
  await bot.message(jan, '!from Japan');
  await bot.message(dora, 'hello');
  await bot.clock.advance(60_000);

  assert.deepEqual(texts(bot), ['Bob is in the house', 'Salut @Claire', 'Hello @Jan', 'Hello @Dora']);
});

const EMOTICONS = ['<3', '<3 <3 <3', 'KonCha', '^^', ';)', ':)', '', 'CurseLit', 'HeyGuys', 'ttcBot', 'ttcBot_SG', 'MrDestructoid'];
const FOLLOWS = [
  'follow',
  'please follow',
  'drop a follow',
  'be sure to follow',
  "it's super important to follow",
  'you must follow',
  'what are you waiting for? follow',
];

test('#atname, #icon and #follow are replaced at send time, one random pick each per line', async () => {
  const bot = await liveBot('Hi #ATNAME [#icon|#icon] [#follow|#Follow]');

  await bot.message(alice, 'hi');

  const [text] = texts(bot);
  const match = /^Hi @Alice \[(.*)\|(.*)\] \[(.*)\|(.*)\]$/.exec(text);
  assert.ok(match, text);
  const [, icon1, icon2, follow1, follow2] = match;
  assert.ok(EMOTICONS.includes(icon1), icon1);
  assert.equal(icon2, icon1);
  assert.ok(FOLLOWS.includes(follow1), follow1);
  assert.equal(follow2, follow1);
});

test('#name gives the display name without @, #atname the mention', async () => {
  const bot = await liveBot('Hello #Name / #ATNAME / #atnameis here / #nickname');

  await bot.message(alice, 'hi');

  assert.deepEqual(texts(bot), ['Hello Alice / @Alice / @Aliceis here / #nickname']);
});

test('the default language lines give the name without @', async () => {
  const bot = await startTestCore();
  await bot.observe(true);

  await bot.message(alice, 'hi');

  assert.match(texts(bot)[0], /Alice/);
  assert.doesNotMatch(texts(bot)[0], /@/);
});

test("#twitch in a salutation line gives the link to the viewer's channel", async () => {
  const bot = await liveBot('Hi #atname, see #twitch');
  await onlyLines(bot, { login: 'bob' }, ['Bob, your channel: #twitch!']);

  await bot.message({ id: '1001', login: 'Alice', displayName: 'Alice' }, 'hi');
  await bot.message({ id: '1002', login: 'bob', displayName: 'Bob' }, 'hey');
  await bot.clock.advance(60_000);

  assert.deepEqual(texts(bot), ['Hi @Alice, see https://twitch.tv/alice', 'Bob, your channel: https://twitch.tv/bob !']);
});

test('simultaneous salutations go out at least 10 seconds apart, each viewer once', async () => {
  const bot = await liveBot();
  const start = bot.clock.now();

  await bot.message(alice, 'hi');
  await bot.message({ id: '1002', login: 'bob', displayName: 'Bob' }, 'hey');
  await bot.message({ id: '1003', login: 'carol', displayName: 'Carol' }, 'yo');
  await bot.message({ id: '1002', login: 'bob', displayName: 'Bob' }, 'hey again');
  await bot.clock.advance(15_000);
  await bot.message({ id: '1004', login: 'dan', displayName: 'Dan' }, 'hello');
  await bot.clock.advance(60_000);

  assert.deepEqual(
    bot.chat.sent.map((s) => [s.at - start, s.text]),
    [
      [0, 'Hello @Alice'],
      [10_000, 'Hello @Bob'],
      [20_000, 'Hello @Carol'],
      [30_000, 'Hello @Dan'],
    ],
  );
});

test('the 8-hour delay counts from the salutation sent, not from the message', async () => {
  const bot = await liveBot();
  const bob = { id: '1002', login: 'bob', displayName: 'Bob' };

  await bot.message(alice, 'hi');
  await bot.message(bob, 'hey'); // queued, sent 10 s later
  await bot.clock.advance(8 * HOUR + 5_000);
  await bot.message(bob, 'back');

  assert.deepEqual(texts(bot), ['Hello @Alice', 'Hello @Bob']);
});

test('the switches are read and toggled through the MCP; offline salutations off by default, the others on', async () => {
  const bot = await startTestCore();
  const defaults = { salutations: true, offline_salutations: false, so_shoutout: true, raid_shoutout: true, replies: true };

  assert.deepEqual(await bot.core.callTool('get_switches', {}), defaults);
  assert.deepEqual(await bot.core.callTool('set_switch', { name: 'offline_salutations', on: true }), {
    ...defaults,
    offline_salutations: true,
  });
  await assert.rejects(bot.core.callTool('set_switch', { name: 'radio', on: true }), /Unknown switch/);
});

test('the salutations switch stops every salutation', async () => {
  const bot = await liveBot();
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });

  await bot.message(alice, 'hi');
  await bot.core.callTool('set_switch', { name: 'salutations', on: true });
  await bot.message({ id: '1002', login: 'bob', displayName: 'Bob' }, 'hey');

  assert.deepEqual(texts(bot), ['Hello @Bob']);
});

test('the offline salutations switch decides whether the bot greets outside a stream', async () => {
  const bot = await liveBot();
  await bot.observe(false);
  await bot.clock.advance(20 * 60_000);
  await bot.observe(false);

  await bot.message(alice, 'hi');
  await bot.core.callTool('set_switch', { name: 'offline_salutations', on: true });
  await bot.message({ id: '1002', login: 'bob', displayName: 'Bob' }, 'hey');

  assert.deepEqual(texts(bot), ['Hello @Bob']);
});

test('ignored bots are not greeted; the list is managed through the MCP', async () => {
  const bot = await liveBot();
  const moobot = { id: '2002', login: 'moobot', displayName: 'Moobot' };

  assert.deepEqual(await bot.core.callTool('list_ignored_bots', {}), [
    'nightbot',
    'songlistbot',
    'streamelements',
    'streamlabs',
  ]);
  await bot.core.callTool('add_ignored_bot', { login: '@MooBot' });
  await bot.core.callTool('remove_ignored_bot', { login: 'nightbot' });
  assert.deepEqual(await bot.core.callTool('list_ignored_bots', {}), [
    'moobot',
    'songlistbot',
    'streamelements',
    'streamlabs',
  ]);

  await bot.message({ id: '2001', login: 'streamelements', displayName: 'StreamElements' }, 'hi');
  await bot.message(moobot, 'beep');
  await bot.message({ id: '2003', login: 'nightbot', displayName: 'Nightbot' }, 'boop');

  assert.deepEqual(texts(bot), ['Hello @Nightbot']);
});

test('an MCP tool resets the salutation delay of a viewer', async () => {
  const bot = await liveBot();

  await bot.message(alice, 'hi');
  await bot.clock.advance(HOUR);
  assert.deepEqual(await bot.core.callTool('reset_salutation_delay', { login: '@Alice' }), { reset: true });
  await bot.message(alice, 'hi again');

  assert.deepEqual(texts(bot), ['Hello @Alice', 'Hello @Alice']);
  await assert.rejects(bot.core.callTool('reset_salutation_delay', { login: 'nobody' }), /Unknown viewer/);
});

test('salutation lines are listed, added and deleted through the MCP', async () => {
  const bot = await startTestCore();

  const fr = (await bot.core.callTool('list_salutation_lines', { language: 'FR' })) as { text: string }[];
  assert.equal(fr.length, 7);
  const added = (await bot.core.callTool('add_salutation_line', { login: '@Alice', text: ' Hey #name ' })) as {
    id: number;
  };
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { login: 'alice' }), [
    { id: added.id, login: 'alice', language: null, text: 'Hey #name' },
  ]);
  await bot.core.callTool('delete_salutation_line', { id: added.id });
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { login: 'alice' }), []);
  await assert.rejects(bot.core.callTool('delete_salutation_line', { id: added.id }), /No salutation line/);
  await assert.rejects(bot.core.callTool('add_salutation_line', { text: 'Hi' }), /login .* or language/);
});

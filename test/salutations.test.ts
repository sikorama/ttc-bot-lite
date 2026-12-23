import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { startCore } from '../src/core/core.ts';
import { features } from '../src/features/index.ts';
import { importCities } from '../src/features/geocoding.ts';
import { BOT_LOGIN, FakeChat, FakeClock, FakeDiscord, seededRandom, startTestCore, type TestBot } from './support/harness.ts';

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
  await onlyLines(bot, { language: 'ja' }, []);
  await onlyLines(bot, { login: 'Bob' }, ['Bob is in the house']);
  const bob = { id: '1002', login: 'bob', displayName: 'Bob' };
  const claire = { id: '1003', login: 'claire', displayName: 'Claire' };
  const jan = { id: '1004', login: 'jan', displayName: 'Jan' };
  const dora = { id: '1005', login: 'dora', displayName: 'Dora' };
  importCities(bot.db, SAMPLE, bot.clock.now());

  await bot.message(bob, 'hi');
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
  assert.equal(fr.length, 10);
  const added = (await bot.core.callTool('add_salutation_line', { login: '@Alice', text: ' Hey #name ' })) as {
    id: number;
  };
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { login: 'alice' }), [
    { id: added.id, login: 'alice', language: null, text: 'Hey #name', from_hour: null, to_hour: null },
  ]);
  await bot.core.callTool('delete_salutation_line', { id: added.id });
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { login: 'alice' }), []);
  await assert.rejects(bot.core.callTool('delete_salutation_line', { id: added.id }), /No salutation line/);
  await assert.rejects(bot.core.callTool('add_salutation_line', { text: 'Hi' }), /login .* or language/);
});

test('a language line can have a range of hours, shown in the list', async () => {
  const bot = await liveBot();
  await onlyLines(bot, { language: 'sv' }, []);

  const added = (await bot.core.callTool('add_salutation_line', {
    language: 'sv', text: 'God kväll #name', from_hour: 18, to_hour: 3,
  })) as { id: number };

  const expected = { id: added.id, login: null, language: 'sv', text: 'God kväll #name', from_hour: 18, to_hour: 3 };
  assert.deepEqual(added, expected);
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { language: 'sv' }), [expected]);
});

test('an invalid range of hours, or one on a personal line, is refused, adding nothing', async () => {
  const bot = await liveBot();
  const add = (args: Record<string, unknown>) => bot.core.callTool('add_salutation_line', { text: 'Hej', ...args });
  const sv = { language: 'sv' };

  await assert.rejects(add({ ...sv, from_hour: 5 }), /from_hour and to_hour/);
  await assert.rejects(add({ ...sv, to_hour: 5 }), /from_hour and to_hour/);
  await assert.rejects(add({ ...sv, from_hour: 5, to_hour: 24 }), /0 to 23/);
  await assert.rejects(add({ ...sv, from_hour: -1, to_hour: 5 }), /0 to 23/);
  await assert.rejects(add({ ...sv, from_hour: 5.5, to_hour: 8 }), /0 to 23/);
  await assert.rejects(add({ ...sv, from_hour: '5', to_hour: 8 }), /0 to 23/);
  await assert.rejects(add({ ...sv, from_hour: 5, to_hour: 5 }), /different/);
  await assert.rejects(add({ login: 'alice', from_hour: 5, to_hour: 12 }), /language line/);

  assert.deepEqual(await bot.core.callTool('list_salutation_lines', sv), []);
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { login: 'alice' }), []);
});

interface Hours {
  from_hour: number;
  to_hour: number;
}

async function addLine(bot: TestBot, language: string, text: string, hours?: Hours) {
  await bot.core.callTool('add_salutation_line', { language, text, ...hours });
}

/** A bot during a stream starting at `start`, with cities, one neutral English line and French lines with hours only. */
async function botWithFrenchHours(start: string) {
  const bot = await startTestCore(start);
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.observe(true);
  await onlyLines(bot, { language: 'en' }, ['Hello']);
  await onlyLines(bot, { language: 'fr' }, []);
  await addLine(bot, 'fr', 'Bonjour', { from_hour: 5, to_hour: 18 });
  await addLine(bot, 'fr', 'Bonsoir', { from_hour: 18, to_hour: 3 });
  return bot;
}

/** The salutation of a viewer who declares `place` as their first message, at `at`. */
async function salutationFrom(place: string, at: string): Promise<string | undefined> {
  const bot = await botWithFrenchHours(at);
  await bot.message(alice, `!from ${place}`);
  return texts(bot)[0];
}

test("a line with hours is used from its first hour to its last, excluded, in the viewer's local time, past midnight too", async () => {
  // Paris is at UTC+1 in January.
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T04:00:00Z'), 'Bonjour');
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T16:59:00Z'), 'Bonjour');
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T17:00:00Z'), 'Bonsoir');
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T23:30:00Z'), 'Bonsoir');
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T01:59:00Z'), 'Bonsoir');
});

test('when no line of the language suits the hour, the viewer gets a neutral English line', async () => {
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T02:00:00Z'), 'Hello');
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T03:59:00Z'), 'Hello');
});

test('the local time follows daylight saving time', async () => {
  assert.equal(await salutationFrom('Paris, France', '2026-01-05T16:30:00Z'), 'Bonjour');
  assert.equal(await salutationFrom('Paris, France', '2026-07-06T16:30:00Z'), 'Bonsoir');
});

test('viewers greeted at the same time each get the line of their own time zone', async () => {
  // 21:00 UTC: 21:00 in London, 15:00 in Austin, 16:00 in Montréal (English, no language of its own).
  const bot = await startTestCore('2026-01-05T21:00:00Z');
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.observe(true);
  await onlyLines(bot, { language: 'en' }, []);
  await addLine(bot, 'en', 'Afternoon #name', { from_hour: 12, to_hour: 16 });
  await addLine(bot, 'en', 'Late afternoon #name', { from_hour: 16, to_hour: 18 });
  await addLine(bot, 'en', 'Evening #name', { from_hour: 18, to_hour: 3 });

  await bot.message({ id: '1', login: 'lou' }, '!from London, United Kingdom');
  await bot.message({ id: '2', login: 'tex' }, '!from Austin, United States');
  await bot.message({ id: '3', login: 'mo' }, '!from Montréal, Canada');
  await bot.clock.advance(60_000);

  assert.deepEqual(texts(bot), ['Evening lou', 'Afternoon tex', 'Late afternoon mo']);
});

test('a viewer without a known city never gets a line with hours', async () => {
  // Evening everywhere in France; the French lines all have hours.
  assert.equal(await salutationFrom('France', '2026-01-05T20:00:00Z'), 'Hello');
  assert.equal(await salutationFrom('the moon', '2026-01-05T20:00:00Z'), 'Hello');

  const bot = await botWithFrenchHours('2026-01-05T20:00:00Z');
  await addLine(bot, 'en', 'Evening', { from_hour: 0, to_hour: 23 });
  await bot.message(alice, 'hi');
  assert.deepEqual(texts(bot), ['Hello']);
});

test('the hour is the one at which the salutation is sent, not the one of the message', async () => {
  const bot = await botWithFrenchHours('2026-01-05T16:59:55Z');

  await bot.message({ id: '1', login: 'bob' }, 'hi');
  await bot.message(alice, '!from Paris, France');
  await bot.clock.advance(10_000);

  assert.deepEqual(texts(bot), ['Hello', 'Bonsoir']);
});

const NEUTRAL = Array.from({ length: 8 }, (_, i) => `neutral ${i}`);
const MORNING = ['morning 0', 'morning 1'];
const PERSONAL = ['personal 0', 'personal 1'];
const SCENARIO = ['scenario 0', 'scenario 1', 'scenario 2'];

/**
 * A bot during a stream, at 8:00 in Paris, with French and English lines
 * (neutral and of the morning), and personal lines for bob. The random
 * source is the same at each run.
 */
async function botWithAllLines() {
  const bot = await startTestCore('2026-01-05T07:00:00Z', { replyDelayMs: [0, 0], random: seededRandom() });
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.observe(true);
  for (const language of ['fr', 'en']) {
    await onlyLines(bot, { language }, NEUTRAL.map((text) => `${language} ${text}`));
    for (const text of MORNING) await addLine(bot, language, `${language} ${text}`, { from_hour: 5, to_hour: 12 });
  }
  await onlyLines(bot, { login: 'bob' }, PERSONAL);
  return bot;
}

async function startScenario(bot: TestBot) {
  await bot.core.callTool('create_scenario', { name: 'noel' });
  const scenarios = (await bot.core.callTool('list_scenarios', {})) as {
    name: string;
    themes: { id: number; name: string }[];
  }[];
  const theme = scenarios.find((s) => s.name === 'noel')!.themes.find((t) => t.name === 'salutations')!;
  for (const text of SCENARIO) await bot.core.callTool('add_reply_line', { theme_id: theme.id, text });
  await bot.core.callTool('activate_scenario', { name: 'noel', ends_at: '2026-01-06T07:00:00Z' });
}

/** Greets the viewer 400 times and gives the share of each kind of line (the text without its number). */
async function shares(bot: TestBot, viewer: { id: string; login: string }): Promise<Record<string, number>> {
  const before = bot.chat.sent.length;
  for (let i = 0; i < 400; i++) {
    await bot.message(viewer, 'hi');
    await bot.clock.advance(10_000);
    await bot.core.callTool('reset_salutation_delay', { login: viewer.login });
  }
  const sent = texts(bot).slice(before);
  assert.equal(sent.length, 400);
  const counts: Record<string, number> = {};
  for (const text of sent) {
    const kind = text.replace(/ \d$/, '');
    counts[kind] = (counts[kind] ?? 0) + 1 / 400;
  }
  return counts;
}

/** The declaration of a place, out of the salutations counted next. */
async function declare(bot: TestBot, viewer: { id: string; login: string }, place: string) {
  await bot.message(viewer, `!from ${place}`);
  await bot.clock.advance(10_000);
  await bot.core.callTool('reset_salutation_delay', { login: viewer.login });
}

function assertShares(actual: Record<string, number>, expected: Record<string, number>) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const [kind, share] of Object.entries(expected)) {
    assert.ok(Math.abs(actual[kind]! - share) < 0.07, `${kind}: ${actual[kind]} instead of ${share}`);
  }
}

const bobby = { id: '1002', login: 'bob' };
const lea = { id: '1003', login: 'lea' };

test('lines of the hour and neutral lines are used equally often, however many there are of each', async () => {
  const bot = await botWithAllLines();
  await declare(bot, lea, 'Paris, France');

  assertShares(await shares(bot, lea), { 'fr morning': 0.5, 'fr neutral': 0.5 });
});

test('a viewer of a known country with personal lines gets one of them 80 % of the time, else a line of their language', async () => {
  const bot = await botWithAllLines();
  await declare(bot, bobby, 'Paris, France');

  assertShares(await shares(bot, bobby), { personal: 0.8, 'fr morning': 0.1, 'fr neutral': 0.1 });
});

test('the same holds during a temporary scenario, whose lines do not go to viewers with personal lines', async () => {
  const bot = await botWithAllLines();
  await startScenario(bot);
  await declare(bot, bobby, 'France');

  assertShares(await shares(bot, bobby), { personal: 0.8, 'fr neutral': 0.2 });
});

test('a viewer with personal lines but no known country always gets one of them', async () => {
  const bot = await botWithAllLines();
  assertShares(await shares(bot, bobby), { personal: 1 });

  await declare(bot, bobby, 'the moon');
  assertShares(await shares(bot, bobby), { personal: 1 });
});

test('during a temporary scenario, a viewer of a known country gets a line of their language half of the time', async () => {
  const bot = await botWithAllLines();
  await startScenario(bot);
  await declare(bot, lea, 'France');

  assertShares(await shares(bot, lea), { scenario: 0.5, 'fr neutral': 0.5 });
});

test('during a temporary scenario, a viewer without a known country gets a line of the scenario', async () => {
  const bot = await botWithAllLines();
  await startScenario(bot);
  assertShares(await shares(bot, lea), { scenario: 1 });

  await declare(bot, lea, 'the moon');
  assertShares(await shares(bot, lea), { scenario: 1 });
});

test('outside a scenario, a viewer who forgot their place gets neutral English lines again', async () => {
  const bot = await botWithAllLines();
  await declare(bot, lea, 'Paris, France');
  await bot.message(lea, '!forget');
  await bot.clock.advance(10_000);
  await bot.core.callTool('reset_salutation_delay', { login: 'lea' });

  assertShares(await shares(bot, lea), { 'en neutral': 1 });
});

/** Greets the viewers in turn, `times` salutations in all. */
async function greetInTurn(bot: TestBot, viewers: { id: string; login: string }[], times: number): Promise<string[]> {
  const before = bot.chat.sent.length;
  for (let i = 0; i < times; i++) {
    const viewer = viewers[i % viewers.length]!;
    await bot.message(viewer, 'hi');
    await bot.clock.advance(10_000);
    await bot.core.callTool('reset_salutation_delay', { login: viewer.login });
  }
  return texts(bot).slice(before);
}

function assertNoRepeat(sent: string[]) {
  for (let i = 1; i < sent.length; i++) assert.notEqual(sent[i], sent[i - 1], `salutation ${i}`);
}

test('the line just sent is not sent again, to the same viewer or to another, whatever its kind', async () => {
  const bot = await botWithAllLines();
  await declare(bot, bobby, 'Paris, France');
  await declare(bot, lea, 'Paris, France');
  const zoe = { id: '1004', login: 'zoe' };

  assertNoRepeat(await greetInTurn(bot, [lea, bobby, lea, zoe], 200));
  await startScenario(bot);
  assertNoRepeat(await greetInTurn(bot, [lea, zoe, bobby, bobby], 200));
});

test('two viewers greeted with the same line are a repetition, though their names differ', async () => {
  const bot = await liveBot('Hello #name');
  await bot.core.callTool('add_salutation_line', { language: 'en', text: 'Welcome #name' });

  const sent = await greetInTurn(bot, [lea, bobby], 40);

  assertNoRepeat(sent.map((text) => text.split(' ')[0]!));
});

test('when the only line of the hour was just sent, a neutral line of the language replaces it', async () => {
  const bot = await botWithFrenchHours('2026-01-05T07:00:00Z');
  await declare(bot, lea, 'Paris, France');
  await addLine(bot, 'fr', 'Salut');

  const sent = await greetInTurn(bot, [lea], 10);

  assertNoRepeat(sent);
  assert.deepEqual([...new Set(sent)].sort(), ['Bonjour', 'Salut']);
});

interface Line {
  id: number;
  login: string | null;
  language: string | null;
  text: string;
  from_hour: number | null;
  to_hour: number | null;
}

const linesOf = (lines: Line[], language: string) =>
  lines.filter((l) => l.language === language).map((l) => [l.text, l.from_hour, l.to_hour]);

test('a new bot has lines of the morning, the afternoon and the evening, and no line for several of them', async () => {
  const bot = await startTestCore();
  const lines = (await bot.core.callTool('list_salutation_lines', {})) as Line[];

  assert.deepEqual(linesOf(lines, 'nl'), [
    ['Hoi #atname #icon', null, null],
    ['Welkom #atname #icon', null, null],
    ['Goedemorgen #atname #icon', 5, 12],
    ['Goedemiddag #atname #icon', 12, 18],
    ['Goedenavond #atname #icon', 18, 3],
  ]);
  assert.deepEqual(linesOf(lines, 'es'), [
    ['Hola #name', null, null],
    ['Buenos días #atname #icon', 5, 12],
    ['Buenas tardes #atname #icon', 12, 20],
    ['Buenas noches #atname #icon', 20, 3],
  ]);
  assert.ok(!lines.some((l) => l.text.includes('Bonjour / Bonsoir')));
});

test('updating a bot gives their hours to the lines it has, adds those it lacks and leaves the others alone', async () => {
  const clock = new FakeClock(Date.parse('2026-01-05T20:00:00Z'));
  const db = new Database(':memory:');
  const deps = { clock, chat: new FakeChat(clock), discord: new FakeDiscord(clock), db, botLogin: BOT_LOGIN };
  const before = features.map((f) => ({ ...f, migrations: f.migrations?.filter((m) => m.id !== 'salutations-002') }));
  await startCore({ ...deps, features: before });
  const insert = db.prepare("INSERT INTO salutation_lines (login, language, text, added_at) VALUES (?, ?, ?, '2026-01-01')");
  insert.run(null, 'en', 'Good Evening!  #atname #icon');
  insert.run(null, 'fr', 'Bonsoir #atname ! #icon');
  insert.run(null, 'fr', 'Bonsoir la compagnie');
  insert.run('bob', null, 'Bonsoir #atname ! #icon');

  const core = await startCore(deps);

  const lines = (await core.callTool('list_salutation_lines', {})) as Line[];
  const named = (text: string) =>
    lines.filter((l) => l.text === text).map((l) => [l.login ?? l.language, l.from_hour, l.to_hour]);
  assert.deepEqual(named('Good Evening!  #atname #icon'), [['en', 18, 3]]);
  assert.deepEqual(named('Good Morning! #atname #icon'), [['en', 5, 12]]);
  assert.deepEqual(named('Bonsoir #atname ! #icon'), [['fr', 18, 3], ['bob', null, null]]);
  assert.deepEqual(named('Bonsoir la compagnie'), [['fr', null, null]]);
  assert.deepEqual(named('Salut #name #icon'), [['fr', null, null]]);
  assert.deepEqual(named('Bonjour / Bonsoir #name #icon'), []);
  assert.deepEqual(named('Buenos días / Buenas tardes #name #icon'), []);
});

test('Dutch, Polish, Latin American and Monegasque viewers are greeted in their language', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.observe(true);
  await onlyLines(bot, { language: 'es' }, ['Hola']);
  await onlyLines(bot, { language: 'fr' }, ['Salut']);

  const places = ['Netherlands', 'Poland', 'Peru', 'Cuba', 'Monaco'];
  for (const [i, country] of places.entries()) {
    await bot.message({ id: `${i}`, login: `viewer${i}` }, `!from ${country}`);
    await bot.clock.advance(10_000);
  }

  const [dutch, polish, ...others] = texts(bot);
  assert.match(dutch!, /^(Hoi|Welkom) @viewer0/);
  assert.match(polish!, /^(Cześć|Witaj) @viewer1/);
  assert.deepEqual(others, ['Hola', 'Hola', 'Salut']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { startCore } from '../src/core/core.ts';
import { features } from '../src/features/index.ts';
import { importCities } from '../src/features/geocoding.ts';
import { BOT_LOGIN, FakeChat, FakeClock, FakeDiscord, FakeTwitch, FakeYoutube, startTestCore, type TestBot } from './support/harness.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/worldcities-sample.csv', import.meta.url));

const HOUR = 60 * 60_000;
const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

/** A bot during a stream starting at `start`, with the sample cities; `random` is its source of picks. */
async function botWithCities(start?: string, random?: () => number) {
  const bot = await startTestCore(start, { replyDelayMs: [0, 0], random });
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.observe(true);
  return bot;
}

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
  const bot = await botWithCities(undefined, () => 0);
  await onlyLines(bot, { language: 'en' }, ['Hello #atname']);
  await onlyLines(bot, { language: 'fr' }, ['Salut #atname']);
  await onlyLines(bot, { language: 'ja' }, []);
  await onlyLines(bot, { login: 'Bob' }, ['Bob is in the house']);
  const bob = { id: '1002', login: 'bob', displayName: 'Bob' };
  const claire = { id: '1003', login: 'claire', displayName: 'Claire' };
  const jan = { id: '1004', login: 'jan', displayName: 'Jan' };
  const dora = { id: '1005', login: 'dora', displayName: 'Dora' };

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

/** A bot with one neutral English line and French lines with hours only. */
async function botWithFrenchHours(start: string, random?: () => number) {
  const bot = await botWithCities(start, random);
  await onlyLines(bot, { language: 'en' }, ['Hello']);
  await onlyLines(bot, { language: 'fr' }, []);
  await addLine(bot, 'fr', 'Bonjour', { from_hour: 5, to_hour: 18 });
  await addLine(bot, 'fr', 'Bonsoir', { from_hour: 18, to_hour: 3 });
  return bot;
}

/** The salutations of viewers of Paris, a new one at each of these instants, in order. */
async function parisSalutations(...instants: string[]): Promise<string[]> {
  const bot = await botWithFrenchHours(instants[0]!, () => 0);
  for (const [i, at] of instants.entries()) {
    await bot.clock.advance(Date.parse(at) - bot.clock.now());
    await bot.observe(true);
    await bot.message({ id: `${i}`, login: `viewer${i}` }, '!from Paris, France');
  }
  return texts(bot);
}

test("a line with hours is used from its first hour to its last, excluded, in the viewer's local time, past midnight too", async () => {
  // Paris is at UTC+1 in January. Between 3:00 and 5:00 no French line suits: neutral English.
  assert.deepEqual(
    await parisSalutations(
      '2026-01-05T01:59:00Z',
      '2026-01-05T02:00:00Z',
      '2026-01-05T03:59:00Z',
      '2026-01-05T04:00:00Z',
      '2026-01-05T16:59:00Z',
    ),
    ['Bonsoir', 'Hello', 'Hello', 'Bonjour', 'Bonjour'],
  );
  // Another bot: after a « Bonjour », the rule against repetition would hide one sent too late.
  assert.deepEqual(await parisSalutations('2026-01-05T17:00:00Z', '2026-01-05T23:30:00Z'), ['Bonsoir', 'Bonsoir']);
});

test('the local time follows daylight saving time', async () => {
  assert.deepEqual(await parisSalutations('2026-01-05T16:30:00Z'), ['Bonjour']);
  assert.deepEqual(await parisSalutations('2026-07-06T16:30:00Z'), ['Bonsoir']);
});

test('viewers greeted at the same time each get the line of their own time zone', async () => {
  // 21:00 UTC: 21:00 in London, 15:00 in Austin, 16:00 in Montréal (English, no language of its own).
  const bot = await botWithCities('2026-01-05T21:00:00Z');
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
  const bot = await botWithFrenchHours('2026-01-05T20:00:00Z');
  await addLine(bot, 'en', 'Evening', { from_hour: 0, to_hour: 23 });

  await bot.message({ id: '1', login: 'lou' }, '!from France');
  await bot.message({ id: '2', login: 'neil' }, '!from the moon');
  await bot.message(alice, 'hi');
  await bot.clock.advance(20_000);

  assert.deepEqual(texts(bot), ['Hello', 'Hello', 'Hello']);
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
 * (neutral and of the morning), and personal lines for bob. Its source of
 * picks gives `dice.value` until the test changes it.
 */
async function botWithAllLines() {
  const dice = { value: 0 };
  const bot = await botWithCities('2026-01-05T07:00:00Z', () => dice.value);
  for (const language of ['fr', 'en']) {
    await onlyLines(bot, { language }, NEUTRAL.map((text) => `${language} ${text}`));
    for (const text of MORNING) await addLine(bot, language, `${language} ${text}`, { from_hour: 5, to_hour: 12 });
  }
  await onlyLines(bot, { login: 'bob' }, PERSONAL);
  return { ...bot, dice };
}

type BotWithDice = Awaited<ReturnType<typeof botWithAllLines>>;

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

interface Viewer {
  id: string;
  login: string;
}

/** Greets the viewer now, whatever their delay, and gives the line. */
async function greet(bot: TestBot, viewer: Viewer, text = 'hi'): Promise<string> {
  const before = bot.chat.sent.length;
  await bot.message(viewer, text);
  await bot.clock.advance(10_000);
  await bot.core.callTool('reset_salutation_delay', { login: viewer.login });
  const sent = texts(bot).slice(before);
  assert.equal(sent.length, 1);
  return sent[0]!;
}

/** The kind of line (its text without its number) the viewer gets for each value of the random source. */
async function kinds(bot: BotWithDice, viewer: Viewer, values: number[]): Promise<string[]> {
  const result: string[] = [];
  for (const value of values) {
    bot.dice.value = value;
    result.push((await greet(bot, viewer)).replace(/ \d$/, ''));
  }
  return result;
}

const bobby = { id: '1002', login: 'bob' };
const lea = { id: '1003', login: 'lea' };

test('lines of the hour and neutral lines are used equally often, however many there are of each', async () => {
  const bot = await botWithAllLines();
  await greet(bot, lea, '!from Paris, France');

  assert.deepEqual(await kinds(bot, lea, [0, 0.49, 0.5, 0.99]), ['fr morning', 'fr morning', 'fr neutral', 'fr neutral']);
});

test('when only neutral lines suit, they are of the language of the viewer half of the time, else English', async () => {
  const bot = await botWithAllLines();
  await greet(bot, lea, '!from France');
  await greet(bot, bobby, '!from France');

  assert.deepEqual(await kinds(bot, lea, [0, 0.49, 0.5, 0.99]), ['fr neutral', 'fr neutral', 'en neutral', 'en neutral']);
  assert.deepEqual(await kinds(bot, bobby, [0.79, 0.8]), ['personal', 'en neutral']);
});

test('the same holds in a known city at an hour that no line with hours suits', async () => {
  const bot = await botWithAllLines();
  await greet(bot, lea, '!from Paris, France');
  await bot.clock.advance(20 * HOUR); // 4:00 in Paris
  await bot.observe(true);

  assert.deepEqual(await kinds(bot, lea, [0.49, 0.5]), ['fr neutral', 'en neutral']);
});

test('a viewer of a known country with personal lines gets one of them 80 % of the time, else a line of their language', async () => {
  const bot = await botWithAllLines();
  await greet(bot, bobby, '!from Paris, France');

  assert.deepEqual(await kinds(bot, bobby, [0, 0.79, 0.8, 0.99]), ['personal', 'personal', 'fr neutral', 'fr neutral']);
});

test('the same holds during a temporary scenario, whose lines do not go to viewers with personal lines', async () => {
  const bot = await botWithAllLines();
  await startScenario(bot);
  await greet(bot, bobby, '!from Paris, France');

  assert.deepEqual(await kinds(bot, bobby, [0, 0.79, 0.8, 0.99]), ['personal', 'personal', 'fr neutral', 'fr neutral']);
});

test('a viewer with personal lines but no known country always gets one of them', async () => {
  const bot = await botWithAllLines();
  assert.deepEqual(await kinds(bot, bobby, [0, 0.99]), ['personal', 'personal']);

  await greet(bot, bobby, '!from the moon');
  assert.deepEqual(await kinds(bot, bobby, [0, 0.99]), ['personal', 'personal']);
});

test('during a temporary scenario, a viewer of a known country gets a line of their language half of the time', async () => {
  const bot = await botWithAllLines();
  await startScenario(bot);
  await greet(bot, lea, '!from Paris, France');

  assert.deepEqual(await kinds(bot, lea, [0, 0.49, 0.5, 0.99]), ['scenario', 'scenario', 'fr neutral', 'fr neutral']);
});

test('during a temporary scenario, a viewer without a known country gets a line of the scenario', async () => {
  const bot = await botWithAllLines();
  await startScenario(bot);
  assert.deepEqual(await kinds(bot, lea, [0, 0.99]), ['scenario', 'scenario']);

  await greet(bot, lea, '!from the moon');
  assert.deepEqual(await kinds(bot, lea, [0, 0.99]), ['scenario', 'scenario']);
});

test('outside a scenario, a viewer who forgot their place gets neutral English lines again', async () => {
  const bot = await botWithAllLines();
  await greet(bot, lea, '!from Paris, France');
  await bot.message(lea, '!forget'); // greeted, and told that it is done
  await bot.clock.advance(10_000);
  await bot.core.callTool('reset_salutation_delay', { login: 'lea' });

  assert.deepEqual(await kinds(bot, lea, [0, 0.99]), ['en neutral', 'en neutral']);
});

// In the tests below the source of picks always gives 0: without the rule, the same line would come back each time.

test('the line just sent is not sent again, to the same viewer or to another, whatever its kind', async () => {
  const bot = await botWithAllLines();
  const zoe = { id: '1004', login: 'zoe' };

  assert.equal(await greet(bot, lea, '!from Paris, France'), 'fr morning 0');
  assert.equal(await greet(bot, lea), 'fr morning 1');
  assert.equal(await greet(bot, bobby), 'personal 0');
  assert.equal(await greet(bot, bobby), 'personal 1');
  assert.equal(await greet(bot, zoe), 'en neutral 0');
  assert.equal(await greet(bot, alice), 'en neutral 1');
  await startScenario(bot);
  assert.equal(await greet(bot, zoe), 'scenario 0');
  assert.equal(await greet(bot, alice), 'scenario 1');
});

test('two viewers greeted with the same line are a repetition, though their names differ', async () => {
  const bot = await botWithCities(undefined, () => 0);
  await onlyLines(bot, { language: 'en' }, ['Hello #name', 'Welcome #name']);

  assert.equal(await greet(bot, lea), 'Hello lea');
  assert.equal(await greet(bot, bobby), 'Welcome bob');
});

test('when the only line of the hour was just sent, a neutral line of the language replaces it', async () => {
  const bot = await botWithFrenchHours('2026-01-05T07:00:00Z', () => 0);
  await addLine(bot, 'fr', 'Salut');

  assert.equal(await greet(bot, lea, '!from Paris, France'), 'Bonjour');
  assert.equal(await greet(bot, lea), 'Salut');
  assert.equal(await greet(bot, lea), 'Bonjour');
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
  const neutral = (language: string) => linesOf(lines, language).filter(([, from]) => from === null);
  assert.deepEqual(neutral('it'), [['Ciao #atname! #icon', null, null]]);
  assert.deepEqual(neutral('tr'), [['Merhaba! #atname #icon', null, null]]);
});

test('updating a bot gives their hours to the lines it has, adds those it lacks and leaves the others alone', async () => {
  const clock = new FakeClock(Date.parse('2026-01-05T20:00:00Z'));
  const db = new Database(':memory:');
  const deps = { clock, chat: new FakeChat(clock), discord: new FakeDiscord(clock), youtube: new FakeYoutube(), twitch: new FakeTwitch(), log() {}, db, botLogin: BOT_LOGIN };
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
  const bot = await botWithCities(undefined, () => 0);
  await onlyLines(bot, { language: 'es' }, ['Hola']);
  await onlyLines(bot, { language: 'fr' }, ['Salut']);

  const places = ['Netherlands', 'Poland', 'Peru', 'Monaco', 'Cuba'];
  for (const [i, country] of places.entries()) {
    await bot.message({ id: `${i}`, login: `viewer${i}` }, `!from ${country}`);
    await bot.clock.advance(10_000);
  }

  const [dutch, polish, ...others] = texts(bot);
  assert.match(dutch!, /^(Hoi|Welkom) @viewer0/);
  assert.match(polish!, /^(Cześć|Witaj) @viewer1/);
  assert.deepEqual(others, ['Hola', 'Salut', 'Hola']);
});

/** A bot during a stream with its own salutation delay and share; `dice.value` is what its source of picks gives. */
async function unhurriedBot(value = 0, replyDelayMs: [number, number] = [0, 0]) {
  const dice = { value };
  const bot = await startTestCore(undefined, {
    replyDelayMs,
    salutationDelayMs: undefined,
    salutationShare: undefined,
    random: () => dice.value,
  });
  await bot.observe(true);
  await onlyLines(bot, { language: 'en' }, ['Hello #name']);
  return Object.assign(bot, { dice });
}

test('a salutation comes 30 seconds to 2 minutes after the message', async () => {
  const bot = await unhurriedBot();
  const start = bot.clock.now();

  await bot.message(alice, 'hi');
  bot.dice.value = 0.4999;
  await bot.message({ id: '1002', login: 'bob', displayName: 'Bob' }, 'hey');
  await bot.clock.advance(5 * 60_000);

  assert.deepEqual(
    bot.chat.sent.map((s) => [Math.round((s.at - start) / 1000), s.text]),
    [[30, 'Hello Alice'], [75, 'Hello Bob']],
  );
});

const WAIT = 5 * 60_000;

test('one viewer in two is greeted, drawn once: one left out is not drawn again within 8 hours, even after a restart', async () => {
  const bot = await unhurriedBot(0.5);

  await bot.message(alice, 'hi');
  await bot.clock.advance(WAIT);
  bot.dice.value = 0.49;
  await bot.message(alice, 'still here');
  await bot.restart();
  await bot.message(alice, 'and here');
  await bot.clock.advance(WAIT);
  assert.deepEqual(texts(bot), []);

  await bot.message({ id: '1002', login: 'bob', displayName: 'Bob' }, 'hey');
  await bot.clock.advance(WAIT);
  assert.deepEqual(texts(bot), ['Hello Bob']);

  await bot.clock.advance(8 * HOUR);
  await bot.observe(true);
  await bot.message(alice, 'back');
  await bot.clock.advance(WAIT);
  assert.deepEqual(texts(bot), ['Hello Bob', 'Hello Alice']);
});

test('a viewer who has raided the channel is always greeted, even one left out before their raid', async () => {
  const bot = await unhurriedBot(0.99);
  const raid = () => bot.core.handle({ type: 'raid', raider: alice, viewerCount: 12 });
  await bot.core.callTool('set_switch', { name: 'raid_shoutout', on: false });

  await bot.message(alice, 'hi');
  await bot.clock.advance(WAIT);
  assert.deepEqual(texts(bot), []);

  await raid();
  await bot.message(alice, 'hi again');
  await bot.clock.advance(WAIT);
  assert.deepEqual(texts(bot), ['Hello Alice']);
});

test('nothing is sent when salutations are switched off or the stream ends during the wait', async () => {
  const off = await unhurriedBot();
  await off.message(alice, 'hi');
  await off.core.callTool('set_switch', { name: 'salutations', on: false });
  await off.clock.advance(WAIT);
  assert.deepEqual(texts(off), []);

  const over = await unhurriedBot();
  await over.clock.advance(15 * 60_000 - 1000);
  await over.message(alice, 'hi');
  await over.clock.advance(1000);
  await over.observe(false);
  await over.clock.advance(WAIT);
  assert.deepEqual(texts(over), []);
});

test('the reply to a viewer who addresses the bot during the wait is their salutation', async () => {
  const bot = await unhurriedBot();
  await bot.message(alice, 'hi');
  await bot.clock.advance(10_000);
  await bot.message(alice, 'thanks @ttcbot');
  await bot.clock.advance(WAIT);

  assert.equal(texts(bot).length, 1);
  assert.doesNotMatch(texts(bot)[0]!, /^Hello/);
});

test('after a reset of their delay, a viewer is greeted for sure, even one left out by the draw', async () => {
  const bot = await unhurriedBot(0.99);
  const reset = () => bot.core.callTool('reset_salutation_delay', { login: 'alice' });

  await bot.message(alice, 'hi');
  assert.deepEqual(await reset(), { reset: true });
  await bot.message(alice, 'hi again');
  await bot.clock.advance(WAIT);
  assert.deepEqual(texts(bot), ['Hello Alice']);
  assert.deepEqual(await reset(), { reset: true });
  assert.deepEqual(await reset(), { reset: false });
});

test('a reply due at the very moment of the salutation is sent alone', async () => {
  const bot = await unhurriedBot(0, [20_000, 20_000]);
  await bot.message(alice, 'hi'); // to be greeted 30 seconds later
  await bot.clock.advance(10_000);
  await bot.message(alice, 'thanks @ttcbot');
  await bot.clock.advance(WAIT);

  assert.equal(texts(bot).length, 1);
  assert.doesNotMatch(texts(bot)[0]!, /^Hello/);
});

test('a reset says that nothing kept the viewer from a salutation once the draw against them has expired', async () => {
  const bot = await unhurriedBot(0.99);
  await bot.message(alice, 'hi');
  await bot.clock.advance(8 * HOUR);

  assert.deepEqual(await bot.core.callTool('reset_salutation_delay', { login: 'alice' }), { reset: false });
});

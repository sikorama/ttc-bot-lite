import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore, type TestBot } from './support/harness.ts';

const MINUTE = 60_000;
const alice = { id: '1001', login: 'alice', displayName: 'Alice' };
const bob = { id: '1002', login: 'bob', displayName: 'Bob' };

interface ThemeInfo {
  id: number;
  name: string;
  keywords: string[];
  lines: { id: number; text: string }[];
}
interface ScenarioInfo {
  name: string;
  permanent: boolean;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  themes: ThemeInfo[];
}

async function liveBot(start?: string) {
  const bot = await startTestCore(start);
  await bot.observe(true);
  return bot;
}

const call = (bot: TestBot, name: string, args: Record<string, unknown> = {}) => bot.core.callTool(name, args);
const texts = (bot: TestBot) => bot.chat.sent.map((s) => s.text);

async function scenario(bot: TestBot, name: string): Promise<ScenarioInfo> {
  const all = (await call(bot, 'list_scenarios')) as ScenarioInfo[];
  const found = all.find((s) => s.name === name);
  assert.ok(found, `scenario ${name}`);
  return found;
}

async function themeId(bot: TestBot, scenarioName: string, theme: string): Promise<number> {
  const found = (await scenario(bot, scenarioName)).themes.find((t) => t.name === theme);
  assert.ok(found, `theme ${theme}`);
  return found.id;
}

/** An active scenario « noel » until 23:00, with a theme « cadeaux » and the given lines. */
async function christmas(bot: TestBot, lines: { cadeaux?: string[]; default?: string[]; salutations?: string[] }) {
  await call(bot, 'create_scenario', { name: 'noel' });
  await call(bot, 'save_theme', { scenario: 'noel', name: 'cadeaux', keywords: ['gift', 'santa claus'] });
  for (const [theme, items] of Object.entries(lines)) {
    for (const text of items) await call(bot, 'add_reply_line', { theme_id: await themeId(bot, 'noel', theme), text });
  }
  await call(bot, 'activate_scenario', { name: 'noel', ends_at: '2026-01-05T23:00:00Z' });
}

test('the active temporary scenario answers by theme, then with its default line', async () => {
  const bot = await liveBot();
  await christmas(bot, { cadeaux: ['Ho ho ho #name'], default: ['Merry Christmas #name'] });

  await bot.message(alice, '@ttcbot, is Santa Claus real?');
  await bot.message(bob, '@ttcbot, tell me something');
  await bot.clock.advance(10_000);

  assert.equal(texts(bot)[0], 'Ho ho ho Alice');
  await bot.clock.advance(MINUTE);
  await bot.message(bob, '@ttcbot, tell me something');
  assert.equal(texts(bot).at(-1), 'Merry Christmas Bob');
});

test('a theme unknown to the temporary scenario is looked up in « base » before the default line', async () => {
  const bot = await liveBot();
  await christmas(bot, { default: ['Merry Christmas #name'] });

  await bot.message(alice, 'thanks @ttcbot');

  assert.match(texts(bot)[0]!, /^(Thank youuuu Alice|Alice <3)/);
});

test('the theme with the most keywords wins', async () => {
  const bot = await liveBot();
  await christmas(bot, { cadeaux: ['Ho ho ho #name'] });
  const base = { scenario: 'noel', name: 'neige', keywords: ['snow', 'cold', 'gift'] };
  await call(bot, 'save_theme', base);
  await call(bot, 'add_reply_line', { theme_id: await themeId(bot, 'noel', 'neige'), text: 'Brrr #name' });

  await bot.message(alice, '@ttcbot a gift in the cold snow');

  assert.deepEqual(texts(bot), ['Brrr Alice']);
});

test('a temporary scenario stops at its end date; « base » takes over', async () => {
  const bot = await liveBot();
  await christmas(bot, { default: ['Merry Christmas #name'], salutations: ['Jingle #name'] });

  await bot.stayOnline(3 * 60);
  await bot.message(alice, '@ttcbot tell me something');

  assert.equal((await scenario(bot, 'noel')).active, false);
  assert.match(texts(bot)[0]!, /only a bot|nice bot|eep boop/);
});

test('activating a temporary scenario replaces the one that was active; it can be stopped', async () => {
  const bot = await liveBot();
  await christmas(bot, {});
  await call(bot, 'create_scenario', { name: 'anniversaire' });

  await call(bot, 'activate_scenario', { name: 'anniversaire', ends_at: '2026-01-06T00:00:00Z' });
  assert.equal((await scenario(bot, 'noel')).active, false);
  assert.equal((await scenario(bot, 'anniversaire')).active, true);

  await call(bot, 'stop_scenario');
  assert.equal((await scenario(bot, 'anniversaire')).active, false);
  assert.equal((await scenario(bot, 'base')).active, true);
});

test('a viewer is greeted with a salutation line of the temporary scenario, unless they have a personal line', async () => {
  const bot = await liveBot();
  await christmas(bot, { salutations: ['Jingle #name'] });
  await call(bot, 'add_salutation_line', { login: 'bob', text: 'Bob!' });

  await bot.message(alice, 'hi');
  await bot.message(bob, 'hi');
  await bot.clock.advance(10_000);

  assert.deepEqual(texts(bot), ['Jingle Alice', 'Bob!']);
});

test('a theme with several lines does not give the same line twice in a row', async () => {
  const bot = await liveBot();
  await christmas(bot, { cadeaux: ['One', 'Two'] });

  for (let i = 0; i < 8; i++) {
    await bot.message(alice, '@ttcbot gift');
    await bot.stayOnline(2);
  }

  const sent = texts(bot);
  assert.equal(sent.length, 8);
  for (let i = 1; i < sent.length; i++) assert.notEqual(sent[i], sent[i - 1]);
});

test('the comeback scenario is active without any action, until 2026-12-31 12:00 UTC', async () => {
  const bot = await liveBot('2026-12-23T20:00:00Z');
  assert.equal((await scenario(bot, 'comeback')).active, true);

  await bot.message(alice, 'hey @thetangerinebot where have you been?');
  assert.match(texts(bot)[0]!, /holidays|beach|break/);
  await bot.message(bob, 'hello all');
  assert.match(texts(bot)[1]!, /good to see you again|so are you|missed this place/);

  const later = await liveBot('2026-12-31T12:00:00Z');
  assert.equal((await scenario(later, 'comeback')).active, false);
});

test('themes and lines are edited and deleted through the MCP', async () => {
  const bot = await liveBot();
  await christmas(bot, { cadeaux: ['One', 'Two'] });
  const id = await themeId(bot, 'noel', 'cadeaux');

  await call(bot, 'save_theme', { scenario: 'noel', name: 'cadeaux', keywords: ['present'] });
  let theme = (await scenario(bot, 'noel')).themes.find((t) => t.id === id)!;
  assert.deepEqual(theme.keywords, ['present']);
  assert.deepEqual(theme.lines.map((l) => l.text), ['One', 'Two']);

  await call(bot, 'delete_reply_line', { id: theme.lines[0]!.id });
  theme = (await scenario(bot, 'noel')).themes.find((t) => t.id === id)!;
  assert.deepEqual(theme.lines.map((l) => l.text), ['Two']);

  await call(bot, 'delete_theme', { id });
  assert.deepEqual((await scenario(bot, 'noel')).themes.map((t) => t.name), ['default', 'salutations']);

  await call(bot, 'delete_scenario', { name: 'noel' });
  assert.deepEqual(((await call(bot, 'list_scenarios')) as ScenarioInfo[]).map((s) => s.name), ['base', 'comeback']);
});

test('« base » cannot be activated or deleted, nor the default and salutations themes; bad arguments are refused', async () => {
  const bot = await liveBot();
  await call(bot, 'create_scenario', { name: 'noel' });
  const refused: [string, Record<string, unknown>][] = [
    ['delete_scenario', { name: 'base' }],
    ['activate_scenario', { name: 'base', ends_at: '2026-01-06T00:00:00Z' }],
    ['activate_scenario', { name: 'noel', ends_at: '2026-01-05T19:00:00Z' }],
    ['activate_scenario', { name: 'noel', ends_at: 'tomorrow' }],
    ['activate_scenario', { name: 'noel' }],
    ['activate_scenario', { name: 'nope', ends_at: '2026-01-06T00:00:00Z' }],
    ['create_scenario', { name: 'noel' }],
    ['create_scenario', { name: ' ' }],
    ['delete_theme', { id: await themeId(bot, 'noel', 'default') }],
    ['save_theme', { scenario: 'noel', name: 'default', keywords: ['x'] }],
    ['save_theme', { scenario: 'noel', name: 'vide', keywords: [] }],
    ['save_theme', { scenario: 'noel', name: 'ponctuation', keywords: ['?!'] }],
    ['add_reply_line', { theme_id: 9999, text: 'x' }],
    ['add_reply_line', { theme_id: await themeId(bot, 'noel', 'default'), text: ' ' }],
    ['delete_reply_line', { id: 9999 }],
  ];
  for (const [name, args] of refused) {
    await assert.rejects(call(bot, name, args), { name: 'Error' }, `${name} ${JSON.stringify(args)}`);
  }
});

test('an emoji can be a keyword, alone, stuck to a word or to another emoji', async () => {
  for (const text of ['🧀 @ttcbot', '@ttcbot yum🧀!', '@ttcbot 🍕🧀🍷', '@ttcbot 🧀\u{FE0F}']) {
    const bot = await liveBot();
    const { id } = (await call(bot, 'save_theme', { scenario: 'base', name: 'fromage', keywords: ['cheese', '🧀'] })) as { id: number };
    await call(bot, 'add_reply_line', { theme_id: id, text: 'Cheese, #name!' });

    await bot.message(alice, text);

    assert.deepEqual(texts(bot), ['Cheese, Alice!'], text);
  }
});

test('an emoji keyword does not turn a nickname with a smiley into an interpellation', async () => {
  const bot = await liveBot();
  await call(bot, 'save_theme', { scenario: 'base', name: 'fromage', keywords: ['🧀'] });

  await bot.message(alice, 'ttc bot 🧀');

  assert.deepEqual(await call(bot, 'list_interpellations'), []);
});

test('a keyword still needs a letter, a digit or an emoji', async () => {
  const bot = await liveBot();

  await assert.rejects(call(bot, 'save_theme', { scenario: 'base', name: 'x', keywords: ['?!'] }), /keywords/);
});

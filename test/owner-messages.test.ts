import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore, type TestBot } from './support/harness.ts';

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };
const owner = { id: '7', login: 'steph_s', displayName: 'Steph_S', badges: ['moderator'] };

interface Owner {
  login: string;
  nicknames: string[];
  messages: { id: number; receivedAt: string; login: string; displayName: string; text: string }[];
}

const setNames = (bot: TestBot, login: unknown, nicknames: unknown = []) => bot.core.callTool('set_owner_names', { login, nicknames });
const readOwner = async (bot: TestBot) => ((await bot.core.callTool('sync_console', {})) as { owner: Owner }).owner;
const texts = async (bot: TestBot) => (await readOwner(bot)).messages.map((m) => m.text);

/** A bot outside a stream, whose owner has given their names. */
async function ownedBot(nicknames: string[] = []) {
  const bot = await startTestCore();
  await setNames(bot, 'steph_s', nicknames);
  return bot;
}

test('a message that mentions the owner is given to the console, with who, when and what, even outside a stream', async () => {
  const bot = await ownedBot();
  await bot.message(alice, '@Steph_S are you there?');

  const [message, ...others] = (await readOwner(bot)).messages;
  assert.deepEqual(others, []);
  const { id, ...rest } = message!;
  assert.ok(Number.isSafeInteger(id));
  assert.deepEqual(rest, { receivedAt: '2026-01-05T20:00:00.000Z', login: 'alice', displayName: 'Alice', text: '@Steph_S are you there?' });
});

test('the owner is recognized by their login without @ and by a nickname, as whole words, whatever the case and accents', async () => {
  const bot = await ownedBot(['Stéphane', 'big boss']);
  const addressed = ['hello STEPH_S!', 'salut stephane', 'thanks @stéphane', 'ok, Big  Boss?', 'Steph_S', 'Big boss'];
  for (const text of addressed) await bot.message(alice, text);
  for (const text of ['hello steph', '@steph_s_fan hi', 'stephanes', 'big', 'hi all']) await bot.message(alice, text);
  assert.deepEqual(await texts(bot), addressed.toReversed());
});

test('a nickname written with an @ only counts as a mention', async () => {
  const bot = await ownedBot(['@boss']);
  await bot.message(alice, 'like a boss');
  await bot.message(alice, 'hey @Boss');
  assert.deepEqual(await texts(bot), ['hey @Boss']);
});

test('the messages of the owner, those of ignored bots and commands are left out', async () => {
  const bot = await ownedBot(['boss']);
  await bot.message(owner, 'I am the boss');
  await bot.message({ id: '9', login: 'nightbot' }, '@steph_s welcome');
  await bot.message(alice, '!so @steph_s');
  assert.deepEqual(await texts(bot), []);
});

test('without the login of the owner, nothing is kept, even with nicknames', async () => {
  const bot = await startTestCore();
  await bot.message(alice, '???');
  await setNames(bot, '', ['boss']);
  await bot.message(alice, 'hey @boss');
  assert.deepEqual(await readOwner(bot), { login: '', nicknames: ['boss'], messages: [] });
});

test('the last 50 messages are kept, for 24 hours', async () => {
  const bot = await ownedBot();
  for (let i = 1; i <= 51; i++) await bot.message(alice, `@steph_s ${i}`);
  const kept = await texts(bot);
  assert.equal(kept.length, 50);
  assert.deepEqual([kept[0], kept.at(-1)], ['@steph_s 51', '@steph_s 2']);

  await bot.clock.advanceMinutes(23 * 60);
  await bot.message(alice, '@steph_s later');
  assert.equal((await texts(bot)).length, 50);
  await bot.clock.advanceMinutes(61);
  assert.deepEqual(await texts(bot), ['@steph_s later']);
});

test('ids grow, and a restart, which forgets the messages, does not give them again', async () => {
  const bot = await ownedBot();
  for (let i = 1; i <= 3; i++) await bot.message(alice, `@steph_s ${i}`);
  const [third, second, first] = (await readOwner(bot)).messages.map((m) => m.id);
  assert.ok(first! < second! && second! < third!);

  await bot.clock.advance(1000);
  await bot.restart();
  assert.deepEqual(await readOwner(bot), { login: 'steph_s', nicknames: [], messages: [] });
  await bot.message(alice, '@steph_s again');
  assert.ok((await readOwner(bot)).messages[0]!.id > third!);
});

test('the login is kept without its @ and capitals; a change only counts for the next messages', async () => {
  const bot = await startTestCore();
  assert.deepEqual(await setNames(bot, ' @Steph_S ', [' Boss ']), { login: 'steph_s', nicknames: ['Boss'] });
  await bot.message(alice, 'hey boss');
  await bot.message(alice, 'hey chief');

  await setNames(bot, 'steph_s', ['chief']);
  await bot.message(alice, 'well, boss');
  assert.deepEqual(await texts(bot), ['hey boss']);
  await bot.message(alice, 'well, chief');
  assert.deepEqual(await texts(bot), ['well, chief', 'hey boss']);
});

test('names that cannot be searched are refused, and change nothing', async () => {
  const bot = await ownedBot(['boss']);
  for (const nicknames of [['ok', ' '], ['@'], ['<3!', '!!'], 'boss', [3], undefined]) {
    await assert.rejects(setNames(bot, 'steph_s', nicknames === undefined ? null : nicknames), /nicknames/);
  }
  for (const login of [3, null, '--', 'two words']) await assert.rejects(setNames(bot, login), /login/);
  const { login, nicknames } = await readOwner(bot);
  assert.deepEqual({ login, nicknames }, { login: 'steph_s', nicknames: ['boss'] });
});

test('a message to both the owner and the bot is given on both sides, and the bot replies as usual', async () => {
  const bot = await ownedBot();
  await bot.observe(true);
  await bot.message(alice, 'thanks @steph_s and @ttcbot');

  assert.equal(bot.chat.sent.length, 1);
  assert.match(bot.chat.sent[0]!.text, /^(Thank youuuu Alice|Alice <3)/);
  assert.equal(((await bot.core.callTool('list_interpellations', {})) as unknown[]).length, 1);
  assert.deepEqual(await texts(bot), ['thanks @steph_s and @ttcbot']);
});

test('the bot stays silent to a message for the owner alone, whose text is neither stored nor logged', async () => {
  const bot = await ownedBot();
  await bot.observe(true);
  await bot.message(alice, 'hi');
  await bot.message(alice, 'thanks @steph_s for the xylophone');

  assert.equal(bot.chat.sent.length, 1, 'the salutation only');
  assert.deepEqual(await bot.core.callTool('list_interpellations', {}), []);
  assert.deepEqual(await texts(bot), ['thanks @steph_s for the xylophone']);
  const tables = await bot.sql("SELECT name FROM sqlite_master WHERE type = 'table'");
  for (const { name } of tables) {
    assert.doesNotMatch(JSON.stringify(await bot.sql(`SELECT * FROM "${String(name)}"`)), /xylophone/, String(name));
  }
  assert.doesNotMatch(bot.logs.join('\n'), /xylophone/);
});

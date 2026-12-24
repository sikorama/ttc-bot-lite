import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore, type TestBot } from './support/harness.ts';

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

/** A bot during a stream, outside the comeback dates: only the scenario « base » is active. */
async function liveBot(start?: string) {
  const bot = await startTestCore(start);
  await bot.observe(true);
  return bot;
}

function texts(bot: TestBot): string[] {
  return bot.chat.sent.map((s) => s.text);
}

test('a viewer who thanks the bot by its login gets one reply of the « merci » theme, and no salutation', async () => {
  const bot = await liveBot();

  await bot.message(alice, 'Thanks @TheTangerineBot!');

  assert.equal(bot.chat.sent.length, 1);
  assert.match(texts(bot)[0]!, /^(Thank youuuu Alice :\)|Alice <3 <3 <3)$/);
});

test('the bot is recognized by its login without @, by a nickname, whatever the case and punctuation', async () => {
  for (const text of ['thanks thetangerinebot', 'TangerineBot, thanks', 'thanks, Tangerine Bot!!']) {
    const bot = await liveBot();
    await bot.message(alice, text);
    assert.match(texts(bot)[0]!, /^(Thank youuuu|Alice <3)/, text);
  }
});

test('« ttcbot » only names the bot with an @: without it, it is an emote of the channel', async () => {
  const bot = await liveBot();
  await bot.message(alice, 'hi');
  await bot.message(alice, 'thanks @bob ttcBot ttcLove');
  await bot.message(alice, 'thanks @ttcbots');
  assert.equal(bot.chat.sent.length, 1, 'the salutation only');

  await bot.message(alice, 'thanks @TTCbot!');
  assert.equal(bot.chat.sent.length, 2);
  assert.match(texts(bot)[1]!, /^(Thank youuuu|Alice <3)/);
});

test('a mention of the bot alone is addressed to it, by any nickname, whatever the accents', async () => {
  const bot = await liveBot();
  for (const text of ['@ttcbot', '@TangerineBot', '@ttcbót']) await bot.message(alice, text);
  assert.equal((await list(bot)).length, 3);
});

test('a message that does not name the bot, or only contains its name in another word, gets no reply', async () => {
  const bot = await liveBot();
  await bot.message(alice, 'hi');
  await bot.message(alice, 'thanks everyone');
  await bot.message(alice, 'thanks ttcbots');
  assert.equal(bot.chat.sent.length, 1, 'the salutation only');
});

test('a nickname alone gets no reply, the login alone does', async () => {
  const bot = await liveBot();
  await bot.message(alice, 'hi');
  await bot.message(alice, 'TangerineBot TangerineBot');
  assert.equal(bot.chat.sent.length, 1, 'the salutation only');

  await bot.message(alice, '@thetangerinebot');
  assert.equal(bot.chat.sent.length, 2);
});

test('a message without a known theme gets a default line', async () => {
  const bot = await liveBot();
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  assert.match(texts(bot)[0]!, /only a bot|nice bot|eep boop/);
});

test('accents do not matter, and a keyword can be several words', async () => {
  const bot = await liveBot();
  await bot.message(alice, '@ttcbot ca va ?');
  assert.match(texts(bot)[0]!, /nominal|feeling good/);
});

test('no reply outside a stream, to a command, or to an ignored bot', async () => {
  const offline = await startTestCore();
  await offline.message(alice, 'thanks @ttcbot');
  assert.deepEqual(texts(offline), []);

  const bot = await liveBot();
  await bot.message(alice, 'hi');
  await bot.message(alice, '!hug thanks @ttcbot');
  await bot.message({ id: '9', login: 'nightbot' }, 'thanks @ttcbot');
  assert.equal(bot.chat.sent.length, 1, 'the salutation only');
});

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
const bob = { id: '1002', login: 'bob', displayName: 'Bob' };

interface Interpellation {
  id: number;
  login: string;
  displayName: string;
  text: string;
  theme: string | null;
  status: string;
  reply: string | null;
  repliedBy: string | null;
  toReview: boolean;
}
interface ConsoleState {
  now: string;
  live: boolean;
  scenario: string;
  pending: (Interpellation & { expiresAt: string; personalLines: string[] })[];
  history: Interpellation[];
}

const call = (bot: TestBot, name: string, args: Record<string, unknown> = {}) => bot.core.callTool(name, args);
const list = async (bot: TestBot, args = {}) => (await call(bot, 'list_interpellations', args)) as Interpellation[];
const sync = async (bot: TestBot) => (await call(bot, 'sync_console')) as ConsoleState;

/** Keeps the console open for `ms`, synchronizing every 3 seconds as it does. */
async function consoleOpenFor(bot: TestBot, ms: number) {
  for (let t = 0; t < ms; t += 3 * SECOND) {
    await sync(bot);
    await bot.clock.advance(Math.min(3 * SECOND, ms - t));
  }
}

test('an interpellation is kept with its theme and its reply; other messages are not kept', async () => {
  const bot = await liveBot();
  await bot.message(alice, 'Thanks @TheTangerineBot!');
  await bot.message(bob, 'nice song');

  const [kept, ...others] = await list(bot);
  assert.deepEqual(others, []);
  assert.equal(kept!.login, 'alice');
  assert.equal(kept!.text, 'Thanks @TheTangerineBot!');
  assert.equal(kept!.theme, 'base/merci');
  assert.equal(kept!.status, 'answered');
  assert.equal(kept!.repliedBy, 'bot');
  assert.equal(kept!.reply, texts(bot)[0]);
});

test('a viewer gets at most one reply a minute, the chat one every 5 seconds; beyond, silence', async () => {
  const bot = await liveBot();
  const at = () => bot.chat.sent.map((s) => s.at - bot.chat.sent[0]!.at);
  await bot.message(alice, 'thanks @ttcbot');
  await bot.clock.advance(5 * SECOND - 1);
  await bot.message({ ...bob, badges: [] }, 'thanks @ttcbot'); // too early for the chat: greeted instead
  assert.equal((await list(bot)).find((i) => i.login === 'bob')!.status, 'unanswered');

  await bot.clock.advance(MINUTE - 5 * SECOND); // 1 ms before Alice's minute
  await bot.message(alice, 'thanks @ttcbot');
  assert.equal(at().length, 2, "Alice's reply and Bob's salutation");
  await bot.clock.advance(1);
  await bot.message(alice, 'thanks @ttcbot');
  assert.equal(at().at(-1), MINUTE);
});

test('a viewer waiting for their salutation is not greeted after a reply', async () => {
  const bot = await liveBot();
  await bot.message(bob, 'hi');
  await bot.message(alice, 'hi'); // greeted 10 seconds after Bob
  await bot.message(alice, 'thanks @ttcbot');
  await bot.clock.advance(MINUTE);
  assert.equal(bot.chat.sent.length, 2);
});

test('the replies switch stops automatic replies; the viewer is greeted as usual', async () => {
  const bot = await liveBot();
  await call(bot, 'set_switch', { name: 'replies', on: false });
  await call(bot, 'add_salutation_line', { login: 'alice', text: 'Alice is here' });

  await bot.message(alice, 'thanks @ttcbot');

  assert.deepEqual(texts(bot), ['Alice is here']);
  assert.equal((await list(bot))[0]!.status, 'unanswered');
});

test('with the console open, an unknown theme waits 2 minutes, then the default line is sent', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  await bot.message(alice, 'anyone?');

  const { pending, live, scenario } = await sync(bot);
  assert.deepEqual([live, scenario], [true, 'base']);
  assert.equal(pending.length, 1);
  assert.equal(pending[0]!.text, '@ttcbot what is the capital of Peru?');
  assert.equal(Date.parse(pending[0]!.expiresAt) - bot.clock.now(), 2 * MINUTE);

  await consoleOpenFor(bot, 2 * MINUTE - 1);
  assert.deepEqual(texts(bot), [], 'neither reply nor salutation while waiting');
  await bot.clock.advance(1);
  assert.equal(bot.chat.sent.length, 1);
  assert.match(texts(bot)[0]!, /only a bot|nice bot|eep boop/);
  assert.deepEqual((await sync(bot)).pending, []);
});

test('with the console open, a known theme is answered at once', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, 'thanks @ttcbot');
  assert.equal(bot.chat.sent.length, 1);
});

test('30 seconds after its last synchronization the console is closed: the default line is immediate', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.clock.advance(30 * SECOND);
  await list(bot); // reading interpellations does not open the console
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  assert.equal(bot.chat.sent.length, 1);
});

test('the owner answers a waiting interpellation: the bot mentions the viewer, and nothing else is sent', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  const { id } = (await sync(bot)).pending[0]!;

  await call(bot, 'reply_to_interpellation', { id, text: 'Lima, I think!' });
  await consoleOpenFor(bot, 3 * MINUTE);
  await bot.message(alice, 'wow'); // no salutation: the reply counts as one

  assert.deepEqual(texts(bot), ['@Alice Lima, I think!']);
  const [kept] = await list(bot);
  assert.deepEqual([kept!.status, kept!.repliedBy, kept!.reply], ['answered', 'owner', '@Alice Lima, I think!']);
  await assert.rejects(call(bot, 'reply_to_interpellation', { id, text: 'Again' }), /already answered/);
});

test('the mention is not added when the reply names the viewer', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  await call(bot, 'reply_to_interpellation', { id: 1, text: 'Lima, alice!' });
  assert.deepEqual(texts(bot), ['Lima, alice!']);
});

test('a reply can be kept as a line of a theme, for any viewer', async () => {
  const bot = await liveBot();
  const theme = (await call(bot, 'save_theme', { scenario: 'base', name: 'geo', keywords: ['peru'] })) as { id: number };
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?'); // the theme has no line yet
  await call(bot, 'reply_to_interpellation', { id: 1, text: 'Lima, Alice!', keep_in_theme_id: theme.id });

  await bot.message(bob, '@ttcbot do you know Peru?');

  assert.deepEqual(texts(bot), ['Lima, Alice!', 'Lima, Bob!']);
});

test('an ignored interpellation gets no reply; it can still be answered later, and marked for review', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  await call(bot, 'ignore_interpellation', { id: 1 });
  await call(bot, 'review_interpellation', { id: 1, to_review: true });
  await consoleOpenFor(bot, 3 * MINUTE);
  assert.deepEqual(texts(bot), []);

  const { history } = await sync(bot);
  assert.deepEqual([history[0]!.status, history[0]!.toReview], ['ignored', true]);
  assert.equal((await list(bot, { to_review: true })).length, 1);

  await call(bot, 'reply_to_interpellation', { id: 1, text: 'Lima!' });
  assert.deepEqual(texts(bot), ['@Alice Lima!']);
  await assert.rejects(call(bot, 'ignore_interpellation', { id: 1 }), /not waiting/);
});

test('the bot refuses to send a reply that is a command, a link, several lines or too long', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  const refused = ['', '/ban alice', ' .timeout alice', '!so bob', 'see https://x.y', 'go to evil.com now', 'a\nb', 'a'.repeat(201)];
  for (const text of refused) {
    await assert.rejects(call(bot, 'reply_to_interpellation', { id: 1, text }), Error, JSON.stringify(text));
  }
  await assert.rejects(call(bot, 'reply_to_interpellation', { id: 1, text: 'ok', keep_in_theme_id: 999 }), /No theme/);
  await assert.rejects(call(bot, 'reply_to_interpellation', { id: 99, text: 'ok' }), /No interpellation/);
  assert.deepEqual(texts(bot), []);

  await call(bot, 'reply_to_interpellation', { id: 1, text: 'a'.repeat(200) });
  assert.equal(bot.chat.sent.length, 1);
});

test('after a restart, an interpellation that was waiting is closed without a reply', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  const before = bot.chat.sent.length;
  await bot.restart();
  assert.equal((await list(bot))[0]!.status, 'unanswered');
  assert.equal(bot.chat.sent.length, before);
});

test('interpellations are deleted after 30 days, when a stream opens or the bot starts', async () => {
  const bot = await liveBot();
  await bot.message(alice, 'thanks @ttcbot');
  await bot.clock.advance(30 * DAY - 1);
  await bot.restart();
  assert.equal((await list(bot)).length, 1);
  await bot.clock.advance(2);
  await bot.observe(true);
  assert.deepEqual(await list(bot), []);
});

test('the nicknames are read and replaced through the MCP', async () => {
  const bot = await liveBot();
  assert.deepEqual(await call(bot, 'get_bot_nicknames'), ['@ttcbot', 'ttc bot', 'tangerinebot', 'tangerine bot']);
  await call(bot, 'set_bot_nicknames', { nicknames: ['Robbie'] });
  await bot.message(alice, 'hi');

  await bot.message(alice, 'thanks @ttcbot');
  assert.equal(bot.chat.sent.length, 1);
  await bot.message(alice, 'thanks robbie');
  assert.equal(bot.chat.sent.length, 2);
  await assert.rejects(call(bot, 'set_bot_nicknames', { nicknames: ['?'] }), Error);
});

test('the console sees the personal lines of the viewer, and the history of the last stream', async () => {
  const bot = await liveBot();
  await call(bot, 'add_salutation_line', { login: 'alice', text: '#name plays the banjo' });
  await sync(bot);
  await bot.message(bob, 'thanks @ttcbot');
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  const { pending, history } = await sync(bot);
  assert.deepEqual(pending[0]!.personalLines, ['#name plays the banjo']);
  assert.deepEqual(history.map((i) => i.login), ['bob']);
});

test('a nickname with only emoticons is not addressed to the bot', async () => {
  const bot = await liveBot();
  await bot.message(alice, 'hi');
  for (const text of ['TangerineBot <3', 'TangerineBot :D', 'TangerineBot xD TangerineBot', 'ttcBot TangerineBot']) await bot.message(alice, text);
  assert.deepEqual(await list(bot), []);
});

test('neither a reply nor a line can become a chat command, whatever its variables give', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  const scenarios = (await call(bot, 'list_scenarios')) as { themes: { id: number }[] }[];
  const themeId = scenarios[0]!.themes[0]!.id;
  for (const text of ['\\ban bob', '#icon !so bob', '#ICON #icon /ban bob', 'a\nb']) {
    await assert.rejects(call(bot, 'reply_to_interpellation', { id: 1, text }), Error, text);
    await assert.rejects(call(bot, 'add_reply_line', { theme_id: themeId, text }), Error, text);
  }
  await assert.rejects(call(bot, 'reply_to_interpellation', { id: 1, text: 'see 1.2.3.4/x' }), /link/);
  assert.deepEqual(texts(bot), []);
});

test('two waits that end together both get a default line, 5 seconds apart', async () => {
  const bot = await liveBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  await bot.clock.advance(3 * SECOND);
  await bot.message(bob, '@ttcbot who won the match?');
  await bot.clock.advance(3 * MINUTE);

  assert.deepEqual((await list(bot)).map((i) => i.status), ['answered', 'answered']);
  assert.equal(bot.chat.sent[1]!.at - bot.chat.sent[0]!.at, 5 * SECOND);
});

/** A live bot with its real delay before automatic replies. */
async function unhurriedBot() {
  const bot = await startTestCore(undefined, {});
  await bot.observe(true);
  return bot;
}

test('an automatic reply comes 5 to 20 seconds after the message, and the viewer is not greeted meanwhile', async () => {
  const delays = new Set<number>();
  for (let i = 0; i < 20; i++) {
    const bot = await unhurriedBot();
    const asked = bot.clock.now();
    await bot.message(alice, 'thanks @ttcbot');
    await bot.message(alice, 'and hi all');
    await bot.clock.advance(MINUTE);
    assert.equal(bot.chat.sent.length, 1);
    assert.match(texts(bot)[0]!, /^(Thank youuuu|Alice <3)/);
    const delay = bot.chat.sent[0]!.at - asked;
    assert.ok(delay >= 5 * SECOND && delay <= 20 * SECOND, String(delay));
    delays.add(delay);
  }
  assert.ok(delays.size > 1, 'the delay varies');
});

test('delayed replies stay 5 seconds apart at least', async () => {
  for (let i = 0; i < 20; i++) {
    const bot = await unhurriedBot();
    for (const id of ['1', '2', '3']) {
      await bot.message({ id, login: `viewer${id}` }, 'thanks @ttcbot');
      await bot.clock.advance(5 * SECOND);
    }
    await bot.clock.advance(MINUTE);
    const at = bot.chat.sent.map((s) => s.at);
    assert.equal(at.length, 3);
    assert.ok(at[1]! - at[0]! >= 5 * SECOND && at[2]! - at[1]! >= 5 * SECOND, at.join());
  }
});

test('the replies switch also stops a reply about to be sent', async () => {
  const bot = await unhurriedBot();
  await bot.message(alice, 'thanks @ttcbot');
  await call(bot, 'set_switch', { name: 'replies', on: false });
  await bot.clock.advance(MINUTE);
  assert.deepEqual(texts(bot), []);
  const [kept] = await list(bot);
  assert.deepEqual([kept!.status, kept!.reply, kept!.repliedBy], ['unanswered', null, null]);
});

test('the reply of the owner is sent at once', async () => {
  const bot = await unhurriedBot();
  await sync(bot);
  await bot.message(alice, '@ttcbot what is the capital of Peru?');
  await call(bot, 'reply_to_interpellation', { id: 1, text: 'Lima!' });
  assert.deepEqual(texts(bot), ['@Alice Lima!']);
});

test('viewers who address the bot at the same time all get a reply, 5 seconds apart', async () => {
  for (let i = 0; i < 30; i++) {
    const bot = await unhurriedBot();
    for (const id of ['1', '2', '3', '4']) await bot.message({ id, login: `viewer${id}` }, 'thanks @ttcbot');
    await bot.clock.advance(MINUTE);
    const at = bot.chat.sent.map((s) => s.at);
    assert.equal(at.length, 4);
    for (let j = 1; j < at.length; j++) assert.ok(at[j]! - at[j - 1]! >= 5 * SECOND, at.join());
  }
});

test('a rush is not answered endlessly: beyond the next 40 seconds, silence', async () => {
  const bot = await unhurriedBot();
  await call(bot, 'set_switch', { name: 'salutations', on: false });
  const asked = bot.clock.now();
  for (let i = 0; i < 30; i++) await bot.message({ id: `${i}`, login: `viewer${i}` }, 'thanks @ttcbot');
  await bot.clock.advance(5 * MINUTE);
  assert.ok(bot.chat.sent.length <= 8, String(bot.chat.sent.length));
  assert.ok(bot.chat.sent.at(-1)!.at - asked <= 40 * SECOND);
});

test('the minute between two replies to a viewer runs from the sending', async () => {
  const bot = await unhurriedBot();
  await bot.message(alice, 'thanks @ttcbot');
  await bot.clock.advance(20 * SECOND);
  const sentAt = bot.chat.sent[0]!.at;
  await bot.clock.advance(sentAt + MINUTE - 1 - bot.clock.now());
  await bot.message(alice, 'thanks @ttcbot');
  assert.equal((await list(bot))[0]!.status, 'unanswered');
});

test('a viewer whose reply was cancelled by the switch is greeted at their next message', async () => {
  const bot = await unhurriedBot();
  await call(bot, 'add_salutation_line', { login: 'alice', text: 'Alice is here' });
  await bot.message(alice, 'thanks @ttcbot');
  await call(bot, 'set_switch', { name: 'replies', on: false });
  await bot.clock.advance(MINUTE);
  await bot.message(alice, 'hi all');
  assert.deepEqual(texts(bot), ['Alice is here']);
});

test('a reply is not sent once the stream is over', async () => {
  const bot = await unhurriedBot();
  await bot.clock.advance(15 * MINUTE - SECOND);
  await bot.message(alice, 'thanks @ttcbot');
  await bot.clock.advance(SECOND);
  await bot.observe(false);
  await bot.clock.advance(MINUTE);
  assert.deepEqual(texts(bot), []);
  assert.equal((await list(bot))[0]!.status, 'unanswered');
});

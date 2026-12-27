import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore, type TestBot } from './support/harness.ts';

interface Item {
  id: number;
  name: string;
  portion: string | null;
}
interface Filling {
  name: string;
  weight: number;
  items: Item[];
}

const call = (bot: TestBot, name: string, args: Record<string, unknown> = {}) => bot.core.callTool(name, args);
const list = async (bot: TestBot) => (await call(bot, 'list_fillings')) as Filling[];
const save = (bot: TestBot, name: string, items: { name: string; portion?: string }[]) => call(bot, 'save_filling', { name, items });

/** A bot during a stream; `dice.value` is what every random draw gives. */
async function liveBot(dice = { value: 0 }) {
  const bot = await startTestCore(undefined, { replyDelayMs: [0, 0], random: () => dice.value });
  await bot.observe(true);
  return bot;
}

let themes = 0;
let viewers = 0;

/** What the bot sends when it replies with this line, to a viewer named Zoe. */
async function reply(bot: TestBot, line: string): Promise<string> {
  const keyword = `keyword${++themes}`;
  const { id } = (await call(bot, 'save_theme', { scenario: 'base', name: keyword, keywords: [keyword] })) as { id: number };
  await call(bot, 'add_reply_line', { theme_id: id, text: line });
  await call(bot, 'stop_scenario');
  await bot.message({ id: `z${++viewers}`, login: `zoe${viewers}`, displayName: 'Zoe' }, `@ttcbot ${keyword}`);
  await bot.clock.advance(10_000);
  return bot.chat.sent.at(-1)!.text;
}

test('#cheese gives the name of an item, #some_cheese its portion', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', [{ name: 'Comté', portion: 'a slice of Comté' }]);

  assert.equal(await reply(bot, 'I dream of #cheese, #name'), 'I dream of Comté, Zoe');
  assert.equal(await reply(bot, 'I saved you #SOME_Cheese, #name'), 'I saved you a slice of Comté, Zoe');
});

test('an item without a portion is offered with « some »', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', [{ name: 'burrata' }]);

  assert.equal(await reply(bot, 'Here is #some_cheese'), 'Here is some burrata');
});

test('cheeses, fruits and cookies are there from the start, with their weights', async () => {
  const fillings = await list(await liveBot());

  assert.deepEqual(fillings.map(({ name, weight, items }) => [name, weight, items.length]), [
    ['cheese', 5, 19],
    ['fruit', 3, 11],
    ['cookie', 2, 12],
  ]);
  const portion = (filling: number, name: string) => fillings[filling]!.items.find((i) => i.name === name)?.portion;
  assert.equal(portion(0, 'Brie'), 'a wedge of Brie');
  assert.equal(portion(1, 'tangerines'), 'a tangerine');
  assert.equal(portion(2, 'alfajores'), 'an alfajor');
});

const CHEESES = [{ name: 'Comté', portion: 'a slice of Comté' }, { name: 'Brie', portion: 'a wedge of Brie' }];

test('the same item never comes twice in a row, in one line or in the next, whatever the variable', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', CHEESES);

  assert.equal(await reply(bot, 'Me? #cheese or #cheese'), 'Me? Comté or Brie');
  assert.equal(await reply(bot, 'Take #some_cheese'), 'Take a slice of Comté');
  assert.equal(await reply(bot, 'Take #food'), 'Take Brie');
});

test('a filling with a single item repeats it', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', [{ name: 'Comté' }]);

  assert.equal(await reply(bot, 'Me? #cheese or #cheese'), 'Me? Comté or Comté');
});

test('#food draws the filling by weight, #some_food gives the portion', async () => {
  const dice = { value: 0 };
  const bot = await liveBot(dice);
  await save(bot, 'cheese', [{ name: 'Comté', portion: 'a slice of Comté' }]);
  await save(bot, 'fruit', [{ name: 'limes', portion: 'a lime' }]);
  await save(bot, 'cookie', [{ name: 'macarons', portion: 'a macaron' }]);
  const drawn = async (value: number) => {
    dice.value = value;
    return reply(bot, 'I like #food');
  };

  // Weights 5, 3 and 2.
  assert.equal(await drawn(0.49), 'I like Comté');
  assert.equal(await drawn(0.51), 'I like limes');
  assert.equal(await drawn(0.79), 'I like limes');
  assert.equal(await drawn(0.81), 'I like macarons');
  assert.equal(await reply(bot, 'Have #some_food'), 'Have a macaron');
});

test('the weights change what #food draws, 0 for never, and outlive a restart', async () => {
  const dice = { value: 0 };
  const bot = await liveBot(dice);
  await save(bot, 'fruit', [{ name: 'limes' }]);
  await save(bot, 'cookie', [{ name: 'macarons' }]);

  await call(bot, 'set_food_weights', { weights: { cheese: 0, fruit: 1, cookie: 1 } });
  await bot.restart();

  assert.equal(await reply(bot, 'I like #food'), 'I like limes');
  dice.value = 0.51;
  assert.equal(await reply(bot, 'I like #food'), 'I like macarons');
  assert.deepEqual((await list(bot)).map((f) => f.weight), [0, 1, 1]);
});

test('weights are refused all at once: not an integer from 0 to 10, an unknown filling, or all at 0', async () => {
  const bot = await liveBot();
  const refused = (weights: unknown, message: RegExp) => assert.rejects(call(bot, 'set_food_weights', { weights }), message);

  await refused({ cheese: 11 }, /from 0 to 10/);
  await refused({ cheese: 1.5 }, /from 0 to 10/);
  await refused({ cheese: 1, dessert: 2 }, /No filling dessert/);
  await refused({ cheese: 0, fruit: 0, cookie: 0 }, /at least one/i);
  await refused({}, /weights/);
  await refused(undefined, /weights/);

  assert.deepEqual((await list(bot)).map((f) => f.weight), [5, 3, 2]);
});

test('an item that opens a sentence takes a capital, elsewhere it is kept as it is', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', [{ name: 'burrata', portion: 'a ball of burrata' }]);

  assert.equal(await reply(bot, '#some_cheese for you'), 'A ball of burrata for you');
  assert.equal(await reply(bot, 'Hi! #cheese? #cheese. #cheese, #cheese'), 'Hi! Burrata? Burrata. Burrata, burrata');
});

const RAIDER = { id: '9', login: 'raider', displayName: 'Raider' };

test('a line with an unknown variable is refused everywhere, with the variables that exist', async () => {
  const bot = await liveBot();
  await bot.core.handle({ type: 'raid', raider: RAIDER, viewerCount: 3 });
  const { id } = (await call(bot, 'save_theme', { scenario: 'base', name: 'snack', keywords: ['snack'] })) as { id: number };
  const attempts: [tool: string, args: (text: string) => Record<string, unknown>][] = [
    ['add_salutation_line', (text) => ({ login: 'zoe', text })],
    ['add_reply_line', (text) => ({ theme_id: id, text })],
    ['add_shoutout_line', (text) => ({ text })],
    ['save_raider_lines', (text) => ({ raider_id: RAIDER.id, lines: [text] })],
  ];

  for (const [tool, args] of attempts) {
    await assert.rejects(call(bot, tool, args('#name likes #chese #twitch')), /#chese.*#name.*#some_food.*#some_cheese/s, tool);
    await call(bot, tool, args("#name's favourite is #some_cheese, not #34: #twitch"));
  }
});

test('a reply written in the console may have variables, but not unknown ones', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', [{ name: 'Comté' }]);
  await call(bot, 'sync_console');
  await bot.message({ id: '1', login: 'zoe', displayName: 'Zoe' }, '@ttcbot tell me');
  const [{ id }] = (await call(bot, 'list_interpellations')) as { id: number }[];

  await assert.rejects(call(bot, 'reply_to_interpellation', { id, text: 'I like #chese' }), /#chese/);
  await call(bot, 'reply_to_interpellation', { id, text: 'I like #cheese, #name' });

  assert.deepEqual(bot.chat.sent.map((s) => s.text), ['I like Comté, Zoe']);
});

test('the anchor of a link is not a variable: neither refused, nor replaced, nor a use of the filling', async () => {
  const bot = await liveBot();
  await save(bot, 'dessert', [{ name: 'flan' }]);

  assert.equal(await reply(bot, 'Look: https://example.com/page#part'), 'Look: https://example.com/page#part');
  assert.equal(
    await reply(bot, 'My #cookie: https://example.com/#dessert or example.com/menu#some_dessert'),
    'My chocolate chip cookies: https://example.com/#dessert or example.com/menu#some_dessert',
  );
  await call(bot, 'delete_filling', { name: 'dessert' });
});

test('an item that follows the mention added to a reply of the console takes no capital', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', [{ name: 'burrata' }]);
  await call(bot, 'sync_console');
  await bot.message({ id: '1', login: 'zoe', displayName: 'Zoe' }, '@ttcbot tell me');
  const [{ id }] = (await call(bot, 'list_interpellations')) as { id: number }[];

  await call(bot, 'reply_to_interpellation', { id, text: '#cheese for you' });

  assert.deepEqual(bot.chat.sent.map((s) => s.text), ['@Zoe burrata for you']);
});

test('a new filling gives its variables at once, and is not in #food', async () => {
  const bot = await liveBot();
  await assert.rejects(reply(bot, 'I play the #instrument'), /#instrument/);

  await save(bot, 'instrument', [{ name: 'kazoo', portion: 'an old kazoo' }]);

  assert.equal(await reply(bot, 'I play the #instrument'), 'I play the kazoo');
  assert.equal((await list(bot)).at(-1)!.weight, 0);
});

test('saving an existing filling replaces its items and keeps its weight', async () => {
  const bot = await liveBot();

  await save(bot, 'cheese', CHEESES);

  const [cheese] = await list(bot);
  assert.deepEqual([cheese!.weight, cheese!.items.map((i) => i.name)], [5, ['Comté', 'Brie']]);
});

test('a filling needs a name of its own, in lower case letters', async () => {
  const bot = await liveBot();
  for (const name of ['Dessert', 'ice cream', 'some_cheese', 'gâteau', '', undefined]) {
    await assert.rejects(call(bot, 'save_filling', { name, items: [{ name: 'x' }] }), /lower case letters/, String(name));
  }
  // #names would be read as #name and an s.
  for (const name of ['name', 'atname', 'icon', 'follow', 'twitch', 'food', 'some', 'names', 'iconic']) {
    await assert.rejects(call(bot, 'save_filling', { name, items: [{ name: 'x' }] }), /reserved/, name);
  }
});

test('an item is a short text that can stand in a chat line', async () => {
  const bot = await liveBot();
  const bad = ['', '  ', 'a\nb', 'x'.repeat(61), '#name', 'see example.com', '/ban', '!so', 7];
  for (const text of bad) {
    await assert.rejects(call(bot, 'save_filling', { name: 'dessert', items: [{ name: text }] }), String(text));
    await assert.rejects(call(bot, 'add_filling_item', { filling: 'cheese', name: text }), String(text));
    if (text === '' || text === '  ') continue;
    await assert.rejects(call(bot, 'add_filling_item', { filling: 'cheese', name: 'Tomme', portion: text }), String(text));
  }
  for (const items of [[], undefined, 'Tomme', [{ name: 'Tomme' }, { name: 'tomme' }]]) {
    await assert.rejects(call(bot, 'save_filling', { name: 'dessert', items }));
  }

  assert.deepEqual((await list(bot)).map((f) => f.items.length), [19, 11, 12]);
});

test('items are added and deleted one by one, without duplicates, and never the last', async () => {
  const bot = await liveBot();
  await save(bot, 'cheese', [{ name: 'Comté' }]);

  await call(bot, 'add_filling_item', { filling: 'cheese', name: ' Tomme ', portion: ' a slice of Tomme ' });
  await assert.rejects(call(bot, 'add_filling_item', { filling: 'cheese', name: 'COMTÉ' }), /already/);
  await assert.rejects(call(bot, 'add_filling_item', { filling: 'dessert', name: 'pie' }), /No filling dessert/);

  const [first, second] = (await list(bot))[0]!.items;
  assert.deepEqual([second!.name, second!.portion], ['Tomme', 'a slice of Tomme']);
  await call(bot, 'delete_filling_item', { id: first!.id });
  await assert.rejects(call(bot, 'delete_filling_item', { id: first!.id }), /No item/);
  await assert.rejects(call(bot, 'delete_filling_item', { id: second!.id }), /last/);
});

test('a filling used by a line cannot be deleted, wherever the line is', async () => {
  const bot = await liveBot();
  await save(bot, 'dessert', [{ name: 'pie' }]);
  await call(bot, 'create_scenario', { name: 'later' });
  const scenarios = (await call(bot, 'list_scenarios')) as { name: string; themes: { id: number }[] }[];
  const themeId = scenarios.find((s) => s.name === 'later')!.themes[0]!.id;

  const reply = (await call(bot, 'add_reply_line', { theme_id: themeId, text: 'Have #some_Dessert' })) as { id: number };
  await assert.rejects(call(bot, 'delete_filling', { name: 'dessert' }), /Have #some_Dessert/);
  await call(bot, 'delete_reply_line', { id: reply.id });

  const salutation = (await call(bot, 'add_salutation_line', { language: 'en', text: '#dessert, #name?' })) as { id: number };
  await assert.rejects(call(bot, 'delete_filling', { name: 'dessert' }), /#dessert, #name/);
  await call(bot, 'delete_salutation_line', { id: salutation.id });

  const shoutout = (await call(bot, 'add_shoutout_line', { text: '#name makes #dessert #twitch' })) as { id: number };
  await assert.rejects(call(bot, 'delete_filling', { name: 'dessert' }), /makes #dessert/);
  await call(bot, 'delete_shoutout_line', { id: shoutout.id });

  await call(bot, 'delete_filling', { name: 'dessert' });
  assert.deepEqual((await list(bot)).map((f) => f.name), ['cheese', 'fruit', 'cookie']);
  await assert.rejects(call(bot, 'delete_filling', { name: 'dessert' }), /No filling dessert/);
});

test('the only filling that #food can draw cannot be deleted', async () => {
  const bot = await liveBot();
  await call(bot, 'set_food_weights', { weights: { cheese: 0, fruit: 0 } });

  await assert.rejects(call(bot, 'delete_filling', { name: 'cookie' }), /At least one/);
  await call(bot, 'delete_filling', { name: 'cheese' });
});

test('the console is told the weight of each filling, without its items', async () => {
  const bot = await liveBot();

  const state = (await call(bot, 'sync_console')) as { fillings: unknown };

  assert.deepEqual(state.fillings, [{ name: 'cheese', weight: 5 }, { name: 'fruit', weight: 3 }, { name: 'cookie', weight: 2 }]);
});

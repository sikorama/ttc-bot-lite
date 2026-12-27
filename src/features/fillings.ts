import type Database from 'better-sqlite3';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { chatLineProblem, containsLink } from './chatLine.ts';
import { pickRandom } from './random.ts';
import { SQL_NOW, sqlString } from './sql.ts';

/** Fillings inserted at installation: name, weight in #food, then the name and the portion of each item. */
const DEFAULT_FILLINGS: [name: string, weight: number, items: [name: string, portion: string][]][] = [
  [
    'cheese',
    5,
    [
      ['Comté', 'a slice of Comté'],
      ['Camembert', 'a piece of Camembert'],
      ['mozzarella', 'a ball of mozzarella'],
      ['Brie', 'a wedge of Brie'],
      ['Roquefort', 'a piece of Roquefort'],
      ['Reblochon', 'a piece of Reblochon'],
      ['raclette', 'some raclette'],
      ['Emmental', 'a slice of Emmental'],
      ['Gouda', 'a slice of Gouda'],
      ['Parmesan', 'some Parmesan'],
      ['Gorgonzola', 'a piece of Gorgonzola'],
      ['burrata', 'some burrata'],
      ['feta', 'some feta'],
      ['Manchego', 'a slice of Manchego'],
      ['Cheddar', 'a slice of Cheddar'],
      ['Halloumi', 'some Halloumi'],
      ['queijo minas', 'a slice of queijo minas'],
      ['queijo coalho', 'a stick of queijo coalho'],
      ['requeijão', 'a spoonful of requeijão'],
    ],
  ],
  [
    'fruit',
    3,
    [
      ['tangerines', 'a tangerine'],
      ['clementines', 'a clementine'],
      ['mandarins', 'a mandarin'],
      ['oranges', 'an orange'],
      ['blood oranges', 'a blood orange'],
      ['grapefruits', 'a grapefruit'],
      ['lemons', 'a lemon'],
      ['limes', 'a lime'],
      ['yuzu', 'a yuzu'],
      ['kumquats', 'a kumquat'],
      ['pomelos', 'a pomelo'],
    ],
  ],
  [
    'cookie',
    2,
    [
      ['chocolate chip cookies', 'a chocolate chip cookie'],
      ['oatmeal cookies', 'an oatmeal cookie'],
      ['peanut butter cookies', 'a peanut butter cookie'],
      ['gingerbread cookies', 'a gingerbread cookie'],
      ['brigadeiro cookies', 'a brigadeiro cookie'],
      ['tangerine cookies', 'a tangerine cookie'],
      ['macarons', 'a macaron'],
      ['snickerdoodles', 'a snickerdoodle'],
      ['alfajores', 'an alfajor'],
      ['shortbread', 'a piece of shortbread'],
      ['speculoos', 'a speculoos'],
      ['amaretti', 'a handful of amaretti'],
    ],
  ],
];

function insertFillingSql([name, weight, items]: (typeof DEFAULT_FILLINGS)[number]): string {
  const rows = items.map(
    ([item, portion]) =>
      `((SELECT id FROM fillings WHERE name = ${sqlString(name)}), ${sqlString(item)}, ${sqlString(portion)}, ${SQL_NOW})`,
  );
  return `INSERT INTO fillings (name, weight, added_at) VALUES (${sqlString(name)}, ${weight}, ${SQL_NOW});
      INSERT INTO filling_items (filling_id, name, portion, added_at) VALUES
      ${rows.join(',\n      ')};`;
}

interface Item {
  id: number;
  name: string;
  /** How to offer it (« a slice of Comté »); null for « some » and its name. */
  portion: string | null;
}

interface FillingRow {
  id: number;
  name: string;
  weight: number;
}

function fillingRows(db: Database.Database): FillingRow[] {
  return db.prepare('SELECT id, name, weight FROM fillings ORDER BY id').all() as FillingRow[];
}

function itemsOf(db: Database.Database, fillingId: number): Item[] {
  return db.prepare('SELECT id, name, portion FROM filling_items WHERE filling_id = ? ORDER BY id').all(fillingId) as Item[];
}

function listFillings(db: Database.Database) {
  return fillingRows(db).map(({ id, ...filling }) => ({ ...filling, items: itemsOf(db, id) }));
}

/** The weight of each filling in #food. */
export function foodWeights(db: Database.Database): { name: string; weight: number }[] {
  return fillingRows(db).map(({ name, weight }) => ({ name, weight }));
}

/** The generic variable: it draws a filling by weight, then one of its items. */
const FOOD = 'food';

/** Highest weight of a filling in #food. */
const MAX_WEIGHT = 10;

function drawByWeight(ctx: Context): FillingRow | undefined {
  const rows = fillingRows(ctx.db).filter((f) => f.weight > 0);
  let rest = ctx.random() * rows.reduce((total, f) => total + f.weight, 0);
  return rows.find((f) => (rest -= f.weight) < 0);
}

/** The name of the item drawn last, by filling, per core: forgotten at a restart. */
const lastItems = new WeakMap<Context, Map<string, string>>();

/** An item of the filling at random, not the one drawn last when there are others. */
function drawItem(ctx: Context, filling: FillingRow): Item | undefined {
  const last = lastItems.get(ctx) ?? new Map<string, string>();
  lastItems.set(ctx, last);
  const items = itemsOf(ctx.db, filling.id);
  const item = pickRandom(items.length > 1 ? items.filter((i) => i.name !== last.get(filling.name)) : items, ctx.random);
  if (item) last.set(filling.name, item.name);
  return item;
}

/**
 * A variable: # and a word that starts with a letter, « some_ » asking for the
 * portion. Or a link, matched whole and without a word, so that its anchor is not taken for a variable.
 */
const VARIABLE_OR_LINK = /(?:https?:\/\/|[\p{L}\p{N}-]\.\p{L}{2,}\/)\S*|#(some_)?(\p{L}[\p{L}\p{N}_]*)/giu;

/** The variables of a text: as typed, and the word they are made of, in lower case, without « some_ ». */
function variablesIn(text: string): { variable: string; name: string }[] {
  return [...text.matchAll(VARIABLE_OR_LINK)].flatMap(([variable, , word]) => (word ? [{ variable, name: word.toLowerCase() }] : []));
}

/**
 * Replaces the variables of the fillings by items drawn at random, one draw
 * each; the others are left as they are. An item that opens a sentence takes a capital.
 */
export function fillVariables(ctx: Context, text: string): string {
  return text.replace(VARIABLE_OR_LINK, (found: string, some: string | undefined, word: string | undefined, at: number) => {
    if (!word) return found;
    const name = word.toLowerCase();
    const filling = name === FOOD ? drawByWeight(ctx) : fillingRows(ctx.db).find((f) => f.name === name);
    const item = filling && drawItem(ctx, filling);
    if (!item) return found;
    const value = some ? (item.portion ?? `some ${item.name}`) : item.name;
    return /(^|[.!?]\s+)$/.test(text.slice(0, at)) ? value.replace(/^\p{L}/u, (letter) => letter.toUpperCase()) : value;
  });
}

/** The variables that do not come from the fillings: those renderLine replaces itself. */
const FIXED_VARIABLES = ['name', 'atname', 'icon', 'follow', 'twitch'];

/** Refuses, with a ToolError, a line with a variable that nothing replaces. The anchor of a link is not one, nor is « #34 ». */
export function checkVariables(db: Database.Database, text: string): void {
  const names = [FOOD, ...fillingRows(db).map((f) => f.name)];
  const known = [...FIXED_VARIABLES, ...names.flatMap((name) => [name, `some_${name}`])];
  for (const { variable } of variablesIn(text)) {
    if (!known.includes(variable.slice(1).toLowerCase())) {
      throw new ToolError(`Unknown variable ${variable}. Known: ${known.map((name) => `#${name}`).join(', ')}.`);
    }
  }
}

/** The lines, of any kind and any scenario, that use a variable of the filling. */
function linesUsing(db: Database.Database, filling: string): string[] {
  const lines = db
    .prepare('SELECT text FROM salutation_lines UNION ALL SELECT text FROM reply_lines UNION ALL SELECT text FROM shoutout_lines')
    .pluck()
    .all() as string[];
  return lines.filter((text) => variablesIn(text).some(({ name }) => name === filling));
}

function fillingByName(db: Database.Database, name: unknown): FillingRow {
  const filling = fillingRows(db).find((f) => f.name === name);
  if (!filling) throw new ToolError(`No filling ${String(name)}.`);
  return filling;
}

/** Refuses weights with which #food would have nothing to draw. */
function checkFoodDrawable(db: Database.Database): void {
  if (fillingRows(db).every((f) => f.weight === 0)) {
    throw new ToolError('At least one filling must have a weight above 0, for #food.');
  }
}

/** The name of a filling to save; a ToolError when its variables could not work. */
function fillingNameArg(name: unknown): string {
  if (typeof name !== 'string' || !/^[a-z]+$/.test(name)) throw new ToolError('name must be made of lower case letters, without accents.');
  // The fixed variables are replaced even at the start of a longer word.
  if (name === FOOD || name === 'some' || FIXED_VARIABLES.some((fixed) => name.startsWith(fixed))) {
    throw new ToolError(`The name ${name} is reserved: it is, or starts with, another variable.`);
  }
  return name;
}

const ITEM_MAX_LENGTH = 60;

function itemText(field: string, value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') throw new ToolError(`The ${field} of an item must be a non-empty string.`);
  if (text.length > ITEM_MAX_LENGTH) throw new ToolError(`The ${field} of an item must be at most ${ITEM_MAX_LENGTH} characters long.`);
  if (text.includes('#') || containsLink(text)) throw new ToolError(`The ${field} of an item must have neither # nor a link.`);
  const problem = chatLineProblem(text);
  if (problem) throw new ToolError(`The ${field} of an item ${problem}`);
  return text;
}

type NewItem = Omit<Item, 'id'>;

function itemArg(value: unknown): NewItem {
  const { name, portion } = (value ?? {}) as Record<string, unknown>;
  return { name: itemText('name', name), portion: portion === undefined ? null : itemText('portion', portion) };
}

/** Adds items to a filling; a ToolError when it already has one of that name, whatever the case. */
function addItems(ctx: Context, fillingId: number, items: NewItem[]): void {
  const insert = ctx.db.prepare('INSERT INTO filling_items (filling_id, name, portion, added_at) VALUES (?, ?, ?, ?)');
  const names = new Set(itemsOf(ctx.db, fillingId).map((i) => i.name.toLowerCase()));
  for (const { name, portion } of items) {
    if (names.has(name.toLowerCase())) throw new ToolError(`The filling already has ${name}.`);
    names.add(name.toLowerCase());
    insert.run(fillingId, name, portion, ctx.nowIso());
  }
}

function weightsArg(weights: unknown): [name: string, weight: number][] {
  const entries = typeof weights === 'object' && weights !== null ? Object.entries(weights) : [];
  if (entries.length === 0) throw new ToolError('weights must give the weight of one filling or more.');
  for (const [, weight] of entries) {
    if (!Number.isInteger(weight) || weight < 0 || weight > MAX_WEIGHT) {
      throw new ToolError(`A weight must be an integer from 0 to ${MAX_WEIGHT}.`);
    }
  }
  return entries;
}

const itemProperties = {
  name: { type: 'string', description: 'What #<filling> gives, e.g. Comté, tangerines.' },
  portion: { type: 'string', description: 'What #some_<filling> gives, e.g. a slice of Comté; « some » and the name when missing.' },
};

/** Fillings: lists of items (cheeses, fruits) that vary the lines of the bot, one drawn at random for each variable. */
export const fillings: Feature = {
  name: 'fillings',
  migrations: [
    {
      id: 'fillings-001',
      sql: `CREATE TABLE fillings (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        weight INTEGER NOT NULL DEFAULT 0,
        added_at TEXT NOT NULL
      );
      CREATE TABLE filling_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filling_id INTEGER NOT NULL REFERENCES fillings (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        portion TEXT,
        added_at TEXT NOT NULL
      );
      CREATE INDEX filling_items_filling_id ON filling_items (filling_id);
      ${DEFAULT_FILLINGS.map(insertFillingSql).join('\n      ')}`,
    },
  ],
  tools: {
    list_fillings: {
      description:
        'Lists the fillings, whose items vary the lines of the bot. In a line, #cheese is replaced at send time by the name of ' +
        'an item of the filling « cheese », drawn at random, and #some_cheese by its portion. #food and #some_food first draw ' +
        'the filling, by weight (0: never).',
      inputSchema: { type: 'object', properties: {} },
      run(_args, ctx) {
        return listFillings(ctx.db);
      },
    },
    save_filling: {
      description: 'Creates a filling, or replaces every item of an existing one (see list_fillings).',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Lower case letters, singular: « cheese » gives #cheese and #some_cheese.' },
          items: { type: 'array', minItems: 1, items: { type: 'object', properties: itemProperties, required: ['name'] } },
        },
        required: ['name', 'items'],
      },
      run(args, ctx) {
        const { db } = ctx;
        const name = fillingNameArg(args.name);
        if (!Array.isArray(args.items) || args.items.length === 0) throw new ToolError('items must be a list of one item or more.');
        const items = args.items.map(itemArg);
        db.transaction(() => {
          db.prepare('INSERT INTO fillings (name, added_at) VALUES (?, ?) ON CONFLICT (name) DO NOTHING').run(name, ctx.nowIso());
          const { id } = fillingByName(db, name);
          db.prepare('DELETE FROM filling_items WHERE filling_id = ?').run(id);
          addItems(ctx, id, items);
        })();
        return listFillings(db).find((f) => f.name === name);
      },
    },
    add_filling_item: {
      description: 'Adds an item to a filling (see list_fillings).',
      inputSchema: {
        type: 'object',
        properties: { filling: { type: 'string', description: 'Name of the filling.' }, ...itemProperties },
        required: ['filling', 'name'],
      },
      run(args, ctx) {
        const filling = fillingByName(ctx.db, args.filling);
        addItems(ctx, filling.id, [itemArg(args)]);
        return { filling: filling.name, ...itemsOf(ctx.db, filling.id).at(-1) };
      },
    },
    delete_filling_item: {
      description: 'Deletes an item of a filling by its id (see list_fillings). The last one of a filling cannot be deleted.',
      inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
      run(args, ctx) {
        const filling = fillingRows(ctx.db).find((f) => itemsOf(ctx.db, f.id).some((i) => i.id === args.id));
        if (!filling) throw new ToolError(`No item ${String(args.id)}.`);
        if (itemsOf(ctx.db, filling.id).length === 1) {
          throw new ToolError(`It is the last item of ${filling.name}: add another one first, or delete the filling.`);
        }
        ctx.db.prepare('DELETE FROM filling_items WHERE id = ?').run(args.id);
        return { deleted: true };
      },
    },
    delete_filling: {
      description: 'Deletes a filling and its items, unless a line uses its variables or it is the only one #food can draw.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      run(args, ctx) {
        const { id, name } = fillingByName(ctx.db, args.name);
        const lines = linesUsing(ctx.db, name);
        if (lines.length > 0) {
          throw new ToolError(`Lines use ${name}, change them first: ${lines.map((text) => `« ${text} »`).join(', ')}`);
        }
        ctx.db.transaction(() => {
          ctx.db.prepare('DELETE FROM fillings WHERE id = ?').run(id);
          checkFoodDrawable(ctx.db);
        })();
        return { deleted: true };
      },
    },
    set_food_weights: {
      description:
        `Sets the weights of one or more fillings in #food, from 0 (never drawn) to ${MAX_WEIGHT}; the others are kept. ` +
        'Weights 6 and 4 give 60 % and 40 %.',
      inputSchema: {
        type: 'object',
        properties: {
          weights: {
            type: 'object',
            description: 'Filling name → weight, e.g. {"cheese": 6, "fruit": 4}.',
            additionalProperties: { type: 'integer', minimum: 0, maximum: MAX_WEIGHT },
          },
        },
        required: ['weights'],
      },
      run(args, ctx) {
        const weights = weightsArg(args.weights);
        const update = ctx.db.prepare('UPDATE fillings SET weight = ? WHERE name = ?');
        ctx.db.transaction(() => {
          for (const [name, weight] of weights) {
            if (update.run(weight, name).changes === 0) throw new ToolError(`No filling ${name}.`);
          }
          checkFoodDrawable(ctx.db);
        })();
        return foodWeights(ctx.db);
      },
    },
  },
};

import type Database from 'better-sqlite3';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { chatLineProblem } from './chatLine.ts';
import { checkVariables } from './fillings.ts';
import { pickRandom } from './random.ts';
import { SQL_NOW, sqlString } from './sql.ts';

/** The permanent scenario, used when no temporary one is active or when that one says nothing. */
export const BASE_SCENARIO = 'base';

interface ThemeContent {
  name: string;
  keywords: string[];
  lines: string[];
}

interface ScenarioContent {
  themes: ThemeContent[];
  defaultLines: string[];
  salutationLines: string[];
}

const HOW_ARE_YOU = ['how are you', 'how r u', 'how are u', 'doing', 'ça va', 'tudo bem'];
const THANKS = ['thanks', 'thank you', 'love', 'good bot', 'merci'];

/** Default lines from the old bot. */
const BASE_CONTENT: ScenarioContent = {
  themes: [
    {
      name: 'forme',
      keywords: HOW_ARE_YOU,
      lines: ['All systems nominal, #name! #icon', 'Beep boop, feeling good #name!'],
    },
    { name: 'merci', keywords: THANKS, lines: ['Thank youuuu #name :)', '#name <3 <3 <3'] },
  ],
  defaultLines: [
    "I'm only a bot, you know #name! #icon",
    "I'm a nice bot, you know #name! #icon",
    'Beep beep boop #name',
    'Beep boop! Beep beep boop #name',
  ],
  salutationLines: [],
};

/** The return of the bot in December 2026, active as soon as the bot is deployed. */
const COMEBACK_CONTENT: ScenarioContent = {
  themes: [
    {
      name: 'retour',
      keywords: ['back', 'return', 'returned', 'missed', 'welcome', 'retour'],
      lines: [
        "Thank you #name, it's good to be home <3",
        'I missed you too #name! #icon',
        "Yes, I'm back #name, and I'm not going anywhere!",
      ],
    },
    {
      name: 'vacances',
      keywords: ['holiday', 'holidays', 'vacation', 'vacations', 'where', 'away', 'gone', 'vacances'],
      lines: [
        'Months of well-deserved holidays #name, my circuits are fully recharged!',
        'I was on a beach, #name. Sand in the fans, but totally worth it #icon',
        'Even bots need a break, #name!',
      ],
    },
    {
      name: 'forme',
      keywords: HOW_ARE_YOU,
      lines: [
        'Never felt better #name! Zero bugs... almost #icon',
        'Rested, recharged and happy to see you #name!',
        '100% battery, #name! And you?',
      ],
    },
    {
      name: 'merci',
      keywords: THANKS,
      lines: ["Aww #name, you'll make my LEDs blush #icon", 'Love you too #name <3'],
    },
  ],
  defaultLines: [
    'Beep boop, so happy to be back #name! #icon',
    'Still a bot #name, but a very well rested one #icon',
    'So good to see you all again, #name!',
  ],
  salutationLines: [
    '#name! So good to see you again #icon',
    "I'm back, and so are you #name! #icon",
    'Hello #name, I missed this place! #icon',
  ],
};

const COMEBACK_PERIOD = { startsAt: '2026-12-23T00:00:00.000Z', endsAt: '2026-12-31T12:00:00.000Z' };

/** SQL that inserts a scenario with its themes and lines, for a migration. */
function insertScenarioSql(name: string, content: ScenarioContent, period?: { startsAt: string; endsAt: string }): string {
  const themes = [
    ...content.themes.map((t) => ({ ...t, kind: 'keywords' })),
    { name: 'default', kind: 'default', keywords: [], lines: content.defaultLines },
    { name: 'salutations', kind: 'salutations', keywords: [], lines: content.salutationLines },
  ];
  const statements = [
    `INSERT INTO scenarios (name, permanent, starts_at, ends_at, added_at) VALUES
      (${sqlString(name)}, ${period ? 0 : 1}, ${period ? `${sqlString(period.startsAt)}, ${sqlString(period.endsAt)}` : 'NULL, NULL'}, ${SQL_NOW});`,
  ];
  for (const theme of themes) {
    statements.push(
      `INSERT INTO scenario_themes (scenario_id, name, kind, keywords, added_at)
       SELECT id, ${sqlString(theme.name)}, '${theme.kind}', ${sqlString(JSON.stringify(theme.keywords))}, ${SQL_NOW}
       FROM scenarios WHERE name = ${sqlString(name)};`,
    );
    for (const line of theme.lines) {
      statements.push(
        `INSERT INTO reply_lines (theme_id, text, added_at)
         SELECT t.id, ${sqlString(line)}, ${SQL_NOW} FROM scenario_themes t JOIN scenarios s ON s.id = t.scenario_id
         WHERE s.name = ${sqlString(name)} AND t.name = ${sqlString(theme.name)};`,
      );
    }
  }
  return statements.join('\n');
}

/** Words of a text, without case, accents or punctuation, between single spaces: " ca va " */
export function normalizeWords(text: string): string {
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .trim();
  return ` ${words} `;
}

/** A text without the variation selectors, which only change how an emoji is drawn. */
function plainEmojis(text: string): string {
  return text.replace(/[\u{FE0E}\u{FE0F}]/gu, '');
}

/** What to look for in a message for a keyword: normalized words, or emojis when it has no word; undefined when it has neither. */
function keywordSought(keyword: string): { words: string } | { emojis: string } | undefined {
  const words = normalizeWords(keyword);
  if (words.trim() !== '') return { words };
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(keyword) ? { emojis: plainEmojis(keyword).trim() } : undefined;
}

export interface Theme {
  id: number;
  name: string;
  scenario: string;
  kind: 'keywords' | 'default' | 'salutations';
  keywords: string[];
}

const THEME_COLUMNS = 't.id, t.name, s.name AS scenario, t.kind, t.keywords';

type ThemeRow = Omit<Theme, 'keywords'> & { keywords: string };

function toTheme(row: ThemeRow): Theme {
  return { ...row, keywords: JSON.parse(row.keywords) as string[] };
}

/** Themes of a scenario that have at least one line, in creation order. */
function usableThemes(db: Database.Database, scenario: string): Theme[] {
  const rows = db
    .prepare(
      `SELECT ${THEME_COLUMNS}
       FROM scenario_themes t JOIN scenarios s ON s.id = t.scenario_id
       WHERE s.name = ? AND EXISTS (SELECT 1 FROM reply_lines l WHERE l.theme_id = t.id)
       ORDER BY t.id`,
    )
    .all(scenario) as ThemeRow[];
  return rows.map(toTheme);
}

/** Name of the temporary scenario in progress, if any. */
function temporaryScenario(ctx: Context): string | undefined {
  return ctx.db
    .prepare('SELECT name FROM scenarios WHERE permanent = 0 AND starts_at <= @now AND ends_at > @now')
    .pluck()
    .get({ now: ctx.nowIso() }) as string | undefined;
}

/** Name of the scenario the bot follows now. */
export function activeScenario(ctx: Context): string {
  return temporaryScenario(ctx) ?? BASE_SCENARIO;
}

/** The scenarios to look a theme up in, first to last: the temporary one in progress, then « base ». */
function activeScenarios(ctx: Context): string[] {
  const temporary = temporaryScenario(ctx);
  return temporary === undefined ? [BASE_SCENARIO] : [temporary, BASE_SCENARIO];
}

/** A message in which to recognize a theme. */
interface Message {
  /** As typed, for the emojis. */
  text: string;
  /** Its normalized words, without the bot's names. */
  words: string;
}

function keywordCount(theme: Theme, { text, words }: Message): number {
  const emojis = plainEmojis(text);
  const found = theme.keywords.flatMap((keyword) => {
    const sought = keywordSought(keyword);
    if (!sought) return [];
    if ('words' in sought) return words.includes(sought.words) ? [sought.words] : [];
    return emojis.includes(sought.emojis) ? [sought.emojis] : [];
  });
  return new Set(found).size;
}

/**
 * The theme recognized in a message: in the first active scenario
 * that has one, the theme with the most keywords; the first created wins a tie.
 */
export function recognizedTheme(ctx: Context, message: Message): Theme | undefined {
  for (const scenario of activeScenarios(ctx)) {
    let best: { theme: Theme; count: number } | undefined;
    for (const theme of usableThemes(ctx.db, scenario)) {
      const count = keywordCount(theme, message);
      if (count > (best?.count ?? 0)) best = { theme, count };
    }
    if (best) return best.theme;
  }
  return undefined;
}

/** The theme of an interpellation in which no other is recognized. */
export function defaultTheme(ctx: Context): Theme | undefined {
  return activeScenarios(ctx)
    .flatMap((scenario) => usableThemes(ctx.db, scenario))
    .find((theme) => theme.kind === 'default');
}

/** The texts viewers without a personal line are greeted with during a temporary scenario. */
export function scenarioSalutationLines(ctx: Context): string[] {
  const scenario = temporaryScenario(ctx);
  if (scenario === undefined) return [];
  return ctx.db
    .prepare(
      `SELECT l.text FROM reply_lines l
       JOIN scenario_themes t ON t.id = l.theme_id JOIN scenarios s ON s.id = t.scenario_id
       WHERE s.name = ? AND t.kind = 'salutations' ORDER BY l.id`,
    )
    .pluck()
    .all(scenario) as string[];
}

interface ReplyLine {
  id: number;
  text: string;
}

function replyLines(db: Database.Database, themeId: number): ReplyLine[] {
  return db.prepare('SELECT id, text FROM reply_lines WHERE theme_id = ? ORDER BY id').all(themeId) as ReplyLine[];
}

/** Picks the line to send now: at random, but not the last one sent of that theme when it has others. */
export function takeReplyLine(ctx: Context, theme: Theme): string | undefined {
  const lines = replyLines(ctx.db, theme.id);
  const last = ctx.db
    .prepare('SELECT id FROM reply_lines WHERE theme_id = ? AND last_sent_at IS NOT NULL ORDER BY last_sent_at DESC LIMIT 1')
    .pluck()
    .get(theme.id);
  const line = pickRandom(lines.length > 1 ? lines.filter((l) => l.id !== last) : lines);
  if (line) ctx.db.prepare('UPDATE reply_lines SET last_sent_at = ? WHERE id = ?').run(ctx.nowIso(), line.id);
  return line?.text;
}

/**
 * The text of a line, trimmed; a ToolError when it is empty, on several lines,
 * could be read as a chat command (see chatLineProblem), or has an unknown variable.
 */
export function replyLineText(db: Database.Database, value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') throw new ToolError('text must be a non-empty string.');
  const problem = chatLineProblem(text);
  if (problem) throw new ToolError(`text ${problem}`);
  checkVariables(db, text);
  return text;
}

/** Adds a line to a theme; a ToolError when the theme is unknown or the text refused (see replyLineText). */
export function addReplyLine(ctx: Context, themeId: unknown, value: unknown): ReplyLine {
  themeById(ctx.db, themeId);
  const text = replyLineText(ctx.db, value);
  const { lastInsertRowid } = ctx.db
    .prepare('INSERT INTO reply_lines (theme_id, text, added_at) VALUES (?, ?, ?)')
    .run(themeId, text, ctx.nowIso());
  return { id: Number(lastInsertRowid), text };
}

/** The theme of that id; a ToolError when there is none. */
export function themeById(db: Database.Database, id: unknown): Theme {
  if (!Number.isInteger(id)) throw new ToolError('The theme id must be an integer.');
  const row = db
    .prepare(`SELECT ${THEME_COLUMNS} FROM scenario_themes t JOIN scenarios s ON s.id = t.scenario_id WHERE t.id = ?`)
    .get(id) as ThemeRow | undefined;
  if (!row) throw new ToolError(`No theme ${String(id)}.`);
  return toTheme(row);
}

interface ScenarioRow {
  id: number;
  name: string;
  permanent: number;
  startsAt: string | null;
  endsAt: string | null;
}

/** Every scenario with its themes and lines, as the tools show them. */
export function listScenarios(ctx: Context) {
  const { db } = ctx;
  const active = activeScenario(ctx);
  const rows = db
    .prepare('SELECT id, name, permanent, starts_at AS startsAt, ends_at AS endsAt FROM scenarios ORDER BY id')
    .all() as ScenarioRow[];
  return rows.map(({ id, permanent, ...scenario }) => ({
    ...scenario,
    permanent: permanent === 1,
    active: scenario.name === active,
    themes: (
      db.prepare('SELECT id, name, keywords FROM scenario_themes WHERE scenario_id = ? ORDER BY id').all(id) as {
        id: number;
        name: string;
        keywords: string;
      }[]
    ).map((theme) => ({
      ...theme,
      keywords: JSON.parse(theme.keywords) as string[],
      lines: replyLines(db, theme.id),
    })),
  }));
}

function nameArg(name: unknown): string {
  if (typeof name !== 'string' || name.trim() === '') throw new ToolError('name must be a non-empty string.');
  return name.trim();
}

function scenarioByName(db: Database.Database, name: unknown): ScenarioRow {
  const row = db
    .prepare('SELECT id, name, permanent, starts_at AS startsAt, ends_at AS endsAt FROM scenarios WHERE name = ?')
    .get(nameArg(name)) as ScenarioRow | undefined;
  if (!row) throw new ToolError(`No scenario ${String(name)}.`);
  return row;
}

function temporaryByName(db: Database.Database, name: unknown): ScenarioRow {
  const row = scenarioByName(db, name);
  if (row.permanent) throw new ToolError(`« ${row.name} » is the permanent scenario: it can be neither activated nor deleted.`);
  return row;
}

function endDate(ctx: Context, value: unknown): string {
  const at = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(at)) throw new ToolError('ends_at must be an ISO 8601 date, e.g. 2026-12-31T12:00:00Z.');
  if (at <= ctx.clock.now()) throw new ToolError('ends_at must be in the future.');
  return new Date(at).toISOString();
}

/** Ends the temporary scenario in progress, and forgets the dates of one still to come. */
function clearTemporary(ctx: Context): void {
  ctx.db.prepare('UPDATE scenarios SET starts_at = NULL, ends_at = NULL WHERE permanent = 0').run();
}

function keywordsArg(keywords: unknown): string[] {
  const valid =
    Array.isArray(keywords) &&
    keywords.length > 0 &&
    keywords.every((k): k is string => typeof k === 'string' && keywordSought(k) !== undefined);
  if (!valid) throw new ToolError('keywords must be a non-empty list of words, phrases or emojis.');
  return keywords.map((k) => k.trim());
}

const nameSchema = {
  type: 'object',
  properties: { name: { type: 'string', description: 'Name of the scenario.' } },
  required: ['name'],
};

const idSchema = { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] };

/** Scenarios: what the bot talks about when addressed, by theme, and how it greets meanwhile. */
export const scenarios: Feature = {
  name: 'scenarios',
  migrations: [
    {
      id: 'scenarios-001',
      sql: `CREATE TABLE scenarios (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        permanent INTEGER NOT NULL DEFAULT 0,
        starts_at TEXT,
        ends_at TEXT,
        added_at TEXT NOT NULL
      );
      CREATE TABLE scenario_themes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scenario_id INTEGER NOT NULL REFERENCES scenarios (id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('keywords', 'default', 'salutations')),
        keywords TEXT NOT NULL,
        added_at TEXT NOT NULL,
        UNIQUE (scenario_id, name)
      );
      CREATE TABLE reply_lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        theme_id INTEGER NOT NULL REFERENCES scenario_themes (id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        added_at TEXT NOT NULL,
        last_sent_at TEXT
      );
      CREATE INDEX reply_lines_theme_id ON reply_lines (theme_id);
      ${insertScenarioSql(BASE_SCENARIO, BASE_CONTENT)}
      ${insertScenarioSql('comeback', COMEBACK_CONTENT, COMEBACK_PERIOD)}`,
    },
  ],
  tools: {
    list_scenarios: {
      description:
        'Lists the scenarios with their themes, keywords and lines. The active one is the temporary scenario in ' +
        'progress, else « base ». Each has two special themes: « default » (no other theme recognized) and ' +
        '« salutations » (greets viewers without a personal line while a temporary scenario is active, half of ' +
        'the time when their country is known).',
      inputSchema: { type: 'object', properties: {} },
      run(_args, ctx) {
        return listScenarios(ctx);
      },
    },
    create_scenario: {
      description: 'Creates a temporary scenario, inactive, with its empty « default » and « salutations » themes.',
      inputSchema: nameSchema,
      run(args, ctx) {
        const name = nameArg(args.name);
        const { db } = ctx;
        if (db.prepare('SELECT 1 FROM scenarios WHERE name = ?').get(name)) {
          throw new ToolError(`Scenario ${name} already exists.`);
        }
        db.transaction(() => {
          const now = ctx.nowIso();
          const id = db.prepare('INSERT INTO scenarios (name, added_at) VALUES (?, ?)').run(name, now).lastInsertRowid;
          const insert = db.prepare(
            "INSERT INTO scenario_themes (scenario_id, name, kind, keywords, added_at) VALUES (@id, @kind, @kind, '[]', @now)",
          );
          for (const kind of ['default', 'salutations']) insert.run({ id, kind, now });
        })();
        return listScenarios(ctx).find((s) => s.name === name);
      },
    },
    activate_scenario: {
      description: 'Activates a temporary scenario now, until ends_at; it replaces the one in progress.',
      inputSchema: {
        type: 'object',
        properties: { ...nameSchema.properties, ends_at: { type: 'string', description: 'ISO 8601 date, with its time zone.' } },
        required: ['name', 'ends_at'],
      },
      run(args, ctx) {
        const { id, name } = temporaryByName(ctx.db, args.name);
        const endsAt = endDate(ctx, args.ends_at);
        ctx.db.transaction(() => {
          clearTemporary(ctx);
          ctx.db.prepare('UPDATE scenarios SET starts_at = ?, ends_at = ? WHERE id = ?').run(ctx.nowIso(), endsAt, id);
        })();
        return { active: name, endsAt };
      },
    },
    stop_scenario: {
      description: 'Stops the temporary scenario in progress: « base » takes over.',
      inputSchema: { type: 'object', properties: {} },
      run(_args, ctx) {
        clearTemporary(ctx);
        return { active: BASE_SCENARIO };
      },
    },
    delete_scenario: {
      description: 'Deletes a temporary scenario with its themes and lines.',
      inputSchema: nameSchema,
      run(args, ctx) {
        ctx.db.prepare('DELETE FROM scenarios WHERE id = ?').run(temporaryByName(ctx.db, args.name).id);
        return { deleted: true };
      },
    },
    save_theme: {
      description:
        'Creates a theme in a scenario, or replaces the keywords of an existing one (its lines are kept). A keyword is ' +
        'a word or a phrase, matched as whole words, without case or accents, or an emoji, matched anywhere.',
      inputSchema: {
        type: 'object',
        properties: {
          scenario: { type: 'string', description: 'Name of the scenario.' },
          name: { type: 'string', description: 'Name of the theme.' },
          keywords: { type: 'array', items: { type: 'string' } },
        },
        required: ['scenario', 'name', 'keywords'],
      },
      run(args, ctx) {
        const scenario = scenarioByName(ctx.db, args.scenario);
        const name = nameArg(args.name);
        if (name === 'default' || name === 'salutations') throw new ToolError(`The theme ${name} has no keywords.`);
        const keywords = keywordsArg(args.keywords);
        const id = ctx.db
          .prepare(
            `INSERT INTO scenario_themes (scenario_id, name, kind, keywords, added_at) VALUES (?, ?, 'keywords', ?, ?)
             ON CONFLICT (scenario_id, name) DO UPDATE SET keywords = excluded.keywords RETURNING id`,
          )
          .pluck()
          .get(scenario.id, name, JSON.stringify(keywords), ctx.nowIso());
        return { id, scenario: scenario.name, name, keywords };
      },
    },
    delete_theme: {
      description: 'Deletes a theme and its lines, by its id (see list_scenarios).',
      inputSchema: idSchema,
      run(args, ctx) {
        const theme = themeById(ctx.db, args.id);
        if (theme.kind !== 'keywords') throw new ToolError(`The theme ${theme.name} cannot be deleted; delete its lines.`);
        ctx.db.prepare('DELETE FROM scenario_themes WHERE id = ?').run(theme.id);
        return { deleted: true };
      },
    },
    add_reply_line: {
      description:
        'Adds a line to a theme, by the theme id (see list_scenarios). Same variables as salutation lines: #name, ' +
        '#atname, #icon, #follow, #twitch, and those of the fillings (see list_fillings).',
      inputSchema: {
        type: 'object',
        properties: { theme_id: { type: 'integer' }, text: { type: 'string' } },
        required: ['theme_id', 'text'],
      },
      run(args, ctx) {
        return addReplyLine(ctx, args.theme_id, args.text);
      },
    },
    delete_reply_line: {
      description: 'Deletes a line of a theme by its id (see list_scenarios).',
      inputSchema: idSchema,
      run(args, ctx) {
        if (!Number.isInteger(args.id)) throw new ToolError('id must be an integer.');
        const deleted = ctx.db.prepare('DELETE FROM reply_lines WHERE id = ?').run(args.id).changes > 0;
        if (!deleted) throw new ToolError(`No reply line ${args.id}.`);
        return { deleted: true };
      },
    },
  },
};

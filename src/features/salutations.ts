import type Database from 'better-sqlite3';
import type { ChatMessage, ViewerIdentity } from '../core/events.ts';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { checkVariables, fillVariables } from './fillings.ts';
import { awaitsReply } from './interpellationLog.ts';
import { localHour } from './localTime.ts';
import { pickRandom, randomDelay, without } from './random.ts';
import { scenarioSalutationLines } from './scenarios.ts';
import { SQL_NOW, sqlString } from './sql.ts';
import { currentStream } from './streams.ts';
import { isSwitchOn } from './switches.ts';
import { knownViewerId, normalizeLogin } from './viewers.ts';

/** Minimum time between two salutations of the same viewer, from the one sent. */
export const SALUTATION_DELAY_MS = 8 * 60 * 60_000;

/** Country (ISO2, lower case) → language of its salutation lines; other countries get English. */
export const COUNTRY_LANGUAGES: Record<string, string> = {
  ar: 'es', at: 'de', au: 'en', be: 'fr', bo: 'es', br: 'pt', ch: 'en', cl: 'es', co: 'es',
  cr: 'es', cu: 'es', de: 'de', do: 'es', ec: 'es', es: 'es', fr: 'fr', gb: 'en', gt: 'es',
  hn: 'es', it: 'it', jp: 'ja', lu: 'fr', mc: 'fr', mx: 'es', ni: 'es', nl: 'nl', pa: 'es',
  pe: 'es', pl: 'pl', pr: 'es', pt: 'pt', py: 'es', ru: 'ru', sv: 'es', tr: 'tr', uy: 'es',
  ve: 'es',
};

/** Language lines inserted at installation, from the old bot. */
export const DEFAULT_LANGUAGE_LINES: Record<string, string[]> = {
  de: ['Willkommen #name #icon', 'Moin #name #icon', 'Moin Moin #name #icon'],
  en: [
    'We were waiting for you #name ! #icon',
    'Hello #name',
    'Hello dear #name',
    'Right on time #name',
    '#name is among us! #icon',
    'Welcome #name ! #icon',
    "I'm glad you're here #name ! #icon",
  ],
  es: ['Hola #name', 'Buenos días / Buenas tardes #name #icon'],
  fr: [
    'Salutations distinguées #name #icon',
    'Hello #name #icon',
    'Salut #name #icon',
    'Salut, ça va? #name',
    'Bonjour / Bonsoir #name #icon',
    'Bien ou bien #name? #icon',
    'Bienvenue #name! #icon',
  ],
  pt: ['Olá #name #icon', 'Oi #name #icon', 'como vai? #name', 'como está? #name', 'todo bem? #name'],
  ru: ['Привет #name #icon'],
};

/**
 * Language lines guaranteed by the migration salutations-002: text, then the
 * local hours at which it may be used (from included, to excluded), if any.
 * The texts from the old bot are kept to the letter, so that they match the
 * lines its archive brought.
 */
const GUARANTEED_LINES: Record<string, [text: string, from?: number, to?: number][]> = {
  en: [
    ['Good Morning! #atname #icon', 5, 12],
    ['Good Afternoon!  #atname #icon', 12, 18],
    ['Good Evening!  #atname #icon', 18, 3],
  ],
  fr: [
    ['Bonjour #name! #icon', 5, 18],
    ['Bon après midi #atname #icon', 12, 18],
    ['Bonsoir #atname ! #icon', 18, 3],
    ['Bien le bonsoir #name! #icon', 18, 3],
  ],
  pt: [
    ['Bom dia #atname #icon', 5, 12],
    ['boa tarde #atname #icon', 12, 18],
    ['#icon Boa noite #atname !', 18, 3],
  ],
  es: [
    ['Buenos días #atname #icon', 5, 12],
    ['Buenas tardes #atname #icon', 12, 20],
    ['Buenas noches #atname #icon', 20, 3],
  ],
  it: [
    ['Ciao #atname! #icon'],
    ['Buongiorno #atname #icon', 5, 17],
    ['Buonasera #atname! #icon', 17, 3],
  ],
  de: [
    ['Guten Morgen #atname #icon', 5, 11],
    ['Guten Tag #atname #icon', 11, 18],
    ['Guten Abend #atname #icon', 18, 3],
  ],
  ja: [
    ['おはようございます #atname #icon', 5, 11],
    ['こんにちは #atname #icon', 11, 18],
    ['こんばんは #atname #icon', 18, 3],
    ['やあ #atname #icon'],
    ['ようこそ #atname #icon'],
  ],
  ru: [
    ['Доброе утро #atname #icon', 5, 12],
    ['Добрый день #atname #icon', 12, 18],
    ['Добрый вечер #atname #icon', 18, 3],
  ],
  tr: [
    ['Merhaba! #atname #icon'],
    ['Günaydın #atname #icon', 5, 12],
    ['İyi günler #atname #icon', 12, 18],
    ['İyi akşamlar #atname #icon', 18, 3],
  ],
  nl: [
    ['Hoi #atname #icon'],
    ['Welkom #atname #icon'],
    ['Goedemorgen #atname #icon', 5, 12],
    ['Goedemiddag #atname #icon', 12, 18],
    ['Goedenavond #atname #icon', 18, 3],
  ],
  pl: [
    ['Cześć #atname #icon'],
    ['Witaj #atname #icon'],
    ['Dzień dobry #atname #icon', 5, 18],
    ['Dobry wieczór #atname #icon', 18, 3],
  ],
};

/** Lines that stood for several times of the day, replaced by those above. */
const REPLACED_LINES: [language: string, text: string][] = [
  ['fr', 'Bonjour / Bonsoir #name #icon'],
  ['es', 'Buenos días / Buenas tardes #name #icon'],
];

/** SQL that gives its hours to a language line, added if the database lacks it. */
function guaranteeLine(language: string, text: string, from?: number, to?: number): string {
  const same = `language = '${language}' AND text = ${sqlString(text)}`;
  const [fromHour, toHour] = [from ?? 'NULL', to ?? 'NULL'];
  return `UPDATE salutation_lines SET from_hour = ${fromHour}, to_hour = ${toHour} WHERE ${same};
      INSERT INTO salutation_lines (language, text, from_hour, to_hour, added_at)
        SELECT '${language}', ${sqlString(text)}, ${fromHour}, ${toHour}, ${SQL_NOW}
        WHERE NOT EXISTS (SELECT 1 FROM salutation_lines WHERE ${same});`;
}

interface SalutationLine {
  id: number;
  login: string | null;
  language: string | null;
  text: string;
  /** Local hours of the viewer at which the line may be used, from included, to excluded; null for a neutral line. */
  from_hour: number | null;
  to_hour: number | null;
}

/**
 * The personal lines of a viewer. They are keyed by login, not by Twitch id,
 * so that a shoutout can find the lines of a streamer known only by login.
 */
export function personalLines(db: Database.Database, login: string): string[] {
  return db
    .prepare('SELECT text FROM salutation_lines WHERE login = ? ORDER BY id')
    .pluck()
    .all(normalizeLogin(login)) as string[];
}

/** Adds a personal line to a viewer, by login. */
export function addPersonalLine(ctx: Context, login: string, text: string): void {
  ctx.db
    .prepare('INSERT INTO salutation_lines (login, text, added_at) VALUES (?, ?, ?)')
    .run(normalizeLogin(login), text, ctx.nowIso());
}

type HourRange = Pick<SalutationLine, 'from_hour' | 'to_hour'>;

/** True if the line suits the viewer's local hour: a neutral line always does, one with hours needs a known hour. */
function suitsHour({ from_hour, to_hour }: HourRange, hour: number | undefined): boolean {
  if (from_hour === null || to_hour === null) return true;
  if (hour === undefined) return false;
  return from_hour < to_hour ? hour >= from_hour && hour < to_hour : hour >= from_hour || hour < to_hour;
}

/** The lines of a language that suit the hour: those with hours, and the neutral ones. */
interface LanguageLines {
  ofTheHour: string[];
  neutral: string[];
}

function languageLines(db: Database.Database, language: string, hour: number | undefined): LanguageLines {
  const lines = db
    .prepare('SELECT text, from_hour, to_hour FROM salutation_lines WHERE language = ? ORDER BY id')
    .all(language) as (HourRange & { text: string })[];
  const suitable = lines.filter((l) => suitsHour(l, hour));
  return {
    ofTheHour: suitable.filter((l) => l.from_hour !== null).map((l) => l.text),
    neutral: suitable.filter((l) => l.from_hour === null).map((l) => l.text),
  };
}

/** A viewer's place, as far as salutations need it; undefined when their country is not known. */
interface Place {
  language: string | undefined;
  /** Their local hour now; undefined when their city is not known. */
  hour: number | undefined;
}

function placeOf(ctx: Context, viewerId: string): Place | undefined {
  const row = ctx.db.prepare('SELECT iso2, latitude, longitude FROM localisations WHERE viewer_id = ?').get(viewerId) as
    | { iso2: string | null; latitude: number | null; longitude: number | null }
    | undefined;
  if (!row?.iso2) return undefined;
  const { latitude, longitude } = row;
  return {
    language: COUNTRY_LANGUAGES[row.iso2.toLowerCase()],
    hour: latitude !== null && longitude !== null ? localHour(latitude, longitude, ctx.clock.now()) : undefined,
  };
}

/**
 * One of two groups of lines: the first with the probability `share`, the
 * second otherwise; the one that has lines when the other is empty.
 */
function pickGroup(ctx: Context, first: string[], share: number, second: string[]): string[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  return ctx.random() < share ? first : second;
}

/**
 * Lines for a place: of its language if any suits the hour, else in English.
 * Lines of the hour and neutral lines share the draw equally; when only
 * neutral lines suit, those of the language share it with the English ones.
 */
function linesForPlace(ctx: Context, { language, hour }: Place, last: string | undefined): string[] {
  const local = language ? languageLines(ctx.db, language, hour) : undefined;
  const english = languageLines(ctx.db, 'en', hour);
  const { ofTheHour, neutral } = local && local.ofTheHour.length + local.neutral.length > 0 ? local : english;
  const [first, second] = ofTheHour.length > 0 ? [ofTheHour, neutral] : [neutral, english.neutral];
  const others = without([...first, ...second], last);
  return pickGroup(
    ctx,
    first.filter((text) => others.includes(text)),
    0.5,
    second.filter((text) => others.includes(text)),
  );
}

/** Share of the personal lines, for a viewer whose country is known; the rest goes to their language. From the old bot. */
const PERSONAL_SHARE = 0.8;
/** Share of the lines of the temporary scenario, for a viewer whose country is known. */
const SCENARIO_SHARE = 0.5;

/** The personal line of each streamer's last shoutout, by login, per core: forgotten at a restart. */
const shoutoutPersonalLines = new WeakMap<Context, Map<string, { text: string; at: number }>>();

/** Remembers the personal line a streamer was just recommended with, so that their next salutation is another one. */
export function rememberShoutout(ctx: Context, login: string, text: string): void {
  let lines = shoutoutPersonalLines.get(ctx);
  if (!lines) shoutoutPersonalLines.set(ctx, (lines = new Map()));
  lines.set(normalizeLogin(login), { text, at: ctx.clock.now() });
}

/** The personal lines a viewer may be greeted with: not the one of a shoutout they had in the last 8 hours, even if it is the only one. */
function salutationPersonalLines(ctx: Context, login: string): string[] {
  const lines = personalLines(ctx.db, login);
  const shoutout = shoutoutPersonalLines.get(ctx)?.get(normalizeLogin(login));
  if (!shoutout || ctx.clock.now() - shoutout.at >= SALUTATION_DELAY_MS) return lines;
  return lines.filter((text) => text !== shoutout.text);
}

/**
 * The line a viewer is greeted with: a personal line if they have one, else a
 * line of the temporary scenario, mixed with lines of their language when
 * their country is known; else a line of their language, or neutral English.
 * Not `last`, the line of the previous salutation, when there are others.
 */
function salutationLine(ctx: Context, viewer: ViewerIdentity, last: string | undefined): string | undefined {
  const personal = salutationPersonalLines(ctx, viewer.login);
  const own = without(personal.length > 0 ? personal : scenarioSalutationLines(ctx), last);
  const place = placeOf(ctx, viewer.id);
  const ownShare = personal.length > 0 ? PERSONAL_SHARE : SCENARIO_SHARE;
  let lines = own;
  if (place) lines = pickGroup(ctx, own, ownShare, linesForPlace(ctx, place, last));
  else if (own.length === 0) lines = linesForPlace(ctx, { language: undefined, hour: undefined }, last);
  return pickRandom(lines, ctx.random);
}

/** Emoticons for #icon, from the old bot; the empty one is deliberate (#icon may give nothing). */
export const EMOTICONS = [
  '<3', '<3 <3 <3', 'KonCha', '^^', ';)', ':)', '', 'CurseLit', 'HeyGuys', 'ttcBot', 'ttcBot_SG', 'MrDestructoid',
];

/** Follow phrases for #follow, from the old bot. */
export const FOLLOW_PHRASES = [
  'follow',
  'please follow',
  'drop a follow',
  'be sure to follow',
  "it's super important to follow",
  'you must follow',
  'what are you waiting for? follow',
];

/**
 * Replaces the variables of a salutation line, at send time: #atname gives the
 * mention of `displayName` (@Name), #name the name without @ (as in the old
 * bot), #icon one random emoticon and #follow one random
 * follow phrase (the same pick for every occurrence in the line); #twitch,
 * the link to the channel, is passed in `extra` (see channelLink). `extra`
 * maps further variables, written without '#' (e.g. { twitch: url }), to
 * their value; they are replaced first. The variables of the fillings
 * (#cheese, #some_food…) are replaced last, each by its own draw.
 */
export function renderLine(
  ctx: Context,
  text: string,
  displayName: string,
  extra: Record<string, string> = {},
): string {
  let out = text;
  for (const [name, value] of Object.entries(extra)) {
    out = out.replace(new RegExp(`#${name}`, 'gi'), () => value);
  }
  const icon = pickRandom(EMOTICONS, ctx.random) ?? '';
  const follow = pickRandom(FOLLOW_PHRASES, ctx.random) ?? '';
  const line = out
    .replace(/#(at)?name/gi, (_, at) => (at ? `@${displayName}` : displayName))
    .replace(/#icon/gi, () => icon)
    .replace(/#follow/gi, () => follow)
    .trim();
  return fillVariables(ctx, line);
}

/** Value of #twitch: the link to a channel, with a space so that the chat does not glue punctuation to it. */
export function channelLink(login: string): string {
  return `https://twitch.tv/${login.toLowerCase()} `;
}

/** True while the viewer's delay runs: they are not to be greeted. */
function inSalutationDelay(ctx: Context, viewerId: string): boolean {
  const last = lastSalutationAt(ctx.db, viewerId);
  return last !== undefined && ctx.clock.now() - last < SALUTATION_DELAY_MS;
}

/** Renders a line for the viewer it is addressed to. */
export function renderLineFor(ctx: Context, viewer: Pick<ViewerIdentity, 'login' | 'displayName'>, text: string): string {
  return renderLine(ctx, text, viewer.displayName, { twitch: channelLink(viewer.login) });
}

function lastSalutationAt(db: Database.Database, viewerId: string): number | undefined {
  const at = db.prepare('SELECT sent_at FROM last_salutations WHERE viewer_id = ?').pluck().get(viewerId) as
    | string
    | undefined;
  return at === undefined ? undefined : Date.parse(at);
}

/** Minimum time between two salutations sent to the chat. */
export const SALUTATION_SPACING_MS = 10_000;

/** Starts the viewer's 8-hour delay: they have just been greeted, or replied to. */
export function startSalutationDelay(ctx: Context, viewerId: string): void {
  ctx.db
    .prepare(
      `INSERT INTO last_salutations (viewer_id, sent_at) VALUES (?, ?)
       ON CONFLICT (viewer_id) DO UPDATE SET sent_at = excluded.sent_at`,
    )
    .run(viewerId, ctx.nowIso());
  ctx.db.prepare('DELETE FROM salutation_draws WHERE viewer_id = ?').run(viewerId);
}

/** True if the viewer has ever raided the channel: they are always greeted. */
function hasRaided(db: Database.Database, viewerId: string): boolean {
  return db.prepare('SELECT 1 FROM raids WHERE raider_id = ? LIMIT 1').get(viewerId) !== undefined;
}

/** The draw that still holds for the viewer: a refusal does for SALUTATION_DELAY_MS, an acceptance until their salutation or a reply. */
function currentDraw(ctx: Context, viewerId: string): 'accepted' | 'refused' | undefined {
  const draw = ctx.db.prepare('SELECT accepted, drawn_at FROM salutation_draws WHERE viewer_id = ?').get(viewerId) as
    | { accepted: number; drawn_at: string }
    | undefined;
  if (!draw) return undefined;
  if (draw.accepted) return 'accepted';
  return ctx.clock.now() - Date.parse(draw.drawn_at) < SALUTATION_DELAY_MS ? 'refused' : undefined;
}

/** Draws whether the viewer gets a salutation, unless a draw still holds; true when accepted. */
function drawSalutation(ctx: Context, viewerId: string): boolean {
  const current = currentDraw(ctx, viewerId);
  if (current) return current === 'accepted';
  const accepted = ctx.random() < ctx.salutationShare;
  recordDraw(ctx, viewerId, accepted);
  return accepted;
}

function recordDraw(ctx: Context, viewerId: string, accepted: boolean): void {
  ctx.db
    .prepare(
      `INSERT INTO salutation_draws (viewer_id, accepted, drawn_at) VALUES (?, ?, ?)
       ON CONFLICT (viewer_id) DO UPDATE SET accepted = excluded.accepted, drawn_at = excluded.drawn_at`,
    )
    .run(viewerId, Number(accepted), ctx.nowIso());
}

/** Sends one salutation and starts the viewer's delay; gives the line sent, if any. */
async function sendSalutation(viewer: ViewerIdentity, ctx: Context, last: string | undefined): Promise<string | undefined> {
  const line = salutationLine(ctx, viewer, last);
  if (line === undefined) return undefined;
  await ctx.chat.say(renderLineFor(ctx, viewer, line));
  startSalutationDelay(ctx, viewer.id);
  return line;
}

/** True when the bot greets: its switch is on, and a stream is live or offline salutations are on. */
function salutationsAllowed(ctx: Context): boolean {
  if (!isSwitchOn(ctx.db, 'salutations')) return false;
  return currentStream(ctx.db) !== undefined || isSwitchOn(ctx.db, 'offline_salutations');
}

/** Salutations waiting to be sent, at most one every SALUTATION_SPACING_MS. One per core. */
class SalutationQueue {
  readonly #ctx: Context;
  /** Viewers whose random wait runs, by id; they join #waiting at its end. */
  readonly #delayed = new Set<string>();
  readonly #waiting: ViewerIdentity[] = [];
  #lastSentAt = -Infinity;
  /** The line of the last salutation, forgotten at a restart. */
  #lastLine: string | undefined;
  #busy = false;

  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  has(viewerId: string): boolean {
    return this.#delayed.has(viewerId) || this.#waiting.some((v) => v.id === viewerId);
  }

  /** Greets the viewer in `delay` ms, or as soon as the spacing allows after that. */
  async schedule(viewer: ViewerIdentity, delay: number): Promise<void> {
    if (delay <= 0) return this.#push(viewer);
    this.#delayed.add(viewer.id);
    this.#ctx.clock.setTimeout(() => {
      this.#delayed.delete(viewer.id);
      this.#push(viewer).catch((err) => console.error('Salutation failed:', err));
    }, delay);
  }

  async #push(viewer: ViewerIdentity): Promise<void> {
    this.#waiting.push(viewer);
    await this.#pump();
  }

  async #pump(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const { clock } = this.#ctx;
      while (this.#waiting.length > 0) {
        const wait = this.#lastSentAt + SALUTATION_SPACING_MS - clock.now();
        if (wait > 0) {
          clock.setTimeout(() => {
            this.#busy = false;
            this.#pump().catch((err) => console.error('Salutation failed:', err));
          }, wait);
          return;
        }
        const viewer = this.#waiting.shift()!;
        if (!salutationsAllowed(this.#ctx)) continue;
        // Replied to while in the queue: that was their salutation, or it will be.
        if (inSalutationDelay(this.#ctx, viewer.id) || awaitsReply(this.#ctx, viewer.id)) continue;
        this.#lastSentAt = clock.now();
        this.#lastLine = (await sendSalutation(viewer, this.#ctx, this.#lastLine)) ?? this.#lastLine;
      }
      this.#busy = false;
    } catch (err) {
      this.#busy = false;
      throw err;
    }
  }
}

const queues = new WeakMap<Context, SalutationQueue>();

function queueOf(ctx: Context): SalutationQueue {
  let queue = queues.get(ctx);
  if (!queue) queues.set(ctx, (queue = new SalutationQueue(ctx)));
  return queue;
}

async function onMessage(event: ChatMessage, ctx: Context): Promise<void> {
  if (!salutationsAllowed(ctx)) return;
  const queue = queueOf(ctx);
  if (queue.has(event.viewer.id)) return;
  if (inSalutationDelay(ctx, event.viewer.id) || awaitsReply(ctx, event.viewer.id)) return;
  if (!hasRaided(ctx.db, event.viewer.id) && !drawSalutation(ctx, event.viewer.id)) return;
  await queue.schedule(event.viewer, randomDelay(ctx.salutationDelayMs, ctx.random));
}

function lineOwner(args: Record<string, unknown>): { login: string | null; language: string | null } {
  const { login, language } = args;
  if (login !== undefined && language !== undefined) throw new ToolError('Give login or language, not both.');
  if (typeof login === 'string' && login.trim() !== '') {
    return { login: normalizeLogin(login), language: null };
  }
  if (typeof language === 'string' && language.trim() !== '') {
    return { login: null, language: language.trim().toLowerCase() };
  }
  throw new ToolError('Give login (personal line) or language (language line).');
}

/** The range of hours of a new line: both hours or none, on a language line only. */
function hourRange(args: Record<string, unknown>, login: string | null): HourRange {
  const { from_hour, to_hour } = args;
  if (from_hour === undefined && to_hour === undefined) return { from_hour: null, to_hour: null };
  if (from_hour === undefined || to_hour === undefined) throw new ToolError('Give both from_hour and to_hour, or none.');
  if (login !== null) throw new ToolError('Only a language line can have hours.');
  if (!isHour(from_hour) || !isHour(to_hour)) throw new ToolError('from_hour and to_hour must be integers from 0 to 23.');
  if (from_hour === to_hour) throw new ToolError('from_hour and to_hour must be different.');
  return { from_hour, to_hour };
}

function isHour(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 23;
}

const ownerProperties = {
  login: { type: 'string', description: 'Twitch login: a personal line of that viewer.' },
  language: { type: 'string', description: 'Language code (en, fr, de...): a language line.' },
};

/** Salutations: greets one viewer in two, and every raider, a while after their first message, at most once every 8 hours. */
export const salutations: Feature = {
  name: 'salutations',
  migrations: [
    {
      id: 'salutations-001',
      sql: `CREATE TABLE salutation_lines (
        id INTEGER PRIMARY KEY,
        login TEXT,
        language TEXT,
        text TEXT NOT NULL,
        added_at TEXT NOT NULL,
        CHECK ((login IS NULL) <> (language IS NULL))
      );
      CREATE INDEX salutation_lines_login ON salutation_lines (login);
      CREATE INDEX salutation_lines_language ON salutation_lines (language);
      INSERT INTO salutation_lines (language, text, added_at) VALUES
      ${Object.entries(DEFAULT_LANGUAGE_LINES)
        .flatMap(([language, texts]) =>
          texts.map((t) => `('${language}', ${sqlString(t)}, ${SQL_NOW})`),
        )
        .join(',\n      ')};
      CREATE TABLE last_salutations (
        viewer_id TEXT PRIMARY KEY,
        sent_at TEXT NOT NULL
      );`,
    },
    {
      id: 'salutations-002',
      sql: `ALTER TABLE salutation_lines ADD COLUMN from_hour INTEGER;
      ALTER TABLE salutation_lines ADD COLUMN to_hour INTEGER
        CHECK ((from_hour IS NULL) = (to_hour IS NULL) AND (from_hour IS NULL OR language IS NOT NULL));
      ${REPLACED_LINES.map(([language, text]) => `DELETE FROM salutation_lines WHERE language = '${language}' AND text = ${sqlString(text)};`).join('\n      ')}
      ${Object.entries(GUARANTEED_LINES)
        .flatMap(([language, lines]) => lines.map(([text, from, to]) => guaranteeLine(language, text, from, to)))
        .join('\n      ')}`,
    },
    {
      id: 'salutations-003',
      sql: `CREATE TABLE salutation_draws (
        viewer_id TEXT PRIMARY KEY,
        accepted INTEGER NOT NULL,
        drawn_at TEXT NOT NULL
      );`,
    },
  ],
  tools: {
    reset_salutation_delay: {
      description: "Resets a viewer's 8-hour salutation delay, so that they are greeted for sure after their next message, whatever the draw (one viewer in two is greeted). reset is false when nothing kept them from it.",
      inputSchema: {
        type: 'object',
        properties: { login: { type: 'string', description: 'Twitch login of a viewer the bot has seen.' } },
        required: ['login'],
      },
      run(args, ctx) {
        const viewerId = knownViewerId(ctx, args.login);
        const reset = inSalutationDelay(ctx, viewerId) || currentDraw(ctx, viewerId) === 'refused';
        ctx.db.prepare('DELETE FROM last_salutations WHERE viewer_id = ?').run(viewerId);
        recordDraw(ctx, viewerId, true);
        return { reset };
      },
    },
    list_salutation_lines: {
      description:
        'Lists salutation lines: the personal lines of a viewer (login), the lines of a language (language), ' +
        'or all lines when neither is given.',
      inputSchema: { type: 'object', properties: ownerProperties },
      run(args, ctx) {
        const all = ctx.db
          .prepare('SELECT id, login, language, text, from_hour, to_hour FROM salutation_lines ORDER BY id')
          .all() as SalutationLine[];
        if (args.login === undefined && args.language === undefined) return all;
        const owner = lineOwner(args);
        return all.filter((l) => l.login === owner.login && l.language === owner.language);
      },
    },
    add_salutation_line: {
      description:
        'Adds a salutation line, personal (login) or of a language (language). Variables replaced at send ' +
        'time: #name (display name of the viewer, without @), #atname (mention of the viewer, @Name), #icon (random emoticon), #follow (random follow phrase), #twitch (link to the channel of the viewer, or of the streamer in a shoutout), and those of the fillings, such as #cheese or #some_food (see list_fillings). ' +
        'A shoutout only uses the personal lines of the streamer that have #twitch.',
      inputSchema: {
        type: 'object',
        properties: {
          ...ownerProperties,
          text: { type: 'string' },
          from_hour: {
            type: 'integer',
            minimum: 0,
            maximum: 23,
            description:
              "Language line only, with to_hour: first local hour of the viewer at which the line may be used. Without hours, the line is neutral and used at any time.",
          },
          to_hour: {
            type: 'integer',
            minimum: 0,
            maximum: 23,
            description: 'Local hour from which the line is no longer used; lower than from_hour to go past midnight (18 to 3).',
          },
        },
        required: ['text'],
      },
      run(args, ctx) {
        const owner = lineOwner(args);
        if (typeof args.text !== 'string' || args.text.trim() === '') {
          throw new ToolError('text must be a non-empty string.');
        }
        const text = args.text.trim();
        checkVariables(ctx.db, text);
        const hours = hourRange(args, owner.login);
        const { lastInsertRowid } = ctx.db
          .prepare(
            'INSERT INTO salutation_lines (login, language, text, from_hour, to_hour, added_at) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(owner.login, owner.language, text, hours.from_hour, hours.to_hour, ctx.nowIso());
        return { id: Number(lastInsertRowid), ...owner, text, ...hours };
      },
    },
    delete_salutation_line: {
      description: 'Deletes a salutation line by its id (see list_salutation_lines).',
      inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
      run(args, ctx) {
        if (!Number.isInteger(args.id)) throw new ToolError('id must be an integer.');
        const deleted = ctx.db.prepare('DELETE FROM salutation_lines WHERE id = ?').run(args.id).changes > 0;
        if (!deleted) throw new ToolError(`No salutation line ${args.id}.`);
        return { deleted: true };
      },
    },
  },
  on: {
    async chatMessage(event, ctx) {
      await onMessage(event, ctx);
    },
  },
};

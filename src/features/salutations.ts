import type Database from 'better-sqlite3';
import type { ChatMessage, ViewerIdentity } from '../core/events.ts';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { awaitsReply } from './interpellationLog.ts';
import { pickRandom, type Random } from './random.ts';
import { scenarioSalutationLines } from './scenarios.ts';
import { currentStream } from './streams.ts';
import { isSwitchOn } from './switches.ts';
import { knownViewerId, normalizeLogin } from './viewers.ts';

/** Minimum time between two salutations of the same viewer, from the one sent. */
export const SALUTATION_DELAY_MS = 8 * 60 * 60_000;

/** Country (ISO2, lower case) → language of its salutation lines; other countries get English. From the old bot. */
export const COUNTRY_LANGUAGES: Record<string, string> = {
  ar: 'es', at: 'de', au: 'en', be: 'fr', bo: 'es', br: 'pt', ch: 'en', cl: 'es', co: 'es',
  cr: 'es', de: 'de', ec: 'es', es: 'es', fr: 'fr', gb: 'en', it: 'it', jp: 'ja', lu: 'fr',
  mx: 'es', nl: 'nl', pl: 'pl', pt: 'pt', ru: 'ru', tr: 'tr', uy: 'es', ve: 'es',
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

function sqlString(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

interface SalutationLine {
  id: number;
  login: string | null;
  language: string | null;
  text: string;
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

function languageLines(db: Database.Database, language: string): string[] {
  return db
    .prepare('SELECT text FROM salutation_lines WHERE language = ? ORDER BY id')
    .pluck()
    .all(language) as string[];
}

/**
 * The line a viewer is greeted with: a personal line if they have one, else a
 * line of the temporary scenario, else of their language, else in English.
 */
function salutationLine(ctx: Context, viewer: ViewerIdentity): string | undefined {
  const { db } = ctx;
  const personal = personalLines(db, viewer.login);
  if (personal.length > 0) return pickRandom(personal);
  const scenario = scenarioSalutationLines(ctx);
  if (scenario.length > 0) return pickRandom(scenario);
  const iso2 = db.prepare('SELECT iso2 FROM localisations WHERE viewer_id = ?').pluck().get(viewer.id) as
    | string
    | null
    | undefined;
  const language = iso2 ? COUNTRY_LANGUAGES[iso2.toLowerCase()] : undefined;
  const local = language ? languageLines(db, language) : [];
  return pickRandom(local.length > 0 ? local : languageLines(db, 'en'));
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
 * their value; they are replaced first.
 */
export function renderLine(
  text: string,
  displayName: string,
  extra: Record<string, string> = {},
  random: Random = Math.random,
): string {
  let out = text;
  for (const [name, value] of Object.entries(extra)) {
    out = out.replace(new RegExp(`#${name}`, 'gi'), () => value);
  }
  const icon = pickRandom(EMOTICONS, random) ?? '';
  const follow = pickRandom(FOLLOW_PHRASES, random) ?? '';
  return out
    .replace(/#(at)?name/gi, (_, at) => (at ? `@${displayName}` : displayName))
    .replace(/#icon/gi, () => icon)
    .replace(/#follow/gi, () => follow)
    .trim();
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
export function renderLineFor(viewer: Pick<ViewerIdentity, 'login' | 'displayName'>, text: string): string {
  return renderLine(text, viewer.displayName, { twitch: channelLink(viewer.login) });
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
}

/** Sends one salutation and starts the viewer's delay. */
async function sendSalutation(viewer: ViewerIdentity, ctx: Context): Promise<void> {
  const line = salutationLine(ctx, viewer);
  if (line === undefined) return;
  await ctx.chat.say(renderLineFor(viewer, line));
  startSalutationDelay(ctx, viewer.id);
}

/** Salutations waiting to be sent, at most one every SALUTATION_SPACING_MS. One per core. */
class SalutationQueue {
  readonly #ctx: Context;
  readonly #waiting: ViewerIdentity[] = [];
  #lastSentAt = -Infinity;
  #busy = false;

  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  has(viewerId: string): boolean {
    return this.#waiting.some((v) => v.id === viewerId);
  }

  async push(viewer: ViewerIdentity): Promise<void> {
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
        // Replied to while in the queue: that was their salutation, or it will be.
        if (inSalutationDelay(this.#ctx, viewer.id) || awaitsReply(this.#ctx.db, viewer.id)) continue;
        this.#lastSentAt = clock.now();
        await sendSalutation(viewer, this.#ctx);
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
  if (!isSwitchOn(ctx.db, 'salutations')) return;
  if (!currentStream(ctx.db) && !isSwitchOn(ctx.db, 'offline_salutations')) return;
  const queue = queueOf(ctx);
  if (queue.has(event.viewer.id)) return;
  if (inSalutationDelay(ctx, event.viewer.id) || awaitsReply(ctx.db, event.viewer.id)) return;
  await queue.push(event.viewer);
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

const ownerProperties = {
  login: { type: 'string', description: 'Twitch login: a personal line of that viewer.' },
  language: { type: 'string', description: 'Language code (en, fr, de...): a language line.' },
};

/** Salutations: greets each viewer at their first message, at most once every 8 hours. */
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
          texts.map((t) => `('${language}', ${sqlString(t)}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`),
        )
        .join(',\n      ')};
      CREATE TABLE last_salutations (
        viewer_id TEXT PRIMARY KEY,
        sent_at TEXT NOT NULL
      );`,
    },
  ],
  tools: {
    reset_salutation_delay: {
      description: "Resets a viewer's 8-hour salutation delay, so their next message is greeted. reset is false when there was no delay.",
      inputSchema: {
        type: 'object',
        properties: { login: { type: 'string', description: 'Twitch login of a viewer the bot has seen.' } },
        required: ['login'],
      },
      run(args, ctx) {
        const viewerId = knownViewerId(ctx, args.login);
        return { reset: ctx.db.prepare('DELETE FROM last_salutations WHERE viewer_id = ?').run(viewerId).changes > 0 };
      },
    },
    list_salutation_lines: {
      description:
        'Lists salutation lines: the personal lines of a viewer (login), the lines of a language (language), ' +
        'or all lines when neither is given.',
      inputSchema: { type: 'object', properties: ownerProperties },
      run(args, ctx) {
        const all = ctx.db
          .prepare('SELECT id, login, language, text FROM salutation_lines ORDER BY id')
          .all() as SalutationLine[];
        if (args.login === undefined && args.language === undefined) return all;
        const owner = lineOwner(args);
        return all.filter((l) => l.login === owner.login && l.language === owner.language);
      },
    },
    add_salutation_line: {
      description:
        'Adds a salutation line, personal (login) or of a language (language). Variables replaced at send ' +
        'time: #name (display name of the viewer, without @), #atname (mention of the viewer, @Name), #icon (random emoticon), #follow (random follow phrase), #twitch (link to the channel of the viewer, or of the streamer in a shoutout).',
      inputSchema: {
        type: 'object',
        properties: { ...ownerProperties, text: { type: 'string' } },
        required: ['text'],
      },
      run(args, ctx) {
        const owner = lineOwner(args);
        if (typeof args.text !== 'string' || args.text.trim() === '') {
          throw new ToolError('text must be a non-empty string.');
        }
        const { lastInsertRowid } = ctx.db
          .prepare('INSERT INTO salutation_lines (login, language, text, added_at) VALUES (?, ?, ?, ?)')
          .run(owner.login, owner.language, args.text.trim(), ctx.nowIso());
        return { id: Number(lastInsertRowid), ...owner, text: args.text.trim() };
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

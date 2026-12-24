import type Database from 'better-sqlite3';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { YOUTUBE_SUPPORT_TYPES, type YoutubeSupport, type YoutubeSupportType } from '../core/ports.ts';

const MINUTE = 60_000;
/** After the stream closes: first reading, once the stream summary is posted. */
const FIRST_READING_MS = MINUTE;
/** YouTube takes a while to make a chat replay available. */
const RETRY_MS = 10 * MINUTE;
const GIVE_UP_MS = 180 * MINUTE;

interface ClosedStream {
  id: number;
  startedAt: string;
  endedAt: string;
  closedAt: string;
}

const CLOSED_STREAMS = `SELECT id, started_at AS startedAt, ended_at AS endedAt, closed_at AS closedAt
  FROM streams WHERE closed_at IS NOT NULL`;

/** YouTube supports of one type, currency and gift, from one YouTube channel. */
export interface YoutubeSupportTotal {
  type: YoutubeSupportType;
  name: string;
  currency: string | null;
  gift: string | null;
  /** Number of supports. */
  count: number;
  quantity: number | null;
  amount: number | null;
  months: number | null;
}

const TOTALS = `SELECT type, name, currency, gift, count(*) AS count, sum(quantity) AS quantity,
    sum(amount) AS amount, max(months) AS months
  FROM youtube_supports`;
const BY_CHANNEL = 'GROUP BY type, name, currency, gift ORDER BY min(received_at), min(rowid)';

/** YouTube supports received in [periodStart, periodEnd), in order of first support. */
export function youtubeSupportTotals(
  db: Database.Database,
  periodStart: string | null,
  periodEnd: string,
): YoutubeSupportTotal[] {
  return db
    .prepare(`${TOTALS} WHERE (@periodStart IS NULL OR received_at >= @periodStart) AND received_at < @periodEnd ${BY_CHANNEL}`)
    .all({ periodStart, periodEnd }) as YoutubeSupportTotal[];
}

function record(ctx: Context, streamId: number, videoId: string, supports: YoutubeSupport[]): void {
  const insert = ctx.db.prepare(
    `INSERT OR IGNORE INTO youtube_supports
       (id, stream_id, video_id, type, received_at, channel_id, name, amount, currency, quantity, months, gift)
     VALUES (@id, @streamId, @videoId, @type, @receivedAt, @channelId, @name, @amount, @currency, @quantity, @months, @gift)`,
  );
  ctx.db.transaction(() => {
    for (const s of supports) insert.run({ ...s, streamId, videoId, receivedAt: new Date(s.receivedAt).toISOString() });
  })();
}

/** Keeps Discord from reading a name as formatting. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\*_~`|>[\]]/g, '\\$&');
}

const NO_CENTS = new Set(['¥', '₩', '₫']);

function money(currency: string, amount: number): string {
  const figure = amount.toLocaleString('en-US', {
    minimumFractionDigits: NO_CENTS.has(currency) ? 0 : 2,
    maximumFractionDigits: NO_CENTS.has(currency) ? 0 : 2,
  });
  return /^[A-Z]{3}$/.test(currency) ? `${currency} ${figure}` : `${currency}${figure}`;
}

function sum(totals: YoutubeSupportTotal[], value: (t: YoutubeSupportTotal) => number): number {
  return totals.reduce((acc, t) => acc + value(t), 0);
}

/** Totals gathered by a key, in order of first appearance. */
function gather(totals: YoutubeSupportTotal[], key: (t: YoutubeSupportTotal) => string): YoutubeSupportTotal[][] {
  const groups = new Map<string, YoutubeSupportTotal[]>();
  for (const t of totals) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
  return [...groups.values()];
}

interface Line {
  label: string;
  /** What the parentheses after the label hold. */
  total(totals: YoutubeSupportTotal[]): string;
  entries(totals: YoutubeSupportTotal[]): string[];
}

const each = (format: (t: YoutubeSupportTotal, name: string) => string, order: (t: YoutubeSupportTotal) => number) =>
  (totals: YoutubeSupportTotal[]) =>
    totals.toSorted((a, b) => order(b) - order(a)).map((t) => format(t, escapeMarkdown(t.name)));

const counted = (label: string): Line => ({
  label,
  total: (totals) => String(sum(totals, (t) => t.count)),
  entries: each((t, name) => (t.count > 1 ? `${name} ×${t.count}` : name), (t) => t.count),
});

/** Amounts are never converted: one total by currency, the currency most used first. */
const paid = (label: string): Line => {
  const byCurrency = (totals: YoutubeSupportTotal[]) =>
    gather(totals, (t) => t.currency ?? '').sort((a, b) => sum(b, (t) => t.count) - sum(a, (t) => t.count));
  const show = (t: { currency: string | null }, amount: number | null) =>
    t.currency === null || amount === null ? 'unknown amount' : money(t.currency, amount);
  return {
    label,
    total: (totals) =>
      byCurrency(totals)
        .map((group) => show(group[0]!, sum(group, (t) => t.amount ?? 0)))
        .join(', '),
    entries: (totals) =>
      byCurrency(totals).flatMap(each((t, name) => `${name} ${show(t, t.amount)}`, (t) => t.amount ?? 0)),
  };
};

/** How each type of YouTube support is listed. */
const LINES: Record<YoutubeSupportType, Line> = {
  member: counted('New members'),
  upgrade: counted('Upgrades'),
  milestone: {
    ...counted('Milestones'),
    entries: each((t, name) => (t.months === null ? name : `${name} (${t.months} months)`), (t) => t.months ?? 0),
  },
  membershipGift: {
    label: 'Gifted memberships',
    total: (totals) => String(sum(totals, (t) => t.quantity ?? 0)),
    entries: each((t, name) => `${name} ×${t.quantity}`, (t) => t.quantity ?? 0),
  },
  superChat: paid('Super Chats'),
  superSticker: paid('Super Stickers'),
  jewels: {
    label: 'Gifts',
    total: (totals) => String(sum(totals, (t) => t.quantity ?? 0)),
    entries: (totals) => {
      const quantity = (t: YoutubeSupportTotal) => t.quantity ?? 0;
      return gather(totals, (t) => t.name)
        .sort((a, b) => sum(b, quantity) - sum(a, quantity))
        .map((gifts) => {
          const list = each((t) => `${t.gift}${quantity(t) > 1 ? ` ×${t.quantity}` : ''}`, quantity)(gifts);
          return `${escapeMarkdown(gifts[0]!.name)} (${list.join(', ')})`;
        });
    },
  },
};

/** The message of a stream's YouTube supports, or null when it has none. */
function buildMessage(ctx: Context, stream: ClosedStream): string | null {
  const totals = ctx.db.prepare(`${TOTALS} WHERE stream_id = ? ${BY_CHANNEL}`).all(stream.id) as YoutubeSupportTotal[];
  if (totals.length === 0) return null;
  const lines = YOUTUBE_SUPPORT_TYPES.flatMap((type) => {
    const ofType = totals.filter((t) => t.type === type);
    const { label, total, entries } = LINES[type];
    return ofType.length ? [`- **${label} (${total(ofType)})**: ${entries(ofType).join(', ')}`] : [];
  });
  return [`**YouTube supports, ${stream.startedAt.slice(0, 10)}**`, '', ...lines].join('\n');
}

/**
 * Reads the YouTube chats of a stream and records their supports. Returns the
 * lives whose replay cannot be read yet, and whether any live was found.
 */
async function readChats(ctx: Context, stream: ClosedStream): Promise<{ found: boolean; unreadable: string[] }> {
  const lives = await ctx.youtube.livesDuring(Date.parse(stream.startedAt), Date.parse(stream.endedAt));
  for (const { videoId, supports } of lives) if (supports) record(ctx, stream.id, videoId, supports);
  return {
    found: lives.length > 0,
    unreadable: lives.filter((l) => l.supports === null).map((l) => `https://www.youtube.com/watch?v=${l.videoId}`),
  };
}

function isDone(ctx: Context, stream: ClosedStream): boolean {
  return ctx.db.prepare('SELECT 1 FROM youtube_readings WHERE stream_id = ?').get(stream.id) !== undefined;
}

function markDone(ctx: Context, stream: ClosedStream): void {
  ctx.db.prepare('INSERT OR IGNORE INTO youtube_readings (stream_id, done_at) VALUES (?, ?)').run(stream.id, ctx.nowIso());
}

/** Reads the chats and posts the message; returns what is missing, or null when it is done. */
async function attempt(ctx: Context, stream: ClosedStream): Promise<string | null> {
  try {
    const { found, unreadable } = await readChats(ctx, stream);
    if (!found) return 'no live found';
    if (unreadable.length > 0) return `chat replay not available: ${unreadable.join(', ')}`;
    // The MCP tool may have posted it while the chats were being read.
    if (isDone(ctx, stream)) return null;
    const message = buildMessage(ctx, stream);
    if (message !== null) await ctx.discord.send(message);
    markDone(ctx, stream);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** Streams with a reading planned, by core: at startup, a stream may be both just closed and found waiting. */
const planned = new WeakMap<Context, Set<number>>();

function planReading(ctx: Context, stream: ClosedStream): void {
  const streams = planned.get(ctx) ?? new Set();
  planned.set(ctx, streams);
  if (streams.has(stream.id)) return;
  streams.add(stream.id);

  const giveUpAt = Date.parse(stream.closedAt) + GIVE_UP_MS;
  const run = async () => {
    if (isDone(ctx, stream)) return;
    const missing = await attempt(ctx, stream);
    if (missing === null) return;
    if (ctx.clock.now() + RETRY_MS <= giveUpAt) {
      ctx.log(`YouTube: supports not read yet (${missing})`);
      ctx.clock.setTimeout(start, RETRY_MS);
      return;
    }
    markDone(ctx, stream);
    ctx.log(`YouTube: gave up reading the supports of stream ${stream.id} (${missing})`);
  };
  const start = () => void run().catch((error: unknown) => ctx.log(`YouTube: ${(error as Error).stack}`));
  ctx.clock.setTimeout(start, FIRST_READING_MS);
}

async function readTool(args: Record<string, unknown>, ctx: Context) {
  const { streamId = null, publish = false } = args;
  const stream = ctx.db
    .prepare(`${CLOSED_STREAMS} AND (@streamId IS NULL OR id = @streamId) ORDER BY id DESC LIMIT 1`)
    .get({ streamId }) as ClosedStream | undefined;
  if (!stream) throw new ToolError('No closed stream with this id');
  const { found, unreadable } = await readChats(ctx, stream);
  if (publish === true && (!found || unreadable.length > 0)) {
    throw new ToolError(`Not posted, the list is incomplete: ${unreadable.join(', ') || 'no YouTube live found'}`);
  }
  const text = buildMessage(ctx, stream);
  const published = publish === true && text !== null;
  if (published) {
    await ctx.discord.send(text);
    markDone(ctx, stream);
  }
  return { streamId: stream.id, startedAt: stream.startedAt, livesFound: found, unreadable, text, published };
}

/** Reads the YouTube supports of a stream once it is over, and posts them on Discord after the stream summary. */
export const youtubeSupports: Feature = {
  name: 'youtubeSupports',
  migrations: [
    {
      id: 'youtube-supports-001',
      sql: `CREATE TABLE youtube_supports (
        id TEXT PRIMARY KEY,
        stream_id INTEGER NOT NULL,
        video_id TEXT NOT NULL,
        type TEXT NOT NULL,
        received_at TEXT NOT NULL,
        channel_id TEXT,
        name TEXT NOT NULL,
        amount REAL,
        currency TEXT,
        quantity INTEGER,
        months INTEGER,
        gift TEXT
      );
      CREATE INDEX youtube_supports_received_at ON youtube_supports (received_at);
      CREATE TABLE youtube_readings (
        stream_id INTEGER PRIMARY KEY,
        done_at TEXT NOT NULL
      );`,
    },
  ],
  /** Readings left waiting by a previous run resume. */
  start(ctx) {
    const since = new Date(ctx.clock.now() - GIVE_UP_MS).toISOString();
    const waiting = ctx.db
      .prepare(`${CLOSED_STREAMS} AND closed_at > ? AND id NOT IN (SELECT stream_id FROM youtube_readings)`)
      .all(since) as ClosedStream[];
    for (const stream of waiting) planReading(ctx, stream);
  },
  on: {
    streamClosed(event, ctx) {
      planReading(ctx, ctx.db.prepare(`${CLOSED_STREAMS} AND id = ?`).get(event.streamId) as ClosedStream);
    },
  },
  tools: {
    read_youtube_supports: {
      description:
        'Reads again the YouTube chats of a closed stream (the last one by default), records their supports without counting any twice, and returns the message built from them, or null without any. unreadable lists the lives whose chat replay cannot be read. Nothing is posted on Discord unless publish is true, which needs every live readable; the bot already posts each stream by itself, so publish only when that failed.',
      inputSchema: {
        type: 'object',
        properties: {
          streamId: { type: 'integer', description: 'Id of the stream, from the streams table.' },
          publish: { type: 'boolean', description: 'Post the message on Discord. False by default.' },
        },
        additionalProperties: false,
      },
      run: readTool,
    },
  },
};

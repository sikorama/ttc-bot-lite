import type { ChatMessage, IgnoredBotMessage } from '../core/events.ts';
import type Database from 'better-sqlite3';
import type { Context, Feature } from '../core/feature.ts';
import { notIgnoredBotSql } from './ignoredBots.ts';
import { recordViewer, viewerByLogin } from './viewers.ts';

/** The types of support, as stored in supports.type. */
export const SUPPORT_TYPES = ['sub', 'resub', 'gift', 'bits', 'tip'] as const;
export type SupportType = (typeof SUPPORT_TYPES)[number];

interface SupportRow {
  type: SupportType;
  viewerId: string | null;
  viewerLogin: string | null;
  anonymous?: boolean;
  quantity?: number | null;
  amount?: number | null;
  cumulativeMonths?: number | null;
  tier?: string | null;
}

function recordSupport(ctx: Context, row: SupportRow): void {
  ctx.db
    .prepare(
      `INSERT INTO supports (type, received_at, viewer_id, viewer_login, anonymous, quantity, amount, cumulative_months, tier)
       VALUES (@type, @receivedAt, @viewerId, @viewerLogin, @anonymous, @quantity, @amount, @cumulativeMonths, @tier)`,
    )
    .run({
      quantity: null,
      amount: null,
      cumulativeMonths: null,
      tier: null,
      ...row,
      anonymous: Number(row.anonymous ?? false),
      receivedAt: ctx.nowIso(),
    });
}

/** The account that announces tips in the chat, and its announcement, as the old bot read them. */
const TIP_ANNOUNCER = 'streamelements';
const TIP_ANNOUNCEMENT = /([0-9a-zA-Z_]+) just tipped \$([0-9]+(?:\.[0-9]*)?) PogChamp/;

/** A tip names its donor by login, without Twitch id: the id is filled in when the login is known. */
function recordTip(event: ChatMessage | IgnoredBotMessage, ctx: Context): void {
  if (event.viewer.login.toLowerCase() !== TIP_ANNOUNCER) return;
  const match = TIP_ANNOUNCEMENT.exec(event.text);
  if (!match) return;
  const login = match[1]!.toLowerCase();
  const known = viewerByLogin(ctx.db, login);
  recordSupport(ctx, {
    type: 'tip',
    viewerId: known?.id ?? null,
    viewerLogin: login,
    amount: parseFloat(match[2]!),
  });
}

/** Twitch's own account, the gifter of the subs it adds to a viewer's batch. */
const TWITCH_ID = '12826';

/** Supports of one type from one viewer (or the anonymous gifts) over a period. */
export interface SupportTotal {
  type: SupportType;
  viewerId: string | null;
  /** Login of the viewer, or the login a tip named; null for anonymous gifts. */
  login: string | null;
  displayName: string | null;
  anonymous: boolean;
  /** Number of supports. */
  count: number;
  /** Subs: one per support; gifts: subs offered. Null for bits and tips. */
  quantity: number | null;
  /** Bits, or tip amount in dollars. */
  amount: number | null;
  /** Highest cumulative months of the resubs. */
  cumulativeMonths: number | null;
}

/**
 * Supports received in [periodStart, periodEnd) (from the start of the data
 * when periodStart is null), totalled by type and by viewer, anonymous gifts
 * together, in order of first support. Ignored bots and the subs Twitch adds to
 * a batch are left out. Thanks, monthly ranking and stream summary all count
 * supports through here.
 */
export function supportTotals(db: Database.Database, periodStart: string | null, periodEnd: string): SupportTotal[] {
  const rows = db
    .prepare(
      `SELECT s.type,
              s.viewer_id AS viewerId,
              CASE WHEN s.anonymous = 1 THEN NULL ELSE coalesce(v.login, s.viewer_login) END AS login,
              CASE WHEN s.anonymous = 1 THEN NULL ELSE v.display_name END AS displayName,
              s.anonymous,
              count(*) AS count,
              sum(s.quantity) AS quantity,
              sum(s.amount) AS amount,
              max(s.cumulative_months) AS cumulativeMonths
       FROM supports s LEFT JOIN viewers v ON v.id = s.viewer_id
       WHERE (@periodStart IS NULL OR s.received_at >= @periodStart) AND s.received_at < @periodEnd
         AND s.viewer_id IS NOT '${TWITCH_ID}'
         AND (s.anonymous = 1 OR ${notIgnoredBotSql('coalesce(v.login, s.viewer_login)')})
       GROUP BY s.type, s.anonymous, coalesce(s.viewer_id, s.viewer_login)
       ORDER BY min(s.id)`,
    )
    .all({ periodStart, periodEnd }) as (Omit<SupportTotal, 'anonymous'> & { anonymous: number })[];
  return rows.map((row) => ({ ...row, anonymous: row.anonymous === 1 }));
}

/** Records every support to the channel, in or out of a stream. */
export const supports: Feature = {
  name: 'supports',
  migrations: [
    {
      id: 'supports-001',
      sql: `CREATE TABLE supports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK (type IN (${SUPPORT_TYPES.map((t) => `'${t}'`).join(', ')})),
        received_at TEXT NOT NULL,
        viewer_id TEXT,
        viewer_login TEXT,
        anonymous INTEGER NOT NULL DEFAULT 0,
        quantity INTEGER,
        amount REAL,
        cumulative_months INTEGER,
        tier TEXT
      );
      CREATE INDEX supports_received_at ON supports (received_at);
      CREATE TABLE gift_notices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        received_at TEXT NOT NULL,
        counted INTEGER NOT NULL,
        raw_tags TEXT NOT NULL
      );`,
    },
  ],
  on: {
    ignoredBotMessage: recordTip,
    // Read as a chat message too, should streamelements be taken off the ignored bots.
    chatMessage: recordTip,
    sub(event, ctx) {
      recordViewer(ctx, event.viewer);
      recordSupport(ctx, {
        type: 'sub',
        viewerId: event.viewer.id,
        viewerLogin: event.viewer.login,
        quantity: 1,
        tier: event.tier,
      });
    },
    resub(event, ctx) {
      recordViewer(ctx, event.viewer);
      recordSupport(ctx, {
        type: 'resub',
        viewerId: event.viewer.id,
        viewerLogin: event.viewer.login,
        quantity: 1,
        cumulativeMonths: event.cumulativeMonths,
        tier: event.tier,
      });
    },
    gift(event, ctx) {
      ctx.db
        .prepare('INSERT INTO gift_notices (received_at, counted, raw_tags) VALUES (?, ?, ?)')
        .run(ctx.nowIso(), Number(!event.partOfBatch), JSON.stringify(event.rawTags ?? {}));
      // The batch notice carries the count; its gifts, one per recipient, would count it twice.
      if (event.partOfBatch) return;
      if (event.gifter) recordViewer(ctx, event.gifter);
      recordSupport(ctx, {
        type: 'gift',
        viewerId: event.gifter?.id ?? null,
        viewerLogin: event.gifter?.login ?? null,
        anonymous: event.gifter === null,
        quantity: event.count,
        tier: event.tier,
      });
    },
    bits(event, ctx) {
      recordViewer(ctx, event.viewer);
      recordSupport(ctx, {
        type: 'bits',
        viewerId: event.viewer.id,
        viewerLogin: event.viewer.login,
        amount: event.amount,
      });
    },
  },
};

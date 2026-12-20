import type { ChatMessage, IgnoredBotMessage } from '../core/events.ts';
import type { Context, Feature } from '../core/feature.ts';
import { recordViewer } from './viewers.ts';

interface SupportRow {
  type: 'sub' | 'resub' | 'gift' | 'bits' | 'tip';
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
  const known = ctx.db.prepare('SELECT id FROM viewers WHERE login = ?').get(login) as { id: string } | undefined;
  recordSupport(ctx, {
    type: 'tip',
    viewerId: known?.id ?? null,
    viewerLogin: login,
    amount: parseFloat(match[2]!),
  });
}

/** Records every support to the channel, in or out of a stream. */
export const supports: Feature = {
  name: 'supports',
  migrations: [
    {
      id: 'supports-001',
      sql: `CREATE TABLE supports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK (type IN ('sub', 'resub', 'gift', 'bits', 'tip')),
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

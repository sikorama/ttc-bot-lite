import type Database from 'better-sqlite3';
import type { Context, Feature } from '../core/feature.ts';

/** Offline time after which a stream is over. */
export const STREAM_GRACE_MS = 15 * 60_000;

export interface OpenStream {
  id: number;
  startedAt: string;
  lastOnlineAt: string;
}

/** The stream in progress, if any. Features use it to tell "during a stream". */
export function currentStream(db: Database.Database): OpenStream | undefined {
  return db
    .prepare(
      `SELECT id, started_at AS startedAt, last_online_at AS lastOnlineAt
       FROM streams WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1`,
    )
    .get() as OpenStream | undefined;
}

/**
 * Ends a stream at its last online observation. closed_at, the moment the bot
 * closes it (grace period included), bounds what the stream summary counts.
 */
async function closeStream(ctx: Context, stream: OpenStream): Promise<void> {
  ctx.db.prepare('UPDATE streams SET ended_at = last_online_at, closed_at = ? WHERE id = ?').run(ctx.nowIso(), stream.id);
  await ctx.emit({ type: 'streamClosed', streamId: stream.id });
}

function offlineFor(stream: OpenStream, at: number): number {
  return at - Date.parse(stream.lastOnlineAt);
}

export const streams: Feature = {
  name: 'streams',
  migrations: [
    {
      id: 'streams-001',
      sql: `CREATE TABLE streams (
        id INTEGER PRIMARY KEY,
        started_at TEXT NOT NULL,
        last_online_at TEXT NOT NULL,
        ended_at TEXT,
        closed_at TEXT
      );
      CREATE INDEX streams_started_at ON streams (started_at);`,
    },
  ],
  /** A stream left open by a previous run is resumed, or closed if too old. */
  async start(ctx) {
    const open = currentStream(ctx.db);
    if (open && offlineFor(open, ctx.clock.now()) >= STREAM_GRACE_MS) await closeStream(ctx, open);
  },
  on: {
    async streamObservation(event, ctx) {
      const { db } = ctx;
      const at = new Date(event.at).toISOString();
      const open = currentStream(db);

      if (event.online) {
        if (open && offlineFor(open, event.at) >= STREAM_GRACE_MS) {
          // No observation for the grace period (Helix unreachable, bot paused): that stream is over.
          await closeStream(ctx, open);
        } else if (open) {
          db.prepare('UPDATE streams SET last_online_at = ? WHERE id = ?').run(at, open.id);
          return;
        }
        const { lastInsertRowid } = db
          .prepare('INSERT INTO streams (started_at, last_online_at) VALUES (?, ?)')
          .run(at, at);
        await ctx.emit({ type: 'streamOpened', streamId: Number(lastInsertRowid) });
        return;
      }

      if (open && offlineFor(open, event.at) >= STREAM_GRACE_MS) await closeStream(ctx, open);
    },
  },
};

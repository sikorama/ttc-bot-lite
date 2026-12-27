import type Database from 'better-sqlite3';
import type { ViewerIdentity } from '../core/events.ts';
import { ToolError, type Context, type Migration } from '../core/feature.ts';

/** How long the text of an interpellation is kept. */
export const INTERPELLATION_RETENTION_MS = 30 * 24 * 60 * 60_000;

/**
 * pending: waits for the owner until expiresAt; answered: by the bot or the
 * owner; ignored: by the owner; unanswered: nobody replied.
 */
export type InterpellationStatus = 'pending' | 'answered' | 'ignored' | 'unanswered';

export interface Interpellation {
  id: number;
  receivedAt: string;
  streamId: number;
  viewerId: string;
  login: string;
  displayName: string;
  text: string;
  /** « scenario/theme » recognized, null when none was. */
  theme: string | null;
  status: InterpellationStatus;
  expiresAt: string | null;
  reply: string | null;
  repliedAt: string | null;
  repliedBy: 'bot' | 'owner' | null;
  toReview: boolean;
}

export const interpellationMigrations: Migration[] = [
  {
    id: 'interpellations-001',
    sql: `CREATE TABLE interpellations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      received_at TEXT NOT NULL,
      stream_id INTEGER NOT NULL REFERENCES streams (id),
      viewer_id TEXT NOT NULL,
      viewer_login TEXT NOT NULL,
      viewer_display_name TEXT NOT NULL,
      text TEXT NOT NULL,
      theme TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'answered', 'ignored', 'unanswered')),
      expires_at TEXT,
      reply TEXT,
      replied_at TEXT,
      replied_by TEXT CHECK (replied_by IN ('bot', 'owner')),
      to_review INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX interpellations_received_at ON interpellations (received_at);
    CREATE INDEX interpellations_viewer_id ON interpellations (viewer_id);`,
  },
];

const COLUMNS = `id, received_at AS receivedAt, stream_id AS streamId, viewer_id AS viewerId, viewer_login AS login,
  viewer_display_name AS displayName, text, theme, status, expires_at AS expiresAt, reply, replied_at AS repliedAt,
  replied_by AS repliedBy, to_review AS toReview`;

function toInterpellation(row: unknown): Interpellation {
  const { toReview, ...interpellation } = row as Omit<Interpellation, 'toReview'> & { toReview: number };
  return { ...interpellation, toReview: toReview === 1 };
}

/** Records an interpellation, not answered yet: pending when it has an expiry date. Returns its id. */
export function recordInterpellation(
  ctx: Context,
  entry: { streamId: number; viewer: ViewerIdentity; text: string; theme: string | null; expiresAt: string | null },
): number {
  const { lastInsertRowid } = ctx.db
    .prepare(
      `INSERT INTO interpellations
         (received_at, stream_id, viewer_id, viewer_login, viewer_display_name, text, theme, status, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ctx.nowIso(),
      entry.streamId,
      entry.viewer.id,
      entry.viewer.login,
      entry.viewer.displayName,
      entry.text,
      entry.theme,
      entry.expiresAt === null ? 'unanswered' : 'pending',
      entry.expiresAt,
    );
  return Number(lastInsertRowid);
}

/** The interpellation of that id; a ToolError when there is none. */
export function interpellationById(db: Database.Database, id: unknown): Interpellation {
  if (!Number.isInteger(id)) throw new ToolError('id must be an integer.');
  const row = db.prepare(`SELECT ${COLUMNS} FROM interpellations WHERE id = ?`).get(id);
  if (!row) throw new ToolError(`No interpellation ${String(id)}.`);
  return toInterpellation(row);
}

export interface InterpellationFilter {
  streamId?: number | undefined;
  status?: string | undefined;
  toReview?: boolean | undefined;
  limit?: number | undefined;
}

/** Interpellations, most recent first. */
export function findInterpellations(db: Database.Database, filter: InterpellationFilter): Interpellation[] {
  return db
    .prepare(
      `SELECT ${COLUMNS} FROM interpellations
       WHERE (@streamId IS NULL OR stream_id = @streamId) AND (@status IS NULL OR status = @status)
         AND (@toReview IS NULL OR to_review = @toReview)
       ORDER BY id DESC LIMIT @limit`,
    )
    .all({
      streamId: filter.streamId ?? null,
      status: filter.status ?? null,
      toReview: filter.toReview === undefined ? null : Number(filter.toReview),
      limit: filter.limit ?? 200,
    })
    .map(toInterpellation);
}

/**
 * Marks as answered, before the reply is sent at `sendAt` (epoch ms), now or
 * later. False when it already was: the reply must not be sent.
 */
export function claimReply(
  db: Database.Database,
  id: number,
  { text, by, sendAt }: { text: string; by: 'bot' | 'owner'; sendAt: number },
): boolean {
  return (
    db
      .prepare(
        `UPDATE interpellations SET status = 'answered', reply = ?, replied_at = ?, replied_by = ?
         WHERE id = ? AND status <> 'answered'`,
      )
      .run(text, new Date(sendAt).toISOString(), by, id).changes > 0
  );
}

/** Takes back a reply that will not be sent after all. */
export function withdrawReply(db: Database.Database, id: number): void {
  db.prepare(
    "UPDATE interpellations SET status = 'unanswered', reply = NULL, replied_at = NULL, replied_by = NULL WHERE id = ?",
  ).run(id);
}

/** Ends the wait of a pending interpellation; false when it was not waiting. */
export function closePending(db: Database.Database, id: number, status: 'ignored' | 'unanswered'): boolean {
  return db.prepare("UPDATE interpellations SET status = ? WHERE id = ? AND status = 'pending'").run(status, id).changes > 0;
}

export function setToReview(db: Database.Database, id: number, toReview: boolean): void {
  db.prepare('UPDATE interpellations SET to_review = ? WHERE id = ?').run(Number(toReview), id);
}

/** Closes what a previous run left waiting: its timer is gone. */
export function closeAllPending(db: Database.Database): void {
  db.prepare("UPDATE interpellations SET status = 'unanswered' WHERE status = 'pending'").run();
}

export function purgeInterpellations(ctx: Context): void {
  const before = new Date(ctx.clock.now() - INTERPELLATION_RETENTION_MS).toISOString();
  ctx.db.prepare('DELETE FROM interpellations WHERE received_at < ?').run(before);
}

/** True while the viewer waits for the owner or for a reply about to be sent: it will be their salutation. */
export function awaitsReply(ctx: Context, viewerId: string): boolean {
  return (
    ctx.db
      .prepare("SELECT 1 FROM interpellations WHERE viewer_id = ? AND (status = 'pending' OR replied_at >= ?)")
      .get(viewerId, ctx.nowIso()) !== undefined
  );
}

/** When the last automatic reply was sent, or will be (epoch ms), to that viewer or to anyone. */
export function lastBotReplyAt(db: Database.Database, viewerId?: string): number {
  const at = db
    .prepare(
      `SELECT max(replied_at) FROM interpellations
       WHERE replied_by = 'bot' AND (@viewerId IS NULL OR viewer_id = @viewerId)`,
    )
    .pluck()
    .get({ viewerId: viewerId ?? null }) as string | null;
  return at === null ? -Infinity : Date.parse(at);
}

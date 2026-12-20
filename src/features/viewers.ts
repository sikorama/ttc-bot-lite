import type Database from 'better-sqlite3';
import type { ViewerIdentity } from '../core/events.ts';
import { ToolError, type Context, type Feature } from '../core/feature.ts';

/** Badges of a chat message, as the viewer's stored status. */
export interface ViewerBadges {
  /** Mod rights: the moderator or the broadcaster badge. */
  isMod: boolean;
  isBroadcaster: boolean;
}

function badgeStatus(badges: string[]): ViewerBadges {
  const isBroadcaster = badges.includes('broadcaster');
  return { isMod: isBroadcaster || badges.includes('moderator'), isBroadcaster };
}

/**
 * Records a viewer under their Twitch id, refreshing login and display name.
 * The badge status is updated only when given (chat messages carry badges,
 * other events do not).
 */
export function recordViewer(ctx: Context, viewer: ViewerIdentity, badges?: ViewerBadges): void {
  const now = ctx.nowIso();
  ctx.db
    .prepare(
      `INSERT INTO viewers (id, login, display_name, is_mod, is_broadcaster, first_seen_at, last_seen_at)
       VALUES (@id, @login, @displayName, coalesce(@isMod, 0), coalesce(@isBroadcaster, 0), @now, @now)
       ON CONFLICT (id) DO UPDATE SET
         login = excluded.login,
         display_name = excluded.display_name,
         is_mod = coalesce(@isMod, is_mod),
         is_broadcaster = coalesce(@isBroadcaster, is_broadcaster),
         last_seen_at = excluded.last_seen_at`,
    )
    .run({
      ...viewer,
      login: viewer.login.toLowerCase(),
      isMod: badges === undefined ? null : Number(badges.isMod),
      isBroadcaster: badges === undefined ? null : Number(badges.isBroadcaster),
      now,
    });
}

/** A login as typed (" @Alice ") in its stored form ("alice"). */
export function normalizeLogin(login: string): string {
  return login.trim().replace(/^@/, '').toLowerCase();
}

export interface KnownViewer {
  id: string;
  login: string;
  displayName: string;
}

/** The viewer most recently seen under that login, typed with or without '@', in any case. */
export function viewerByLogin(db: Database.Database, login: string): KnownViewer | undefined {
  return db
    .prepare(
      `SELECT id, login, display_name AS displayName FROM viewers
       WHERE login = ? ORDER BY last_seen_at DESC, rowid DESC LIMIT 1`,
    )
    .get(normalizeLogin(login)) as KnownViewer | undefined;
}

/** Twitch id of the viewer named by a tool's login argument; a ToolError when unknown. */
export function knownViewerId(ctx: Context, login: unknown): string {
  if (typeof login !== 'string' || login.trim() === '') throw new ToolError('login must be a string.');
  const viewer = viewerByLogin(ctx.db, login);
  if (!viewer) throw new ToolError(`Unknown viewer: ${login}`);
  return viewer.id;
}

/**
 * A mod for the bot: a viewer whose last chat message carried the moderator
 * or broadcaster badge. The viewers feature records the message before any
 * other feature handles it, so the status is that of the current message.
 */
export function isMod(db: Database.Database, viewerId: string): boolean {
  return db.prepare('SELECT is_mod FROM viewers WHERE id = ?').pluck().get(viewerId) === 1;
}

export const viewers: Feature = {
  name: 'viewers',
  migrations: [
    {
      id: 'viewers-001',
      sql: `CREATE TABLE viewers (
        id TEXT PRIMARY KEY,
        login TEXT NOT NULL,
        display_name TEXT NOT NULL,
        is_mod INTEGER NOT NULL DEFAULT 0,
        is_broadcaster INTEGER NOT NULL DEFAULT 0,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX viewers_login ON viewers (login);`,
    },
  ],
  on: {
    chatMessage(event, ctx) {
      recordViewer(ctx, event.viewer, badgeStatus(event.badges));
    },
  },
};

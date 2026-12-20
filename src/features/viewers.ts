import type { ViewerIdentity } from '../core/events.ts';
import type { Context, Feature } from '../core/feature.ts';

const MOD_BADGES = ['moderator', 'broadcaster'];

/** A mod for the bot: the moderator or broadcaster badge. */
export function hasModBadge(badges: string[]): boolean {
  return badges.some((b) => MOD_BADGES.includes(b));
}

/**
 * Records a viewer under their Twitch id, refreshing login and display name.
 * isMod is updated only when given (chat messages carry badges, other events do not).
 */
export function recordViewer(ctx: Context, viewer: ViewerIdentity, isMod?: boolean): void {
  const now = ctx.nowIso();
  ctx.db
    .prepare(
      `INSERT INTO viewers (id, login, display_name, is_mod, first_seen_at, last_seen_at)
       VALUES (@id, @login, @displayName, coalesce(@isMod, 0), @now, @now)
       ON CONFLICT (id) DO UPDATE SET
         login = excluded.login,
         display_name = excluded.display_name,
         is_mod = coalesce(@isMod, is_mod),
         last_seen_at = excluded.last_seen_at`,
    )
    .run({ ...viewer, isMod: isMod === undefined ? null : Number(isMod), now });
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
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX viewers_login ON viewers (login);`,
    },
  ],
  on: {
    chatMessage(event, ctx) {
      recordViewer(ctx, event.viewer, hasModBadge(event.badges));
    },
  },
};

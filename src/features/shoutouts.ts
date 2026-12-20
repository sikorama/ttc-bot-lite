import type { ChatMessage, Raid } from '../core/events.ts';
import type { Context, Feature } from '../core/feature.ts';
import { personalLines, pickRandom, renderLine } from './salutations.ts';
import { currentStream } from './streams.ts';
import { isSwitchOn } from './switches.ts';
import { hasModBadge } from './viewers.ts';

/** The shoutout line of a streamer without a personal greeting line, from the old bot. */
export const DEFAULT_SHOUTOUT_LINE = '#follow #twitch #icon';

/**
 * Recommends a streamer's channel: one of their personal greeting lines,
 * else the default line, with #twitch giving the link to their channel.
 */
async function shoutout(ctx: Context, login: string, displayName: string): Promise<void> {
  const line = pickRandom(personalLines(ctx.db, login)) ?? DEFAULT_SHOUTOUT_LINE;
  await ctx.chat.say(renderLine(line, displayName, { twitch: `https://twitch.tv/${login.toLowerCase()} ` }));
}

/** !so @streamer (or !so streamer). */
async function onMessage(event: ChatMessage, ctx: Context): Promise<void> {
  const command = /^!so\s+@?(\w+)/i.exec(event.text.trim());
  if (!command || !hasModBadge(event.badges) || !isSwitchOn(ctx.db, 'so_shoutout')) return;
  const login = command[1]!;
  await shoutout(ctx, login, login);
}

/** A raid is recorded in or out of a stream, then the raider gets a shoutout. */
async function onRaid(event: Raid, ctx: Context): Promise<void> {
  const { raider } = event;
  ctx.db
    .prepare(
      `INSERT INTO raids (raided_at, stream_id, raider_id, raider_login, raider_display_name, viewer_count)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(ctx.nowIso(), currentStream(ctx.db)?.id ?? null, raider.id, raider.login, raider.displayName, event.viewerCount);
  if (isSwitchOn(ctx.db, 'raid_shoutout')) await shoutout(ctx, raider.login, raider.displayName);
}

/** Shoutouts on !so and on raid; raids are recorded. */
export const shoutouts: Feature = {
  name: 'shoutouts',
  migrations: [
    {
      id: 'raids-001',
      sql: `CREATE TABLE raids (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        raided_at TEXT NOT NULL,
        stream_id INTEGER REFERENCES streams (id),
        raider_id TEXT NOT NULL,
        raider_login TEXT NOT NULL,
        raider_display_name TEXT NOT NULL,
        viewer_count INTEGER NOT NULL
      );
      CREATE INDEX raids_raided_at ON raids (raided_at);
      CREATE INDEX raids_stream_id ON raids (stream_id);`,
    },
  ],
  on: {
    async chatMessage(event, ctx) {
      await onMessage(event, ctx);
    },
    async raid(event, ctx) {
      await onRaid(event, ctx);
    },
  },
};

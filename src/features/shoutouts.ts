import type { ChatMessage, Raid } from '../core/events.ts';
import type { Context, Feature } from '../core/feature.ts';
import { channelLink, personalLines, pickRandom, renderLine } from './salutations.ts';
import { currentStream } from './streams.ts';
import { parseCommand } from './commands.ts';
import { isSwitchOn } from './switches.ts';
import { isMod, normalizeLogin, viewerByLogin } from './viewers.ts';

/** The shoutout line of a streamer without a personal salutation line, from the old bot. */
export const DEFAULT_SHOUTOUT_LINE = '#follow #twitch #icon';

/**
 * Recommends a streamer's channel: one of their personal salutation lines,
 * else the default line, with #twitch giving the link to their channel.
 */
async function shoutout(ctx: Context, login: string, displayName: string): Promise<void> {
  const line = pickRandom(personalLines(ctx.db, login)) ?? DEFAULT_SHOUTOUT_LINE;
  await ctx.chat.say(renderLine(line, displayName, { twitch: channelLink(login) }));
}

/**
 * !so @streamer (or !so streamer), from a mod. #name is the streamer's display
 * name when the bot has seen them, else the login as typed (#atname: the same, as a mention).
 */
async function onMessage(event: ChatMessage, ctx: Context): Promise<void> {
  const command = parseCommand(event.text);
  const typed = command?.name === 'so' ? /^@?(\w+)/.exec(command.rest)?.[1] : undefined;
  if (!typed || !isMod(ctx.db, event.viewer.id) || !isSwitchOn(ctx.db, 'so_shoutout')) return;
  const known = viewerByLogin(ctx.db, typed);
  await shoutout(ctx, normalizeLogin(typed), known?.displayName ?? typed);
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

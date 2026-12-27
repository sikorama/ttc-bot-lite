import type Database from 'better-sqlite3';
import type { ChatMessage, Raid } from '../core/events.ts';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { checkVariables } from './fillings.ts';
import { hasTwitchVariable } from './raiderLines.ts';
import { pickRandom, without } from './random.ts';
import { channelLink, personalLines, rememberShoutout, renderLine } from './salutations.ts';
import { SQL_NOW, sqlString } from './sql.ts';
import { currentStream } from './streams.ts';
import { parseCommand } from './commands.ts';
import { isSwitchOn } from './switches.ts';
import { isMod, normalizeLogin, viewerByLogin } from './viewers.ts';

/** Shoutout lines inserted at installation. */
const DEFAULT_SHOUTOUT_LINES = [
  'Go say hi to #name, and #follow: #twitch #icon',
  '#name is a friend of the club, #follow! #twitch #icon',
  'Good people, good vibes: #name! #follow #twitch #icon',
  'Do yourself a favor and visit #name: #twitch #icon',
  'Have you met #name? #follow: #twitch #icon',
  "One more tab won't hurt: #name is right here #twitch #icon",
  'My circuits recommend #name! #follow #twitch #icon',
];

function shoutoutLines(db: Database.Database): string[] {
  return db.prepare('SELECT text FROM shoutout_lines ORDER BY id').pluck().all() as string[];
}

/** The shoutout line sent last, per core: forgotten at a restart. */
const lastShoutoutLines = new WeakMap<Context, string>();

/** One of the shoutout lines, not the one sent last when there are others. */
function pickShoutoutLine(ctx: Context): string {
  const line = pickRandom(without(shoutoutLines(ctx.db), lastShoutoutLines.get(ctx)), ctx.random)!;
  lastShoutoutLines.set(ctx, line);
  return line;
}

/**
 * Recommends a streamer's channel, always with its link: one of their personal
 * salutation lines that has #twitch, else one of the shoutout lines.
 */
async function shoutout(ctx: Context, login: string, displayName: string): Promise<void> {
  const personal = personalLines(ctx.db, login).filter(hasTwitchVariable);
  const own = pickRandom(personal, ctx.random);
  if (own !== undefined) rememberShoutout(ctx, login, own);
  const line = own ?? pickShoutoutLine(ctx);
  await ctx.chat.say(renderLine(ctx, line, displayName, { twitch: channelLink(login) }));
}

/**
 * !so @streamer (or !so streamer), from a mod. #name is the streamer's display
 * name when the bot has seen them, else the login as typed.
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
    {
      id: 'shoutout-lines-001',
      sql: `CREATE TABLE shoutout_lines (
        id INTEGER PRIMARY KEY,
        text TEXT NOT NULL,
        added_at TEXT NOT NULL
      );
      INSERT INTO shoutout_lines (text, added_at) VALUES
      ${DEFAULT_SHOUTOUT_LINES.map((text) => `(${sqlString(text)}, ${SQL_NOW})`).join(',\n      ')};`,
    },
  ],
  tools: {
    list_shoutout_lines: {
      description:
        'Lists the shoutout lines, used on !so and on a raid for a streamer without a personal salutation line that has #twitch.',
      inputSchema: { type: 'object', properties: {} },
      run(_args, ctx) {
        return ctx.db.prepare('SELECT id, text FROM shoutout_lines ORDER BY id').all();
      },
    },
    add_shoutout_line: {
      description:
        'Adds a shoutout line. It must have #twitch (link to the channel of the streamer). Other variables replaced at send ' +
        'time: #name (display name of the streamer, without @), #atname (mention, @Name), #icon (random emoticon), #follow (random follow phrase), and those of the fillings, such as #cheese or #some_food (see list_fillings).',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      run(args, ctx) {
        if (typeof args.text !== 'string' || !hasTwitchVariable(args.text)) {
          throw new ToolError('text must be a string with #twitch, the link to the channel.');
        }
        const text = args.text.trim();
        checkVariables(ctx.db, text);
        const { lastInsertRowid } = ctx.db
          .prepare('INSERT INTO shoutout_lines (text, added_at) VALUES (?, ?)')
          .run(text, ctx.nowIso());
        return { id: Number(lastInsertRowid), text };
      },
    },
    delete_shoutout_line: {
      description: 'Deletes a shoutout line by its id (see list_shoutout_lines). The last one cannot be deleted.',
      inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
      run(args, ctx) {
        if (!Number.isInteger(args.id)) throw new ToolError('id must be an integer.');
        const ids = ctx.db.prepare('SELECT id FROM shoutout_lines').pluck().all();
        if (!ids.includes(args.id)) throw new ToolError(`No shoutout line ${args.id}.`);
        if (ids.length === 1) throw new ToolError('The last shoutout line cannot be deleted: add another one first.');
        ctx.db.prepare('DELETE FROM shoutout_lines WHERE id = ?').run(args.id);
        return { deleted: true };
      },
    },
  },
  on: {
    async chatMessage(event, ctx) {
      await onMessage(event, ctx);
    },
    async raid(event, ctx) {
      await onRaid(event, ctx);
    },
  },
};

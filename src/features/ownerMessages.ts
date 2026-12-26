import type Database from 'better-sqlite3';
import type { ChatMessage } from '../core/events.ts';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { parseCommand } from './commands.ts';
import { nicknamesArg, searchNames } from './names.ts';
import { getSetting, setSetting } from './switches.ts';
import { normalizeLogin } from './viewers.ts';

/** Number of messages kept, and for how long. */
export const OWNER_MESSAGES_KEPT = 50;
export const OWNER_MESSAGE_RETENTION_MS = 24 * 60 * 60_000;

const OWNER_SETTING = 'owner_names';

/** By what names viewers address the owner. */
interface OwnerNames {
  login: string;
  /** One that starts with an @ only counts as a mention. */
  nicknames: string[];
}

export interface OwnerMessage {
  /** Grows from one message to the next, even after a restart: the console remembers the last one seen. */
  id: number;
  receivedAt: string;
  login: string;
  displayName: string;
  text: string;
}

/** Most recent first, per core: only in memory, so a restart forgets them. */
const received = new WeakMap<Context, OwnerMessage[]>();

function ownerNames(db: Database.Database): OwnerNames {
  const stored = getSetting(db, OWNER_SETTING);
  return stored === undefined ? { login: '', nicknames: [] } : (JSON.parse(stored) as OwnerNames);
}

function recentMessages(ctx: Context): OwnerMessage[] {
  const oldest = ctx.clock.now() - OWNER_MESSAGE_RETENTION_MS;
  return (received.get(ctx) ?? []).filter((m) => Date.parse(m.receivedAt) >= oldest);
}

/** What the console shows of the owner: their names and the messages addressed to them, most recent first. */
export function ownerView(ctx: Context): OwnerNames & { messages: OwnerMessage[] } {
  return { ...ownerNames(ctx.db), messages: recentMessages(ctx) };
}

function onMessage({ viewer, text }: ChatMessage, ctx: Context): void {
  const { login, nicknames } = ownerNames(ctx.db);
  if (login === '' || viewer.login.toLowerCase() === login || parseCommand(text)) return;
  const { mentioned, original, words } = searchNames(text, login, nicknames);
  if (!mentioned && words === original) return;
  const messages = recentMessages(ctx);
  // The time makes ids grow across restarts, without storing anything.
  const id = Math.max(ctx.clock.now(), (messages[0]?.id ?? 0) + 1);
  const message = { id, receivedAt: ctx.nowIso(), login: viewer.login, displayName: viewer.displayName, text };
  received.set(ctx, [message, ...messages].slice(0, OWNER_MESSAGES_KEPT));
}

/** Empty, or a Twitch login in its stored form. */
function loginArg(login: unknown): string {
  if (typeof login !== 'string' || !/^\w*$/.test(normalizeLogin(login))) throw new ToolError('login must be a Twitch login, or empty.');
  return normalizeLogin(login);
}

/** Messages addressed to the owner, during a stream or not, for the console to show. The bot never answers them. */
export const ownerMessages: Feature = {
  name: 'ownerMessages',
  on: { chatMessage: onMessage },
  tools: {
    set_owner_names: {
      description:
        'Replaces the names by which viewers address the owner of the bot: their Twitch login and their nicknames. A nickname ' +
        'that starts with @ only counts as a mention. An empty login stops the search for messages to the owner.',
      inputSchema: {
        type: 'object',
        properties: { login: { type: 'string' }, nicknames: { type: 'array', items: { type: 'string' } } },
        required: ['login', 'nicknames'],
      },
      run(args, ctx) {
        const names: OwnerNames = { login: loginArg(args.login), nicknames: nicknamesArg(args.nicknames) };
        setSetting(ctx.db, OWNER_SETTING, JSON.stringify(names), ctx.nowIso());
        return ownerNames(ctx.db);
      },
    },
  },
};

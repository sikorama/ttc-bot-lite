import type Database from 'better-sqlite3';
import type { BotEvent, BotEventType, EventOf } from './events.ts';
import type { ChatSender, Clock, DiscordSender, TwitchReader, YoutubeReader } from './ports.ts';

/** What a feature receives to act: the ports, the database and emit(). */
export interface Context {
  clock: Clock;
  chat: ChatSender;
  discord: DiscordSender;
  youtube: YoutubeReader;
  twitch: TwitchReader;
  /** Writes a line in the bot's log. */
  log(message: string): void;
  db: Database.Database;
  /** Connection opened read-only (the same as db when none was given, as in tests). */
  readOnlyDb: Database.Database;
  /** Login of the bot account, lower case. */
  botLogin: string;
  /** Shortest and longest wait before an automatic reply. */
  replyDelayMs: [number, number];
  /** Shortest and longest wait before a salutation. */
  salutationDelayMs: [number, number];
  /** Share of the viewers who are greeted, from 0 to 1. */
  salutationShare: number;
  /** Source of random draws: salutation and shoutout lines, waits, who gets a salutation, a number in [0, 1). */
  random: () => number;
  /** Dispatches a domain event to every feature, in feature order. */
  emit(event: BotEvent): Promise<void>;
  /** Current time as an ISO 8601 UTC string, the format of every date column. */
  nowIso(): string;
}

/** A schema change, applied once at startup. Ids must be globally unique. */
export interface Migration {
  id: string;
  sql: string;
}

/**
 * An MCP tool, called by name with JSON arguments. Its result is sent as JSON.
 */
export interface Tool {
  description: string;
  /** JSON Schema of the arguments object. */
  inputSchema: Record<string, unknown>;
  run(args: Record<string, unknown>, ctx: Context): unknown | Promise<unknown>;
}

export type EventHandlers = {
  [T in BotEventType]?: (event: EventOf<T>, ctx: Context) => void | Promise<void>;
};

/**
 * A feature plugs into the core with its own migrations, event handlers,
 * MCP tools and startup step. Register it in src/features/index.ts.
 */
export interface Feature {
  name: string;
  migrations?: Migration[];
  on?: EventHandlers;
  tools?: Record<string, Tool>;
  /** Runs at startup, after all migrations. */
  start?(ctx: Context): void | Promise<void>;
}

export class ToolError extends Error {}

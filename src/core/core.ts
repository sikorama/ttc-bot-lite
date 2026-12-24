import type Database from 'better-sqlite3';
import type { BotEvent, InputEvent } from './events.ts';
import { ToolError, type Context, type Feature, type Tool } from './feature.ts';
import { migrate } from './migrations.ts';
import type { ChatSender, Clock, DiscordSender, TwitchReader, YoutubeReader } from './ports.ts';
import { features as defaultFeatures } from '../features/index.ts';
import { isIgnoredBot } from '../features/ignoredBots.ts';

export interface CoreDeps {
  clock: Clock;
  chat: ChatSender;
  discord: DiscordSender;
  youtube: YoutubeReader;
  twitch: TwitchReader;
  log(message: string): void;
  db: Database.Database;
  /** A second connection to the same file, opened with { readonly: true }, for the SQL tool. */
  readOnlyDb?: Database.Database;
  /** Login of the bot account, by which viewers address it. */
  botLogin: string;
  /** Shortest and longest wait before an automatic reply; 5 to 20 seconds by default, as a person would take. */
  replyDelayMs?: [number, number];
  /** Source of the picks among salutations and shoutouts; Math.random by default. */
  random?: () => number;
  features?: Feature[];
}

export interface ToolDescription {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface Core {
  /** Entry point for normalized events from the adapters. */
  handle(event: InputEvent): Promise<void>;
  /** Entry point for MCP tools: calls the tool `name` with its arguments. */
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  listTools(): ToolDescription[];
}

/** Builds the core: applies migrations, then runs each feature's startup step. */
export async function startCore(deps: CoreDeps): Promise<Core> {
  const features = deps.features ?? defaultFeatures;
  const { clock, chat, discord, youtube, twitch, log, db } = deps;

  const tools = new Map<string, Tool>();
  for (const feature of features) {
    for (const [name, tool] of Object.entries(feature.tools ?? {})) {
      if (tools.has(name)) throw new Error(`Duplicate MCP tool: ${name}`);
      tools.set(name, tool);
    }
  }

  const ctx: Context = {
    clock,
    chat,
    discord,
    youtube,
    twitch,
    log,
    db,
    readOnlyDb: deps.readOnlyDb ?? db,
    botLogin: deps.botLogin.toLowerCase(),
    replyDelayMs: deps.replyDelayMs ?? [5_000, 20_000],
    random: deps.random ?? Math.random,
    nowIso: () => new Date(clock.now()).toISOString(),
    emit: dispatch,
  };

  async function dispatch(event: BotEvent): Promise<void> {
    for (const feature of features) {
      const handler = feature.on?.[event.type] as
        | ((event: BotEvent, ctx: Context) => void | Promise<void>)
        | undefined;
      if (handler) await handler(event, ctx);
    }
  }

  migrate(db, features.flatMap((f) => f.migrations ?? []), ctx.nowIso());
  for (const feature of features) await feature.start?.(ctx);

  return {
    async handle(event) {
      if (event.type === 'chatMessage' && isIgnoredBot(db, event.viewer.login)) {
        await dispatch({ ...event, type: 'ignoredBotMessage' });
        return;
      }
      await dispatch(event);
    },
    async callTool(name, args) {
      const tool = tools.get(name);
      if (!tool) throw new ToolError(`Unknown tool: ${name}`);
      return tool.run(args, ctx);
    },
    listTools() {
      return [...tools].map(([name, t]) => ({
        name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
    },
  };
}

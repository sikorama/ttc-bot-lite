import Database from 'better-sqlite3';
import { startCore, type Core, type CoreDeps } from '../../src/core/core.ts';
import {
  PartlySentError,
  type ChatSender,
  type Clock,
  type DiscordFile,
  type DiscordSender,
  type TimerHandle,
  type TwitchProfile,
  type TwitchReader,
  type YoutubeLive,
  type YoutubeReader,
} from '../../src/core/ports.ts';
import type { ChatMessage } from '../../src/core/events.ts';

const MINUTE = 60_000;

/** Login of the bot account in the tests. */
export const BOT_LOGIN = 'thetangerinebot';

/** Clock whose time only moves when the test calls advance(). */
export class FakeClock implements Clock {
  #now: number;
  #timers: { id: number; at: number; fn: () => void }[] = [];
  #nextId = 1;

  constructor(start: number) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = this.#nextId++;
    this.#timers.push({ id, at: this.#now + ms, fn });
    return id;
  }

  clearTimeout(handle: TimerHandle): void {
    this.#timers = this.#timers.filter((t) => t.id !== handle);
  }

  /** Forgets the pending timers, as the end of the process does. */
  dropTimers(): void {
    this.#timers = [];
  }

  /** Moves time forward, firing due timers in order. */
  async advance(ms: number): Promise<void> {
    const target = this.#now + ms;
    for (;;) {
      const due = this.#timers
        .filter((t) => t.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.#timers = this.#timers.filter((t) => t !== due);
      this.#now = due.at;
      due.fn();
      await flush();
    }
    this.#now = target;
  }

  async advanceMinutes(minutes: number): Promise<void> {
    await this.advance(minutes * MINUTE);
  }
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

export interface Sent {
  at: number;
  text: string;
}

export class FakeChat implements ChatSender {
  readonly sent: Sent[] = [];
  readonly #clock: Clock;
  constructor(clock: Clock) {
    this.#clock = clock;
  }
  async say(text: string): Promise<void> {
    this.sent.push({ at: this.#clock.now(), text });
  }
}

export interface PostedFiles {
  at: number;
  caption: string | undefined;
  files: DiscordFile[];
}

export class FakeDiscord implements DiscordSender {
  readonly sent: Sent[] = [];
  readonly posts: PostedFiles[] = [];
  readonly #clock: Clock;
  #refusal: Error | undefined;
  constructor(clock: Clock) {
    this.#clock = clock;
  }
  /** The next send or post fails with this message, as a webhook refusal would; rest: what is left of a text partly posted. */
  refuseNext(message: string, rest?: string): void {
    this.#refusal = rest === undefined ? new Error(message) : new PartlySentError(message, rest);
  }
  #refuse(): void {
    const refusal = this.#refusal;
    this.#refusal = undefined;
    if (refusal !== undefined) throw refusal;
  }
  async send(text: string): Promise<void> {
    this.#refuse();
    this.sent.push({ at: this.#clock.now(), text });
  }
  async sendFiles(files: DiscordFile[], caption?: string): Promise<void> {
    this.#refuse();
    this.posts.push({ at: this.#clock.now(), caption, files });
  }
}

/** YouTube as the test sets it: the lives it shows, or a failure. */
export class FakeYoutube implements YoutubeReader {
  lives: YoutubeLive[] = [];
  failure: string | undefined;
  readonly asked: { from: string; to: string }[] = [];
  async livesDuring(from: number, to: number): Promise<YoutubeLive[]> {
    this.asked.push({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
    if (this.failure !== undefined) throw new Error(this.failure);
    return this.lives;
  }
}

/** Twitch as the test sets it: the profiles of its channels by id, or how it fails. */
export class FakeTwitch implements TwitchReader {
  readonly profiles = new Map<string, TwitchProfile>();
  failure: Promise<never> | undefined;
  readonly asked: string[] = [];
  async profile(id: string): Promise<TwitchProfile | null> {
    this.asked.push(id);
    return this.failure ?? this.profiles.get(id) ?? null;
  }
}

export interface ViewerSpec {
  id: string;
  login: string;
  displayName?: string;
  badges?: string[];
}

/**
 * A core wired to a controllable clock, a fake chat, a fake Discord and an
 * in-memory SQLite database. restart() builds a new core on the same database
 * and clock, as a bot restart would. Automatic replies are immediate, unless
 * `options` says otherwise ({}: the bot's own delay).
 */
export async function startTestCore(
  start = '2026-01-05T20:00:00Z',
  options: Pick<CoreDeps, 'replyDelayMs' | 'random'> = { replyDelayMs: [0, 0] },
) {
  const db = new Database(':memory:');
  const clock = new FakeClock(Date.parse(start));
  const chat = new FakeChat(clock);
  const discord = new FakeDiscord(clock);
  const youtube = new FakeYoutube();
  const twitch = new FakeTwitch();
  const logs: string[] = [];
  const log = (message: string) => void logs.push(message);
  let core: Core = await startCore({ clock, chat, discord, youtube, twitch, log, db, botLogin: BOT_LOGIN, ...options });

  return {
    get core() {
      return core;
    },
    clock,
    chat,
    discord,
    youtube,
    twitch,
    /** What the bot wrote in its log. */
    logs,
    /** The bot's database, for setup steps run outside the core (e.g. the cities import). */
    db,
    async restart(): Promise<void> {
      core = await startCore({ clock, chat, discord, youtube, twitch, log, db, botLogin: BOT_LOGIN, ...options });
    },
    /** Rows of a read-only SQL query, through the MCP SQL tool. */
    async sql(query: string): Promise<Record<string, unknown>[]> {
      const result = (await core.callTool('query_sql', { sql: query })) as {
        rows: Record<string, unknown>[];
      };
      return result.rows;
    },
    async observe(online: boolean): Promise<void> {
      await core.handle({ type: 'streamObservation', online, at: clock.now() });
    },
    /** Keeps the channel online for `minutes`, observed once a minute as the Helix poller does. */
    async stayOnline(minutes: number): Promise<void> {
      for (let i = 0; i < minutes; i++) {
        await clock.advanceMinutes(1);
        await core.handle({ type: 'streamObservation', online: true, at: clock.now() });
      }
    },
    async message(viewer: ViewerSpec, text: string): Promise<void> {
      const event: ChatMessage = {
        type: 'chatMessage',
        viewer: {
          id: viewer.id,
          login: viewer.login,
          displayName: viewer.displayName ?? viewer.login,
        },
        badges: viewer.badges ?? [],
        text,
      };
      await core.handle(event);
    },
  };
}

export type TestBot = Awaited<ReturnType<typeof startTestCore>>;

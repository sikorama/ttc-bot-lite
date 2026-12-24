/** Ports through which the core acts on the outside world. */

export type TimerHandle = unknown;

export interface Clock {
  /** Current time, in epoch milliseconds. */
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/** Sends a message to the channel's Twitch chat. */
export interface ChatSender {
  say(text: string): Promise<void>;
}

/** A file attached to a Discord message. */
export interface DiscordFile {
  name: string;
  data: Buffer;
}

/** A text too long for one Discord message was cut, and only its first parts were posted. */
export class PartlySentError extends Error {
  /** The text left to post. */
  readonly rest: string;
  constructor(message: string, rest: string) {
    super(message);
    this.rest = rest;
  }
}

/** Posts messages to the channel's Discord (webhook), mentions disabled. */
export interface DiscordSender {
  /** Rejects with a PartlySentError when the first parts of a long text are already posted. */
  send(text: string): Promise<void>;
  /** Posts the files in one message, under an optional caption of 2000 characters at most. */
  sendFiles(files: DiscordFile[], caption?: string): Promise<void>;
}

/** The types of YouTube support, as stored in youtube_supports.type. */
export const YOUTUBE_SUPPORT_TYPES = [
  'member',
  'upgrade',
  'milestone',
  'membershipGift',
  'superChat',
  'superSticker',
  'jewels',
] as const;
export type YoutubeSupportType = (typeof YOUTUBE_SUPPORT_TYPES)[number];

/** A support read in a YouTube chat, credited to a YouTube channel. */
export interface YoutubeSupport {
  /** Id of the chat message, by which a support read twice counts once. */
  id: string;
  type: YoutubeSupportType;
  /** Handle of the YouTube channel, without its @. */
  name: string;
  /** Null when the chat does not give it (gifts paid in Jewels). */
  channelId: string | null;
  /** Epoch ms. */
  receivedAt: number;
  /** Super Chats and Super Stickers: amount, null if it could not be read, and currency as YouTube shows it ('$', 'CA$'). */
  amount: number | null;
  currency: string | null;
  /** Memberships offered, or gifts sent in a row. */
  quantity: number | null;
  /** Months of membership of a milestone. */
  months: number | null;
  /** Name of a gift paid in Jewels. */
  gift: string | null;
}

export interface YoutubeLive {
  videoId: string;
  /** Null while the replay of the live's chat cannot be read. */
  supports: YoutubeSupport[] | null;
}

/** Reads the replays of the YouTube channel's live chats. */
export interface YoutubeReader {
  /** The lives broadcast during [from, to) (epoch ms), with their supports. Throws when YouTube cannot be read. */
  livesDuring(from: number, to: number): Promise<YoutubeLive[]>;
}

/** What a streamer says of their channel, written by them. */
export interface TwitchProfile {
  /** Empty when they wrote none. */
  bio: string;
  /** The last category they streamed in; empty when there is none. */
  category: string;
  /** Title of the last stream, or of the one in progress. */
  title: string;
  tags: string[];
}

/** Reads Twitch channels. */
export interface TwitchReader {
  /** The profile of a Twitch id, null when the channel no longer exists. Throws when Twitch cannot be read. */
  profile(id: string): Promise<TwitchProfile | null>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

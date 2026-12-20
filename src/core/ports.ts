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

/** Posts a message to the channel's Discord (webhook). */
export interface DiscordSender {
  send(text: string): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

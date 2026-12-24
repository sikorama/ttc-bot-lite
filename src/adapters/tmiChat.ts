import tmi from 'tmi.js';
import type { InputEvent } from '../core/events.ts';
import type { ChatSender } from '../core/ports.ts';
import { tmiTranslations, toChatLine } from './tmiTranslations.ts';

export interface TmiChatOptions {
  botLogin: string;
  ircToken: string;
  channel: string;
  log(message: string): void;
}

/**
 * The channel's chat through tmi.js. tmi.js reconnects and rejoins on its
 * own; the stream state lives in the core, so nothing is restored here.
 */
export function createTmiChat(options: TmiChatOptions) {
  const { channel, log } = options;
  const client = new tmi.Client({
    identity: { username: options.botLogin, password: `oauth:${options.ircToken}` },
    channels: [channel],
    connection: { reconnect: true, secure: true },
  });

  client.on('connected', (address, port) => log(`Chat: connected to ${address}:${port}`));
  let stopping = false;
  client.on('disconnected', (reason) => log(`Chat: disconnected (${reason})${stopping ? '' : ', reconnecting'}`));
  client.on('join', (joined, username, self) => {
    if (self) log(`Chat: joined ${joined}`);
  });

  const chat: ChatSender = {
    async say(text) {
      try {
        await client.say(channel, toChatLine(text));
        log(`Chat: sent: ${text}`);
      } catch (error) {
        log(`Chat: message not sent (${String(error)}): ${text}`);
      }
    },
  };

  return {
    chat,
    /** Subscribes to every translated tmi.js event and passes the core events on. */
    listen(onEvent: (event: InputEvent) => void): void {
      const on = client.on.bind(client) as unknown as (event: string, listener: (...args: never[]) => void) => void;
      for (const [name, translate] of Object.entries(tmiTranslations)) {
        on(name, (...args) => {
          for (const event of (translate as (...a: never[]) => InputEvent[])(...args)) onEvent(event);
        });
      }
    },
    async connect(): Promise<void> {
      // A failed first attempt is retried by tmi.js itself, as reconnect is on.
      await client.connect().catch((error: unknown) => log(`Chat: connection failed (${String(error)}), retrying`));
    },
    async disconnect(): Promise<void> {
      stopping = true;
      await client.disconnect().catch(() => undefined);
    },
  };
}

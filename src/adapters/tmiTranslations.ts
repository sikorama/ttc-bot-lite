import type { ChatMessage, InputEvent } from '../core/events.ts';

/**
 * Tags as tmi.js 1.8.5 hands them over. Badges are parsed into an object of
 * strings; every other tag valued '1' or '0' becomes true or false, so a
 * numeric tag must be read back with care (see .scratch notes on tmi.js).
 */
export type TmiTags = Record<string, unknown>;

/**
 * Translations from tmi.js events to core events, keyed by tmi.js event name.
 * Each receives the listener arguments of its event, in tmi.js order. The
 * adapter subscribes to every key: a new mapping (sub, gift, raid...) only
 * needs a new entry here.
 */
export const tmiTranslations = {
  message(_channel: string, tags: TmiTags, text: string, self: boolean): InputEvent[] {
    if (self || tags['message-type'] === 'whisper') return [];
    return chatMessage(tags, text);
  },

  /** tmi.js emits a message carrying bits as `cheer` only, never as `message`. */
  cheer(_channel: string, tags: TmiTags, text: string): InputEvent[] {
    return chatMessage(tags, text);
  },
} satisfies Record<string, (...args: never[]) => InputEvent[]>;

/** Maximum length of an IRC line's text, as Twitch accepts it. */
const CHAT_LINE_MAX = 500;

/** Text the chat accepts: cut with an ellipsis when too long. */
export function toChatLine(text: string): string {
  return text.length <= CHAT_LINE_MAX ? text : text.slice(0, CHAT_LINE_MAX - 1) + '…';
}

function chatMessage(tags: TmiTags, text: string): ChatMessage[] {
  const id = tagString(tags['user-id']);
  const login = tagString(tags.username);
  if (!id || !login) return [];
  return [
    {
      type: 'chatMessage',
      viewer: { id, login, displayName: tagString(tags['display-name']) || login },
      badges: badgeNames(tags.badges),
      text,
    },
  ];
}

/** A tag read back as text, undoing tmi.js's '1' → true and '0' → false. */
function tagString(value: unknown): string {
  if (value === true) return '1';
  if (value === false) return '0';
  return typeof value === 'string' ? value : '';
}

function badgeNames(badges: unknown): string[] {
  return badges && typeof badges === 'object' ? Object.keys(badges) : [];
}

import type { Bits, ChatMessage, Gift, InputEvent, ViewerIdentity } from '../core/events.ts';

/**
 * Tags as tmi.js 1.8.5 hands them over. Badges are parsed into an object of
 * strings; every other tag valued '1' or '0' becomes true or false, so a
 * numeric tag must be read back with care (see .scratch notes on tmi.js).
 */
export type TmiTags = Record<string, unknown>;

/** Sub methods as tmi.js passes them; the tier is also in the msg-param-sub-plan tag. */
interface TmiSubMethods {
  plan?: string | null;
}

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
    const events: InputEvent[] = chatMessage(tags, text);
    const viewer = events[0]?.type === 'chatMessage' ? events[0].viewer : null;
    const amount = parseInt(tagString(tags.bits), 10);
    if (viewer && amount > 0) events.push({ type: 'bits', viewer, amount } satisfies Bits);
    return events;
  },

  subscription(_channel: string, _username: string, methods: TmiSubMethods, _msg: string, tags: TmiTags): InputEvent[] {
    const viewer = noticeViewer(tags);
    return viewer ? [{ type: 'sub', viewer, tier: tier(tags, methods) }] : [];
  },

  resub(
    _channel: string,
    _username: string,
    _streakMonths: number,
    _msg: string,
    tags: TmiTags,
    methods: TmiSubMethods,
  ): InputEvent[] {
    const viewer = noticeViewer(tags);
    if (!viewer) return [];
    const cumulativeMonths = tagNumber(tags['msg-param-cumulative-months']);
    return [{ type: 'resub', viewer, tier: tier(tags, methods), cumulativeMonths }];
  },

  /** The recipient of a gifted sub continues it at their own expense. */
  giftpaidupgrade(_channel: string, _username: string, _gifter: string, tags: TmiTags): InputEvent[] {
    return paidUpgrade(tags);
  },

  anongiftpaidupgrade(_channel: string, _username: string, tags: TmiTags): InputEvent[] {
    return paidUpgrade(tags);
  },

  /** A Prime sub becomes a paid one. */
  primepaidupgrade(_channel: string, _username: string, methods: TmiSubMethods, tags: TmiTags): InputEvent[] {
    return paidUpgrade(tags, methods);
  },

  /** One gift to one recipient: alone, or one of a batch announced by submysterygift. */
  subgift(
    _channel: string,
    _username: string,
    _streakMonths: number,
    _recipient: string,
    methods: TmiSubMethods,
    tags: TmiTags,
  ): InputEvent[] {
    return gift(tags, methods, 1, { single: true });
  },

  /** A batch « X gifted N subs », followed by one subgift per recipient. */
  submysterygift(_channel: string, _username: string, giftSubCount: number, methods: TmiSubMethods, tags: TmiTags): InputEvent[] {
    return gift(tags, methods, giftSubCount || tagNumber(tags['msg-param-mass-gift-count']), { single: false });
  },

  anonsubgift(_channel: string, _streakMonths: number, _recipient: string, methods: TmiSubMethods, tags: TmiTags): InputEvent[] {
    return gift(tags, methods, 1, { single: true, anonymous: true });
  },

  anonsubmysterygift(_channel: string, giftSubCount: number, methods: TmiSubMethods, tags: TmiTags): InputEvent[] {
    return gift(tags, methods, giftSubCount || tagNumber(tags['msg-param-mass-gift-count']), {
      single: false,
      anonymous: true,
    });
  },

  /** username is the raider's display name: the identity comes from the tags. */
  raided(_channel: string, _username: string, viewers: number, tags: TmiTags): InputEvent[] {
    const raider = noticeViewer(tags);
    return raider ? [{ type: 'raid', raider, viewerCount: Number(viewers) || 1 }] : [];
  },
} satisfies Record<string, (...args: never[]) => InputEvent[]>;

/** A sub that becomes a paid one is a new support; Twitch gives no tier for a former gift. */
function paidUpgrade(tags: TmiTags, methods?: TmiSubMethods): InputEvent[] {
  const viewer = noticeViewer(tags);
  return viewer ? [{ type: 'sub', viewer, tier: tier(tags, methods) }] : [];
}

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

/** Login Twitch gives the gifter of an anonymous gift sent as an ordinary subgift. */
const ANONYMOUS_GIFTER = 'ananonymousgifter';

/**
 * Tags that tell a batch from its gifts. Kept with each gift so the rule
 * (the gifts of a batch share its community gift id) can be checked by hand.
 */
const GIFT_TAGS = [
  'msg-id',
  'login',
  'user-id',
  'msg-param-community-gift-id',
  'msg-param-mass-gift-count',
  'msg-param-recipient-id',
  'msg-param-recipient-user-name',
  'msg-param-sender-count',
  'msg-param-origin-id',
];

/** `single`: one gift to one recipient (subgift), as opposed to a batch announcement (submysterygift). */
function gift(
  tags: TmiTags,
  methods: TmiSubMethods,
  count: number,
  kind: { single: boolean; anonymous?: boolean },
): Gift[] {
  const anonymous = kind.anonymous === true || tagString(tags.login).toLowerCase() === ANONYMOUS_GIFTER;
  const gifter = anonymous ? null : noticeViewer(tags);
  if (!anonymous && !gifter) return [];
  const rawTags: Record<string, string> = {};
  for (const name of GIFT_TAGS) {
    if (tags[name] !== undefined && tags[name] !== null) rawTags[name] = tagString(tags[name]);
  }
  return [
    {
      type: 'gift',
      gifter,
      count,
      tier: tier(tags, methods),
      // A subgift with a community gift id belongs to a batch already counted.
      partOfBatch: kind.single && rawTags['msg-param-community-gift-id'] !== undefined,
      rawTags,
    },
  ];
}

/** The viewer of a USERNOTICE: tmi.js's username argument is the display name, so read the tags. */
function noticeViewer(tags: TmiTags): ViewerIdentity | null {
  const id = tagString(tags['user-id']);
  const login = tagString(tags.login);
  if (!id || !login) return null;
  return { id, login, displayName: tagString(tags['display-name']) || login };
}

function tier(tags: TmiTags, methods: TmiSubMethods | undefined): string {
  return tagString(tags['msg-param-sub-plan']) || methods?.plan || '';
}

/** A numeric tag, undoing tmi.js's '1' → true. */
function tagNumber(value: unknown): number {
  return value === true ? 1 : Number(value) || 0;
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

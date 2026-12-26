/**
 * Reads the replays of a YouTube channel's live chats from the public pages,
 * without an API key. This way is not documented by YouTube and may break: an
 * unexpected answer throws, or is logged, rather than pass for a chat without support.
 */
import type { YoutubeLive, YoutubeReader, YoutubeSupport } from '../core/ports.ts';

const SITE = 'https://www.youtube.com';
const REQUEST_TIMEOUT_MS = 20_000;
/** Far above the dozen pages of a long live. */
const MAX_PAGES = 1000;
/** Lives are listed by start: one that ended this long before the period leaves only older ones after it. */
const SLACK_MS = 6 * 60 * 60_000;

// ---- Reading the pages (pure) ----

/** Ids of the lives on the channel's /streams page, most recent first. */
export function liveVideoIds(html: string): string[] {
  return [...new Set([...html.matchAll(/"contentId":"([\w-]{11})"/g)].map((m) => m[1]!))];
}

/** Whether the channel has more lives than its /streams page gives: the list then ends with a continuation. */
function hasMoreLives(html: string): boolean {
  // The panels of the page hold one too, but as their first item.
  return /\},\{"continuationItemRenderer":/.test(html);
}

/** Start and end (null while on air) of a live, from its page; null when the page does not give them. */
export function liveTimes(html: string): { start: number; end: number | null } | null {
  const time = (name: string) => {
    const match = new RegExp(`"${name}":"([^"]+)"`).exec(html);
    return match ? Date.parse(match[1]!) : null;
  };
  const start = time('startTimestamp');
  return start === null ? null : { start, end: time('endTimestamp') };
}

/** What it takes to ask for the chat replay of a live, or null while its page has none. */
export function replayAccess(html: string): { continuation: string; clientVersion: string } | null {
  const chat = html.indexOf('"liveChatRenderer":{"continuations"');
  if (chat < 0) return null;
  const continuation = /"reloadContinuationData":\{"continuation":"([^"]+)"/.exec(html.slice(chat))?.[1];
  const clientVersion = /"INNERTUBE_CLIENT_VERSION":"([^"]+)"/.exec(html)?.[1];
  return continuation && clientVersion ? { continuation, clientVersion } : null;
}

interface Text {
  simpleText?: string;
  content?: string;
  runs?: { text?: string }[];
}

/** The parts of a chat item the bot reads. */
interface Item {
  id: string;
  timestampUsec?: string;
  authorName?: Text;
  authorExternalChannelId?: string;
  purchaseAmountText?: Text;
  headerPrimaryText?: Text;
  headerSubtext?: Text;
  text?: Text;
  header?: { liveChatSponsorshipsHeaderRenderer?: { authorName?: Text; primaryText?: Text } };
}

function textOf(text: Text | undefined): string {
  return (text?.simpleText ?? text?.content ?? text?.runs?.map((r) => r.text ?? '').join('') ?? '').trim();
}

/** "$1,250.50", "CHF 5.00": pages are asked in English, so the comma groups thousands. */
function paid(item: Item): Pick<YoutubeSupport, 'amount' | 'currency'> {
  const match = /^(\D+?)\s*(\d[\d,]*(?:\.\d+)?)$/.exec(textOf(item.purchaseAmountText));
  return match ? { currency: match[1]!, amount: Number(match[2]!.replaceAll(',', '')) } : { currency: null, amount: null };
}

function firstNumber(text: string): number | null {
  const match = /\d+/.exec(text);
  return match ? Number(match[0]) : null;
}

type Details = Pick<YoutubeSupport, 'type'> & Partial<YoutubeSupport>;

/** The support each kind of chat item stands for. */
const SUPPORT_ITEMS: Record<string, (item: Item) => Details> = {
  liveChatPaidMessageRenderer: (item) => ({ type: 'superChat', ...paid(item) }),
  liveChatPaidStickerRenderer: (item) => ({ type: 'superSticker', ...paid(item) }),
  giftMessageViewModel(item) {
    const text = textOf(item.text);
    const combo = /^comboed x(\d+) (.+?)(?: for [\d,]+ Jewels?)?$/.exec(text);
    if (combo) return { type: 'jewels', quantity: Number(combo[1]), gift: combo[2]! };
    return { type: 'jewels', quantity: 1, gift: text.replace(/^sent /, '') };
  },
  liveChatMembershipItemRenderer(item) {
    const milestone = textOf(item.headerPrimaryText);
    if (milestone) return { type: 'milestone', months: firstNumber(milestone) };
    return { type: /^upgraded/i.test(textOf(item.headerSubtext)) ? 'upgrade' : 'member' };
  },
  liveChatSponsorshipsGiftPurchaseAnnouncementRenderer: (item) => ({
    type: 'membershipGift',
    quantity: firstNumber(textOf(item.header?.liveChatSponsorshipsHeaderRenderer?.primaryText)) ?? 1,
  }),
};

/** Chat items known not to be a support. */
const OTHER_ITEMS = new Set([
  'liveChatTextMessageRenderer',
  'liveChatViewerEngagementMessageRenderer',
  'liveChatPlaceholderItemRenderer',
  'liveChatModeChangeMessageRenderer',
  'liveChatSponsorshipsGiftRedemptionAnnouncementRenderer',
]);

export interface ReplayPage {
  supports: YoutubeSupport[];
  next: string | null;
  /** The replay with every message; the default view leaves some out. */
  allMessages: string | null;
  /** Kinds of chat item neither read nor known to be harmless. */
  unknown: string[];
}

interface ReplayAnswer {
  continuationContents?: {
    liveChatContinuation?: {
      actions?: {
        replayChatItemAction?: {
          videoOffsetTimeMsec?: string;
          actions?: { addChatItemAction?: { item?: Record<string, Item> } }[];
        };
      }[];
      continuations?: { liveChatReplayContinuationData?: { continuation: string } }[];
      header?: {
        liveChatHeaderRenderer?: {
          viewSelector?: {
            sortFilterSubMenuRenderer?: {
              subMenuItems?: { continuation?: { reloadContinuationData?: { continuation: string } } }[];
            };
          };
        };
      };
    };
  };
}

/** Reads an answer of get_live_chat_replay; null when it holds no chat. The text of messages is left out. */
export function readReplayPage(answer: unknown, liveStart: number): ReplayPage | null {
  const chat = (answer as ReplayAnswer).continuationContents?.liveChatContinuation;
  if (!chat) return null;
  const supports: YoutubeSupport[] = [];
  const unknown = new Set<string>();
  for (const { replayChatItemAction: replayed } of chat.actions ?? []) {
    for (const action of replayed?.actions ?? []) {
      for (const [kind, item] of Object.entries(action.addChatItemAction?.item ?? {})) {
        const details = SUPPORT_ITEMS[kind];
        if (!details) {
          if (!OTHER_ITEMS.has(kind)) unknown.add(kind);
          continue;
        }
        const name = textOf(item.authorName ?? item.header?.liveChatSponsorshipsHeaderRenderer?.authorName);
        supports.push({
          id: item.id,
          name: name.replace(/^@/, '') || 'unknown',
          channelId: item.authorExternalChannelId ?? null,
          receivedAt: item.timestampUsec
            ? Math.floor(Number(item.timestampUsec) / 1000)
            : liveStart + Number(replayed?.videoOffsetTimeMsec ?? 0),
          amount: null,
          currency: null,
          quantity: null,
          months: null,
          gift: null,
          ...details(item),
        });
      }
    }
  }
  const next = chat.continuations?.find((c) => c.liveChatReplayContinuationData)?.liveChatReplayContinuationData;
  const views = chat.header?.liveChatHeaderRenderer?.viewSelector?.sortFilterSubMenuRenderer?.subMenuItems;
  return {
    supports,
    next: next?.continuation ?? null,
    allMessages: views?.at(-1)?.continuation?.reloadContinuationData?.continuation ?? null,
    unknown: [...unknown],
  };
}

// ---- Asking YouTube ----

export function youtubeReplays(options: { channelId: string; log(message: string): void }): YoutubeReader {
  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await fetch(`${SITE}${path}`, {
      ...init,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0 Safari/537.36',
        'Accept-Language': 'en-US,en',
        // Without it, YouTube answers from Europe with its cookie consent page.
        Cookie: 'SOCS=CAI',
        ...init.headers,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`YouTube answered HTTP ${response.status} for ${path}`);
    return response;
  }

  const getPage = async (path: string) => (await request(path)).text();

  async function readChat(html: string, liveStart: number): Promise<YoutubeSupport[] | null> {
    const access = replayAccess(html);
    if (!access) return null;
    const ask = async (continuation: string) => {
      const response = await request('/youtubei/v1/live_chat/get_live_chat_replay?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // The country decides how currencies are written: '$' is the US dollar.
          context: { client: { clientName: 'WEB', clientVersion: access.clientVersion, hl: 'en', gl: 'US' } },
          continuation,
        }),
      });
      return readReplayPage(await response.json(), liveStart);
    };

    const first = await ask(access.continuation);
    if (!first) return null;
    if (!first.allMessages) throw new Error('YouTube chat replay: the view of all messages is missing');
    const supports: YoutubeSupport[] = [];
    const unknown = new Set<string>();
    let next: string | null = first.allMessages;
    for (let pages = 0; next !== null; pages++) {
      if (pages === MAX_PAGES) throw new Error('YouTube chat replay: no end');
      const page = await ask(next);
      if (!page) throw new Error('YouTube chat replay: cut short');
      supports.push(...page.supports);
      page.unknown.forEach((kind) => unknown.add(kind));
      next = page.next;
    }
    if (unknown.size > 0) options.log(`YouTube: unknown chat items, not read: ${[...unknown].join(', ')}`);
    return supports;
  }

  return {
    async livesDuring(from, to) {
      const channelPage = await getPage(`/channel/${options.channelId}/streams`);
      const ids = liveVideoIds(channelPage);
      if (ids.length === 0) throw new Error('YouTube: no live on the page of the channel');
      const lives: YoutubeLive[] = [];
      for (const videoId of ids) {
        try {
          const html = await getPage(`/watch?v=${videoId}`);
          const times = liveTimes(html);
          if (!times) throw new Error('no start time on its page');
          if (times.end !== null && times.end < from - SLACK_MS) return lives;
          if (times.start >= to || (times.end !== null && times.end <= from)) continue;
          lives.push({ videoId, supports: times.end === null ? null : await readChat(html, times.start) });
        } catch (error) {
          // The other lives are still worth reading.
          options.log(`YouTube: live ${videoId} not read (${(error as Error).message})`);
          lives.push({ videoId, supports: null });
        }
      }
      // Older lives may be unlisted: a whole list with none before the stream is complete all the same.
      if (!hasMoreLives(channelPage)) {
        // Said, since a cut list would pass for a whole one if YouTube changed how it ends.
        options.log(`YouTube: no live older than the stream on the page of the channel, ${ids.length} listed`);
        return lives;
      }
      throw new Error('YouTube: the stream is too old for the page of the channel');
    },
  };
}

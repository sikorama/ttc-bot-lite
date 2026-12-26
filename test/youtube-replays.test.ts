import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { liveTimes, liveVideoIds, readReplayPage, replayAccess, youtubeReplays } from '../src/adapters/youtubeReplays.ts';

const LIVE_START = Date.parse('2026-01-05T20:00:00Z');

/** A page of a chat replay, as get_live_chat_replay answers it. */
function page(items: Record<string, unknown>[], more: Record<string, unknown> = {}) {
  return {
    continuationContents: {
      liveChatContinuation: {
        actions: items.map((item) => ({
          replayChatItemAction: { videoOffsetTimeMsec: '600000', actions: [{ addChatItemAction: { item } }] },
        })),
        ...more,
      },
    },
  };
}

const author = {
  id: 'm1',
  timestampUsec: '1767643800000000', // 2026-01-05T20:10:00Z
  authorName: { simpleText: '@ann-1' },
  authorExternalChannelId: 'UCann',
};
const read = (item: Record<string, unknown>) => readReplayPage(page([item]), LIVE_START)!.supports;
const base = {
  id: 'm1',
  name: 'ann-1',
  channelId: 'UCann',
  receivedAt: Date.parse('2026-01-05T20:10:00Z'),
  amount: null,
  currency: null,
  quantity: null,
  months: null,
  gift: null,
};

test('the lives of the channel are listed once each, most recent first', () => {
  const html = '{"contentId":"aaaaaaaaaa1","x":{"videoId":"aaaaaaaaaa1"}},{"contentId":"bbbbbbbbb-2"},{"contentId":"aaaaaaaaaa1"}';
  assert.deepEqual(liveVideoIds(html), ['aaaaaaaaaa1', 'bbbbbbbbb-2']);
});

test('a live gives its start and its end, null while it is on air', () => {
  assert.deepEqual(
    liveTimes('"startTimestamp":"2026-01-05T20:00:00+00:00","endTimestamp":"2026-01-05T21:00:00+00:00"'),
    { start: LIVE_START, end: Date.parse('2026-01-05T21:00:00Z') },
  );
  assert.deepEqual(liveTimes('"isLiveNow":true,"startTimestamp":"2026-01-05T20:00:00+00:00"'), { start: LIVE_START, end: null });
  assert.equal(liveTimes('<html>Before you continue to YouTube</html>'), null);
});

test('a page without chat replay gives no access to it', () => {
  const html =
    '"INNERTUBE_CLIENT_VERSION":"2.2026","liveChatRenderer":{"continuations":[{"reloadContinuationData":{"continuation":"first%3D"}}]';
  assert.deepEqual(replayAccess(html), { continuation: 'first%3D', clientVersion: '2.2026' });
  assert.equal(replayAccess('"INNERTUBE_CLIENT_VERSION":"2.2026"'), null);
});

test('Super Chats and Super Stickers keep their amount and currency, without the text of the message', () => {
  const chat = (text: string) =>
    read({ liveChatPaidMessageRenderer: { ...author, purchaseAmountText: { simpleText: text }, message: { runs: [{ text: 'hi' }] } } });

  assert.deepEqual(chat('$1,250.50'), [{ ...base, type: 'superChat', amount: 1250.5, currency: '$' }]);
  assert.deepEqual(chat('¥800'), [{ ...base, type: 'superChat', amount: 800, currency: '¥' }]);
  assert.deepEqual(chat('CHF\u00a05.00'), [{ ...base, type: 'superChat', amount: 5, currency: 'CHF' }]);
  assert.deepEqual(chat('free'), [{ ...base, type: 'superChat' }]);
  assert.deepEqual(read({ liveChatPaidStickerRenderer: { ...author, purchaseAmountText: { simpleText: 'CA$2.00' } } }), [
    { ...base, type: 'superSticker', amount: 2, currency: 'CA$' },
  ]);
});

test('gifts paid in Jewels give the gift and how many, dated by their place in the live', () => {
  const gift = (content: string) =>
    read({ giftMessageViewModel: { id: 'm1', authorName: { content: '@ann-1 ' }, text: { content } } });

  assert.deepEqual(gift('sent Vice City heart'), [{ ...base, channelId: null, type: 'jewels', quantity: 1, gift: 'Vice City heart' }]);
  assert.deepEqual(gift('comboed x10 Star for 20 Jewels'), [{ ...base, channelId: null, type: 'jewels', quantity: 10, gift: 'Star' }]);
});

test('memberships are told apart: new member, upgrade, milestone, gift; a received gift is not a support', () => {
  const member = (more: Record<string, unknown>) => read({ liveChatMembershipItemRenderer: { ...author, ...more } });

  assert.deepEqual(member({ headerSubtext: { runs: [{ text: 'Welcome to ' }, { text: 'Pips' }, { text: '!' }] } }), [{ ...base, type: 'member' }]);
  assert.deepEqual(member({ headerSubtext: { runs: [{ text: 'Upgraded membership to ' }, { text: 'Pips' }, { text: '!' }] } }), [
    { ...base, type: 'upgrade' },
  ]);
  assert.deepEqual(
    member({ headerPrimaryText: { runs: [{ text: 'Member for ' }, { text: '6' }, { text: ' months' }] }, headerSubtext: { simpleText: 'Pips' } }),
    [{ ...base, type: 'milestone', months: 6 }],
  );
  assert.deepEqual(
    read({
      liveChatSponsorshipsGiftPurchaseAnnouncementRenderer: {
        id: author.id,
        timestampUsec: author.timestampUsec,
        authorExternalChannelId: author.authorExternalChannelId,
        header: {
          liveChatSponsorshipsHeaderRenderer: {
            authorName: author.authorName,
            primaryText: { runs: [{ text: 'Sent ' }, { text: '5' }, { text: ' The Channel' }, { text: ' gift memberships' }] },
          },
        },
      },
    }),
    [{ ...base, type: 'membershipGift', quantity: 5 }],
  );
  assert.deepEqual(read({ liveChatSponsorshipsGiftRedemptionAnnouncementRenderer: author }), []);
});

test('a page gives the next one, the view of all messages, and the kinds of item it does not know', () => {
  const answer = page([{ liveChatTextMessageRenderer: author }, { liveChatNovelRenderer: author }], {
    continuations: [{ playerSeekContinuationData: { continuation: 'seek' } }, { liveChatReplayContinuationData: { continuation: 'next' } }],
    header: {
      liveChatHeaderRenderer: {
        viewSelector: {
          sortFilterSubMenuRenderer: {
            subMenuItems: ['top', 'all'].map((c) => ({ continuation: { reloadContinuationData: { continuation: c } } })),
          },
        },
      },
    },
  });

  assert.deepEqual(readReplayPage(answer, LIVE_START), { supports: [], next: 'next', allMessages: 'all', unknown: ['liveChatNovelRenderer'] });
  assert.equal(readReplayPage(page([]), LIVE_START)!.next, null);
  assert.equal(readReplayPage({ responseContext: {} }, LIVE_START), null);
});

/** YouTube with these lives on the page of the channel, whose chats hold one new member each. */
function fakeYoutube(t: TestContext, lives: { id: string; start: string; end: string }[], afterLives = '', logs: string[] = []) {
  const tiles = lives.map(({ id }) => `{"richItemRenderer":{"contentId":"${id}"}}`).join(',');
  // The panels of the page always hold a continuation of their own.
  const panel = '"itemSectionRenderer":{"contents":[{"continuationItemRenderer":{}}]}';
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/streams')) return new Response(`"richGridRenderer":{"contents":[${tiles}${afterLives}]},${panel}`);
    if (url.pathname === '/watch') {
      const { start, end } = lives.find((l) => l.id === url.searchParams.get('v'))!;
      return new Response(
        `"INNERTUBE_CLIENT_VERSION":"2.2026","startTimestamp":"${start}","endTimestamp":"${end}",` +
          '"liveChatRenderer":{"continuations":[{"reloadContinuationData":{"continuation":"first"}}]',
      );
    }
    const allMessages = { continuation: { reloadContinuationData: { continuation: 'all' } } };
    const header = {
      liveChatHeaderRenderer: { viewSelector: { sortFilterSubMenuRenderer: { subMenuItems: [allMessages] } } },
    };
    return Response.json(page([{ liveChatMembershipItemRenderer: author }], { header }));
  });
  return youtubeReplays({ channelId: 'UCchannel', log: (message) => logs.push(message) });
}

const FROM = Date.parse('2026-01-05T20:00:00Z');
const TO = Date.parse('2026-01-05T22:00:00Z');
const liveDuringStream = { id: 'aaaaaaaaaa1', start: '2026-01-05T20:05:00Z', end: '2026-01-05T22:01:00Z' };

test('the lives of a stream are read when the channel lists none older, which the log says', async (t) => {
  const logs: string[] = [];
  const youtube = fakeYoutube(t, [liveDuringStream], '', logs);

  assert.deepEqual(await youtube.livesDuring(FROM, TO), [
    { videoId: 'aaaaaaaaaa1', supports: [{ ...base, type: 'member' }] },
  ]);
  assert.deepEqual(logs, ['YouTube: no live older than the stream on the page of the channel, 1 listed']);
});

test('a stream reaching past the lives given by a cut list is refused', async (t) => {
  const youtube = fakeYoutube(t, [liveDuringStream], ',{"continuationItemRenderer":{}}');

  await assert.rejects(youtube.livesDuring(FROM, TO), /too old/);
});

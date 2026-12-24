import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmiTranslations, toChatLine } from '../src/adapters/tmiTranslations.ts';

// Tags as tmi.js 1.8.5 hands them over: badges parsed into an object of
// strings, other '1' values turned into true.
const tags = {
  'user-id': '12345',
  username: 'alice',
  'display-name': 'Alice',
  badges: { moderator: '1', subscriber: '12' },
  mod: true,
  'message-type': 'chat',
};

test('a chat message becomes a chat message event with id, login, display name, badges and text', () => {
  assert.deepEqual(tmiTranslations.message('#thetangerineclub', tags, '!where', false), [
    {
      type: 'chatMessage',
      viewer: { id: '12345', login: 'alice', displayName: 'Alice' },
      badges: ['moderator', 'subscriber'],
      text: '!where',
    },
  ]);
});

test('an action (/me) is a chat message too', () => {
  const [event] = tmiTranslations.message('#c', { ...tags, 'message-type': 'action' }, 'waves', false);
  assert.equal(event?.type, 'chatMessage');
});

test("the bot's own messages and whispers are not chat messages", () => {
  assert.deepEqual(tmiTranslations.message('#c', tags, 'Hello', true), []);
  assert.deepEqual(tmiTranslations.message('#c', { ...tags, 'message-type': 'whisper' }, 'psst', false), []);
});

test('a message without badges or display name falls back to no badges and the login', () => {
  const [event] = tmiTranslations.message(
    '#c',
    { 'user-id': '7', username: 'bob', 'display-name': null, badges: null, 'message-type': 'chat' },
    'hi',
    false,
  );
  assert.deepEqual(event, {
    type: 'chatMessage',
    viewer: { id: '7', login: 'bob', displayName: 'bob' },
    badges: [],
    text: 'hi',
  });
});

test("a user id of '1', turned into true by tmi.js, is read back as '1'", () => {
  const [event] = tmiTranslations.message('#c', { ...tags, 'user-id': true }, 'hi', false);
  assert.equal(event?.type === 'chatMessage' && event.viewer.id, '1');
});

test('a message without user id is dropped', () => {
  assert.deepEqual(tmiTranslations.message('#c', { username: 'ghost', 'message-type': 'chat' }, 'hi', false), []);
});

test('a cheer, which tmi.js does not emit as a message, counts as a chat message', () => {
  const events = tmiTranslations.cheer('#c', { ...tags, bits: '100' }, 'Cheer100 great stream');
  assert.deepEqual(
    events.filter((e) => e.type === 'chatMessage'),
    [
      {
        type: 'chatMessage',
        viewer: { id: '12345', login: 'alice', displayName: 'Alice' },
        badges: ['moderator', 'subscriber'],
        text: 'Cheer100 great stream',
      },
    ],
  );
});

test('a chat line longer than an IRC line allows is cut to 500 characters', () => {
  assert.equal(toChatLine('short'), 'short');
  const line = toChatLine('a'.repeat(600));
  assert.equal(line.length, 500);
  assert.ok(line.endsWith('…'));
});

// USERNOTICE tags as tmi.js 1.8.5 hands them over (sub, resub, gifts).
const notice = {
  'user-id': '555',
  login: 'bob',
  'display-name': 'Bob',
  'msg-param-sub-plan': '1000',
};
const methods = { prime: false, plan: '1000', planName: 'Channel Subscription' };
const bob = { id: '555', login: 'bob', displayName: 'Bob' };

test('a sub becomes a sub event with the viewer from the tags and the tier', () => {
  assert.deepEqual(tmiTranslations.subscription('#c', 'Bob', methods, 'hi', { ...notice, 'msg-id': 'sub' }), [
    { type: 'sub', viewer: bob, tier: '1000' },
  ]);
});

test("a resub carries its cumulative months, '1' turned into true by tmi.js included", () => {
  const tags = { ...notice, 'msg-id': 'resub', 'msg-param-sub-plan': 'Prime', 'msg-param-cumulative-months': '14' };
  assert.deepEqual(tmiTranslations.resub('#c', 'Bob', 0, 'yay', tags, { ...methods, plan: 'Prime' }), [
    { type: 'resub', viewer: bob, tier: 'Prime', cumulativeMonths: 14 },
  ]);
  const [first] = tmiTranslations.resub('#c', 'Bob', 0, '', { ...tags, 'msg-param-cumulative-months': true }, methods);
  assert.equal(first?.type === 'resub' && first.cumulativeMonths, 1);
});

test('a single gift is one sub credited to its gifter, not part of a batch', () => {
  const tags = { ...notice, 'msg-id': 'subgift', 'msg-param-recipient-user-name': 'carol' };
  assert.deepEqual(tmiTranslations.subgift('#c', 'Bob', 0, 'Carol', methods, tags), [
    {
      type: 'gift',
      gifter: bob,
      count: 1,
      tier: '1000',
      partOfBatch: false,
      rawTags: { 'msg-id': 'subgift', login: 'bob', 'user-id': '555', 'msg-param-recipient-user-name': 'carol' },
    },
  ]);
});

test('a batch is one gift of N subs; its per-recipient gifts, sharing the community gift id, are part of it', () => {
  const batchTags = { ...notice, 'msg-id': 'submysterygift', 'msg-param-community-gift-id': '987', 'msg-param-mass-gift-count': '5' };
  const [batch] = tmiTranslations.submysterygift('#c', 'Bob', 5, methods, batchTags);
  assert.equal(batch?.type === 'gift' && batch.count, 5);
  assert.equal(batch?.type === 'gift' && batch.partOfBatch, false);
  assert.equal(batch?.type === 'gift' && batch.rawTags?.['msg-param-community-gift-id'], '987');

  const partTags = { ...notice, 'msg-id': 'subgift', 'msg-param-community-gift-id': '987' };
  const [part] = tmiTranslations.subgift('#c', 'Bob', 0, 'Carol', methods, partTags);
  assert.equal(part?.type === 'gift' && part.partOfBatch, true);
});

test('a gift from ananonymousgifter, or an anon gift event, has no gifter', () => {
  const anonTags = { 'user-id': '274598607', login: 'ananonymousgifter', 'display-name': 'AnAnonymousGifter', 'msg-param-sub-plan': '1000' };
  const [single] = tmiTranslations.subgift('#c', 'AnAnonymousGifter', 0, 'Carol', methods, { ...anonTags, 'msg-id': 'subgift' });
  const [batch] = tmiTranslations.submysterygift('#c', 'AnAnonymousGifter', 3, methods, { ...anonTags, 'msg-id': 'submysterygift' });
  const [anonSingle] = tmiTranslations.anonsubgift('#c', 0, 'Carol', methods, { 'msg-id': 'anonsubgift', 'msg-param-sub-plan': '1000' });
  const [anonBatch] = tmiTranslations.anonsubmysterygift('#c', 4, methods, { 'msg-id': 'anonsubmysterygift', 'msg-param-sub-plan': '1000' });

  for (const event of [single, batch, anonSingle, anonBatch]) {
    assert.equal(event?.type === 'gift' && event.gifter, null);
  }
  assert.deepEqual(
    [single, batch, anonSingle, anonBatch].map((e) => e?.type === 'gift' && e.count),
    [1, 3, 1, 4],
  );

  const [anonPart] = tmiTranslations.anonsubgift('#c', 0, 'Carol', methods, {
    'msg-id': 'anonsubgift',
    'msg-param-community-gift-id': '987',
  });
  assert.equal(anonPart?.type === 'gift' && anonPart.partOfBatch, true);
});

test('a cheer also becomes a bits event with its amount', () => {
  const events = tmiTranslations.cheer('#c', { ...tags, bits: '100' }, 'Cheer100 great stream');
  assert.deepEqual(
    events.filter((e) => e.type === 'bits'),
    [{ type: 'bits', viewer: { id: '12345', login: 'alice', displayName: 'Alice' }, amount: 100 }],
  );
});

test('a raid becomes a raid event with the raider from the tags and the viewer count', () => {
  // tmi.js passes the display name as username, and turns a count of '1' into true.
  const tags = {
    'user-id': '777',
    login: 'dave_streams',
    'display-name': 'Dave_Streams',
    'msg-id': 'raid',
    'msg-param-login': 'dave_streams',
    'msg-param-displayName': 'Dave_Streams',
    'msg-param-viewerCount': '42',
  };
  const dave = { id: '777', login: 'dave_streams', displayName: 'Dave_Streams' };
  assert.deepEqual(tmiTranslations.raided('#c', 'Dave_Streams', 42, tags), [
    { type: 'raid', raider: dave, viewerCount: 42 },
  ]);
  assert.deepEqual(tmiTranslations.raided('#c', 'Dave_Streams', 1, { ...tags, 'msg-param-viewerCount': true }), [
    { type: 'raid', raider: dave, viewerCount: 1 },
  ]);
});

test('a gifted or Prime sub continued by its viewer becomes a sub event', () => {
  const viewer = { id: '1001', login: 'alice', displayName: 'Alice' };
  const tags = { 'user-id': '1001', login: 'alice', 'display-name': 'Alice' };

  assert.deepEqual(tmiTranslations.giftpaidupgrade('#c', 'Alice', 'Bob', tags), [{ type: 'sub', viewer, tier: '' }]);
  assert.deepEqual(tmiTranslations.anongiftpaidupgrade('#c', 'Alice', tags), [{ type: 'sub', viewer, tier: '' }]);
  assert.deepEqual(
    tmiTranslations.primepaidupgrade('#c', 'Alice', { plan: '1000' }, { ...tags, 'msg-param-sub-plan': '1000' }),
    [{ type: 'sub', viewer, tier: '1000' }],
  );
});

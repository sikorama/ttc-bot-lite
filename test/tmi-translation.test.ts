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

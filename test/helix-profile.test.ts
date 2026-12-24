import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileFromHelix } from '../src/adapters/helixProfiles.ts';

const user = { id: '777', login: 'dave_streams', display_name: 'Dave_Streams', description: 'Banjo from Lima' };
const channel = { broadcaster_id: '777', broadcaster_language: 'en', game_id: '26936', game_name: 'Music', title: 'Late banjo', tags: ['banjo', 'chill'] };
const ok = (...data: object[]) => ({ status: 200, body: { data } });

test('a profile takes the bio from Get Users, the category, title and tags from Get Channel Information', () => {
  assert.deepEqual(profileFromHelix(ok(user), ok(channel)), {
    bio: 'Banjo from Lima',
    category: 'Music',
    title: 'Late banjo',
    tags: ['banjo', 'chill'],
  });
});

test('a channel that never streamed, without a bio, has an empty profile', () => {
  const bare = { ...channel, game_id: '', game_name: '', title: '', tags: [] };
  assert.deepEqual(profileFromHelix(ok({ ...user, description: '' }), ok(bare)), { bio: '', category: '', title: '', tags: [] });
});

test('no user in the data means that the channel no longer exists, whatever the other answer', () => {
  assert.equal(profileFromHelix(ok(), ok()), null);
  assert.equal(profileFromHelix(ok(), { status: 404, body: { message: 'not found' } }), null);
});

test('an error or an unexpected body is a failure, never a channel that no longer exists', () => {
  const failures = [{ status: 500, body: {} }, { status: 429, body: { message: 'Too Many Requests' } }, { status: 200, body: null }, { status: 200, body: { data: 'x' } }];
  for (const failure of failures) {
    assert.throws(() => profileFromHelix(failure, ok(channel)), /Helix/);
    assert.throws(() => profileFromHelix(ok(user), failure), /Helix/);
  }
});

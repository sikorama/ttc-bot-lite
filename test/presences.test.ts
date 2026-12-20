import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore } from './support/harness.ts';

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

test("a viewer's messages during a stream make one presence: first message time and message count", async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.observe(true);
  await bot.clock.advanceMinutes(3);

  await bot.message(alice, 'hello there');
  await bot.clock.advanceMinutes(10);
  await bot.message(alice, 'still here');

  assert.deepEqual(
    await bot.sql(
      `SELECT p.viewer_id, p.first_message_at, p.message_count
       FROM presences p JOIN streams s ON s.id = p.stream_id`,
    ),
    [{ viewer_id: '1001', first_message_at: '2026-01-05T20:03:00.000Z', message_count: 2 }],
  );
});

test('a message outside a stream makes no presence', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.message(alice, 'anyone?');
  await bot.observe(true);
  await bot.clock.advanceMinutes(1);
  await bot.observe(true);
  for (let i = 0; i < 15; i++) {
    await bot.clock.advanceMinutes(1);
    await bot.observe(false);
  }

  await bot.message(alice, 'missed it');

  assert.deepEqual(await bot.sql('SELECT * FROM presences'), []);
});

test('a viewer is known by Twitch id; login and display name follow their latest message', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.message({ id: '1001', login: 'alice', displayName: 'Alice' }, 'hi');
  await bot.message({ id: '1001', login: 'alice_renamed', displayName: 'AliceR' }, 'hi again');

  assert.deepEqual(await bot.sql('SELECT id, login, display_name FROM viewers'), [
    { id: '1001', login: 'alice_renamed', display_name: 'AliceR' },
  ]);
});

test('mod status is kept from the moderator or broadcaster badge of the latest message', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.message({ id: '1', login: 'modo', badges: ['moderator', 'subscriber'] }, 'hi');
  await bot.message({ id: '2', login: 'owner', badges: ['broadcaster'] }, 'hi');
  await bot.message({ id: '3', login: 'regular', badges: ['subscriber'] }, 'hi');
  await bot.message({ id: '4', login: 'demoted', badges: ['moderator'] }, 'hi');
  await bot.message({ id: '4', login: 'demoted', badges: [] }, 'hi');

  assert.deepEqual(await bot.sql('SELECT login, is_mod FROM viewers ORDER BY id'), [
    { login: 'modo', is_mod: 1 },
    { login: 'owner', is_mod: 1 },
    { login: 'regular', is_mod: 0 },
    { login: 'demoted', is_mod: 0 },
  ]);
});

test('messages from bots on the default ignored list make no presence', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.observe(true);

  await bot.message({ id: '9001', login: 'streamelements' }, 'Thanks for the tip!');
  await bot.message({ id: '9002', login: 'Nightbot' }, 'Follow the socials');
  await bot.message({ id: '9003', login: 'streamlabs' }, 'beep');
  await bot.message(alice, 'hi');

  assert.deepEqual(await bot.sql('SELECT viewer_id FROM presences'), [{ viewer_id: '1001' }]);
});

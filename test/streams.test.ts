import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore } from './support/harness.ts';

test('an online observation outside a stream opens a stream', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.observe(true);

  assert.deepEqual(await bot.sql('SELECT started_at, ended_at FROM streams'), [
    { started_at: '2026-01-05T20:00:00.000Z', ended_at: null },
  ]);
});

test('an interruption shorter than 15 minutes keeps the same stream open', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.observe(true);
  await bot.stayOnline(30);
  for (let i = 0; i < 13; i++) {
    await bot.clock.advanceMinutes(1);
    await bot.observe(false);
  }
  await bot.clock.advanceMinutes(1);
  await bot.observe(true); // 14 minutes after the last online observation

  assert.deepEqual(await bot.sql('SELECT started_at, ended_at FROM streams'), [
    { started_at: '2026-01-05T20:00:00.000Z', ended_at: null },
  ]);
});

test('after 15 minutes offline the stream closes, ending at its last online observation', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');

  await bot.observe(true);
  await bot.stayOnline(90); // 21:30, last seen online
  for (let i = 0; i < 15; i++) {
    await bot.clock.advanceMinutes(1);
    await bot.observe(false);
  }
  await bot.clock.advanceMinutes(60);
  await bot.observe(true); // 22:45, a new stream

  assert.deepEqual(await bot.sql('SELECT started_at, ended_at FROM streams ORDER BY id'), [
    { started_at: '2026-01-05T20:00:00.000Z', ended_at: '2026-01-05T21:30:00.000Z' },
    { started_at: '2026-01-05T22:45:00.000Z', ended_at: null },
  ]);
});

test('a restart less than 15 minutes after the last online observation resumes the stream', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.observe(true);
  await bot.clock.advanceMinutes(10);

  await bot.restart();
  await bot.observe(true);

  assert.deepEqual(await bot.sql('SELECT started_at, ended_at FROM streams'), [
    { started_at: '2026-01-05T20:00:00.000Z', ended_at: null },
  ]);
});

test('a restart 15 minutes or more after the last online observation closes the stream', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.observe(true);
  await bot.clock.advanceMinutes(5);
  await bot.observe(true); // 20:05
  await bot.clock.advanceMinutes(20);

  await bot.restart();

  assert.deepEqual(await bot.sql('SELECT started_at, ended_at FROM streams'), [
    { started_at: '2026-01-05T20:00:00.000Z', ended_at: '2026-01-05T20:05:00.000Z' },
  ]);
});

test('an online observation 15 minutes or more after the last one closes the stream and opens a new one', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });

  await bot.observe(true);
  await bot.stayOnline(30); // 20:30
  await bot.clock.advanceMinutes(14);
  await bot.observe(true); // 20:44, same stream
  await bot.clock.advanceMinutes(15);
  await bot.observe(true); // 20:59, no observation in between: a new stream

  assert.deepEqual(await bot.sql('SELECT started_at, ended_at FROM streams ORDER BY id'), [
    { started_at: '2026-01-05T20:00:00.000Z', ended_at: '2026-01-05T20:44:00.000Z' },
    { started_at: '2026-01-05T20:59:00.000Z', ended_at: null },
  ]);
  assert.equal(bot.discord.sent.length, 1, 'the closed stream gets its summary');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestCore } from './support/harness.ts';

test('every table has a date column (named *_at, ISO 8601 UTC) so any data filters by period', async () => {
  const bot = await startTestCore();

  const undated = await bot.sql(
    `SELECT m.name FROM sqlite_master m
     WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
       AND NOT EXISTS (
         SELECT 1 FROM pragma_table_info(m.name) c WHERE c.name LIKE '%\\_at' ESCAPE '\\'
       )`,
  );

  assert.deepEqual(undated, []);
});

test('the schema is created at startup and a restart on the same database keeps the data', async () => {
  const bot = await startTestCore('2026-01-05T20:00:00Z');
  await bot.message({ id: '1001', login: 'alice' }, 'hi');

  await bot.restart();

  assert.deepEqual(await bot.sql('SELECT login FROM viewers'), [{ login: 'alice' }]);
});

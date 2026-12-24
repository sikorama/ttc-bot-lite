import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { startCore } from '../../src/core/core.ts';
import { FakeChat, FakeClock, FakeDiscord, FakeTwitch, FakeYoutube, startTestCore } from '../support/harness.ts';

const COUNT_TO_5000 = `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
  SELECT i FROM n`;

test('query_sql returns the rows of a query and their columns', async () => {
  const bot = await startTestCore();

  const result = await bot.core.callTool('query_sql', { sql: "SELECT 1 AS one, 'a' AS letter" });

  assert.deepEqual(result, { columns: ['one', 'letter'], rows: [{ one: 1, letter: 'a' }], truncated: false });
});

test('query_sql returns at most 200 rows by default, and says it truncated', async () => {
  const bot = await startTestCore();

  const result = (await bot.core.callTool('query_sql', { sql: COUNT_TO_5000 })) as {
    rows: { i: number }[];
    truncated: boolean;
  };

  assert.equal(result.rows.length, 200);
  assert.deepEqual(result.rows.at(-1), { i: 200 });
  assert.equal(result.truncated, true);
});

test('query_sql takes a row limit, capped at 1000', async () => {
  const bot = await startTestCore();

  const ten = (await bot.core.callTool('query_sql', { sql: COUNT_TO_5000, limit: 10 })) as { rows: unknown[] };
  const capped = (await bot.core.callTool('query_sql', { sql: COUNT_TO_5000, limit: 100000 })) as {
    rows: unknown[];
  };

  assert.equal(ten.rows.length, 10);
  assert.equal(capped.rows.length, 1000);
});

for (const sql of [
  "INSERT INTO ignored_bots (login, added_at) VALUES ('x', 'y')",
  "UPDATE viewers SET login = 'x'",
  'DELETE FROM streams',
  'DROP TABLE presences',
  'CREATE TABLE t (a)',
  'PRAGMA user_version = 3',
  "ATTACH DATABASE ':memory:' AS other",
  "WITH x AS (SELECT 1) DELETE FROM streams",
]) {
  test(`query_sql refuses to write: ${sql}`, async () => {
    const bot = await startTestCore();
    await bot.observe(true);

    await assert.rejects(bot.core.callTool('query_sql', { sql }), /read-only/i);

    assert.equal((await bot.sql('SELECT count(*) AS n FROM streams'))[0]!.n, 1);
    assert.equal((await bot.sql('SELECT count(*) AS n FROM ignored_bots'))[0]!.n, 4);
  });
}

test('query_sql refuses several statements', async () => {
  const bot = await startTestCore();
  await bot.observe(true);

  await assert.rejects(
    bot.core.callTool('query_sql', { sql: 'SELECT 1; DELETE FROM streams' }),
    /one statement/i,
  );
  await assert.rejects(bot.core.callTool('query_sql', { sql: 'SELECT 1; SELECT 2' }), /one statement/i);

  assert.equal((await bot.sql('SELECT count(*) AS n FROM streams'))[0]!.n, 1);
});

test('query_sql works over a read-only connection to the database file', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ttc-bot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'bot.db');
  const db = new Database(file);
  const readOnlyDb = new Database(file, { readonly: true });
  t.after(() => {
    readOnlyDb.close();
    db.close();
  });
  const clock = new FakeClock(Date.parse('2026-01-05T20:00:00Z'));
  const core = await startCore({ clock, chat: new FakeChat(clock), discord: new FakeDiscord(clock), youtube: new FakeYoutube(), twitch: new FakeTwitch(), log() {}, db, readOnlyDb, botLogin: 'thetangerinebot' });

  const result = (await core.callTool('query_sql', { sql: "SELECT login FROM ignored_bots WHERE login = 'nightbot'" })) as {
    rows: unknown[];
  };

  assert.deepEqual(result.rows, [{ login: 'nightbot' }]);
  await assert.rejects(core.callTool('query_sql', { sql: 'DELETE FROM ignored_bots' }), /read-only/i);
});

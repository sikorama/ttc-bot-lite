import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { importCities } from '../../src/features/geocoding.ts';
import { startTestCore } from '../support/harness.ts';

const SAMPLE = fileURLToPath(new URL('../fixtures/worldcities-sample.csv', import.meta.url));
const COMMAND = fileURLToPath(new URL('../../src/renderImages.ts', import.meta.url));
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ALL_VIEWS = ['world', 'europe', 'north_america', 'south_america', 'countries'];

/** A database file in a temporary directory, with two viewers placed with !from, during a stream when online. */
async function databaseFile(t: TestContext, { online = false } = {}): Promise<{ dir: string; databasePath: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'ttc-bot-images-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bot = await startTestCore();
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  if (online) await bot.observe(true);
  await bot.message({ id: '1001', login: 'alice' }, '!from Paris, France');
  await bot.message({ id: '1002', login: 'bob' }, '!from Dijon, France');
  const databasePath = join(dir, 'ttc-bot.sqlite');
  await bot.db.backup(databasePath);
  return { dir, databasePath };
}

function run(args: string[], databasePath: string) {
  const env = { ...process.env, DATABASE_PATH: databasePath };
  return spawnSync(process.execPath, [COMMAND, ...args], { env, encoding: 'utf8' });
}

test('without arguments, every view is written as a PNG in images/ next to the database', async (t) => {
  const { dir, databasePath } = await databaseFile(t);

  const result = run([], databasePath);

  assert.equal(result.status, 0, result.stderr);
  const imagesDir = join(dir, 'images');
  assert.deepEqual(readdirSync(imagesDir).sort(), ALL_VIEWS.map((v) => `${v}.png`).sort());
  for (const view of ALL_VIEWS) {
    const png = readFileSync(join(imagesDir, `${view}.png`));
    assert.deepEqual(png.subarray(0, 8), PNG_SIGNATURE, view);
    assert.match(result.stdout, new RegExp(`${view}\\.png`));
  }
});

test('--out, --svg and named views write only those views, PNG and SVG, in the given folder', async (t) => {
  const { dir, databasePath } = await databaseFile(t);
  const out = join(dir, 'elsewhere');

  const result = run(['--out', out, '--svg', 'countries', 'europe'], databasePath);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(out).sort(), ['countries.png', 'countries.svg', 'europe.png', 'europe.svg']);
  assert.match(readFileSync(join(out, 'europe.svg'), 'utf8'), /^<svg /);
});

test('--from and --to limit the images to a period, shortened to the first recorded stream', async (t) => {
  const { dir, databasePath } = await databaseFile(t, { online: true });

  const result = run(['--svg', '--from', '2025-12-01', '--to', '2026-01-31', 'countries'], databasePath);

  assert.equal(result.status, 0, result.stderr);
  const svg = readFileSync(join(dir, 'images', 'countries.svg'), 'utf8');
  assert.match(svg, /Seen in chat Jan 5 – Jan 31, 2026 · 2 viewers in 1 country/);
  assert.match(result.stdout, /shortened.*2026-01-05/);
});

test('a refused period fails with its reason, and nothing is written', async (t) => {
  const { dir, databasePath } = await databaseFile(t, { online: true });

  const result = run(['--to', '2026-01-31', 'countries'], databasePath);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /^to needs from[^\n]*\n$/);
  assert.deepEqual(readdirSync(dir), ['ttc-bot.sqlite']);
});

test('an unknown view fails with the known views, and nothing is written', async (t) => {
  const { dir, databasePath } = await databaseFile(t);

  const result = run(['world', 'asia'], databasePath);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Unknown view: asia\. Known views: world, europe, north_america, south_america, countries/);
  assert.deepEqual(readdirSync(dir), ['ttc-bot.sqlite']);
});

test('a database in WAL mode is read, and a second run replaces the previous files', async (t) => {
  const { dir, databasePath } = await databaseFile(t);
  const db = new Database(databasePath);
  db.pragma('journal_mode = WAL');
  db.close();
  const out = join(dir, 'images');
  mkdirSync(out);
  writeFileSync(join(out, 'world.png'), 'old');

  const result = run(['world'], databasePath);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(join(out, 'world.png')).subarray(0, 8), PNG_SIGNATURE);
});

test('a missing database fails with a clear message', async (t) => {
  const { dir } = await databaseFile(t);
  const missing = join(dir, 'none.sqlite');

  const result = run([], missing);

  assert.notEqual(result.status, 0);
  assert.equal(result.stderr.trim(), `No database at ${missing}.`);
});

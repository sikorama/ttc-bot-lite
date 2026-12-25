import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { startMcpServer } from '../../src/adapters/mcpServer.ts';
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
    assert.equal(png.readUInt32BE(16), 3200, `${view}: width`);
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

/** The bot's MCP server on a free port, on two viewers placed during a stream, and the calls it got. */
async function botServer(t: TestContext) {
  const bot = await startTestCore();
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  await bot.observe(true);
  await bot.message({ id: '1001', login: 'alice' }, '!from Paris, France');
  await bot.message({ id: '1002', login: 'bob' }, '!from Dijon, France');
  const calls: string[] = [];
  const core = {
    listTools: () => bot.core.listTools(),
    callTool(name: string, args: Record<string, unknown>) {
      calls.push(name);
      return bot.core.callTool(name, args);
    },
  };
  const server = await startMcpServer({ core, token: 'secret', port: 0, log() {} });
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const dir = mkdtempSync(join(tmpdir(), 'ttc-bot-images-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, calls, port: String((server.address() as { port: number }).port) };
}

/** The command, without blocking this process, which plays the bot. */
async function runWithBot(args: string[], env: Record<string, string>) {
  const child = spawn(process.execPath, [COMMAND, '--bot', ...args], {
    env: { ...process.env, DATABASE_PATH: '/nonexistent/ttc-bot.sqlite', ...env },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data: Buffer) => (stdout += data.toString()));
  child.stderr.on('data', (data: Buffer) => (stderr += data.toString()));
  const [status] = (await once(child, 'close')) as [number];
  return { status, stdout, stderr };
}

test('--bot asks the bot for the drawings in a single call, and makes the PNG here', async (t) => {
  const { dir, calls, port } = await botServer(t);

  const result = await runWithBot(['--out', dir, '--svg', '--from', '2025-12-01', 'europe', 'countries'], {
    MCP_PORT: port,
    MCP_TOKEN: 'secret',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls, ['get_localisation_views']);
  assert.deepEqual(readdirSync(dir).sort(), ['countries.png', 'countries.svg', 'europe.png', 'europe.svg']);
  assert.deepEqual(readFileSync(join(dir, 'europe.png')).subarray(0, 8), PNG_SIGNATURE);
  assert.match(
    readFileSync(join(dir, 'countries.svg'), 'utf8'),
    /Seen in chat since Jan 5, 2026 · 2 viewers in 1 country/,
  );
  assert.match(result.stdout, /shortened.*2026-01-05/);
});

test('--bot fails with the reason of the bot, or a missing or refused token, and writes nothing', async (t) => {
  const { dir, port } = await botServer(t);
  const failure = async (args: string[], token: string) => {
    const result = await runWithBot(['--out', dir, ...args], { MCP_PORT: port, MCP_TOKEN: token });
    assert.notEqual(result.status, 0);
    return result.stderr.trim();
  };

  assert.match(await failure(['--to', '2026-01-31'], 'secret'), /^to needs from[^\n]*$/);
  assert.match(await failure([], ''), /^[^\n]*MCP_TOKEN[^\n]*$/);
  assert.match(await failure([], 'wrong'), /^[^\n]*token[^\n]*$/i);
  const unused = createServer().listen(0, '127.0.0.1');
  await once(unused, 'listening');
  const { port: closedPort } = unused.address() as { port: number };
  unused.close();
  await once(unused, 'close');
  const closed = await runWithBot(['--out', dir], { MCP_PORT: String(closedPort), MCP_TOKEN: 'secret' });
  assert.notEqual(closed.status, 0);
  assert.match(closed.stderr, /^[^\n]*tunnel[^\n]*\n$/);
  assert.deepEqual(readdirSync(dir), []);
});

test('--bot does not bother the bot when the images cannot be written', async (t) => {
  const { dir, calls, port } = await botServer(t);
  writeFileSync(join(dir, 'file'), '');

  const result = await runWithBot(['--out', join(dir, 'file', 'images')], { MCP_PORT: port, MCP_TOKEN: 'secret' });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /^[^\n]*file[^\n]*\n$/);
  assert.deepEqual(calls, []);
});

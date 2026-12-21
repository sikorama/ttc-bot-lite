import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import Database from 'better-sqlite3';
import { fileURLToPath } from 'node:url';
import { importCities } from '../src/features/geocoding.ts';
import { importMongo } from '../src/features/mongoImport.ts';
import { startTestCore, type TestBot } from './support/harness.ts';
import { Int32, ObjectId, tempDir, writeArchive, type Doc } from './support/mongoArchive.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/worldcities-sample.csv', import.meta.url));

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

/** Writes `collections` as an archive in a temporary directory removed after the test. */
function archive(t: TestContext, collections: Record<string, Doc[]>): string {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return writeArchive(dir, collections);
}

/** A greetmessages document of the old bot, with the other fields and BSON types it may carry. */
function greeting(username: string, texts: Doc[], lang = false): Doc {
  return {
    _id: new ObjectId(),
    username,
    lang,
    texts,
    updated: new Date('2020-05-01T10:00:00Z'),
    hits: new Int32(3),
    total: 12345678901n,
    ratio: 0.5,
    owner: null,
    tags: ['a', new Int32(1)],
  };
}

function texts(bot: TestBot): string[] {
  return bot.chat.sent.map((s) => s.text);
}

test('a viewer with an imported personal line is greeted with it', async (t) => {
  const bot = await startTestCore();
  const path = archive(t, { greetmessages: [greeting('Alice', [{ txt: 'Hi #nickname, aka #atname', enabled: true }])] });

  importMongo(bot.db, path, { channel: 'thetangerineclub', now: bot.clock.now() });
  await bot.observe(true);
  await bot.message(alice, 'hi');

  assert.deepEqual(texts(bot), ['Hi Alice, aka @Alice']);
});

test('only enabled lines for no channel or the served channel are imported, trimmed, #nickname converted', async (t) => {
  const bot = await startTestCore();
  const path = archive(t, {
    greetmessages: [
      greeting('Bob', [
        { txt: '  Welcome back #nickname, episode #34  ', enabled: true },
        { txt: 'For us', enabled: true, channel: 'thetangerineclub' },
        { txt: 'For us too', enabled: true, channel: '' },
        { txt: 'Disabled', enabled: false },
        { txt: 'Elsewhere', enabled: true, channel: 'otherchannel' },
        { txt: 'Not here', enabled: true, channel: '-thetangerineclub' },
        { txt: '   ', enabled: true },
      ]),
      greeting('Carol', [{ txt: 'Only disabled', enabled: false }]),
    ],
  });

  const report = importMongo(bot.db, path, { channel: 'thetangerineclub', now: bot.clock.now() });

  const lines = (await bot.core.callTool('list_salutation_lines', { login: 'BOB' })) as { text: string }[];
  assert.deepEqual(
    lines.map((l) => l.text),
    ['Welcome back #name, episode #34', 'For us', 'For us too'],
  );
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { login: 'carol' }), []);
  assert.deepEqual(report, {
    personalLinesImported: 3,
    personalLinesDisabled: 2,
    personalLinesOtherChannel: 2,
    personalLinesEmpty: 1,
    loginsWithPersonalLines: 1,
    languageLinesAdded: 0,
    languageLinesAlreadyPresent: 0,
  });
});

test('a viewer of a country whose language lacked lines is greeted with the imported language lines', async (t) => {
  const bot = await startTestCore();
  importCities(bot.db, SAMPLE, bot.clock.now());
  const path = archive(t, {
    greetmessages: [greeting('ja', [{ txt: ' こんにちは #nickname ', enabled: true }, { txt: 'off', enabled: false }], true)],
  });

  importMongo(bot.db, path, { channel: 'thetangerineclub', now: bot.clock.now() });
  await bot.message({ id: '1004', login: 'jan', displayName: 'Jan' }, '!from Japan');
  await bot.observe(true);
  await bot.clock.advance(8 * 60 * 60_000);
  await bot.message({ id: '1004', login: 'jan', displayName: 'Jan' }, 'hi');

  assert.deepEqual(texts(bot).at(-1), 'こんにちは Jan');
  const ja = (await bot.core.callTool('list_salutation_lines', { language: 'ja' })) as { text: string }[];
  assert.deepEqual(ja.map((l) => l.text), ['こんにちは #name']);
});

test('a language line is added only when the same text is not already there for that language', async (t) => {
  const bot = await startTestCore();
  const before = (await bot.core.callTool('list_salutation_lines', { language: 'fr' })) as { text: string }[];
  const path = archive(t, {
    greetmessages: [
      greeting('FR', [
        { txt: 'Salut #nickname #icon', enabled: true },
        { txt: 'Coucou #nickname', enabled: true },
        { txt: 'Coucou #name', enabled: true },
      ], true),
    ],
  });

  const report = importMongo(bot.db, path, { channel: 'thetangerineclub', now: bot.clock.now() });

  const after = (await bot.core.callTool('list_salutation_lines', { language: 'fr' })) as { text: string }[];
  assert.deepEqual(after.map((l) => l.text), [...before.map((l) => l.text), 'Coucou #name']);
  assert.equal(report.languageLinesAdded, 1);
  assert.equal(report.languageLinesAlreadyPresent, 2);
  assert.equal(report.personalLinesImported, 0);
});

const SAMPLE_GREETINGS = {
  greetmessages: [
    greeting('alice', [{ txt: 'Hi #name', enabled: true }]),
    greeting('it', [{ txt: 'Ciao #nickname', enabled: true }], true),
  ],
};

async function allLines(bot: TestBot): Promise<unknown> {
  return bot.core.callTool('list_salutation_lines', {});
}

test('the import is refused, writing nothing, when the database already has a personal line', async (t) => {
  const bot = await startTestCore();
  await bot.core.callTool('add_salutation_line', { login: 'dave', text: 'Hey #name' });
  const before = await allLines(bot);
  const path = archive(t, SAMPLE_GREETINGS);

  assert.throws(() => importMongo(bot.db, path, { channel: 'thetangerineclub', now: bot.clock.now() }), /personal/);

  assert.deepEqual(await allLines(bot), before);
});

test('an invalid or compressed archive is refused with a clear message, writing nothing', async (t) => {
  const bot = await startTestCore();
  const before = await allLines(bot);
  const path = archive(t, SAMPLE_GREETINGS);
  const bytes = readFileSync(path);
  const run = () => importMongo(bot.db, path, { channel: 'thetangerineclub', now: bot.clock.now() });

  writeFileSync(path, bytes.subarray(0, bytes.length - 30));
  assert.throws(run, /invalid mongodump archive/);
  writeFileSync(path, gzipSync(bytes));
  assert.throws(run, /compressed/);
  writeFileSync(path, 'login,user_id\nalice,1001\n');
  assert.throws(run, /not a mongodump archive/);

  assert.deepEqual(await allLines(bot), before);
});

const COMMAND = fileURLToPath(new URL('../src/importMongo.ts', import.meta.url));

function runCommand(args: string[], databasePath: string) {
  const env = { ...process.env, DATABASE_PATH: databasePath, TWITCH_CHANNEL: 'TheTangerineClub' };
  return spawnSync(process.execPath, [COMMAND, ...args], { env, encoding: 'utf8' });
}

test('the command imports into DATABASE_PATH, creating the schema, and prints the report', async (t) => {
  const path = archive(t, SAMPLE_GREETINGS);
  const mapping = join(dirname(path), 'logins.csv');
  writeFileSync(mapping, 'login,user_id,display_name,status\n');
  const databasePath = join(dirname(path), 'new', 'bot.sqlite');

  const run = runCommand([path, mapping], databasePath);

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /1 personal salutation lines imported for 1 logins/);
  assert.match(run.stdout, /1 language lines added/);
  const db = new Database(databasePath, { readonly: true });
  t.after(() => db.close());
  assert.deepEqual(db.prepare("SELECT text FROM salutation_lines WHERE login = 'alice'").pluck().all(), ['Hi #name']);
});

test('the command prints its usage when an argument is missing or a file is not found', async (t) => {
  const path = archive(t, SAMPLE_GREETINGS);
  const databasePath = join(dirname(path), 'bot.sqlite');

  for (const args of [[], [path], [path, join(dirname(path), 'absent.csv')], [join(dirname(path), 'absent.bin'), path]]) {
    const run = runCommand(args, databasePath);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Usage: npm run import-mongo -- <archive> <logins\.csv>/);
  }
  assert.equal(existsSync(databasePath), false);
});

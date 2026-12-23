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
import { bson, Int32, ObjectId, tempDir, writeArchive, type Doc } from './support/mongoArchive.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/worldcities-sample.csv', import.meta.url));

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

/** Writes `collections` as an archive in a temporary directory removed after the test. */
function archive(t: TestContext, collections: Record<string, Doc[]>): string {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return writeArchive(dir, collections);
}

/** A greetmessages document of the old bot, with the other fields and BSON types it may carry. */
function salutationDoc(username: string, texts: Doc[], lang = false): Doc {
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

/** Writes a mapping file (login,user_id,display_name,status) next to the archive at `archivePath`. */
function mapping(archivePath: string, rows: string[][] = []): string {
  const path = join(dirname(archivePath), 'correspondance.csv');
  writeFileSync(path, ['login,user_id,display_name,status', ...rows.map((r) => r.join(','))].join('\n') + '\n');
  return path;
}

/** A test bot whose cities table holds the sample. */
async function botWithCities(): Promise<TestBot> {
  const bot = await startTestCore();
  importCities(bot.db, SAMPLE, bot.clock.now());
  return bot;
}

/** Imports the archive at `path` with the mapping file `rows`, for the served channel. */
function runImport(bot: TestBot, path: string, rows: string[][] = []) {
  return importMongo(bot.db, path, mapping(path, rows), { channel: 'thetangerineclub', now: bot.clock.now() });
}

function texts(bot: TestBot): string[] {
  return bot.chat.sent.map((s) => s.text);
}

/** Leaves a language without lines, as if the bot had none for it. */
async function removeLines(bot: TestBot, language: string) {
  const lines = (await bot.core.callTool('list_salutation_lines', { language })) as { id: number }[];
  for (const { id } of lines) await bot.core.callTool('delete_salutation_line', { id });
}

test('a viewer with an imported personal line is greeted with it', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, { greetmessages: [salutationDoc('Alice', [{ txt: 'Hi #nickname, aka #atname', enabled: true }])] });

  runImport(bot, path);
  await bot.observe(true);
  await bot.message(alice, 'hi');

  assert.deepEqual(texts(bot), ['Hi Alice, aka @Alice']);
});

test('only enabled lines for no channel or the served channel are imported, trimmed, #nickname converted', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, {
    greetmessages: [
      salutationDoc('Bob', [
        { txt: '  Welcome back #nickname, episode #34  ', enabled: true },
        { txt: 'For us', enabled: true, channel: 'thetangerineclub' },
        { txt: 'For us too', enabled: true, channel: '' },
        { txt: 'Disabled', enabled: false },
        { txt: 'Elsewhere', enabled: true, channel: 'otherchannel' },
        { txt: 'Not here', enabled: true, channel: '-thetangerineclub' },
        { txt: '   ', enabled: true },
      ]),
      salutationDoc('Carol', [{ txt: 'Only disabled', enabled: false }]),
    ],
  });

  const report = runImport(bot, path);

  const lines = (await bot.core.callTool('list_salutation_lines', { login: 'BOB' })) as { text: string }[];
  assert.deepEqual(
    lines.map((l) => l.text),
    ['Welcome back #name, episode #34', 'For us', 'For us too'],
  );
  assert.deepEqual(await bot.core.callTool('list_salutation_lines', { login: 'carol' }), []);
  assert.deepEqual(report, {
    localisationLogins: 0,
    localisationsImported: 0,
    localisationsWithoutId: 0,
    localisationsTooShort: 0,
    localisationDuplicates: 0,
    viewersCreated: 0,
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
  const bot = await botWithCities();
  const path = archive(t, {
    greetmessages: [salutationDoc('ja', [{ txt: ' こんにちは #nickname ', enabled: true }, { txt: 'off', enabled: false }], true)],
  });

  await removeLines(bot, 'ja');
  runImport(bot, path);
  await bot.message({ id: '1004', login: 'jan', displayName: 'Jan' }, '!from Japan');
  await bot.observe(true);
  await bot.clock.advance(8 * 60 * 60_000);
  await bot.message({ id: '1004', login: 'jan', displayName: 'Jan' }, 'hi');

  assert.deepEqual(texts(bot).at(-1), 'こんにちは Jan');
  const ja = (await bot.core.callTool('list_salutation_lines', { language: 'ja' })) as { text: string }[];
  assert.deepEqual(ja.map((l) => l.text), ['こんにちは #name']);
});

test('a language line is added only when the same text is not already there for that language', async (t) => {
  const bot = await botWithCities();
  const before = (await bot.core.callTool('list_salutation_lines', { language: 'fr' })) as { text: string }[];
  const path = archive(t, {
    greetmessages: [
      salutationDoc('FR', [
        { txt: 'Salut #nickname #icon', enabled: true },
        { txt: 'Coucou #nickname', enabled: true },
        { txt: 'Coucou #name', enabled: true },
      ], true),
    ],
  });

  const report = runImport(bot, path);

  const after = (await bot.core.callTool('list_salutation_lines', { language: 'fr' })) as { text: string }[];
  assert.deepEqual(after.map((l) => l.text), [...before.map((l) => l.text), 'Coucou #name']);
  assert.equal(report.languageLinesAdded, 1);
  assert.equal(report.languageLinesAlreadyPresent, 2);
  assert.equal(report.personalLinesImported, 0);
});

test('a line of the archive that the bot has with hours is not added again without them', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, {
    greetmessages: [
      salutationDoc('en', [{ txt: 'Good Evening!  #atname #icon', enabled: true, hmin: 17, hmax: 23 }], true),
      salutationDoc('ja', [{ txt: 'こんばんは #atname #icon', enabled: true }], true),
    ],
  });

  const report = runImport(bot, path);

  assert.equal(report.languageLinesAdded, 0);
  assert.equal(report.languageLinesAlreadyPresent, 2);
});

const SAMPLE_SALUTATIONS = {
  greetmessages: [
    salutationDoc('alice', [{ txt: 'Hi #name', enabled: true }]),
    salutationDoc('it', [{ txt: 'Ciao #nickname', enabled: true }], true),
  ],
};

async function allLines(bot: TestBot): Promise<unknown> {
  return bot.core.callTool('list_salutation_lines', {});
}

test('the import is refused, writing nothing, when the database already has a personal line', async (t) => {
  const bot = await botWithCities();
  await bot.core.callTool('add_salutation_line', { login: 'dave', text: 'Hey #name' });
  const before = await allLines(bot);
  const path = archive(t, SAMPLE_SALUTATIONS);

  assert.throws(() => runImport(bot, path), /personal/);

  assert.deepEqual(await allLines(bot), before);
});

const SAMPLE_ARCHIVE = { ...SAMPLE_SALUTATIONS, userloc: [userloc('bob', 'Paris', 1_600_000_000_000)] };
const SAMPLE_LOGINS = [['bob', '1002', 'Bob', 'trouvé']];

async function everything(bot: TestBot): Promise<unknown> {
  return {
    lines: await allLines(bot),
    viewers: await bot.sql('SELECT * FROM viewers ORDER BY id'),
    localisations: await bot.sql('SELECT * FROM localisations ORDER BY viewer_id'),
  };
}

test('the import is refused, writing nothing, when the database already has a localisation', async (t) => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Paris');
  const before = await everything(bot);
  const path = archive(t, SAMPLE_ARCHIVE);

  assert.throws(() => runImport(bot, path, SAMPLE_LOGINS), /localisations/);

  assert.deepEqual(await everything(bot), before);
});

test('the import is refused, writing nothing, when the cities table is empty', async (t) => {
  const bot = await startTestCore();
  const before = await everything(bot);
  const path = archive(t, SAMPLE_ARCHIVE);

  assert.throws(() => runImport(bot, path, SAMPLE_LOGINS), /cities/);

  assert.deepEqual(await everything(bot), before);
});

test('a mapping file without its columns is refused, writing nothing', async (t) => {
  const bot = await botWithCities();
  const before = await everything(bot);
  const path = archive(t, SAMPLE_ARCHIVE);
  const other = join(dirname(path), 'other.csv');
  writeFileSync(other, 'name,id\nbob,1002\n');

  assert.throws(
    () => importMongo(bot.db, path, other, { channel: 'thetangerineclub', now: bot.clock.now() }),
    /lacks the columns login, user_id and display_name/,
  );

  assert.deepEqual(await everything(bot), before);
});

test('an invalid or compressed archive is refused with a clear message, writing nothing', async (t) => {
  const bot = await botWithCities();
  const before = await allLines(bot);
  const path = archive(t, SAMPLE_SALUTATIONS);
  const bytes = readFileSync(path);
  const run = () => runImport(bot, path);

  writeFileSync(path, bytes.subarray(0, bytes.length - 30));
  assert.throws(run, /invalid mongodump archive/);
  writeFileSync(path, gzipSync(bytes));
  assert.throws(run, /compressed/);
  writeFileSync(path, 'login,user_id\nalice,1001\n');
  assert.throws(run, /not a mongodump archive/);

  assert.deepEqual(await allLines(bot), before);
});

test('an archive cut between two blocks is refused with a clear message, writing nothing', async (t) => {
  const bot = await botWithCities();
  const before = await everything(bot);
  const path = archive(t, SAMPLE_ARCHIVE);
  const bytes = readFileSync(path);
  const eof = (collection: string) =>
    bytes.indexOf(bson({ db: 'thetangerinebot', collection, EOF: true, CRC: 0n }));
  const run = () => runImport(bot, path, SAMPLE_LOGINS);

  writeFileSync(path, bytes.subarray(0, eof('greetmessages')));
  assert.throws(run, /truncated mongodump archive: greetmessages, userloc incomplete/);
  writeFileSync(path, bytes.subarray(0, eof('userloc')));
  assert.throws(run, /truncated mongodump archive: userloc incomplete/);

  assert.deepEqual(await everything(bot), before);
});

test('an archive without userloc nor greetmessages is refused, writing nothing', async (t) => {
  const bot = await botWithCities();
  const before = await everything(bot);
  const path = archive(t, { subevents: [{ name: 'alice' }] });

  assert.throws(() => runImport(bot, path), /neither userloc nor greetmessages/);

  assert.deepEqual(await everything(bot), before);
});

/** A userloc document of the old bot, declared at `timestamp` (a double in ms, or a BSON date; null when undated). */
function userloc(name: string, location: string, timestamp: number | Date | null, channel = 'thetangerineclub'): Doc {
  return { _id: new ObjectId(), name, location, timestamp, channel, allow: false };
}

test('an imported viewer finds their localisation, re-geocoded from the text they typed, with !where', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, { userloc: [userloc('Alice', 'besancon, france', Date.parse('2021-03-04T05:06:07Z'), 'otherchannel')] });

  runImport(bot, path, [['alice', '1001', 'Alice', 'trouvé']]);
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  await bot.observe(true);
  await bot.message(alice, '!where');

  assert.match(texts(bot).at(-1)!, /^@Alice You've told me you were from Besançon, France \(47\.24°N 6\.02°E\)\./);
  assert.deepEqual(await bot.sql('SELECT declared_at FROM localisations'), [{ declared_at: '2021-03-04T05:06:07.000Z' }]);
});

test('only the most recent declaration of a login, case ignored, is imported; the old bot dates are doubles or BSON dates', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, {
    userloc: [
      userloc('Erin_', 'London', new Date('2022-06-01T00:00:00Z')),
      userloc('erin_', 'Paris', Date.parse('2020-01-01T00:00:00Z')),
      userloc('Bob', 'Lyon', Date.parse('2019-01-01T00:00:00Z')),
      userloc('bob', 'Marseille', new Date('2023-02-03T00:00:00Z')),
      userloc('ghost', 'Paris', 1_600_000_000_000),
      userloc('nobody', 'Paris', 1_600_000_000_000),
      userloc('bad-login', 'Paris', 1_600_000_000_000),
    ],
  });

  const report = runImport(bot, path, [
    ['erin_', '2001', 'Erin_', 'trouvé'],
    ['bob', '2002', 'BobTheBuilder', 'trouvé'],
    ['ghost', '', '', 'introuvable'],
    ['bad-login', '', '', 'login invalide'],
  ]);

  assert.deepEqual(
    await bot.sql(
      `SELECT v.id, v.login, v.display_name, v.is_mod, v.is_broadcaster, v.first_seen_at, v.last_seen_at,
              l.city, l.declared_at
       FROM viewers v JOIN localisations l ON l.viewer_id = v.id ORDER BY v.id`,
    ),
    [
      {
        id: '2001', login: 'erin_', display_name: 'Erin_', is_mod: 0, is_broadcaster: 0,
        first_seen_at: '2022-06-01T00:00:00.000Z', last_seen_at: '2022-06-01T00:00:00.000Z',
        city: 'London', declared_at: '2022-06-01T00:00:00.000Z',
      },
      {
        id: '2002', login: 'bob', display_name: 'BobTheBuilder', is_mod: 0, is_broadcaster: 0,
        first_seen_at: '2023-02-03T00:00:00.000Z', last_seen_at: '2023-02-03T00:00:00.000Z',
        city: 'Marseille', declared_at: '2023-02-03T00:00:00.000Z',
      },
    ],
  );
  assert.deepEqual(
    { ...report, personalLinesImported: undefined },
    {
      localisationLogins: 5,
      localisationsImported: 2,
      localisationsWithoutId: 3,
      localisationsTooShort: 0,
      localisationDuplicates: 2,
      viewersCreated: 2,
      personalLinesImported: undefined,
      personalLinesDisabled: 0,
      personalLinesOtherChannel: 0,
      personalLinesEmpty: 0,
      loginsWithPersonalLines: 0,
      languageLinesAdded: 0,
      languageLinesAlreadyPresent: 0,
    },
  );
});

test('a dated declaration wins over an undated one, whatever their order; an undated one alone is dated at the import', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, {
    userloc: [
      userloc('alice', 'Lyon', null),
      userloc('alice', 'Paris', Date.parse('2019-01-01T00:00:00Z')),
      userloc('bob', 'Marseille', new Date('2018-01-01T00:00:00Z')),
      userloc('bob', 'Lyon', null),
      userloc('carol', 'London', null),
    ],
  });

  runImport(bot, path, [['alice', '1001', 'Alice', 'trouvé'], ['bob', '1002', 'Bob', 'trouvé'], ['carol', '1003', 'Carol', 'trouvé']]);

  assert.deepEqual(await bot.sql('SELECT viewer_id, city, declared_at FROM localisations ORDER BY viewer_id'), [
    { viewer_id: '1001', city: 'Paris', declared_at: '2019-01-01T00:00:00.000Z' },
    { viewer_id: '1002', city: 'Marseille', declared_at: '2018-01-01T00:00:00.000Z' },
    { viewer_id: '1003', city: 'London', declared_at: new Date(bot.clock.now()).toISOString() },
  ]);
});

test('a localisation is trimmed and checked as !from would; one !from would refuse is left out and counted', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, { userloc: [userloc('alice', '  Atlantis  ', 1_600_000_000_000), userloc('bob', ' P ', 1_600_000_000_000)] });

  const report = runImport(bot, path, [['alice', '1001', 'Alice', 'trouvé'], ['bob', '1002', 'Bob', 'trouvé']]);

  assert.deepEqual(await bot.sql('SELECT viewer_id, raw_text FROM localisations'), [{ viewer_id: '1001', raw_text: 'Atlantis' }]);
  assert.equal(report.localisationsImported, 1);
  assert.equal(report.localisationsTooShort, 1);
  assert.equal(report.viewersCreated, 1);
});

test('two logins of the same Twitch id: the most recent declaration wins, the other counts as a duplicate', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, {
    userloc: [
      userloc('frank_new', 'London', Date.parse('2022-01-01T00:00:00Z')),
      userloc('frank_old', 'Paris', Date.parse('2019-01-01T00:00:00Z')),
    ],
  });

  const report = runImport(bot, path, [['frank_old', '3001', 'Frank', 'trouvé'], ['frank_new', '3001', 'Frank', 'trouvé']]);

  assert.deepEqual(
    await bot.sql('SELECT v.id, v.login, l.city FROM viewers v JOIN localisations l ON l.viewer_id = v.id'),
    [{ id: '3001', login: 'frank_new', city: 'London' }],
  );
  assert.equal(report.localisationsImported, 1);
  assert.equal(report.localisationDuplicates, 1);
  assert.equal(report.viewersCreated, 1);
});

test('a place the geocoder does not know is recorded as !from would, as typed', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, { userloc: [userloc('alice', 'Atlantis', 1_600_000_000_000)] });

  runImport(bot, path, [['alice', '1001', 'Alice', 'trouvé']]);
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  await bot.observe(true);
  await bot.message(alice, '!where');

  assert.match(texts(bot).at(-1)!, /^@Alice You've told me you were from Atlantis\./);
});

test('an imported viewer is greeted in the language of their country, under their new display name, at their first message', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, {
    userloc: [userloc('jan', 'Japan', 1_600_000_000_000)],
    greetmessages: [salutationDoc('ja', [{ txt: 'こんにちは #nickname', enabled: true }], true)],
  });
  const jan = { id: '1004', login: 'Jan_', displayName: 'JanNew' };

  await removeLines(bot, 'ja');
  runImport(bot, path, [['jan', '1004', 'Jan', 'trouvé']]);
  await bot.observe(true);
  await bot.message(jan, 'hi');
  await bot.message(jan, '!where');

  assert.deepEqual(texts(bot)[0], 'こんにちは JanNew');
  assert.match(texts(bot)[1]!, /^@JanNew You've told me you were from Japan\./);
  assert.deepEqual(await bot.sql('SELECT login, display_name FROM viewers WHERE id = \'1004\''), [
    { login: 'jan_', display_name: 'JanNew' },
  ]);
});

test('a viewer the bot already knows keeps their record and gets their localisation', async (t) => {
  const bot = await botWithCities();
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  await bot.message({ ...alice, displayName: 'AliceNow' }, 'hello');
  const path = archive(t, { userloc: [userloc('alice', 'Paris', 1_600_000_000_000)] });

  const report = runImport(bot, path, [['alice', '1001', 'Alice', 'trouvé']]);

  assert.deepEqual(await bot.sql('SELECT display_name FROM viewers'), [{ display_name: 'AliceNow' }]);
  assert.deepEqual(await bot.sql('SELECT city FROM localisations'), [{ city: 'Paris' }]);
  assert.equal(report.viewersCreated, 0);
  assert.equal(report.localisationsImported, 1);
});

test('a mod can set the localisation of an imported viewer who has not spoken yet with !from @login', async (t) => {
  const bot = await botWithCities();
  const path = archive(t, { userloc: [userloc('alice', 'Atlantis', 1_600_000_000_000)] });

  runImport(bot, path, [['alice', '1001', 'Alice', 'trouvé']]);
  await bot.message({ id: '2000', login: 'modo', badges: ['moderator'] }, '!from @Alice Dijon, France');

  assert.deepEqual(await bot.sql('SELECT viewer_id, city FROM localisations'), [{ viewer_id: '1001', city: 'Dijon' }]);
});

const COMMAND = fileURLToPath(new URL('../src/importMongo.ts', import.meta.url));

function runCommand(args: string[], databasePath: string) {
  const env = { ...process.env, DATABASE_PATH: databasePath, TWITCH_CHANNEL: 'TheTangerineClub' };
  return spawnSync(process.execPath, [COMMAND, ...args], { env, encoding: 'utf8' });
}

const CITIES_COMMAND = fileURLToPath(new URL('../src/importCities.ts', import.meta.url));

test('the command imports into DATABASE_PATH, after the cities, and prints the report', async (t) => {
  const path = archive(t, {
    ...SAMPLE_SALUTATIONS,
    userloc: [userloc('alice', 'Paris', 1_600_000_000_000), userloc('ghost', 'Paris', 1_600_000_000_000)],
  });
  const mappingPath = mapping(path, [['alice', '1001', 'Alice', 'trouvé'], ['ghost', '', '', 'introuvable']]);
  const databasePath = join(dirname(path), 'new', 'bot.sqlite');
  const env = { ...process.env, DATABASE_PATH: databasePath };
  assert.equal(spawnSync(process.execPath, [CITIES_COMMAND, SAMPLE], { env }).status, 0);

  const run = runCommand([path, mappingPath], databasePath);

  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /2 logins in userloc: 1 localisations imported, 1 left out without a Twitch id, 0 too short, 0 older duplicates left out/);
  assert.match(run.stdout, /1 viewers created/);
  assert.match(run.stdout, /1 personal salutation lines imported for 1 logins/);
  assert.match(run.stdout, /1 language lines added/);
  const db = new Database(databasePath, { readonly: true });
  t.after(() => db.close());
  assert.deepEqual(db.prepare("SELECT text FROM salutation_lines WHERE login = 'alice'").pluck().all(), ['Hi #name']);
  assert.deepEqual(db.prepare('SELECT city FROM localisations').pluck().all(), ['Paris']);
});

test('the command refuses a database without cities, writing nothing', async (t) => {
  const path = archive(t, SAMPLE_SALUTATIONS);
  const databasePath = join(dirname(path), 'bot.sqlite');

  const run = runCommand([path, mapping(path)], databasePath);

  assert.equal(run.status, 1);
  assert.match(run.stderr, /Import refused, nothing written: the cities table is empty/);
});

test('the command refuses an unreadable mapping file with a clear message, writing nothing', async (t) => {
  const path = archive(t, SAMPLE_ARCHIVE);
  const databasePath = join(dirname(path), 'bot.sqlite');
  const env = { ...process.env, DATABASE_PATH: databasePath };
  assert.equal(spawnSync(process.execPath, [CITIES_COMMAND, SAMPLE], { env }).status, 0);

  const run = runCommand([path, dirname(path)], databasePath);

  assert.equal(run.status, 1);
  assert.match(run.stderr, /^Import refused, nothing written: cannot read the mapping file .*: EISDIR/);
  assert.doesNotMatch(run.stderr, /\n\s+at /);
  const db = new Database(databasePath, { readonly: true });
  t.after(() => db.close());
  assert.deepEqual(db.prepare('SELECT count(*) FROM viewers').pluck().all(), [0]);
});

test('the command prints its usage when an argument is missing or a file is not found', async (t) => {
  const path = archive(t, SAMPLE_SALUTATIONS);
  const databasePath = join(dirname(path), 'bot.sqlite');

  for (const args of [[], [path], [path, join(dirname(path), 'absent.csv')], [join(dirname(path), 'absent.bin'), path]]) {
    const run = runCommand(args, databasePath);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Usage: npm run import-mongo -- <archive> <correspondance\.csv>/);
  }
  assert.equal(existsSync(databasePath), false);
});

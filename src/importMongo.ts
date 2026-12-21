/**
 * One-off command: imports the mongodump archive of the old bot into a new
 * bot database (see importMongo). The mapping file maps the logins of the
 * archive to Twitch ids.
 * Usage: npm run import-mongo -- <archive> <correspondance.csv>
 */
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { channelOf, DEFAULT_DATABASE_PATH } from './config.ts';
import { migrate } from './core/migrations.ts';
import { features } from './features/index.ts';
import { ArchiveError } from './adapters/mongoArchive.ts';
import { ImportRefused, importMongo } from './features/mongoImport.ts';

const USAGE = 'Usage: npm run import-mongo -- <archive> <correspondance.csv>';

const [archivePath, mappingPath] = process.argv.slice(2);
if (!archivePath || !mappingPath) {
  console.error(USAGE);
  process.exit(1);
}
for (const path of [archivePath, mappingPath]) {
  if (!existsSync(path)) {
    console.error(`File not found: ${path}\n${USAGE}`);
    process.exit(1);
  }
}

const databasePath = process.env.DATABASE_PATH?.trim() || DEFAULT_DATABASE_PATH;
const channel = channelOf(process.env);
mkdirSync(dirname(databasePath), { recursive: true });
const db = new Database(databasePath);
db.pragma('journal_mode = WAL');

const now = Date.now();
migrate(db, features.flatMap((f) => f.migrations ?? []), new Date(now).toISOString());
try {
  const r = importMongo(db, archivePath, mappingPath, { channel, now });
  console.log(`Imported into ${databasePath}:`);
  console.log(
    `- ${r.localisationLogins} logins in userloc: ${r.localisationsImported} localisations imported, ` +
      `${r.localisationsWithoutId} left out without a Twitch id, ${r.localisationsTooShort} too short, ` +
      `${r.localisationDuplicates} older duplicates left out`,
  );
  console.log(`- ${r.viewersCreated} viewers created`);
  console.log(`- ${r.personalLinesImported} personal salutation lines imported for ${r.loginsWithPersonalLines} logins`);
  console.log(
    `- personal lines left out: ${r.personalLinesDisabled} disabled, ` +
      `${r.personalLinesOtherChannel} for another channel, ${r.personalLinesEmpty} empty`,
  );
  console.log(`- ${r.languageLinesAdded} language lines added, ${r.languageLinesAlreadyPresent} already present`);
} catch (err) {
  if (!(err instanceof ImportRefused || err instanceof ArchiveError)) throw err;
  console.error(`Import refused, nothing written: ${err.message}`);
  process.exitCode = 1;
} finally {
  db.close();
}

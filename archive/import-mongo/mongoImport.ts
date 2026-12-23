/**
 * One-off import of the archive of the old bot (TheTangerineBot): the
 * localisations of its viewers, its personal salutation lines and the
 * language lines the bot lacks.
 */
import { readFileSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { readArchive, type BsonDocument, type BsonValue } from './mongoArchive.ts';
import { parseCsv } from '../../src/adapters/csv.ts';
import { setLocalisation, typedPlace } from '../../src/features/localisations.ts';
import { normalizeLogin } from '../../src/features/viewers.ts';

export interface MongoImportOptions {
  /** Login of the channel served, lower case: the lines of the old bot for this channel are kept. */
  channel: string;
  /** Time of the import (ms), the date the lines are added at. */
  now: number;
}

export interface MongoImportReport {
  /** Distinct logins of userloc, case ignored. */
  localisationLogins: number;
  localisationsImported: number;
  /** Localisations left out because their login has no Twitch id in the mapping file. */
  localisationsWithoutId: number;
  /** Localisations left out because !from would refuse their text (too short once trimmed). */
  localisationsTooShort: number;
  /** Older declarations of a login, or of a Twitch id with several logins, left out. */
  localisationDuplicates: number;
  /** Viewers created for the localisations imported; a viewer the bot already knows is kept as is. */
  viewersCreated: number;
  personalLinesImported: number;
  /** Personal lines left out because disabled in the old bot. */
  personalLinesDisabled: number;
  /** Personal lines left out because written for another channel, or excluding the channel served. */
  personalLinesOtherChannel: number;
  /** Personal lines left out because empty once trimmed. */
  personalLinesEmpty: number;
  loginsWithPersonalLines: number;
  languageLinesAdded: number;
  /** Language lines left out because the bot already has the same text for that language. */
  languageLinesAlreadyPresent: number;
}

type LeftOut = 'disabled' | 'otherChannel' | 'empty';
type Verdict = { text: string } | { leftOut: LeftOut };

/**
 * What becomes of one text of the old bot: kept when enabled and meant for no
 * channel or for `channel` (a channel prefixed with '-' excludes it), with
 * its variables converted and trimmed; left out otherwise.
 */
function judge(entry: BsonValue, channel: string): Verdict {
  const { txt, enabled, channel: target } = (entry ?? {}) as BsonDocument;
  if (enabled !== true) return { leftOut: 'disabled' };
  const wanted = typeof target === 'string' ? target.trim().toLowerCase() : '';
  if (wanted !== '' && wanted !== channel) return { leftOut: 'otherChannel' };
  const text = convertVariables(typeof txt === 'string' ? txt : '').trim();
  return text === '' ? { leftOut: 'empty' } : { text };
}

/** Old bot variable → bot variable. */
function convertVariables(text: string): string {
  return text.replace(/#nickname/gi, '#name');
}

interface TwitchUser {
  id: string;
  displayName: string;
}

/**
 * The mapping file (CSV login,user_id,display_name,status): the Twitch user
 * of each login that has an id; the other rows are not usable.
 */
function readMapping(path: string): Map<string, TwitchUser> {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new ImportRefused(`cannot read the mapping file ${path}: ${(err as NodeJS.ErrnoException).code ?? err}`);
  }
  const [header = [], ...rows] = parseCsv(text.replace(/^\uFEFF/, ''));
  const column = (name: string) => header.indexOf(name);
  const [login, id, displayName] = [column('login'), column('user_id'), column('display_name')];
  if (login < 0 || id < 0 || displayName < 0) {
    throw new ImportRefused(`the mapping file ${path} lacks the columns login, user_id and display_name`);
  }
  const users = new Map<string, TwitchUser>();
  for (const row of rows) {
    const userId = row[id]?.trim() ?? '';
    if (userId === '') continue;
    const name = normalizeLogin(row[login] ?? '');
    users.set(name, { id: userId, displayName: row[displayName]?.trim() || name });
  }
  return users;
}

/** A declaration date of the old bot (a double in ms, or a BSON date) in ms; NaN when absent. */
function declaredAt(timestamp: BsonValue | undefined): number {
  if (timestamp instanceof Date) return timestamp.getTime();
  return typeof timestamp === 'number' ? timestamp : Number.NaN;
}

/** Whether `doc` was declared after `kept`; a dated declaration is more recent than an undated one. */
function isMoreRecent(doc: BsonDocument, kept: BsonDocument): boolean {
  const [time, keptTime] = [declaredAt(doc.timestamp), declaredAt(kept.timestamp)];
  return Number.isNaN(keptTime) ? !Number.isNaN(time) : time > keptTime;
}

/** The most recent declaration of each login (normalized), and the number of older ones left out. */
function latestDeclarations(docs: BsonDocument[]): { latest: Map<string, BsonDocument>; duplicates: number } {
  const latest = new Map<string, BsonDocument>();
  let duplicates = 0;
  for (const doc of docs) {
    if (typeof doc.name !== 'string' || typeof doc.location !== 'string') continue;
    const login = normalizeLogin(doc.name);
    const kept = latest.get(login);
    if (kept) {
      duplicates++;
      if (!isMoreRecent(doc, kept)) continue;
    }
    latest.set(login, doc);
  }
  return { latest, duplicates };
}

/** The import refuses, before writing anything, a database or a file it cannot import from or into. */
export class ImportRefused extends Error {
  override name = 'ImportRefused';
}

/** The counter of the report for each reason a personal line is left out. */
const PERSONAL_LINES_LEFT_OUT = {
  disabled: 'personalLinesDisabled',
  otherChannel: 'personalLinesOtherChannel',
  empty: 'personalLinesEmpty',
} as const satisfies Record<LeftOut, keyof MongoImportReport>;

/**
 * Creates the viewer of each latest declaration with a Twitch id and a place
 * !from would accept, then records its localisation as !from would. Of two
 * logins with the same Twitch id, the most recent declaration wins.
 */
function importLocalisations(
  db: Database.Database,
  latest: Map<string, BsonDocument>,
  users: Map<string, TwitchUser>,
  now: number,
  report: MongoImportReport,
): void {
  const byViewer = new Map<string, { login: string; user: TwitchUser; doc: BsonDocument; place: string }>();
  for (const [login, doc] of latest) {
    const user = users.get(login);
    if (!user) {
      report.localisationsWithoutId++;
      continue;
    }
    const place = typedPlace(doc.location as string);
    if (!place) {
      report.localisationsTooShort++;
      continue;
    }
    const kept = byViewer.get(user.id);
    if (kept) {
      report.localisationDuplicates++;
      if (!isMoreRecent(doc, kept.doc)) continue;
    }
    byViewer.set(user.id, { login, user, doc, place });
  }
  const insertViewer = db.prepare(
    `INSERT INTO viewers (id, login, display_name, is_mod, is_broadcaster, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, 0, 0, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
  );
  for (const { login, user, doc, place } of byViewer.values()) {
    const time = declaredAt(doc.timestamp);
    const date = new Date(Number.isNaN(time) ? now : time).toISOString();
    report.viewersCreated += insertViewer.run(user.id, login, user.displayName, date, date).changes;
    setLocalisation(db, user.id, place, date);
    report.localisationsImported++;
  }
}

/** Adds the personal lines and the language lines the bot lacks, from the greetmessages documents. */
function importSalutationLines(
  db: Database.Database,
  docs: BsonDocument[],
  channel: string,
  addedAt: string,
  report: MongoImportReport,
): void {
  const insert = db.prepare('INSERT INTO salutation_lines (login, language, text, added_at) VALUES (?, ?, ?, ?)');
  const exists = db.prepare('SELECT 1 FROM salutation_lines WHERE language = ? AND text = ?').pluck();
  const logins = new Set<string>();
  for (const doc of docs) {
    if (typeof doc.username !== 'string') continue;
    const entries = Array.isArray(doc.texts) ? doc.texts : [];
    if (doc.lang === true) {
      const language = doc.username.trim().toLowerCase();
      for (const entry of entries) {
        const verdict = judge(entry, channel);
        if ('leftOut' in verdict) continue;
        if (exists.get(language, verdict.text)) {
          report.languageLinesAlreadyPresent++;
          continue;
        }
        insert.run(null, language, verdict.text, addedAt);
        report.languageLinesAdded++;
      }
      continue;
    }
    const login = normalizeLogin(doc.username);
    for (const entry of entries) {
      const verdict = judge(entry, channel);
      if ('leftOut' in verdict) {
        report[PERSONAL_LINES_LEFT_OUT[verdict.leftOut]]++;
        continue;
      }
      insert.run(login, null, verdict.text, addedAt);
      report.personalLinesImported++;
      logins.add(login);
    }
  }
  report.loginsWithPersonalLines = logins.size;
}

/**
 * Imports the archive at `archivePath`, all or nothing, into a database
 * with cities but without localisations nor personal lines. The mapping file
 * at `mappingPath` maps the logins of the archive to Twitch users. Throws an
 * ImportRefused for a database already filled or without cities, an
 * unreadable mapping file or one without its columns, an archive without
 * userloc nor greetmessages; an ArchiveError for a compressed, invalid or
 * truncated archive.
 */
export function importMongo(
  db: Database.Database,
  archivePath: string,
  mappingPath: string,
  options: MongoImportOptions,
): MongoImportReport {
  if (db.prepare('SELECT 1 FROM localisations LIMIT 1').get()) {
    throw new ImportRefused('the database already has localisations: import into a new database');
  }
  if (db.prepare('SELECT 1 FROM salutation_lines WHERE login IS NOT NULL LIMIT 1').get()) {
    throw new ImportRefused('the database already has personal salutation lines: import into a new database');
  }
  if (!db.prepare('SELECT 1 FROM cities LIMIT 1').get()) {
    throw new ImportRefused('the cities table is empty: import the cities first (npm run import-cities)');
  }
  const users = readMapping(mappingPath);
  const archive = readArchive(archivePath, ['userloc', 'greetmessages']);
  if (archive.size === 0) {
    throw new ImportRefused('the archive has neither userloc nor greetmessages: is it an archive of the old bot?');
  }
  const { latest, duplicates } = latestDeclarations(archive.get('userloc') ?? []);
  const report: MongoImportReport = {
    localisationLogins: latest.size,
    localisationsImported: 0,
    localisationsWithoutId: 0,
    localisationsTooShort: 0,
    localisationDuplicates: duplicates,
    viewersCreated: 0,
    personalLinesImported: 0,
    personalLinesDisabled: 0,
    personalLinesOtherChannel: 0,
    personalLinesEmpty: 0,
    loginsWithPersonalLines: 0,
    languageLinesAdded: 0,
    languageLinesAlreadyPresent: 0,
  };
  db.transaction(() => {
    importLocalisations(db, latest, users, options.now, report);
    importSalutationLines(db, archive.get('greetmessages') ?? [], options.channel, new Date(options.now).toISOString(), report);
  })();
  return report;
}

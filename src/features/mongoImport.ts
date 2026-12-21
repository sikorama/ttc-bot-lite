/**
 * One-off import of the archive of the old bot (TheTangerineBot): the
 * localisations of its viewers, its personal salutation lines and the
 * language lines the bot lacks.
 */
import { readFileSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { readArchive, type BsonDocument, type BsonValue } from '../adapters/mongoArchive.ts';
import { parseCsv } from './geocoding.ts';
import { setLocalisation } from './localisations.ts';
import { normalizeLogin } from './viewers.ts';

export interface MongoImportOptions {
  /** Login of the channel served: the lines of the old bot for this channel are kept. */
  channel: string;
  /** Time of the import (ms), the date the lines are added at. */
  now: number;
}

export interface MongoImportReport {
  /** Distinct logins of userloc, case ignored. */
  localisationLogins: number;
  localisationsImported: number;
  /** Localisations left out because their login has no Twitch id in the logins file. */
  localisationsWithoutId: number;
  /** Older declarations of a login declared several times, left out. */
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

type Verdict = { text: string } | { leftOut: 'disabled' | 'otherChannel' | 'empty' };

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
 * The logins file (CSV login,user_id,display_name,status): the Twitch user
 * of each login that has an id; the other rows are not usable.
 */
function readLoginsFile(path: string): Map<string, TwitchUser> {
  const [header = [], ...rows] = parseCsv(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  const column = (name: string) => header.indexOf(name);
  const [login, id, displayName] = [column('login'), column('user_id'), column('display_name')];
  if (login < 0 || id < 0 || displayName < 0) {
    throw new ImportRefused(`the logins file ${path} lacks the columns login, user_id and display_name`);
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
      if (!(declaredAt(doc.timestamp) > declaredAt(kept.timestamp))) continue;
    }
    latest.set(login, doc);
  }
  return { latest, duplicates };
}

/** The import refuses a database that already holds what it would import. */
export class ImportRefused extends Error {
  override name = 'ImportRefused';
}

/**
 * Imports the archive at `archivePath`, all or nothing, into a database
 * with cities but without localisations nor personal lines. The logins file
 * at `loginsPath` maps the logins of the archive to Twitch users. Throws an
 * ImportRefused for a database already filled, without cities or a logins
 * file without its columns, an ArchiveError for a compressed or invalid archive.
 */
export function importMongo(
  db: Database.Database,
  archivePath: string,
  loginsPath: string,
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
  const users = readLoginsFile(loginsPath);
  const archive = readArchive(archivePath, ['userloc', 'greetmessages']);
  const greetings = archive.get('greetmessages')!;
  const { latest, duplicates } = latestDeclarations(archive.get('userloc')!);
  const addedAt = new Date(options.now).toISOString();
  const insert = db.prepare('INSERT INTO salutation_lines (login, language, text, added_at) VALUES (?, ?, ?, ?)');
  const channel = options.channel.toLowerCase();
  const report: MongoImportReport = {
    localisationLogins: latest.size,
    localisationsImported: 0,
    localisationsWithoutId: 0,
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
  const exists = db.prepare('SELECT 1 FROM salutation_lines WHERE language = ? AND text = ?').pluck();
  const logins = new Set<string>();
  const insertViewer = db.prepare(
    `INSERT INTO viewers (id, login, display_name, is_mod, is_broadcaster, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, 0, 0, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
  );
  db.transaction(() => {
    for (const [login, doc] of latest) {
      const user = users.get(login);
      if (!user) {
        report.localisationsWithoutId++;
        continue;
      }
      const time = declaredAt(doc.timestamp);
      const date = new Date(Number.isNaN(time) ? options.now : time).toISOString();
      report.viewersCreated += insertViewer.run(user.id, login, user.displayName, date, date).changes;
      setLocalisation(db, user.id, doc.location as string, date);
      report.localisationsImported++;
    }
    for (const doc of greetings) {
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
          if (verdict.leftOut === 'disabled') report.personalLinesDisabled++;
          else if (verdict.leftOut === 'otherChannel') report.personalLinesOtherChannel++;
          else report.personalLinesEmpty++;
          continue;
        }
        insert.run(login, null, verdict.text, addedAt);
        report.personalLinesImported++;
        logins.add(login);
      }
    }
  })();
  report.loginsWithPersonalLines = logins.size;
  return report;
}

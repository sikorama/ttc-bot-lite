/**
 * One-off import of the archive of the old bot (TheTangerineBot): its
 * personal salutation lines and the language lines the bot lacks.
 */
import type Database from 'better-sqlite3';
import { readArchive, type BsonDocument, type BsonValue } from '../adapters/mongoArchive.ts';
import { normalizeLogin } from './viewers.ts';

export interface MongoImportOptions {
  /** Login of the channel served: the lines of the old bot for this channel are kept. */
  channel: string;
  /** Time of the import (ms), the date the lines are added at. */
  now: number;
}

export interface MongoImportReport {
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

/** The import refuses a database that already holds what it would import. */
export class ImportRefused extends Error {
  override name = 'ImportRefused';
}

/**
 * Imports the archive at `archivePath`, all or nothing, into a database
 * without personal lines. Throws an ImportRefused for a database already
 * filled, an ArchiveError for a compressed or invalid archive.
 */
export function importMongo(db: Database.Database, archivePath: string, options: MongoImportOptions): MongoImportReport {
  if (db.prepare('SELECT 1 FROM salutation_lines WHERE login IS NOT NULL LIMIT 1').get()) {
    throw new ImportRefused('the database already has personal salutation lines: import into a new database');
  }
  const greetings = readArchive(archivePath, ['greetmessages']).get('greetmessages')!;
  const addedAt = new Date(options.now).toISOString();
  const insert = db.prepare('INSERT INTO salutation_lines (login, language, text, added_at) VALUES (?, ?, ?, ?)');
  const channel = options.channel.toLowerCase();
  const report: MongoImportReport = {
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
  db.transaction(() => {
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

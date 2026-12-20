import type Database from 'better-sqlite3';
import type { Feature } from '../core/feature.ts';

/** Defaults taken from the old bot. */
export const DEFAULT_IGNORED_BOTS = ['streamelements', 'songlistbot', 'nightbot', 'streamlabs'];

export function isIgnoredBot(db: Database.Database, login: string): boolean {
  return db.prepare('SELECT 1 FROM ignored_bots WHERE login = ?').get(login.toLowerCase()) !== undefined;
}

/**
 * The ignored-bots list. The core routes a chat message from a listed login
 * as ignoredBotMessage instead of chatMessage.
 */
export const ignoredBots: Feature = {
  name: 'ignoredBots',
  migrations: [
    {
      id: 'ignored-bots-001',
      sql: `CREATE TABLE ignored_bots (
        login TEXT PRIMARY KEY,
        added_at TEXT NOT NULL
      );
      INSERT INTO ignored_bots (login, added_at)
      VALUES ${DEFAULT_IGNORED_BOTS.map((l) => `('${l}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`).join(', ')};`,
    },
  ],
};

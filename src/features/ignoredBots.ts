import type Database from 'better-sqlite3';
import { ToolError, type Feature } from '../core/feature.ts';
import { normalizeLogin } from './viewers.ts';

/** Defaults taken from the old bot. */
export const DEFAULT_IGNORED_BOTS = ['streamelements', 'songlistbot', 'nightbot', 'streamlabs'];

/**
 * SQL condition true when `login`, an SQL expression of a stored (normalized)
 * login, is not an ignored bot. The one rule for leaving the bots out of a query.
 */
export function notIgnoredBotSql(login: string): string {
  return `${login} NOT IN (SELECT login FROM ignored_bots)`;
}

export function isIgnoredBot(db: Database.Database, login: string): boolean {
  return db.prepare('SELECT 1 FROM ignored_bots WHERE login = ?').get(normalizeLogin(login)) !== undefined;
}

function listIgnoredBots(db: Database.Database): string[] {
  return db.prepare('SELECT login FROM ignored_bots ORDER BY login').pluck().all() as string[];
}

function loginArg(login: unknown): string {
  if (typeof login !== 'string' || normalizeLogin(login) === '') {
    throw new ToolError('login must be a non-empty string.');
  }
  return normalizeLogin(login);
}

const loginSchema = {
  type: 'object',
  properties: { login: { type: 'string', description: 'Twitch login of the bot.' } },
  required: ['login'],
};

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
  tools: {
    list_ignored_bots: {
      description: 'Lists the logins of the ignored bots: no salutation, presence or command for them.',
      inputSchema: { type: 'object', properties: {} },
      run(_args, ctx) {
        return listIgnoredBots(ctx.db);
      },
    },
    add_ignored_bot: {
      description: 'Adds a login to the ignored bots, and returns the list.',
      inputSchema: loginSchema,
      run(args, ctx) {
        ctx.db
          .prepare('INSERT INTO ignored_bots (login, added_at) VALUES (?, ?) ON CONFLICT (login) DO NOTHING')
          .run(loginArg(args.login), ctx.nowIso());
        return listIgnoredBots(ctx.db);
      },
    },
    remove_ignored_bot: {
      description: 'Removes a login from the ignored bots, and returns the list.',
      inputSchema: loginSchema,
      run(args, ctx) {
        ctx.db.prepare('DELETE FROM ignored_bots WHERE login = ?').run(loginArg(args.login));
        return listIgnoredBots(ctx.db);
      },
    },
  },
};

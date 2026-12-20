import type Database from 'better-sqlite3';
import { ToolError, type Feature } from '../core/feature.ts';

export const DEFAULT_ROW_LIMIT = 200;
export const MAX_ROW_LIMIT = 1000;

function prepareSingleRead(db: Database.Database, sql: string): Database.Statement {
  let statement: Database.Statement;
  try {
    statement = db.prepare(sql);
  } catch (error) {
    if (error instanceof RangeError) throw new ToolError('Only one statement is allowed per query.');
    throw new ToolError((error as Error).message);
  }
  // `reader` excludes ATTACH, DETACH and BEGIN, which SQLite counts as read-only.
  if (!statement.readonly || !statement.reader) {
    throw new ToolError('The SQL tool is read-only: only queries that return rows are allowed.');
  }
  return statement;
}

function rowLimit(value: unknown): number {
  const limit = value === undefined ? DEFAULT_ROW_LIMIT : Math.floor(Number(value));
  if (!Number.isFinite(limit) || limit < 1) throw new ToolError('limit must be a positive integer.');
  return Math.min(limit, MAX_ROW_LIMIT);
}

/** Read-only SQL over the bot database: one statement, a bounded number of rows. */
export const sqlQuery: Feature = {
  name: 'sqlQuery',
  tools: {
    query_sql: {
      description:
        'Runs one read-only SQL statement on the bot database (SQLite) and returns its rows. ' +
        `At most ${MAX_ROW_LIMIT} rows (default ${DEFAULT_ROW_LIMIT}); truncated tells whether rows were left out. ` +
        'Every date column is an ISO 8601 UTC string, so periods filter with string comparisons.',
      inputSchema: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: 'One SELECT (or WITH ... SELECT) statement.' },
          limit: { type: 'integer', minimum: 1, maximum: MAX_ROW_LIMIT },
        },
        required: ['sql'],
      },
      run(args, { readOnlyDb: db }) {
        if (typeof args.sql !== 'string') throw new ToolError('sql must be a string.');
        const limit = rowLimit(args.limit);
        const statement = prepareSingleRead(db, args.sql);

        const rows: unknown[] = [];
        let truncated = false;
        db.pragma('query_only = ON');
        try {
          for (const row of statement.iterate()) {
            if (rows.length === limit) {
              truncated = true;
              break;
            }
            rows.push(row);
          }
        } finally {
          db.pragma('query_only = OFF');
        }
        return { columns: statement.columns().map((c) => c.name), rows, truncated };
      },
    },
  },
};

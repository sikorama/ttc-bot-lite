import type Database from 'better-sqlite3';
import type { Migration } from './feature.ts';

/** Applies, in order, the migrations not yet recorded in schema_migrations. */
export function migrate(db: Database.Database, migrations: Migration[], appliedAt: string): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(
    db.prepare('SELECT id FROM schema_migrations').pluck().all() as string[],
  );
  const record = db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)');
  for (const migration of migrations) {
    if (applied.has(migration.id)) continue;
    db.transaction(() => {
      db.exec(migration.sql);
      record.run(migration.id, appliedAt);
    })();
  }
}

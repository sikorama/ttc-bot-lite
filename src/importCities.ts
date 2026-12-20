/**
 * One-off command: imports the simplemaps "World Cities Database - Basic"
 * CSV into the bot database, replacing any previous import.
 * Usage: npm run import-cities -- <path/to/worldcities.csv>
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { DEFAULT_DATABASE_PATH } from './config.ts';
import { migrate } from './core/migrations.ts';
import { features } from './features/index.ts';
import { importCities } from './features/geocoding.ts';

const csvPath = process.argv[2];
if (!csvPath) {
  console.error('Usage: npm run import-cities -- <path/to/worldcities.csv>');
  process.exit(1);
}

const databasePath = process.env.DATABASE_PATH?.trim() || DEFAULT_DATABASE_PATH;
mkdirSync(dirname(databasePath), { recursive: true });
const db = new Database(databasePath);
db.pragma('journal_mode = WAL');

const started = Date.now();
migrate(db, features.flatMap((f) => f.migrations ?? []), new Date(started).toISOString());
const count = importCities(db, csvPath, started);
db.close();
console.log(`${count} cities imported into ${databasePath} in ${((Date.now() - started) / 1000).toFixed(1)} s.`);

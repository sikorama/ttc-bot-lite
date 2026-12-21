/**
 * One-off command: draws the viewer maps and the country breakdown from the
 * bot database, opened read-only, and writes them as files. Posts nothing:
 * publishing stays an MCP tool of the bot; ADR 0001 allows such read-only commands.
 * Usage: npm run render-images -- [--out <dir>] [--svg] [view ...]
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { DEFAULT_DATABASE_PATH } from './config.ts';
import { loadNaturalEarthBasemap } from './features/localisationImages/basemap.ts';
import { renderLocalisationImages } from './features/localisationImages/index.ts';
import { VIEW_NAMES, isViewName } from './features/localisationImages/views.ts';

const { values, positionals } = parseArgs({
  options: { out: { type: 'string' }, svg: { type: 'boolean', default: false } },
  allowPositionals: true,
});

const databasePath = process.env.DATABASE_PATH?.trim() || DEFAULT_DATABASE_PATH;
const outDir = values.out ?? join(dirname(databasePath), 'images');
const unknown = positionals.filter((v) => !isViewName(v));
if (unknown.length > 0) {
  console.error(`Unknown view: ${unknown.join(', ')}. Known views: ${VIEW_NAMES.join(', ')}.`);
  process.exit(1);
}
const views = positionals.length === 0 ? VIEW_NAMES : VIEW_NAMES.filter((v) => positionals.includes(v));

if (!existsSync(databasePath)) {
  console.error(`No database at ${databasePath}.`);
  process.exit(1);
}
const db = new Database(databasePath, { readonly: true, fileMustExist: true });
const rendered = renderLocalisationImages(db, loadNaturalEarthBasemap(), views);
db.close();

mkdirSync(outDir, { recursive: true });
for (const { view, svg, png } of rendered) {
  const files: [string, string | Buffer][] = [[`${view}.png`, png]];
  if (values.svg) files.push([`${view}.svg`, svg]);
  for (const [name, data] of files) {
    const path = join(outDir, name);
    writeFileSync(path, data);
    console.log(path);
  }
}

/**
 * One-off command for the owner's machine: writes the viewer maps and the
 * country breakdown as files. With --bot, the running bot draws them, through
 * the SSH tunnel, in one call; otherwise they are drawn from a copy of its
 * database, opened read-only. The conversion to PNG, by far the heaviest part,
 * is always made here, never by the bot. Posts nothing.
 * Usage: npm run render-images -- [--bot] [--out <dir>] [--svg] [--from <date> [--to <date>]] [view ...]
 */
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { DEFAULT_DATABASE_PATH } from './config.ts';
import { BotTimeoutError, botAccessFromEnv, mcpBotClient } from './adapters/botClient.ts';
import { ToolError } from './core/feature.ts';
import { loadNaturalEarthBasemap } from './features/localisationImages/basemap.ts';
import { drawLocalisationViews } from './features/localisationImages/index.ts';
import { readPeriod, type Period } from './features/localisationImages/period.ts';
import { svgToPng } from './features/localisationImages/png.ts';
import { VIEW_NAMES, isViewName, type ViewName } from './features/localisationImages/views.ts';

/** Long, so that a slow answer does not lead the owner to ask a second time. */
const BOT_TIMEOUT_MS = 60_000;

interface Drawings {
  views: { view: string; svg: string }[];
  period?: Period;
}

/** The first and last days given on the command line. */
interface AskedPeriod {
  from?: string;
  to?: string;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function drawnByBot(outDir: string, views: ViewName[], asked: AskedPeriod): Promise<Drawings> {
  try {
    const access = botAccessFromEnv();
    // Before the call, so that the bot does not draw for nothing.
    mkdirSync(outDir, { recursive: true });
    accessSync(outDir, constants.W_OK);
    const bot = mcpBotClient({ ...access, name: 'ttc-bot-render-images', timeoutMs: BOT_TIMEOUT_MS });
    return (await bot.call('get_localisation_views', { views, svg: true, ...asked })) as Drawings;
  } catch (error) {
    const { message } = error as Error;
    if ((error as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED') {
      fail('The bot is out of reach: is the tunnel open?');
    }
    if (error instanceof BotTimeoutError) fail(`The bot may still be drawing, do not ask it again yet: ${message}.`);
    fail(message);
  }
}

function drawnFromDatabase(databasePath: string, views: ViewName[], asked: AskedPeriod): Drawings {
  if (!existsSync(databasePath)) fail(`No database at ${databasePath}.`);
  const db = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const period = readPeriod(db, Date.now(), asked);
    return { views: drawLocalisationViews(db, loadNaturalEarthBasemap(), views, period), ...(period && { period }) };
  } catch (error) {
    if (error instanceof ToolError) fail(error.message);
    throw error;
  } finally {
    db.close();
  }
}

const { values, positionals } = parseArgs({
  options: {
    bot: { type: 'boolean', default: false },
    out: { type: 'string' },
    svg: { type: 'boolean', default: false },
    from: { type: 'string' },
    to: { type: 'string' },
  },
  allowPositionals: true,
});

const databasePath = process.env.DATABASE_PATH?.trim() || DEFAULT_DATABASE_PATH;
const outDir = values.out ?? join(dirname(databasePath), 'images');
const unknown = positionals.filter((v) => !isViewName(v));
if (unknown.length > 0) fail(`Unknown view: ${unknown.join(', ')}. Known views: ${VIEW_NAMES.join(', ')}.`);
const names = positionals.length === 0 ? VIEW_NAMES : VIEW_NAMES.filter((v) => positionals.includes(v));
const asked = {
  ...(values.from !== undefined && { from: values.from }),
  ...(values.to !== undefined && { to: values.to }),
};

const { views, period } = values.bot
  ? await drawnByBot(outDir, names, asked)
  : drawnFromDatabase(databasePath, names, asked);
if (period?.shortened) console.log(`Period shortened to the first recorded stream: ${period.from}.`);

mkdirSync(outDir, { recursive: true });
for (const { view, svg } of views) {
  const files: [string, string | Buffer][] = [[`${view}.png`, svgToPng(svg)]];
  if (values.svg) files.push([`${view}.svg`, svg]);
  for (const [name, data] of files) {
    const path = join(outDir, name);
    writeFileSync(path, data);
    console.log(path);
  }
}

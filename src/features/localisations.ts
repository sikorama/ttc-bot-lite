import type { ChatMessage } from '../core/events.ts';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { geocode, type Place } from './geocoding.ts';
import { currentStream } from './streams.ts';

interface Localisation extends Place {
  rawText: string;
}

function localisationOf(ctx: Context, viewerId: string): Localisation | undefined {
  return ctx.db
    .prepare(
      `SELECT raw_text AS rawText, city, country, iso2, latitude, longitude
       FROM localisations WHERE viewer_id = ?`,
    )
    .get(viewerId) as Localisation | undefined;
}

function formatCoordinates(latitude: number, longitude: number): string {
  const lat = `${Math.abs(latitude).toFixed(2)}°${latitude < 0 ? 'S' : 'N'}`;
  const lng = `${Math.abs(longitude).toFixed(2)}°${longitude < 0 ? 'W' : 'E'}`;
  return `${lat} ${lng}`;
}

/** What !where says of a localisation: the place found, else the raw text. */
function describe(l: Localisation): string {
  if (l.city && l.latitude !== null && l.longitude !== null) {
    return `${l.city}, ${l.country} (${formatCoordinates(l.latitude, l.longitude)})`;
  }
  return l.country ?? l.rawText;
}

/** Records (or replaces) a viewer's localisation from the text they typed. */
export function setLocalisation(ctx: Context, viewerId: string, rawText: string): void {
  const place = geocode(ctx.db, rawText);
  ctx.db
    .prepare(
      `INSERT INTO localisations (viewer_id, raw_text, city, country, iso2, latitude, longitude, declared_at)
       VALUES (@viewerId, @rawText, @city, @country, @iso2, @latitude, @longitude, @now)
       ON CONFLICT (viewer_id) DO UPDATE SET
         raw_text = excluded.raw_text, city = excluded.city, country = excluded.country,
         iso2 = excluded.iso2, latitude = excluded.latitude, longitude = excluded.longitude,
         declared_at = excluded.declared_at`,
    )
    .run({ viewerId, rawText, ...place, now: ctx.nowIso() });
}

function command(text: string): { name: string; rest: string } | undefined {
  const match = /^!(\S+)\s*(.*)$/s.exec(text.trim());
  return match ? { name: match[1].toLowerCase(), rest: match[2].trim() } : undefined;
}

/** Twitch id of the viewer last seen under that login. */
export function viewerIdByLogin(ctx: Context, login: string): string | undefined {
  return ctx.db
    .prepare('SELECT id FROM viewers WHERE login = ? ORDER BY last_seen_at DESC LIMIT 1')
    .pluck()
    .get(login.toLowerCase()) as string | undefined;
}

function isMod(ctx: Context, viewerId: string): boolean {
  return ctx.db.prepare('SELECT is_mod FROM viewers WHERE id = ?').pluck().get(viewerId) === 1;
}

/**
 * !from <place>, or !from @login <place> for a mod. Silent in every case:
 * a refused or unusable command records nothing.
 */
function onFrom(event: ChatMessage, rest: string, ctx: Context): void {
  let viewerId: string | undefined = event.viewer.id;
  let place = rest;
  const target = /^@(\S+)\s*(.*)$/s.exec(rest);
  if (target) {
    if (!isMod(ctx, event.viewer.id)) return;
    viewerId = viewerIdByLogin(ctx, target[1]);
    place = target[2].trim();
  }
  if (!viewerId || place.length < 2) return;
  setLocalisation(ctx, viewerId, place);
}

/** Erases a viewer's localisation; true when there was one. */
export function clearLocalisation(ctx: Context, viewerId: string): boolean {
  return ctx.db.prepare('DELETE FROM localisations WHERE viewer_id = ?').run(viewerId).changes > 0;
}

async function onForget(event: ChatMessage, ctx: Context): Promise<void> {
  clearLocalisation(ctx, event.viewer.id);
  await ctx.chat.say(`It's done @${event.viewer.displayName}!`);
}

export const CLOSEST_MAX = 5;
export const CLOSEST_RADIUS_KM = 500;
const EARTH_RADIUS_KM = 6371;

/** Great-circle distance between two points, in km. */
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

async function onClosest(event: ChatMessage, ctx: Context): Promise<void> {
  const name = `@${event.viewer.displayName}`;
  const own = localisationOf(ctx, event.viewer.id);
  if (own?.latitude == null || own.longitude == null) {
    await ctx.chat.say(
      `${name}, I couldn't find you on my map... Use !from <city>, <country> to tell me your location`,
    );
    return;
  }
  const others = ctx.db
    .prepare(
      `SELECT v.display_name AS displayName, l.latitude, l.longitude
       FROM localisations l JOIN viewers v ON v.id = l.viewer_id
       WHERE l.viewer_id <> ? AND l.latitude IS NOT NULL AND l.longitude IS NOT NULL`,
    )
    .all(event.viewer.id) as { displayName: string; latitude: number; longitude: number }[];
  const closest = others
    .map((o) => ({
      name: `@${o.displayName}`,
      km: haversineKm(own.latitude!, own.longitude!, o.latitude, o.longitude),
    }))
    .filter((o) => o.km <= CLOSEST_RADIUS_KM)
    .sort((a, b) => a.km - b.km)
    .slice(0, CLOSEST_MAX)
    .map((o) => o.name);

  if (closest.length === 0) {
    await ctx.chat.say(`${name}, sorry I couldn't find anyone close to your place...`);
  } else if (closest.length === 1) {
    await ctx.chat.say(`${name}, your closest neighbour is ${closest[0]}`);
  } else {
    await ctx.chat.say(`${name}, your closest neighbours are ${closest.join(', ')}`);
  }
}

async function onWhere(event: ChatMessage, ctx: Context): Promise<void> {
  const name = `@${event.viewer.displayName}`;
  const localisation = localisationOf(ctx, event.viewer.id);
  await ctx.chat.say(
    localisation
      ? `${name} You've told me you were from ${describe(localisation)}. ` +
          'If you want me to forget your location, use !forget. ' +
          'If you want to change your location, use !from <city>, <country>'
      : `Sorry ${name} I don't know where you're from. Please use !from <city>, <country> to tell me!`,
  );
}

function knownViewer(ctx: Context, login: unknown): string {
  if (typeof login !== 'string' || login.trim() === '') throw new ToolError('login must be a string.');
  const id = viewerIdByLogin(ctx, login.trim().replace(/^@/, ''));
  if (!id) throw new ToolError(`Unknown viewer: ${login}`);
  return id;
}

/** !closest and the old bot's aliases. */
const CLOSEST_ALIASES = ['closest', 'neighbour', 'neighbor'];

/** !from, !where, !closest and !forget, and the MCP tools on localisations. */
export const localisations: Feature = {
  name: 'localisations',
  migrations: [
    {
      id: 'localisations-001',
      sql: `CREATE TABLE localisations (
        viewer_id TEXT PRIMARY KEY REFERENCES viewers (id),
        raw_text TEXT NOT NULL,
        city TEXT,
        country TEXT,
        iso2 TEXT,
        latitude REAL,
        longitude REAL,
        declared_at TEXT NOT NULL
      );`,
    },
  ],
  tools: {
    set_viewer_localisation: {
      description:
        "Sets a viewer's localisation as if they had typed !from <place>, and returns it as stored " +
        '(city, country and coordinates are null when the place is not found).',
      inputSchema: {
        type: 'object',
        properties: {
          login: { type: 'string', description: 'Twitch login of a viewer the bot has seen.' },
          place: { type: 'string', description: '<city>, <country>, <city> or <country>.' },
        },
        required: ['login', 'place'],
      },
      run(args, ctx) {
        const viewerId = knownViewer(ctx, args.login);
        if (typeof args.place !== 'string' || args.place.trim() === '') {
          throw new ToolError('place must be a non-empty string.');
        }
        setLocalisation(ctx, viewerId, args.place.trim());
        return ctx.db
          .prepare(
            `SELECT viewer_id, raw_text, city, country, iso2, latitude, longitude
             FROM localisations WHERE viewer_id = ?`,
          )
          .get(viewerId);
      },
    },
    clear_viewer_localisation: {
      description: "Erases a viewer's localisation, as !forget does. cleared is false when there was none.",
      inputSchema: {
        type: 'object',
        properties: { login: { type: 'string', description: 'Twitch login of a viewer the bot has seen.' } },
        required: ['login'],
      },
      run(args, ctx) {
        return { cleared: clearLocalisation(ctx, knownViewer(ctx, args.login)) };
      },
    },
  },
  on: {
    async chatMessage(event, ctx) {
      const cmd = command(event.text);
      if (!cmd) return;
      if (cmd.name === 'from') return onFrom(event, cmd.rest, ctx);
      // The replying commands are ignored outside a stream.
      if (!currentStream(ctx.db)) return;
      if (cmd.name === 'where') return onWhere(event, ctx);
      if (cmd.name === 'forget') return onForget(event, ctx);
      if (CLOSEST_ALIASES.includes(cmd.name)) return onClosest(event, ctx);
    },
  },
};

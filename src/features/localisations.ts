import type Database from 'better-sqlite3';
import type { ChatMessage } from '../core/events.ts';
import { ToolError, type Context, type Feature } from '../core/feature.ts';
import { parseCommand } from './commands.ts';
import { geocode, type Place } from './geocoding.ts';
import { currentStream } from './streams.ts';
import { isMod, knownViewerId, viewerByLogin } from './viewers.ts';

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

/**
 * Records (or replaces) a viewer's localisation from the text they typed,
 * declared at `declaredAt` (ISO date), and returns the place found.
 */
export function setLocalisation(db: Database.Database, viewerId: string, rawText: string, declaredAt: string): Place {
  const place = geocode(db, rawText);
  db
    .prepare(
      `INSERT INTO localisations (viewer_id, raw_text, city, country, iso2, latitude, longitude, declared_at)
       VALUES (@viewerId, @rawText, @city, @country, @iso2, @latitude, @longitude, @declaredAt)
       ON CONFLICT (viewer_id) DO UPDATE SET
         raw_text = excluded.raw_text, city = excluded.city, country = excluded.country,
         iso2 = excluded.iso2, latitude = excluded.latitude, longitude = excluded.longitude,
         declared_at = excluded.declared_at`,
    )
    .run({ viewerId, rawText, ...place, declaredAt });
  return place;
}

/**
 * Searches again the places without a city, for a better search or a new cities
 * file. A country already found is kept unless a city is.
 */
function retryLocalisations(db: Database.Database): { tried: number; cities: number; countries: number } {
  const missing = db
    .prepare('SELECT viewer_id AS viewerId, raw_text AS rawText, country FROM localisations WHERE city IS NULL')
    .all() as { viewerId: string; rawText: string; country: string | null }[];
  const update = db.prepare(
    `UPDATE localisations SET city = @city, country = @country, iso2 = @iso2, latitude = @latitude, longitude = @longitude
     WHERE viewer_id = @viewerId`,
  );
  const result = { tried: missing.length, cities: 0, countries: 0 };
  db.transaction(() => {
    for (const { viewerId, rawText, country } of missing) {
      const place = geocode(db, rawText);
      if (!place.city && (country || !place.country)) continue;
      update.run({ viewerId, ...place });
      if (place.city) result.cities++;
      else result.countries++;
    }
  })();
  return result;
}

/** The place recorded from the text typed: trimmed; undefined when too short to be a place. */
export function typedPlace(text: string): string | undefined {
  const place = text.trim();
  return place.length < 2 ? undefined : place;
}

/**
 * !from <place>, or !from @login <place> for a mod. Silent in the chat in every
 * case: a refused or unusable command records nothing, and only leaves a log.
 */
function onFrom(event: ChatMessage, rest: string, ctx: Context): void {
  const ignored = (reason: string) => ctx.log(`!from of ${event.viewer.login} ignored: ${reason}`);
  let viewerId: string | undefined = event.viewer.id;
  let text = rest;
  const target = /^@(\S+)\s*(.*)$/s.exec(rest);
  if (target) {
    if (!isMod(ctx.db, event.viewer.id)) return ignored('only a mod can name another viewer');
    viewerId = viewerByLogin(ctx.db, target[1]!)?.id;
    text = target[2]!;
  }
  const place = typedPlace(text);
  if (!viewerId) return ignored('unknown viewer');
  if (!place) return ignored('no place');
  const found = setLocalisation(ctx.db, viewerId, place, ctx.nowIso());
  const login = target ? target[1]!.toLowerCase() : event.viewer.login;
  ctx.log(`Localisation of ${login}: ${found.city ? 'city found' : found.country ? 'country found' : 'not found'}`);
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
        const viewerId = knownViewerId(ctx, args.login);
        if (typeof args.place !== 'string' || args.place.trim() === '') {
          throw new ToolError('place must be a non-empty string.');
        }
        setLocalisation(ctx.db, viewerId, args.place.trim(), ctx.nowIso());
        return ctx.db
          .prepare(
            `SELECT viewer_id, raw_text, city, country, iso2, latitude, longitude
             FROM localisations WHERE viewer_id = ?`,
          )
          .get(viewerId);
      },
    },
    retry_localisations: {
      description:
        'Searches again the place of every localisation without a city, after a better search or a new cities file. ' +
        'A country already found is kept unless a city is found. Returns how many were tried, and how many got a city, or a country they did not have.',
      inputSchema: { type: 'object', properties: {} },
      run: (_args, ctx) => retryLocalisations(ctx.db),
    },
    clear_viewer_localisation: {
      description: "Erases a viewer's localisation, as !forget does. cleared is false when there was none.",
      inputSchema: {
        type: 'object',
        properties: { login: { type: 'string', description: 'Twitch login of a viewer the bot has seen.' } },
        required: ['login'],
      },
      run(args, ctx) {
        return { cleared: clearLocalisation(ctx, knownViewerId(ctx, args.login)) };
      },
    },
  },
  on: {
    async chatMessage(event, ctx) {
      const cmd = parseCommand(event.text);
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

import { readFileSync } from 'node:fs';
import type Database from 'better-sqlite3';
import type { Feature } from '../core/feature.ts';
import { parseCsv } from '../adapters/csv.ts';

/** Lower case, without accents, punctuation reduced to single spaces. */
export function searchKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const COLUMNS = ['city', 'city_ascii', 'lat', 'lng', 'country', 'iso2', 'iso3', 'population'] as const;

/**
 * Replaces the cities table with the content of a simplemaps "World Cities
 * Database - Basic" CSV file. Returns the number of cities imported.
 */
export function importCities(db: Database.Database, csvPath: string, now: number): number {
  const [header, ...rows] = parseCsv(readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, ''));
  const index = Object.fromEntries(COLUMNS.map((name) => [name, header.indexOf(name)]));
  const absent = COLUMNS.filter((name) => index[name] < 0);
  if (absent.length > 0) throw new Error(`Missing columns in ${csvPath}: ${absent.join(', ')}`);

  const importedAt = new Date(now).toISOString();
  const insert = db.prepare(
    `INSERT INTO cities (city, city_key, ascii_key, latitude, longitude, country, country_key,
                         iso2, iso3, population, imported_at)
     VALUES (@city, @cityKey, @asciiKey, @latitude, @longitude, @country, @countryKey,
             @iso2, @iso3, @population, @importedAt)`,
  );
  db.transaction(() => {
    db.prepare('DELETE FROM cities').run();
    for (const row of rows) {
      const get = (name: (typeof COLUMNS)[number]) => row[index[name]] ?? '';
      const population = get('population') === '' ? null : Number(get('population'));
      insert.run({
        city: get('city'),
        cityKey: searchKey(get('city')),
        asciiKey: searchKey(get('city_ascii')),
        latitude: Number(get('lat')),
        longitude: Number(get('lng')),
        country: get('country'),
        countryKey: searchKey(get('country')),
        iso2: get('iso2'),
        iso3: get('iso3'),
        population,
        importedAt,
      });
    }
  })();
  return rows.length;
}

export interface Place {
  city: string | null;
  country: string | null;
  iso2: string | null;
  latitude: number | null;
  longitude: number | null;
}

const NOT_FOUND: Place = { city: null, country: null, iso2: null, latitude: null, longitude: null };

/**
 * Names mapped to the ISO 3166 alpha-2 code of their country: those the file
 * does not use, « usa », clear enough to give a country without a city, and the
 * US places whose last word is a country.
 */
const COUNTRY_ALIASES = new Map(Object.entries({
  uk: 'gb',
  england: 'gb',
  scotland: 'gb',
  wales: 'gb',
  'northern ireland': 'gb',
  usa: 'us',
  'new jersey': 'us',
  'new mexico': 'us',
  'new england': 'us',
  'south korea': 'kr',
  'north korea': 'kp',
  'czech republic': 'cz',
  bahamas: 'bs',
  gambia: 'gm',
}));

/** Countries that are also a US state: after an unknown city, they may be either. */
const AMBIGUOUS_COUNTRIES = ['georgia'];

/** Country codes that are also the code of a US state. */
const US_STATE_CODES = new Set(
  'al ar az ca co de ga id il in ky la ma md me mn mo ms mt nc ne pa sc sd tn va'.split(' '),
);

function countryCondition(key: string): { countryKey: string } {
  return { countryKey: COUNTRY_ALIASES.get(key) ?? key };
}

/**
 * Finds the place a viewer typed in !from, ignoring accents and case: the
 * city in the country, else the city alone (most populous of that name),
 * else the country alone. A lone name that is a country ("USA", "Luxembourg")
 * is read as the country, so the city of that name is only looked for there.
 * Without a comma, the last words can be the country ("paris france").
 */
export function geocode(db: Database.Database, text: string): Place {
  // "<city>, <region>, <country>": the city comes first, the country last.
  const parts = text.split(',');
  const cityKey = searchKey(parts[0]);
  if (parts.length === 1) {
    const country = findCountry(db, cityKey);
    if (country) return findCity(db, cityKey, cityKey) ?? country;
    return findCity(db, cityKey) ?? findWithoutComma(db, cityKey) ?? NOT_FOUND;
  }
  const countryKey = searchKey(parts[parts.length - 1]);
  return (
    findCity(db, cityKey, countryKey) ??
    findCity(db, cityKey) ??
    findCountry(db, countryKey) ??
    NOT_FOUND
  );
}

/**
 * "<city> <country>": the city in the country, else the country alone, longest
 * country first. An ISO code does not give a country alone: it is more often a
 * state ("los angeles ca") or a word. With a state's code, the city must be
 * more populous than any US city of that name ("toronto ca", not "richmond ca").
 */
function findWithoutComma(db: Database.Database, key: string): Place | undefined {
  const words = key.split(' ');
  let countryAlone: Place | undefined;
  for (let i = 1; i < words.length; i++) {
    const countryKey = words.slice(i).join(' ');
    const country = findCountry(db, countryKey);
    if (!country) continue;
    const cityKey = words.slice(0, i).join(' ').replace(/ the$/, '');
    const city = findCity(db, cityKey, countryKey);
    if (city && US_STATE_CODES.has(countryKey) && hasLargerUsCity(db, cityKey, countryKey)) continue;
    if (city) return city;
    const isName = COUNTRY_ALIASES.has(countryKey) || countryKey === searchKey(country.country!);
    if (isName && !AMBIGUOUS_COUNTRIES.includes(countryKey)) countryAlone ??= country;
  }
  return countryAlone;
}

/** A country, by name or ISO code, kept without coordinates. */
function findCountry(db: Database.Database, countryKey: string): Place | undefined {
  const country = db
    .prepare(
      `SELECT country, iso2 FROM cities
       WHERE country_key = @countryKey OR lower(iso2) = @countryKey OR lower(iso3) = @countryKey
       LIMIT 1`,
    )
    .get(countryCondition(countryKey)) as { country: string; iso2: string } | undefined;
  return country && { ...NOT_FOUND, ...country };
}

/** Whether the US has a more populous city of that name than the country of that code. */
function hasLargerUsCity(db: Database.Database, cityKey: string, countryCode: string): boolean {
  const largest = db
    .prepare(
      `SELECT lower(iso2) FROM cities
       WHERE (city_key = @cityKey OR ascii_key = @cityKey) AND lower(iso2) IN ('us', @countryCode)
       ORDER BY population IS NULL, population DESC LIMIT 1`,
    )
    .pluck()
    .get({ cityKey, countryCode });
  return largest === 'us';
}

/** The most populous city of that name, in that country when one is given. */
function findCity(db: Database.Database, cityKey: string, countryKey?: string): Place | undefined {
  return db
    .prepare(
      `SELECT city, country, iso2, latitude, longitude FROM cities
       WHERE (city_key = @cityKey OR ascii_key = @cityKey)
         AND (@countryKey IS NULL OR country_key = @countryKey
              OR lower(iso2) = @countryKey OR lower(iso3) = @countryKey)
       ORDER BY population IS NULL, population DESC LIMIT 1`,
    )
    .get({ cityKey, ...(countryKey === undefined ? { countryKey: null } : countryCondition(countryKey)) }) as
      | Place
      | undefined;
}

/** The cities table, filled by the import command (README, « Importer les villes »). */
export const geocoding: Feature = {
  name: 'geocoding',
  migrations: [
    {
      id: 'geocoding-001',
      sql: `CREATE TABLE cities (
        id INTEGER PRIMARY KEY,
        city TEXT NOT NULL,
        city_key TEXT NOT NULL,
        ascii_key TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        country TEXT NOT NULL,
        country_key TEXT NOT NULL,
        iso2 TEXT NOT NULL,
        iso3 TEXT NOT NULL,
        population INTEGER,
        imported_at TEXT NOT NULL
      );
      CREATE INDEX cities_city_key ON cities (city_key);
      CREATE INDEX cities_ascii_key ON cities (ascii_key);
      CREATE INDEX cities_country_key ON cities (country_key);`,
    },
    {
      id: 'geocoding-002',
      sql: `CREATE INDEX cities_iso2 ON cities (lower(iso2));
      CREATE INDEX cities_iso3 ON cities (lower(iso3));`,
    },
  ],
};

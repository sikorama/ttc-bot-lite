import { readFileSync } from 'node:fs';
import type Database from 'better-sqlite3';
import type { Feature } from '../core/feature.ts';

/** Lower case, without accents, punctuation reduced to single spaces. */
export function searchKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Parses CSV text (RFC 4180: quoted fields, doubled quotes, commas and newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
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

/** Country names the file does not use, mapped to their ISO 3166 alpha-2 code. */
const COUNTRY_ALIASES: Record<string, string> = {
  uk: 'gb',
  england: 'gb',
  scotland: 'gb',
  wales: 'gb',
  'northern ireland': 'gb',
};

function countryCondition(key: string): { countryKey: string } {
  return { countryKey: COUNTRY_ALIASES[key] ?? key };
}

/**
 * Finds the place a viewer typed in !from, ignoring accents and case: the
 * city in the country, else the city alone (most populous of that name),
 * else the country alone. A lone name that is a country ("USA", "Luxembourg")
 * is read as the country, so the city of that name is only looked for there.
 */
export function geocode(db: Database.Database, text: string): Place {
  // "<city>, <region>, <country>": the city comes first, the country last.
  const parts = text.split(',');
  const cityKey = searchKey(parts[0]);
  if (parts.length === 1) {
    const country = findCountry(db, cityKey);
    if (country) return findCity(db, cityKey, cityKey) ?? country;
    return findCity(db, cityKey) ?? NOT_FOUND;
  }
  const countryKey = searchKey(parts[parts.length - 1]);
  return (
    findCity(db, cityKey, countryKey) ??
    findCity(db, cityKey) ??
    findCountry(db, countryKey) ??
    NOT_FOUND
  );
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
  ],
};

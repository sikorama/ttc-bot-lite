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

const COLUMNS = ['city', 'city_ascii', 'lat', 'lng', 'country', 'iso2', 'iso3', 'admin_name', 'population'] as const;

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
                         iso2, iso3, region_key, population, imported_at)
     VALUES (@city, @cityKey, @asciiKey, @latitude, @longitude, @country, @countryKey,
             @iso2, @iso3, @regionKey, @population, @importedAt)`,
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
        regionKey: searchKey(get('admin_name')),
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
  korea: 'kr',
  czech: 'cz',
  'slovak republic': 'sk',
  netherland: 'nl',
  america: 'us',
  'u s': 'us',
}));

/** Country names in the languages the viewers write in, mapped to their ISO code. */
const TRANSLATED_COUNTRIES = new Map<string, string>();
for (const language of ['de', 'fr', 'es', 'pt', 'it', 'nl']) {
  const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' });
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  for (const code of letters.flatMap((a) => letters.map((b) => a + b))) {
    // Codes of former countries (DD, SU) are turned into today's.
    const current = new Intl.Locale(`und-${code}`).region;
    const name = current === code ? names.of(code) : undefined;
    if (name) TRANSLATED_COUNTRIES.set(searchKey(name), code.toLowerCase());
  }
}

/** Cities the file names in English, as viewers from there write them. */
const CITY_ALIASES = new Map(Object.entries({
  'new york city': 'new york',
  nyc: 'new york',
  lisboa: 'lisbon',
  oporto: 'porto',
  bruxelles: 'brussels',
  anvers: 'antwerp',
  geneve: 'geneva',
  firenze: 'florence',
  roma: 'rome',
  milano: 'milan',
  napoli: 'naples',
  torino: 'turin',
  venezia: 'venice',
  munchen: 'munich',
  koln: 'cologne',
  wien: 'vienna',
  praha: 'prague',
  warszawa: 'warsaw',
  kiev: 'kyiv',
}));

/** Region codes viewers use, by country; the file only has the names. */
const REGION_CODES: Record<string, Record<string, string>> = {
  us: {
    al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california', co: 'colorado', ct: 'connecticut',
    de: 'delaware', dc: 'district of columbia', fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho', il: 'illinois',
    in: 'indiana', ia: 'iowa', ks: 'kansas', ky: 'kentucky', la: 'louisiana', me: 'maine', md: 'maryland',
    ma: 'massachusetts', mi: 'michigan', mn: 'minnesota', ms: 'mississippi', mo: 'missouri', mt: 'montana',
    ne: 'nebraska', nv: 'nevada', nh: 'new hampshire', nj: 'new jersey', nm: 'new mexico', ny: 'new york',
    nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma', or: 'oregon', pa: 'pennsylvania',
    ri: 'rhode island', sc: 'south carolina', sd: 'south dakota', tn: 'tennessee', tx: 'texas', ut: 'utah',
    vt: 'vermont', va: 'virginia', wa: 'washington', wv: 'west virginia', wi: 'wisconsin', wy: 'wyoming',
  },
  ca: {
    ab: 'alberta', bc: 'british columbia', mb: 'manitoba', nb: 'new brunswick', nl: 'newfoundland and labrador',
    ns: 'nova scotia', on: 'ontario', pe: 'prince edward island', qc: 'quebec', sk: 'saskatchewan',
  },
  br: {
    ac: 'acre', al: 'alagoas', ap: 'amapa', am: 'amazonas', ba: 'bahia', ce: 'ceara', df: 'distrito federal',
    es: 'espirito santo', go: 'goias', ma: 'maranhao', mt: 'mato grosso', ms: 'mato grosso do sul', mg: 'minas gerais',
    pa: 'para', pb: 'paraiba', pr: 'parana', pe: 'pernambuco', pi: 'piaui', rj: 'rio de janeiro',
    rn: 'rio grande do norte', rs: 'rio grande do sul', ro: 'rondonia', rr: 'roraima', sc: 'santa catarina',
    sp: 'sao paulo', se: 'sergipe', to: 'tocantins',
  },
};

const US_STATES = new Set(Object.values(REGION_CODES.us!));

/** The US states that viewers name for the state, not for the smaller cities of that name. */
const STATES_NOT_CITIES = new Set([...US_STATES].filter((state) => state !== 'new york' && state !== 'washington'));

/**
 * Countries whose region alone gives the country. Elsewhere, too many regions
 * are ordinary words: Pool in Congo, Bay in Somalia, Van in Turkey.
 */
const REGION_COUNTRIES = ['US', 'BR', 'CA', 'AU', 'DE', 'ES', 'FR', 'IT', 'AR'];
/** The same, when the region is the whole text: « hold the mayo » is not in Ireland. */
const LONE_REGION_COUNTRIES = [...REGION_COUNTRIES, 'GB', 'IE', 'PT', 'CH', 'NL', 'BE', 'AT'];

/**
 * Countries whose name is also something else: a US state, the start of a
 * city's name ("jersey city"), or an English word, for a translated name
 * ("rhode island"). They do not give a country without its city.
 */
const AMBIGUOUS_COUNTRIES = ['georgia', 'jersey', 'island', 'chili', 'grenade', 'maurice'];

/** Country codes that are also the code of a US state. */
const US_STATE_CODES = new Set(
  'al ar az ca co de ga id il in ky la ma md me mn mo ms mt nc ne pa sc sd tn va'.split(' '),
);

/** The ISO code of a country name the file does not use. A translated one gives way to a city: « Franca », « Granada ». */
function countryAlias(db: Database.Database, key: string): string | undefined {
  const translated = TRANSLATED_COUNTRIES.get(key);
  return COUNTRY_ALIASES.get(key) ?? (translated && !isCityName(db, key) ? translated : undefined);
}

function isCityName(db: Database.Database, key: string): boolean {
  return db.prepare('SELECT 1 FROM cities WHERE city_key = @key OR ascii_key = @key LIMIT 1').get({ key }) !== undefined;
}

function countryCondition(db: Database.Database, key: string): { countryKey: string } {
  return { countryKey: countryAlias(db, key) ?? key };
}

/**
 * Finds the place a viewer typed in !from, ignoring accents and case: the
 * city in the country, else the city alone (most populous of that name),
 * else the country alone. A lone name that is a country ("USA", "Luxembourg")
 * is read as the country, so the city of that name is only looked for there.
 * Without a comma, the last words can be the country ("paris france"). When
 * that gives no city, a region is looked for ("austin tx"), then a country
 * written first ("germany, berlin").
 */
export function geocode(db: Database.Database, text: string): Place {
  // "usa !show": a command typed on the same line.
  const typed = text.replace(/\s+!\s*[a-z].*$/is, '');
  const key = searchKey(typed);
  if (key === '') return NOT_FOUND;
  const parts = typed.split(',').map(searchKey).filter(Boolean);
  const place = findByCommas(db, parts) ?? findCityThenCountry(db, parts);
  if (place?.city) return place;
  const words = key.split(' ');
  const inRegion = findInRegion(db, words);
  if (inRegion?.city) return inRegion;
  const countryFirst = findCountryFirst(db, typed, words);
  if (countryFirst?.city) return countryFirst;
  // Typed after a comma, a region is no ordinary word: "palolem, goa".
  const lastRegion = parts.length > 1 ? countryOfRegion(db, parts[parts.length - 1]!) : undefined;
  return place ?? inRegion ?? countryFirst ?? lastRegion ?? NOT_FOUND;
}

/**
 * "<city>, <region>" ("Paris, Texas"), or the region first, with or without the
 * country after them. A country that has the city comes before a region
 * ("Toronto, CA"), unless its code is a state's with a larger city of that name.
 */
function findByCommas(db: Database.Database, parts: string[]): Place | undefined {
  if (parts.length < 2) return undefined;
  const [first, second] = parts as [string, string];
  const last = withoutArticle(parts[parts.length - 1]!);
  const country = parts.length > 2 ? findCountry(db, last) : undefined;
  if (parts.length > 2 && !country) return undefined;
  if (parts.length === 2 && findCity(db, first, last) && !(US_STATE_CODES.has(last) && hasLargerUsCity(db, first, last))) {
    return undefined;
  }
  const iso2 = country?.iso2 ?? null;
  return findCityInRegion(db, first, second, iso2) ?? findCityInRegion(db, second, first, iso2);
}

/** "the netherlands" is "netherlands" in the file. */
function withoutArticle(key: string): string {
  return key.replace(/^the /, '');
}

function findCityThenCountry(db: Database.Database, parts: string[]): Place | undefined {
  // "<city>, <region>, <country>": the city comes first, the country last.
  const cityKey = parts[0]!;
  if (parts.length === 1) {
    const country = findCountry(db, cityKey);
    if (country) return findCity(db, cityKey, cityKey) ?? country;
    return findCity(db, cityKey) ?? findWithoutComma(db, cityKey);
  }
  const countryKey = withoutArticle(parts[parts.length - 1]!);
  const firstCountry = withoutArticle(cityKey);
  return (
    findCity(db, cityKey, countryKey) ??
    // "usa, texas" is not the city of Usa, in Japan.
    findCity(db, cityKey, isCountry(db, firstCountry) ? firstCountry : undefined) ??
    findCountry(db, countryKey)
  );
}

/**
 * "<city> <region>", with or without the country after it, or "<region> <city>":
 * the city in that region, else the country of the region.
 */
function findInRegion(db: Database.Database, words: string[]): Place | undefined {
  for (let end = words.length; end > 0; end--) {
    const country = end < words.length ? findCountry(db, words.slice(end).join(' ')) : undefined;
    if (end < words.length && !country) continue;
    for (let i = 1; i < end; i++) {
      const city = findCityInRegion(db, words.slice(0, i).join(' '), words.slice(i, end).join(' '), country?.iso2 ?? null);
      if (city) return city;
    }
  }
  for (let i = 1; i < words.length; i++) {
    const region = words.slice(0, i).join(' ');
    // A code first is more often a word: "in austin".
    const city = region.length > 2 ? findCityInRegion(db, words.slice(i).join(' '), region, null) : undefined;
    if (city) return city;
  }
  for (let i = 0; i < words.length; i++) {
    const country = countryOfRegion(db, words.slice(i).join(' '), i === 0 ? LONE_REGION_COUNTRIES : REGION_COUNTRIES);
    if (country) return country;
  }
  return undefined;
}

function findCityInRegion(db: Database.Database, cityKey: string, region: string, iso2: string | null): Place | undefined {
  const codes = Object.entries(REGION_CODES).flatMap(([country, regions]) =>
    Object.hasOwn(regions, region) ? [{ country, regionKey: regions[region]! }] : [],
  );
  const find = db.prepare(
    `SELECT city, country, iso2, latitude, longitude FROM cities
     WHERE (city_key = @cityKey OR ascii_key = @cityKey) AND region_key = @regionKey
       AND (@iso2 IS NULL OR iso2 = @iso2)
     ORDER BY population IS NULL, population DESC LIMIT 1`,
  );
  for (const name of [cityKey, CITY_ALIASES.get(cityKey)]) {
    if (name === undefined) continue;
    const byName = find.get({ cityKey: name, regionKey: region, iso2 }) as Place | undefined;
    if (byName) return byName;
    for (const { country, regionKey } of codes) {
      if (iso2 !== null && iso2.toLowerCase() !== country) continue;
      const byCode = find.get({ cityKey: name, regionKey, iso2: country.toUpperCase() }) as Place | undefined;
      if (byCode) return byCode;
    }
  }
  return undefined;
}

/**
 * The country of a region, by its name: the US for a state, else the only
 * country with a region of that name, when it is one of those given, if any.
 */
function countryOfRegion(db: Database.Database, regionKey: string, among?: string[]): Place | undefined {
  if (AMBIGUOUS_COUNTRIES.includes(regionKey)) return undefined;
  if (US_STATES.has(regionKey)) return findCountry(db, 'us');
  const countries = db
    .prepare('SELECT DISTINCT country, iso2 FROM cities WHERE region_key = ? LIMIT 2')
    .all(regionKey) as { country: string; iso2: string }[];
  const [country] = countries;
  return countries.length === 1 && (!among || among.includes(country!.iso2)) ? { ...NOT_FOUND, ...country! } : undefined;
}

/**
 * "<country> <region> <city>": the city in that region, else the last part that
 * is a city of that country, else the country alone. An ISO code does not count as a country here.
 */
function findCountryFirst(db: Database.Database, text: string, typedWords: string[]): Place | undefined {
  const words = typedWords[0] === 'the' ? typedWords.slice(1) : typedWords;
  for (let i = words.length - 1; i > 0; i--) {
    const countryKey = words.slice(0, i).join(' ');
    const country = findCountry(db, countryKey);
    if (!country || !isCountryName(db, countryKey, country)) continue;
    const rest = words.slice(i);
    for (let j = 1; j < rest.length; j++) {
      const [start, end] = [rest.slice(0, j).join(' '), rest.slice(j).join(' ')];
      const city = findCityInRegion(db, end, start, country.iso2) ?? findCityInRegion(db, start, end, country.iso2);
      if (city) return city;
    }
    const parts = text.split(/[,/;]|\s-\s/).map(searchKey).filter(Boolean);
    const candidates =
      parts.length > 1 ? parts.slice(1).reverse() : rest.map((_, from) => rest.slice(from).join(' '));
    for (const candidate of candidates) {
      const city = findCity(db, candidate, countryKey);
      if (city) return city;
    }
    return AMBIGUOUS_COUNTRIES.includes(countryKey) ? undefined : country;
  }
  return undefined;
}

/** Whether a text is the name of a country. */
function isCountry(db: Database.Database, key: string): boolean {
  const country = findCountry(db, key);
  return country !== undefined && isCountryName(db, key, country);
}

/** Whether a key found as a country is its name, not its ISO code. */
function isCountryName(db: Database.Database, key: string, country: Place): boolean {
  return countryAlias(db, key) !== undefined || key === searchKey(country.country!);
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
    if (isCountryName(db, countryKey, country) && !AMBIGUOUS_COUNTRIES.includes(countryKey)) countryAlone ??= country;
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
    .get(countryCondition(db, countryKey)) as { country: string; iso2: string } | undefined;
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
  // "florida" is the state, not the city in Cuba, unless that country is given.
  if (STATES_NOT_CITIES.has(cityKey) && (!countryKey || findCountry(db, countryKey)?.iso2 === 'US')) return undefined;
  const city = findCityNamed(db, cityKey, countryKey);
  const alias = CITY_ALIASES.get(cityKey);
  return city ?? (alias === undefined ? undefined : findCityNamed(db, alias, countryKey));
}

function findCityNamed(db: Database.Database, cityKey: string, countryKey?: string): Place | undefined {
  return db
    .prepare(
      `SELECT city, country, iso2, latitude, longitude FROM cities
       WHERE (city_key = @cityKey OR ascii_key = @cityKey)
         AND (@countryKey IS NULL OR country_key = @countryKey
              OR lower(iso2) = @countryKey OR lower(iso3) = @countryKey)
       ORDER BY population IS NULL, population DESC LIMIT 1`,
    )
    .get({ cityKey, ...(countryKey === undefined ? { countryKey: null } : countryCondition(db, countryKey)) }) as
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
    {
      id: 'geocoding-003',
      // Empty until the cities file is imported again: regions are then not looked for.
      sql: `ALTER TABLE cities ADD COLUMN region_key TEXT;
      CREATE INDEX cities_region_key ON cities (region_key);`,
    },
  ],
};

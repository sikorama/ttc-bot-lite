import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolError, ToolResultWithImages } from '../../src/core/feature.ts';
import { importCities } from '../../src/features/geocoding.ts';
import { startTestCore, type TestBot } from '../support/harness.ts';

const SAMPLE = fileURLToPath(new URL('../fixtures/worldcities-sample.csv', import.meta.url));

interface Cell {
  latitude: number;
  longitude: number;
  viewers: number;
}

interface WorldSummary {
  viewers: number;
  countries: number;
  cells: Cell[];
  cityNames: string[];
}

interface Preview {
  views: { view: string; summary: WorldSummary; svg?: string }[];
  images: { name: string; mimeType: string; data: Buffer }[];
}

async function botWithCities() {
  const bot = await startTestCore();
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  return bot;
}

/** A viewer who declares `place` with !from. */
async function from(bot: TestBot, login: string, place: string): Promise<void> {
  await bot.message({ id: `id-${login}`, login }, `!from ${place}`);
}

async function preview(bot: TestBot, args: Record<string, unknown> = {}): Promise<Preview> {
  const result = await bot.core.callTool('preview_localisation_images', args);
  assert.ok(result instanceof ToolResultWithImages);
  return { ...(result.json as Omit<Preview, 'images'>), images: result.images };
}

test('the world map groups the localisations by 2° cells, at the barycentre of their viewers, most viewers first then north first', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'Besançon, France'); // 47.24, 6.02
  await from(bot, 'bob', 'Pontarlier, France'); // 46.91, 6.35: same cell as Besançon
  await from(bot, 'carol', 'Dijon, France'); // 47.32, 5.02: the cell to the west
  await from(bot, 'dave', 'Montréal, Canada');

  const { views } = await preview(bot, { views: ['world'] });

  assert.deepEqual(
    views.map((v) => v.view),
    ['world'],
  );
  assert.deepEqual(views[0]!.summary.cells, [
    { latitude: 47.07, longitude: 6.19, viewers: 2 },
    { latitude: 47.32, longitude: 5.02, viewers: 1 },
    { latitude: 45.51, longitude: -73.56, viewers: 1 },
  ]);
  assert.equal(views[0]!.summary.viewers, 4);
  assert.equal(views[0]!.summary.countries, 2);
});

test('the world map leaves out the ignored bots and the localisations without coordinates', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'London, United Kingdom');
  await from(bot, 'bob', 'France'); // a country alone: no coordinates
  await from(bot, 'carol', 'Minas Tirith, Gondor'); // not found
  await from(bot, 'Erin', 'Paris, France');
  await bot.core.callTool('add_ignored_bot', { login: 'erin' });

  const { views } = await preview(bot, { views: ['world'] });

  assert.deepEqual(views[0]!.summary.cells, [{ latitude: 51.51, longitude: -0.13, viewers: 1 }]);
  assert.equal(views[0]!.summary.viewers, 1);
  assert.equal(views[0]!.summary.countries, 1);
});

test('views lists the views to produce, all of them when absent; an unknown view or an empty list is refused', async () => {
  const bot = await botWithCities();

  assert.deepEqual(
    (await preview(bot)).views.map((v) => v.view),
    ['world', 'europe', 'north_america', 'south_america', 'countries'],
  );
  await assert.rejects(preview(bot, { views: ['world', 'moon'] }), (e: Error) => {
    assert.ok(e instanceof ToolError);
    assert.match(e.message, /moon/);
    return true;
  });
  await assert.rejects(preview(bot, { views: [] }), ToolError);
  await assert.rejects(preview(bot, { views: 'world' }), ToolError);
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Width in pixels read from the PNG header (IHDR). */
function pngWidth(png: Buffer): number {
  return png.readUInt32BE(16);
}

test('the preview returns each view as a PNG 3200 px wide, and posts nothing', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'Besançon, France');
  await from(bot, 'bob', 'São Paulo, Brazil');

  const { images } = await preview(bot);

  assert.deepEqual(
    images.map((i) => [i.name, i.mimeType]),
    [
      ['world.png', 'image/png'],
      ['europe.png', 'image/png'],
      ['north_america.png', 'image/png'],
      ['south_america.png', 'image/png'],
      ['countries.png', 'image/png'],
    ],
  );
  for (const { data } of images) {
    assert.deepEqual(data.subarray(0, 8), PNG_SIGNATURE);
    assert.equal(pngWidth(data), 3200);
  }
  assert.deepEqual(bot.discord.sent, []);
});

test('the preview returns the SVG of each view only when svg is true', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'Besançon, France');

  const without = await preview(bot, { views: ['world', 'countries'] });
  const withSvg = await preview(bot, { views: ['world', 'countries'], svg: true });

  assert.deepEqual(
    without.views.map((v) => 'svg' in v),
    [false, false],
  );
  assert.deepEqual(
    withSvg.views.map((v) => v.svg?.startsWith('<svg')),
    [true, true],
  );
  assert.equal(without.images.length, 2);
  await assert.rejects(preview(bot, { svg: 'yes' }), ToolError);
});

test('a map without any viewer is still produced', async () => {
  const bot = await botWithCities();

  const { views, images } = await preview(bot, { views: ['world'] });

  assert.deepEqual(views[0]!.summary.cells, []);
  assert.equal(views[0]!.summary.viewers, 0);
  assert.equal(pngWidth(images[0]!.data), 3200);
});

test('a regional map groups by 0.5° cells and leaves out the localisations outside its bounds', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'Besançon, France'); // 47.24, 6.02
  await from(bot, 'bob', 'Besançon, France');
  await from(bot, 'carol', 'Pontarlier, France'); // 46.91, 6.35: the cell to the south at 0.5°
  await from(bot, 'dave', 'Montréal, Canada');
  await from(bot, 'erin', 'São Paulo, Brazil');

  const { views } = await preview(bot, { views: ['europe', 'north_america', 'south_america'] });

  assert.deepEqual(
    views.map((v) => [v.view, v.summary.viewers, v.summary.cells]),
    [
      [
        'europe',
        3,
        [
          { latitude: 47.24, longitude: 6.02, viewers: 2 },
          { latitude: 46.91, longitude: 6.35, viewers: 1 },
        ],
      ],
      ['north_america', 1, [{ latitude: 45.51, longitude: -73.56, viewers: 1 }]],
      ['south_america', 1, [{ latitude: -23.55, longitude: -46.63, viewers: 1 }]],
    ],
  );
});

/** A gazetteer holding only these cities, as [name, latitude, longitude]. */
function importOnly(bot: TestBot, cities: [string, number, number][]): void {
  const dir = mkdtempSync(join(tmpdir(), 'ttc-bot-cities-'));
  const csv = join(dir, 'cities.csv');
  writeFileSync(
    csv,
    [
      '"city","city_ascii","lat","lng","country","iso2","iso3","admin_name","population"',
      ...cities.map(([name, lat, lng]) => `"${name}","${name}","${lat}","${lng}","Europe","EU","EUR","","1000"`),
    ].join('\n'),
  );
  importCities(bot.db, csv, bot.clock.now());
  rmSync(dir, { recursive: true });
}

test('a regional map names the city with most viewers of each of its 8 most populated cells', async () => {
  const bot = await startTestCore();
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  importOnly(bot, [
    ['Madrid', 40.42, -3.7],
    ['Rome', 41.89, 12.48],
    ['Berlin', 52.52, 13.4],
    ['London', 51.51, -0.13],
    ['Paris', 48.86, 2.35],
    ['Saint-Denis', 48.94, 2.36], // the cell of Paris
    ['Oslo', 59.91, 10.75],
    ['Athens', 37.98, 23.73],
    ['Warsaw', 52.23, 21.01],
    ['Dublin', 53.35, -6.26],
  ]);
  const viewers: [string, number][] = [
    ['Madrid', 9],
    ['Rome', 8],
    ['Berlin', 7],
    ['London', 6],
    ['Saint-Denis', 2],
    ['Paris', 3],
    ['Oslo', 4],
    ['Athens', 3],
    ['Warsaw', 2],
    ['Dublin', 1],
  ];
  for (const [city, count] of viewers) {
    for (let i = 0; i < count; i++) await from(bot, `${city}-${i}`, city);
  }

  const { views } = await preview(bot, { views: ['europe'] });

  assert.deepEqual(views[0]!.summary.cityNames, [
    'Madrid',
    'Rome',
    'Berlin',
    'London',
    'Paris',
    'Oslo',
    'Athens',
    'Warsaw',
  ]);
});

test('a city name that would overlap a name already placed is left out', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'Besançon, France');
  await from(bot, 'bob', 'Besançon, France');
  await from(bot, 'carol', 'Pontarlier, France'); // a cell of its own, but its name would cover Besançon's

  const { views } = await preview(bot, { views: ['europe'] });

  assert.equal(views[0]!.summary.cells.length, 2);
  assert.deepEqual(views[0]!.summary.cityNames, ['Besançon']);
});

test('a region without any viewer is still produced', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'Montréal, Canada');

  const { views, images } = await preview(bot, { views: ['europe'] });

  assert.deepEqual(views[0]!.summary.cells, []);
  assert.deepEqual(views[0]!.summary.cityNames, []);
  assert.equal(pngWidth(images[0]!.data), 3200);
});

interface CountryBar {
  country: string;
  viewers: number;
}

interface CountriesSummary {
  viewers: number;
  countries: number;
  top: CountryBar[];
  others: { countries: number; viewers: number } | null;
}

/** A gazetteer of one city per country, `Land A` to `Land <last>`, each a known country. */
function importLands(bot: TestBot, count: number): string[] {
  const lands = Array.from({ length: count }, (_, i) => `Land ${String.fromCharCode(65 + i)}`);
  const dir = mkdtempSync(join(tmpdir(), 'ttc-bot-lands-'));
  const csv = join(dir, 'lands.csv');
  writeFileSync(
    csv,
    [
      '"city","city_ascii","lat","lng","country","iso2","iso3","admin_name","capital","population","id"',
      ...lands.map((land, i) => {
        const letter = land.slice(-1);
        return `"Town ${i}","Town ${i}","${i}","${i}","${land}","${letter}Z","${letter}ZZ","","","1000","${i}"`;
      }),
    ].join('\n'),
  );
  importCities(bot.db, csv, bot.clock.now());
  rmSync(dir, { recursive: true });
  return lands;
}

async function countriesSummary(bot: TestBot): Promise<CountriesSummary> {
  const { views } = await preview(bot, { views: ['countries'] });
  assert.deepEqual(
    views.map((v) => v.view),
    ['countries'],
  );
  return views[0]!.summary as unknown as CountriesSummary;
}

test('the breakdown by country ranks the 20 first countries, ties by name, then groups the others', async () => {
  const bot = await botWithCities();
  importLands(bot, 23); // Land A … Land W
  await from(bot, 'w1', 'Land W');
  await from(bot, 'w2', 'Land W');
  await from(bot, 'w3', 'Land W');
  await from(bot, 'c1', 'Land C');
  await from(bot, 'c2', 'Land C');
  for (const land of 'ABDEFGHIJKLMNOPQRSTUV') await from(bot, `v${land}`, `Land ${land}`);

  const summary = await countriesSummary(bot);

  assert.deepEqual(summary.top, [
    { country: 'Land W', viewers: 3 },
    { country: 'Land C', viewers: 2 },
    ...[...'ABDEFGHIJKLMNOPQRS'].map((l) => ({ country: `Land ${l}`, viewers: 1 })),
  ]);
  assert.deepEqual(summary.others, { countries: 3, viewers: 3 }); // Land T, U and V
  assert.equal(summary.viewers, 26);
  assert.equal(summary.countries, 23);
});

test('the breakdown by country leaves out the ignored bots and the localisations without a country; no others bar when none remain', async () => {
  const bot = await botWithCities();
  await from(bot, 'alice', 'Besançon, France');
  await from(bot, 'bob', 'France'); // a country alone counts
  await from(bot, 'carol', 'Minas Tirith, Gondor'); // not found: no country
  await from(bot, 'dave', 'Tokyo, Japan');
  await from(bot, 'Erin', 'Tokyo, Japan');
  await bot.core.callTool('add_ignored_bot', { login: 'erin' });

  const summary = await countriesSummary(bot);

  assert.deepEqual(summary.top, [
    { country: 'France', viewers: 2 },
    { country: 'Japan', viewers: 1 },
  ]);
  assert.equal(summary.others, null);
  assert.equal(summary.viewers, 3);
  assert.equal(summary.countries, 2);
});

test('the breakdown and the maps count the countries by their ISO code, the breakdown naming each by its most frequent name', async () => {
  const bot = await startTestCore();
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  const dir = mkdtempSync(join(tmpdir(), 'ttc-bot-names-'));
  const csv = join(dir, 'cities.csv');
  writeFileSync(
    csv,
    [
      '"city","city_ascii","lat","lng","country","iso2","iso3","admin_name","population"',
      '"Boston","Boston","42.36","-71.06","United States","US","USA","","1000"',
      '"Denver","Denver","39.74","-104.99","United States","US","USA","","1000"',
      '"Austin","Austin","30.27","-97.74","USA","US","USA","","1000"',
    ].join('\n'),
  );
  importCities(bot.db, csv, bot.clock.now());
  rmSync(dir, { recursive: true });
  await from(bot, 'alice', 'Boston');
  await from(bot, 'bob', 'Denver');
  await from(bot, 'carol', 'Austin');

  const { views } = await preview(bot, { views: ['world', 'countries'] });
  const breakdown = views[1]!.summary as unknown as CountriesSummary;

  assert.deepEqual(breakdown.top, [{ country: 'United States', viewers: 3 }]);
  assert.equal(breakdown.countries, 1);
  assert.equal(views[0]!.summary.countries, 1);
});

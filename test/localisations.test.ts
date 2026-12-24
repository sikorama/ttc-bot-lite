import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importCities } from '../src/features/geocoding.ts';
import { startTestCore, type TestBot } from './support/harness.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/worldcities-sample.csv', import.meta.url));

const alice = { id: '1001', login: 'alice', displayName: 'Alice' };

async function botWithCities(start?: string) {
  const bot = await startTestCore(start);
  importCities(bot.db, SAMPLE, bot.clock.now());
  // These tests look at the commands' replies only, not at salutations.
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  return bot;
}

async function localisations(bot: TestBot) {
  return bot.sql(
    `SELECT viewer_id, raw_text, city, country, iso2, latitude, longitude
     FROM localisations ORDER BY viewer_id`,
  );
}

test('!from <city>, <country> records the city found in the imported file, without a chat reply', async () => {
  const bot = await botWithCities();

  await bot.message(alice, '!from Besançon, France');

  assert.deepEqual(await localisations(bot), [
    {
      viewer_id: '1001',
      raw_text: 'Besançon, France',
      city: 'Besançon',
      country: 'France',
      iso2: 'FR',
      latitude: 47.24,
      longitude: 6.02,
    },
  ]);
  assert.deepEqual(bot.chat.sent, []);
});

test('!from <city> alone takes the most populous city of that name, all countries', async () => {
  const bot = await botWithCities();

  await bot.message(alice, '!from Paris');
  await bot.message({ id: '1002', login: 'bob' }, '!from london');

  assert.deepEqual(
    (await localisations(bot)).map((l) => [l.city, l.iso2, l.latitude]),
    [
      ['Paris', 'FR', 48.8567],
      ['London', 'GB', 51.5072],
    ],
  );
});

test('!from <country> alone keeps the country and its code, without coordinates', async () => {
  const bot = await botWithCities();

  await bot.message(alice, '!from france');
  await bot.message({ id: '1002', login: 'bob' }, '!from USA');
  await bot.message({ id: '1003', login: 'carol' }, '!from Atlantis, Brazil');

  assert.deepEqual(
    (await localisations(bot)).map((l) => [l.city, l.country, l.iso2, l.latitude, l.longitude]),
    [
      [null, 'France', 'FR', null, null],
      [null, 'United States', 'US', null, null],
      [null, 'Brazil', 'BR', null, null],
    ],
  );
});

test('the search ignores accents and case; the raw text is kept as typed', async () => {
  const bot = await botWithCities();

  await bot.message(alice, '!from besancon, FRANCE');
  await bot.message({ id: '1002', login: 'bob' }, '!from SÃO PAULO');
  await bot.message({ id: '1003', login: 'carol' }, '!from Montréal, Québec, Canada');

  assert.deepEqual(
    (await localisations(bot)).map((l) => [l.raw_text, l.city, l.iso2]),
    [
      ['besancon, FRANCE', 'Besançon', 'FR'],
      ['SÃO PAULO', 'São Paulo', 'BR'],
      ['Montréal, Québec, Canada', 'Montréal', 'CA'],
    ],
  );
});

test('a place not found is kept as raw text, with no country and no coordinates', async () => {
  const bot = await botWithCities();

  await bot.message(alice, '!from Minas Tirith, Gondor');

  assert.deepEqual(await localisations(bot), [
    {
      viewer_id: '1001',
      raw_text: 'Minas Tirith, Gondor',
      city: null,
      country: null,
      iso2: null,
      latitude: null,
      longitude: null,
    },
  ]);
});

test('a new !from replaces the previous localisation, outside a stream as during one', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Paris, France');
  await bot.observe(true);

  await bot.message(alice, '!from Lyon');

  assert.deepEqual(
    (await localisations(bot)).map((l) => [l.raw_text, l.city]),
    [['Lyon', 'Lyon']],
  );
  assert.deepEqual(bot.chat.sent, []);
});

test("a mod can declare a known viewer's localisation with !from @viewer", async () => {
  const bot = await botWithCities();
  const bob = { id: '1002', login: 'bob', displayName: 'Bob' };
  const modo = { id: '2000', login: 'modo', badges: ['moderator'] };
  await bot.message(bob, 'hello');

  await bot.message(modo, '!from @Bob Dijon, France');

  assert.deepEqual(
    (await localisations(bot)).map((l) => [l.viewer_id, l.raw_text, l.city]),
    [['1002', 'Dijon, France', 'Dijon']],
  );
  assert.deepEqual(bot.chat.sent, []);
});

test("a viewer who is not a mod cannot declare someone else's localisation", async () => {
  const bot = await botWithCities();
  await bot.message({ id: '1002', login: 'bob' }, 'hello');

  await bot.message(alice, '!from @bob Dijon');

  assert.deepEqual(await localisations(bot), []);
  assert.deepEqual(bot.chat.sent, []);
});

test('!from @login for a login the bot has never seen records nothing', async () => {
  const bot = await botWithCities();

  await bot.message({ id: '2000', login: 'modo', badges: ['moderator'] }, '!from @nobody Dijon');

  assert.deepEqual(await localisations(bot), []);
});

test('an empty or one-letter !from records nothing', async () => {
  const bot = await botWithCities();

  await bot.message(alice, '!from');
  await bot.message(alice, '!from x');

  assert.deepEqual(await localisations(bot), []);
});

const HELP = 'If you want me to forget your location, use !forget. If you want to change your location, use !from <city>, <country>';

test('during a stream, !where recalls the localisation and points to !forget and !from', async () => {
  const bot = await botWithCities();
  const bob = { id: '1002', login: 'bob', displayName: 'Bob' };
  const carol = { id: '1003', login: 'carol', displayName: 'Carol' };
  await bot.message(alice, '!from besancon');
  await bot.message(bob, '!from Sao Paulo');
  await bot.message(carol, '!from Middle-earth');
  await bot.message({ id: '1004', login: 'dave', displayName: 'Dave' }, '!from france');
  await bot.observe(true);

  await bot.message(alice, '!where');
  await bot.message(bob, '!where');
  await bot.message(carol, '!where');
  await bot.message({ id: '1004', login: 'dave', displayName: 'Dave' }, '!where');

  assert.deepEqual(
    bot.chat.sent.map((s) => s.text),
    [
      `@Alice You've told me you were from Besançon, France (47.24°N 6.02°E). ${HELP}`,
      `@Bob You've told me you were from São Paulo, Brazil (23.55°S 46.63°W). ${HELP}`,
      `@Carol You've told me you were from Middle-earth. ${HELP}`,
      `@Dave You've told me you were from France. ${HELP}`,
    ],
  );
});

test('during a stream, !where without a localisation explains !from', async () => {
  const bot = await botWithCities();
  await bot.observe(true);

  await bot.message(alice, '!where');

  assert.deepEqual(
    bot.chat.sent.map((s) => s.text),
    ["Sorry @Alice I don't know where you're from. Please use !from <city>, <country> to tell me!"],
  );
});

test('during a stream, !forget erases the localisation and confirms it', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Paris');
  await bot.observe(true);

  await bot.message(alice, '!forget');

  assert.deepEqual(await localisations(bot), []);
  assert.deepEqual(bot.chat.sent.map((s) => s.text), ["It's done @Alice!"]);
});

test('!where, !closest and !forget are ignored outside a stream', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Paris');

  await bot.message(alice, '!where');
  await bot.message(alice, '!closest');
  await bot.message(alice, '!forget');

  assert.deepEqual(bot.chat.sent, []);
  assert.equal((await localisations(bot)).length, 1);
});

/** Declares each viewer's localisation, ids from 2001, display name = place. */
async function declare(bot: TestBot, places: string[]) {
  for (const [i, place] of places.entries()) {
    const id = String(2001 + i);
    await bot.message({ id, login: `v${id}`, displayName: place.replace(/\W/g, '') }, `!from ${place}`);
  }
}

test('during a stream, !closest lists at most 5 other viewers within 500 km, nearest first', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Besançon');
  // From Besançon: Pontarlier ~45 km, Dijon ~77, Geneva ~116, Lyon ~190,
  // Paris ~330, Marseille ~440 (6th), Nantes ~580 (too far).
  await declare(bot, ['Paris, France', 'Nantes', 'Lyon', 'Marseille', 'Geneva', 'Pontarlier', 'Dijon']);
  await bot.observe(true);

  await bot.message(alice, '!closest');

  assert.deepEqual(
    bot.chat.sent.map((s) => s.text),
    ['@Alice, your closest neighbours are @Pontarlier, @Dijon, @Geneva, @Lyon, @ParisFrance'],
  );
});

test('!closest skips viewers without coordinates and those beyond 500 km', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Besançon');
  await declare(bot, ['Nantes', 'France', 'Gondor']);
  await bot.observe(true);

  await bot.message(alice, '!closest');
  await declare(bot, ['Nantes', 'France', 'Gondor', 'Dijon']);
  await bot.message(alice, '!closest');

  assert.deepEqual(
    bot.chat.sent.map((s) => s.text),
    [
      "@Alice, sorry I couldn't find anyone close to your place...",
      '@Alice, your closest neighbour is @Dijon',
    ],
  );
});

test('!closest without coordinates of your own asks for !from', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from France');
  await declare(bot, ['Paris']);
  await bot.observe(true);

  await bot.message(alice, '!closest');

  assert.deepEqual(
    bot.chat.sent.map((s) => s.text),
    ["@Alice, I couldn't find you on my map... Use !from <city>, <country> to tell me your location"],
  );
});

test("the MCP tools change and erase a viewer's localisation, by login", async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Paris');

  const set = await bot.core.callTool('set_viewer_localisation', { login: 'Alice', place: 'London, Canada' });
  const afterSet = await localisations(bot);
  const cleared = await bot.core.callTool('clear_viewer_localisation', { login: 'alice' });

  assert.deepEqual(set, {
    viewer_id: '1001',
    raw_text: 'London, Canada',
    city: 'London',
    country: 'Canada',
    iso2: 'CA',
    latitude: 42.9836,
    longitude: -81.2497,
  });
  assert.deepEqual(afterSet, [set]);
  assert.deepEqual(cleared, { cleared: true });
  assert.deepEqual(await localisations(bot), []);
});

test('the MCP localisation tools refuse a login the bot has never seen', async () => {
  const bot = await botWithCities();

  await assert.rejects(
    bot.core.callTool('set_viewer_localisation', { login: 'nobody', place: 'Paris' }),
    /Unknown viewer: nobody/,
  );
  await assert.rejects(
    bot.core.callTool('clear_viewer_localisation', { login: 'nobody' }),
    /Unknown viewer: nobody/,
  );
});

test('importing the cities file again replaces the previous import', async () => {
  const bot = await botWithCities();

  const count = importCities(bot.db, SAMPLE, bot.clock.now());

  assert.equal(count, 42);
  assert.deepEqual(await bot.sql('SELECT count(*) AS n FROM cities'), [{ n: 42 }]);
});

test('a lone name that is a country means the country, or its city of that name', async () => {
  const bot = await botWithCities();

  await bot.message(alice, '!from USA');
  await bot.message({ id: '1002', login: 'bob' }, '!from UK');
  await bot.message({ id: '1003', login: 'carol' }, '!from Luxembourg');

  assert.deepEqual(
    (await localisations(bot)).map((l) => [l.city, l.country, l.iso2]),
    [
      [null, 'United States', 'US'],
      [null, 'United Kingdom', 'GB'],
      ['Luxembourg', 'Luxembourg', 'LU'],
    ],
  );
});

/** City and country code recorded for each text typed in !from. */
async function placesFor(bot: TestBot, typed: string[]) {
  const places: Record<string, [unknown, unknown]> = {};
  for (const text of typed) {
    await bot.message(alice, `!from ${text}`);
    const [l] = await localisations(bot);
    places[text] = [l!.city, l!.iso2];
  }
  return places;
}

test('without a comma, the last words are read as the country and the others as the city', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['paris france', 'Sao Paulo Brazil', 'paris united states', 'lyon - france', 'london uk', 'montreal ca']), {
    'paris france': ['Paris', 'FR'],
    'Sao Paulo Brazil': ['São Paulo', 'BR'],
    'paris united states': ['Paris', 'US'],
    'lyon - france': ['Lyon', 'FR'],
    'london uk': ['London', 'GB'],
    'montreal ca': ['Montréal', 'CA'],
  });
});

test('without a comma, the country alone is kept when the city is unknown', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['ile d’yeu france', 'the netherlands', 'denby village england', 'North Carolina USA']), {
    'ile d’yeu france': [null, 'FR'],
    'the netherlands': [null, 'NL'],
    'denby village england': [null, 'GB'],
    'North Carolina USA': [null, 'US'],
  });
});

test('without a comma, a US state is not taken for the country of the same name or code', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['los angeles ca', 'atlanta georgia', 'tbilisi georgia', 'clinton new jersey', 'New Jersey', 'richmond ca', 'new england']), {
    'los angeles ca': [null, null],
    'atlanta georgia': [null, null],
    'tbilisi georgia': ['Tbilisi', 'GE'],
    'clinton new jersey': [null, 'US'],
    'New Jersey': [null, 'US'],
    'richmond ca': [null, null],
    'new england': [null, 'US'],
  });
});

test('the localisations without a country are searched again on request; the others are left as they are', async () => {
  const bot = await startTestCore();
  await bot.message(alice, '!from paris france'); // no city imported yet: not found
  await bot.message({ id: '1002', login: 'bob' }, '!from my sofa');
  await bot.message({ id: '1003', login: 'carol' }, '!from the netherlands');
  const declared = await bot.sql('SELECT declared_at FROM localisations ORDER BY viewer_id');
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.message({ id: '1004', login: 'dave' }, '!from Lyon');
  const dir = mkdtempSync(join(tmpdir(), 'ttc-bot-'));
  const moved = join(dir, 'cities.csv');
  writeFileSync(moved, readFileSync(SAMPLE, 'utf8').replace('"45.7600"', '"1.0000"'));
  importCities(bot.db, moved, bot.clock.now());
  rmSync(dir, { recursive: true });
  await bot.clock.advanceMinutes(5);

  assert.deepEqual(await bot.core.callTool('retry_localisations', {}), { tried: 3, cities: 1, countries: 1 });

  assert.deepEqual(
    (await localisations(bot)).map((l) => [l.raw_text, l.city, l.iso2, l.latitude]),
    [
      ['paris france', 'Paris', 'FR', 48.8567],
      ['my sofa', null, null, null],
      ['the netherlands', null, 'NL', null],
      ['Lyon', 'Lyon', 'FR', 45.76],
    ],
  );
  assert.deepEqual((await bot.sql('SELECT declared_at FROM localisations ORDER BY viewer_id')).slice(0, 3), declared);
});

test('a word that JavaScript objects know, like « constructor », is an unknown place', async () => {
  const bot = await botWithCities();
  assert.deepEqual(await placesFor(bot, ['constructor', 'paris constructor']), {
    constructor: [null, null],
    'paris constructor': [null, null],
  });
});

test('without a comma, usual country names and a « the » before the country are understood', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['seoul south korea', 'amsterdam the netherlands', 'not telling us']), {
    'seoul south korea': ['Seoul', 'KR'],
    'amsterdam the netherlands': ['Amsterdam', 'NL'],
    'not telling us': [null, null],
  });
});

test('country names in the languages of the viewers are understood, unless a city has that name', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['Brasil', 'curitiba brasil', 'Berlin, Deutschland', 'lyon frankreich', 'franca', 'genève, suisse', 'lisboa']), {
    Brasil: [null, 'BR'],
    'curitiba brasil': ['Curitiba', 'BR'],
    'Berlin, Deutschland': ['Berlin', 'DE'],
    'lyon frankreich': ['Lyon', 'FR'],
    franca: ['Franca', 'BR'],
    'genève, suisse': ['Geneva', 'CH'],
    lisboa: ['Lisbon', 'PT'],
  });
});

test('the country can come first, then the region and the city, however they are separated', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['germany, berlin', 'france lyon', 'brasil/paraná/curitiba', 'canada - nova scotia - halifax', 'france bretagne', 'jersey shore']), {
    'germany, berlin': ['Berlin', 'DE'],
    'france lyon': ['Lyon', 'FR'],
    'brasil/paraná/curitiba': ['Curitiba', 'BR'],
    'canada - nova scotia - halifax': ['Halifax', 'CA'],
    'france bretagne': [null, 'FR'],
    'jersey shore': [null, null],
  });
});

test('a region, by name or code, tells cities of the same name apart; alone, it gives its country', async () => {
  const bot = await botWithCities();
  const latitude = async (text: string) => {
    await bot.message(alice, `!from ${text}`);
    return (await localisations(bot))[0]!.latitude;
  };

  assert.equal(await latitude('austin minnesota'), 43.6718);
  assert.equal(await latitude('Austin, TX'), 30.2672);
  assert.equal(await latitude('austin mn usa'), 43.6718);
  assert.equal(await latitude('usa/minnesota/austin'), 43.6718);
  assert.equal(await latitude('usa, austin, minnesota'), 43.6718);
  assert.deepEqual(await placesFor(bot, ['halifax nova scotia canada', 'curitiba pr brasil', 'franca sp', 'texas', 'lake milton minnesota', 'tx', 'three corners brasil', 'maryland', 'fijnaart, the netherlands']), {
    'halifax nova scotia canada': ['Halifax', 'CA'],
    'curitiba pr brasil': ['Curitiba', 'BR'],
    'franca sp': ['Franca', 'BR'],
    texas: [null, 'US'],
    'lake milton minnesota': [null, 'US'],
    tx: [null, null],
    'three corners brasil': [null, 'BR'],
    maryland: [null, 'US'],
    'fijnaart, the netherlands': [null, 'NL'],
  });
});

test('a command typed after the place is not part of it', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['usa !show', 'Berlin !show']), { 'usa !show': [null, 'US'], 'Berlin !show': ['Berlin', 'DE'] });
});

test('a localisation with only its country is searched again too, and kept unless a city is found', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from halifax nova scotia canada');
  await bot.message({ id: '1002', login: 'bob' }, '!from canada');
  bot.db.exec("UPDATE localisations SET city = NULL, latitude = NULL, longitude = NULL, country = 'Canada', iso2 = 'CA'");

  assert.deepEqual(await bot.core.callTool('retry_localisations', {}), { tried: 2, cities: 1, countries: 0 });

  assert.deepEqual((await localisations(bot)).map((l) => [l.city, l.iso2]), [['Halifax', 'CA'], [null, 'CA']]);
});

test('!from leaves a trace in the log, without the place', async () => {
  const bot = await botWithCities();
  await bot.message(alice, '!from Berlin');
  await bot.message(alice, '!from Brasil');
  await bot.message(alice, '!from my sofa');
  await bot.message(alice, '!from');
  await bot.message(alice, '!from @bob Berlin');

  assert.deepEqual(bot.logs, [
    'Localisation of alice: city found',
    'Localisation of alice: country found',
    'Localisation of alice: not found',
    '!from of alice ignored: no place',
    '!from of alice ignored: only a mod can name another viewer',
  ]);
});

test('ordinary words that are also a country or a region somewhere do not give a place', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['fantasy island', 'rhode island', 'swimming pool', 'back in the pool', '!!!', '🇧🇷🇧🇷', ', ,']), {
    'fantasy island': [null, null],
    'rhode island': [null, 'US'],
    'swimming pool': [null, null],
    'back in the pool': [null, null],
    '!!!': [null, null],
    '🇧🇷🇧🇷': [null, null],
    ', ,': [null, null],
  });
});

test('a region after a comma, or written first, tells cities of the same name apart too', async () => {
  const bot = await botWithCities();

  assert.deepEqual(await placesFor(bot, ['Halifax, Nova Scotia', 'Halifax, NS, Canada', 'Paris, Texas', 'Texas, Austin', 'texas austin', 'The Netherlands, Amsterdam', 'florida', 'Paris, France', ', Berlin, Germany']), {
    'Halifax, Nova Scotia': ['Halifax', 'CA'],
    'Halifax, NS, Canada': ['Halifax', 'CA'],
    'Paris, Texas': ['Paris', 'US'],
    'Texas, Austin': ['Austin', 'US'],
    'texas austin': ['Austin', 'US'],
    'The Netherlands, Amsterdam': ['Amsterdam', 'NL'],
    florida: [null, 'US'],
    'Paris, France': ['Paris', 'FR'],
    ', Berlin, Germany': ['Berlin', 'DE'],
  });
  await bot.message(alice, '!from Austin, MN, USA');
  assert.equal((await localisations(bot))[0]!.latitude, 43.6718);
});

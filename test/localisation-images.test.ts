import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ToolError } from '../src/core/feature.ts';
import { importCities } from '../src/features/geocoding.ts';
import { startTestCore, type TestBot } from './support/harness.ts';

const SAMPLE = fileURLToPath(new URL('./fixtures/worldcities-sample.csv', import.meta.url));

interface Cell {
  latitude: number;
  longitude: number;
  viewers: number;
}

interface WorldSummary {
  viewers: number;
  countries: number;
  cells: Cell[];
}

interface Preview {
  views: { view: string; summary: WorldSummary; svg: string }[];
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
  return (await bot.core.callTool('preview_localisation_images', args)) as Preview;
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
    ['world'],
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
    [['world.png', 'image/png']],
  );
  assert.deepEqual(images[0]!.data.subarray(0, 8), PNG_SIGNATURE);
  assert.equal(pngWidth(images[0]!.data), 3200);
  assert.deepEqual(bot.discord.sent, []);
});

test('a map without any viewer is still produced', async () => {
  const bot = await botWithCities();

  const { views, images } = await preview(bot, { views: ['world'] });

  assert.deepEqual(views[0]!.summary.cells, []);
  assert.equal(views[0]!.summary.viewers, 0);
  assert.equal(pngWidth(images[0]!.data), 3200);
});

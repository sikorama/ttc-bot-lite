import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ToolError, ToolResultWithImages } from '../../src/core/feature.ts';
import { importCities } from '../../src/features/geocoding.ts';
import { VIEW_NAMES } from '../../src/features/localisationImages/views.ts';
import { startTestCore } from '../support/harness.ts';

const SAMPLE = fileURLToPath(new URL('../fixtures/worldcities-sample.csv', import.meta.url));

async function botWithViewers() {
  const bot = await startTestCore();
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  await bot.message({ id: 'id-alice', login: 'alice' }, '!from Besançon, France');
  await bot.message({ id: 'id-bob', login: 'bob' }, '!from Montréal, Canada');
  return bot;
}

test('publishing posts one Discord message with the images of the asked views, in publication order, and the caption', async () => {
  const bot = await botWithViewers();

  await bot.core.callTool('publish_localisation_images', {
    views: [...VIEW_NAMES].reverse(),
    caption: 'Where you watch from',
  });

  assert.equal(bot.discord.posts.length, 1);
  const [post] = bot.discord.posts;
  assert.equal(post!.caption, 'Where you watch from');
  assert.deepEqual(
    post!.files.map((f) => f.name),
    VIEW_NAMES.map((v) => `${v}.png`),
  );
  assert.deepEqual(bot.discord.sent, []);
});

test('the published images are those the preview gives at the same moment', async () => {
  const bot = await botWithViewers();

  const preview = await bot.core.callTool('preview_localisation_images', { views: ['world'] });
  assert.ok(preview instanceof ToolResultWithImages);
  const { images } = preview;
  await bot.core.callTool('publish_localisation_images', { views: ['world'] });

  const [post] = bot.discord.posts;
  assert.equal(post!.caption, undefined);
  assert.deepEqual(
    post!.files.map((f) => [f.name, f.data]),
    images.map((i) => [i.name, i.data]),
  );
});

test('publishing without views posts every view', async () => {
  const bot = await botWithViewers();

  await bot.core.callTool('publish_localisation_images', {});

  assert.deepEqual(
    bot.discord.posts[0]!.files.map((f) => f.name),
    VIEW_NAMES.map((v) => `${v}.png`),
  );
});

test('a caption longer than 2000 characters is refused, and nothing is posted', async () => {
  const bot = await botWithViewers();

  await assert.rejects(
    bot.core.callTool('publish_localisation_images', { views: ['world'], caption: 'x'.repeat(2001) }),
    (error) => error instanceof ToolError && /2000/.test(error.message),
  );
  assert.deepEqual(bot.discord.posts, []);

  await bot.core.callTool('publish_localisation_images', { views: ['world'], caption: 'x'.repeat(2000) });
  assert.equal(bot.discord.posts.length, 1);
});

test('an unknown view is refused, and nothing is posted', async () => {
  const bot = await botWithViewers();

  await assert.rejects(
    bot.core.callTool('publish_localisation_images', { views: ['atlantis'] }),
    (error) => error instanceof ToolError && /atlantis/.test(error.message),
  );
  assert.deepEqual(bot.discord.posts, []);
});

test('a refusal from Discord makes the tool fail with its message', async () => {
  const bot = await botWithViewers();
  bot.discord.refuseNext('Discord webhook refused the message (HTTP 413): too large');

  await assert.rejects(
    bot.core.callTool('publish_localisation_images', { views: ['world'] }),
    (error) => error instanceof ToolError && /HTTP 413\): too large/.test(error.message),
  );
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ToolError, ToolResultWithImages } from '../../src/core/feature.ts';
import { importCities } from '../../src/features/geocoding.ts';
import { startTestCore, type TestBot } from '../support/harness.ts';

const SAMPLE = fileURLToPath(new URL('../fixtures/worldcities-sample.csv', import.meta.url));

interface Preview {
  views: { view: string; summary: { subtitle: string; viewers: number } }[];
  period?: { from: string; to: string | null; shortened: boolean };
}

/** Viewers placed with !from in November 2026, outside any stream. */
async function botWithViewers(places: Record<string, string>) {
  const bot = await startTestCore('2026-11-01T12:00:00Z');
  importCities(bot.db, SAMPLE, bot.clock.now());
  await bot.core.callTool('set_switch', { name: 'salutations', on: false });
  for (const [login, place] of Object.entries(places)) await say(bot, login, `!from ${place}`);
  return bot;
}

async function say(bot: TestBot, login: string, text = 'hello'): Promise<void> {
  await bot.message({ id: `id-${login}`, login }, text);
}

async function goTo(bot: TestBot, date: string): Promise<void> {
  await bot.clock.advance(Date.parse(date) - bot.clock.now());
}

/** A stream started at `date`, where each login writes; it is over when this returns. */
async function stream(bot: TestBot, date: string, logins: string[]): Promise<void> {
  await goTo(bot, date);
  await bot.observe(true);
  for (const login of logins) await say(bot, login);
  await bot.observe(false);
  await bot.clock.advanceMinutes(16);
  await bot.observe(false);
}

async function preview(bot: TestBot, args: Record<string, unknown>): Promise<Preview> {
  const result = await bot.core.callTool('preview_localisation_images', args);
  assert.ok(result instanceof ToolResultWithImages);
  return result.json as Preview;
}

/** Viewers counted on the breakdown by country, the quickest view to draw. */
async function counted(bot: TestBot, period: { from?: string; to?: string }): Promise<number> {
  return (await preview(bot, { views: ['countries'], ...period })).views[0]!.summary.viewers;
}

const FRANCE = 'Paris, France';

test('with a period, only the viewers with a presence in it count, each once, whenever they gave their place', async () => {
  const bot = await botWithViewers({ alice: FRANCE, bob: FRANCE, carol: FRANCE, dave: FRANCE });
  await stream(bot, '2026-12-01T20:00:00Z', ['alice', 'bob']);
  await say(bot, 'dave'); // outside any stream: no presence
  await stream(bot, '2026-12-10T20:00:00Z', ['bob', 'carol']);
  await stream(bot, '2026-12-11T20:00:00Z', ['bob']);

  assert.equal(await counted(bot, { from: '2026-12-01' }), 3);
  assert.equal(await counted(bot, { from: '2026-12-02' }), 2);
  assert.equal(await counted(bot, { from: '2026-12-01', to: '2026-12-09' }), 2);
  assert.equal(await counted(bot, {}), 4);
});

test('the period opens the subtitle of every view and is returned; without a period, nothing changes', async () => {
  const bot = await botWithViewers({ alice: FRANCE });
  await stream(bot, '2026-12-01T20:00:00Z', ['alice']);
  await goTo(bot, '2027-01-05T12:00:00Z');
  const subtitle = async (period: { from: string; to?: string }) =>
    (await preview(bot, { views: ['countries'], ...period })).views[0]!.summary.subtitle;

  const all = await preview(bot, { from: '2026-12-01' });
  assert.equal(all.views.length, 5);
  for (const { view, summary } of all.views) {
    assert.ok(summary.subtitle.startsWith('Seen in chat since Dec 1, 2026 · '), `${view}: ${summary.subtitle}`);
  }
  // Paris is on the world map, in Europe and in the breakdown, not in the Americas.
  assert.deepEqual(
    all.views.map((v) => v.summary.viewers),
    [1, 1, 0, 0, 1],
  );
  assert.deepEqual(all.period, { from: '2026-12-01', to: null, shortened: false });

  assert.equal(
    await subtitle({ from: '2026-12-01', to: '2026-12-31' }),
    'Seen in chat Dec 1 – Dec 31, 2026 · 1 viewer in 1 country',
  );
  assert.equal(
    await subtitle({ from: '2026-12-23', to: '2027-01-05' }),
    'Seen in chat Dec 23, 2026 – Jan 5, 2027 · 0 viewers in 0 countries',
  );
  assert.equal(
    await subtitle({ from: '2026-12-01', to: '2026-12-01' }),
    'Seen in chat on Dec 1, 2026 · 1 viewer in 1 country',
  );

  const without = await preview(bot, { views: ['countries'] });
  assert.equal(without.views[0]!.summary.subtitle, '1 viewer in 1 country');
  assert.equal('period' in without, false);
});

test('a period that starts before the first recorded stream is shortened to it, on the image and in the result', async () => {
  const bot = await botWithViewers({ alice: FRANCE });
  await stream(bot, '2026-12-23T21:00:00Z', ['alice']);
  await goTo(bot, '2026-12-25T12:00:00Z');

  const { views, period } = await preview(bot, { views: ['countries'], from: '2026-09-25' });

  assert.equal(views[0]!.summary.subtitle, 'Seen in chat since Dec 23, 2026 · 1 viewer in 1 country');
  assert.deepEqual(period, { from: '2026-12-23', to: null, shortened: true });
});

test('a period that ends after today is drawn up to now, on the image and in the result', async () => {
  const bot = await botWithViewers({ alice: FRANCE });
  await stream(bot, '2026-12-23T21:00:00Z', ['alice']);
  await goTo(bot, '2026-12-25T12:00:00Z');
  const asked = (to: string) => preview(bot, { views: ['countries'], from: '2026-12-23', to });

  const later = await asked('2026-12-31');
  assert.equal(later.views[0]!.summary.subtitle, 'Seen in chat since Dec 23, 2026 · 1 viewer in 1 country');
  assert.deepEqual(later.period, { from: '2026-12-23', to: null, shortened: false });

  const today = await asked('2026-12-25');
  assert.equal(today.views[0]!.summary.subtitle, 'Seen in chat Dec 23 – Dec 25, 2026 · 1 viewer in 1 country');
});

test('a stream counts whole for the UTC day it starts, the one under way included', async () => {
  const bot = await botWithViewers({ alice: FRANCE });
  await goTo(bot, '2026-12-31T23:50:00Z');
  await bot.observe(true);
  await bot.stayOnline(20);
  await say(bot, 'alice'); // January 1st

  assert.equal(await counted(bot, { from: '2026-12-31', to: '2026-12-31' }), 1);
  assert.equal(await counted(bot, { from: '2027-01-01' }), 0);
  assert.equal(await counted(bot, { from: '2026-12-31' }), 1);
});

test('the ignored bots stay out of a period, and a region without anyone in it is still produced', async () => {
  const bot = await botWithViewers({ alice: FRANCE, erin: FRANCE });
  await stream(bot, '2026-12-01T20:00:00Z', ['alice', 'erin']);
  await bot.core.callTool('add_ignored_bot', { login: 'erin' });

  const { views } = await preview(bot, { views: ['europe', 'south_america'], from: '2026-12-01' });

  assert.deepEqual(
    views.map((v) => v.summary.viewers),
    [1, 0],
  );
});

test('a period that makes no sense is refused with its reason, and nothing is posted', async () => {
  const bot = await botWithViewers({ alice: FRANCE });
  const refused = async (period: Record<string, unknown>, reason: RegExp) => {
    for (const tool of ['preview_localisation_images', 'publish_localisation_images']) {
      await assert.rejects(
        bot.core.callTool(tool, { views: ['countries'], ...period }),
        (e) => e instanceof ToolError && reason.test(e.message),
        `${tool} ${JSON.stringify(period)}`,
      );
    }
  };
  await goTo(bot, '2026-11-02T12:00:00Z');
  await refused({ from: '2026-11-01' }, /no stream is recorded/i);

  await stream(bot, '2026-12-23T21:00:00Z', ['alice']);
  await goTo(bot, '2026-12-25T12:00:00Z');
  await refused({ from: '2026-12' }, /from must be a date, YYYY-MM-DD/);
  await refused({ from: 20261201 }, /from must be a date/);
  await refused({ from: '2026-02-30' }, /from must be a date/);
  await refused({ from: '2026-12-23', to: 'today' }, /to must be a date/);
  await refused({ to: '2026-12-24' }, /to needs from/);
  await refused({ from: '2026-12-25', to: '2026-12-24' }, /to must not be before from/);
  await refused({ from: '2026-12-26' }, /future/);
  await refused({ from: '2026-11-01', to: '2026-12-22' }, /first recorded stream.*2026-12-23/);
  assert.deepEqual(bot.discord.posts, []);

  assert.equal(await counted(bot, { from: '2026-12-01', to: '2026-12-31' }), 1); // an end to come is fine
});

test('publishing with a period posts the images of the preview, and returns the period', async () => {
  const bot = await botWithViewers({ alice: FRANCE, bob: FRANCE });
  await stream(bot, '2026-12-01T20:00:00Z', ['alice']);
  const args = { views: ['europe', 'countries'], from: '2026-12-01' };

  const shown = await bot.core.callTool('preview_localisation_images', args);
  const result = await bot.core.callTool('publish_localisation_images', args);

  assert.ok(shown instanceof ToolResultWithImages);
  assert.deepEqual(
    bot.discord.posts[0]!.files.map((f) => f.data),
    shown.images.map((i) => i.data),
  );
  assert.deepEqual(result, {
    posted: ['europe.png', 'countries.png'],
    period: { from: '2026-12-01', to: null, shortened: false },
  });
});

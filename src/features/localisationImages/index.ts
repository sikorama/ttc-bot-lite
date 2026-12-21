import type Database from 'better-sqlite3';
import { DISCORD_MAX } from '../../adapters/discordWebhook.ts';
import { ToolError, ToolResultWithImages, type Context, type Feature, type ToolImage } from '../../core/feature.ts';
import { notIgnoredBotSql } from '../ignoredBots.ts';
import { loadNaturalEarthBasemap, type Basemap } from './basemap.ts';
import { svgToPng } from './png.ts';
import { VIEW_NAMES, isViewName, renderView, type CountedLocalisation, type ViewName } from './views.ts';

/** Every localisation, except those of the ignored bots. */
function countedLocalisations(db: Database.Database): CountedLocalisation[] {
  return db
    .prepare(
      `SELECT l.city, l.country, l.iso2, l.latitude, l.longitude
       FROM localisations l JOIN viewers v ON v.id = l.viewer_id
       WHERE ${notIgnoredBotSql('v.login')}`,
    )
    .all() as CountedLocalisation[];
}

/** The views asked for, in publication order; all of them when none is given. */
function viewsArg(views: unknown): ViewName[] {
  if (views === undefined) return VIEW_NAMES;
  if (!Array.isArray(views) || views.length === 0) {
    throw new ToolError(`views must be a non-empty list among: ${VIEW_NAMES.join(', ')}.`);
  }
  const unknown = views.filter((v) => !isViewName(v));
  if (unknown.length > 0) {
    throw new ToolError(`Unknown view: ${unknown.join(', ')}. Known views: ${VIEW_NAMES.join(', ')}.`);
  }
  return VIEW_NAMES.filter((v) => views.includes(v));
}

function captionArg(caption: unknown): string | undefined {
  if (caption === undefined) return undefined;
  if (typeof caption !== 'string') throw new ToolError('caption must be a string.');
  if (caption.length > DISCORD_MAX) {
    throw new ToolError(`caption is ${caption.length} characters long; Discord accepts ${DISCORD_MAX} at most.`);
  }
  return caption;
}

function svgArg(svg: unknown): boolean {
  if (svg === undefined) return false;
  if (typeof svg !== 'boolean') throw new ToolError('svg must be a boolean.');
  return svg;
}

/** Read when the feature starts, so that a missing or broken asset shows at startup. */
let loadedBasemap: Basemap | undefined;

/**
 * Each view named, in the order of `names`, drawn from the localisations of `db`:
 * its summary, its SVG and its PNG image.
 */
export function renderLocalisationImages(db: Database.Database, basemap: Basemap, names: ViewName[]) {
  const localisations = countedLocalisations(db);
  return names.map((view) => {
    const { summary, svg } = renderView(view, localisations, basemap);
    return { view, summary, svg, png: svgToPng(svg) };
  });
}

/** Each view asked for, with its summary and SVG, and its PNG image. */
function renderRequestedViews(args: Record<string, unknown>, ctx: Context) {
  const basemap = loadedBasemap;
  if (basemap === undefined) throw new Error('The basemap is loaded when the localisationImages feature starts.');
  const rendered = renderLocalisationImages(ctx.db, basemap, viewsArg(args.views));
  const views = rendered.map(({ view, summary, svg }) => ({ view, summary, svg }));
  const images: ToolImage[] = rendered.map(({ view, png }) => ({
    name: `${view}.png`,
    mimeType: 'image/png',
    data: png,
  }));
  return { views, images };
}

const viewsSchema = {
  type: 'array',
  items: { type: 'string', enum: VIEW_NAMES },
  description: `Views to produce, among ${VIEW_NAMES.join(', ')}. All of them when absent.`,
};

/** The viewer maps, drawn from the localisations, previewed through the MCP. */
export const localisationImages: Feature = {
  name: 'localisationImages',
  start() {
    loadedBasemap = loadNaturalEarthBasemap();
  },
  tools: {
    preview_localisation_images: {
      description:
        'Draws the viewer maps from the localisations (ignored bots left out) and returns, for each view, ' +
        'the summary of what it shows (and its SVG when svg is true), plus the PNG images. Posts nothing.',
      inputSchema: {
        type: 'object',
        properties: {
          views: viewsSchema,
          svg: { type: 'boolean', description: 'Also return the SVG of each view. False when absent.' },
        },
      },
      run(args, ctx) {
        const withSvg = svgArg(args.svg);
        const { views, images } = renderRequestedViews(args, ctx);
        return new ToolResultWithImages(
          { views: views.map(({ view, summary, svg }) => (withSvg ? { view, summary, svg } : { view, summary })) },
          images,
        );
      },
    },
    publish_localisation_images: {
      description:
        'Draws the viewer maps as the preview does and posts their PNG images to Discord in one message, ' +
        'in publication order, under an optional caption that mentions nobody. Nothing is recorded.',
      inputSchema: {
        type: 'object',
        properties: {
          views: viewsSchema,
          caption: { type: 'string', maxLength: DISCORD_MAX, description: 'Text posted with the images.' },
        },
      },
      async run(args, ctx) {
        const caption = captionArg(args.caption);
        const { images } = renderRequestedViews(args, ctx);
        try {
          await ctx.discord.sendFiles(
            images.map(({ name, data }) => ({ name, data })),
            caption,
          );
        } catch (error) {
          throw new ToolError(`Nothing was posted: ${(error as Error).message}`);
        }
        return { posted: images.map((i) => i.name) };
      },
    },
  },
};

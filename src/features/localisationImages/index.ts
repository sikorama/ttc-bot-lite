import type Database from 'better-sqlite3';
import { ToolError, type Feature, type ToolImage } from '../../core/feature.ts';
import { naturalEarthBasemap } from './basemap.ts';
import { svgToPng } from './png.ts';
import { VIEW_NAMES, isViewName, renderView, type CountedLocalisation, type ViewName } from './views.ts';

/** Every localisation, except those of the ignored bots. */
function countedLocalisations(db: Database.Database): CountedLocalisation[] {
  return db
    .prepare(
      `SELECT l.city, l.country, l.iso2, l.latitude, l.longitude
       FROM localisations l JOIN viewers v ON v.id = l.viewer_id
       WHERE lower(v.login) NOT IN (SELECT login FROM ignored_bots)`,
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

const viewsSchema = {
  type: 'array',
  items: { type: 'string', enum: VIEW_NAMES },
  description: `Views to produce, among ${VIEW_NAMES.join(', ')}. All of them when absent.`,
};

/** The viewer maps, drawn from the localisations, previewed through the MCP. */
export const localisationImages: Feature = {
  name: 'localisationImages',
  tools: {
    preview_localisation_images: {
      description:
        'Draws the viewer maps from the localisations (ignored bots left out) and returns, for each view, ' +
        'the summary of what it shows and its SVG, plus the PNG images. Posts nothing.',
      inputSchema: { type: 'object', properties: { views: viewsSchema } },
      run(args, ctx) {
        const names = viewsArg(args.views);
        const localisations = countedLocalisations(ctx.db);
        const basemap = naturalEarthBasemap();
        const views = names.map((view) => ({ view, ...renderView(view, localisations, basemap) }));
        const images: ToolImage[] = views.map(({ view, svg }) => ({
          name: `${view}.png`,
          mimeType: 'image/png',
          data: svgToPng(svg),
        }));
        return { views, images };
      },
    },
  },
};

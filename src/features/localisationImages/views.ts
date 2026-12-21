import type { Basemap } from './basemap.ts';
import { renderCountryBreakdown } from './countryBreakdown.ts';
import { equalEarth } from './projections.ts';
import { regionalMap, renderViewerMap } from './viewerMap.ts';

/** A localisation counted on the images: those of ignored bots are left out beforehand. */
export interface CountedLocalisation {
  city: string | null;
  country: string | null;
  iso2: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** An image: what it shows, for the reader, and its drawing. */
export interface RenderedView<Summary = unknown> {
  summary: Summary;
  svg: string;
}

type ViewRenderer = (localisations: CountedLocalisation[], basemap: Basemap) => RenderedView;

/**
 * Every view, in publication order. Adding a view is adding an entry here:
 * the tools take their names and their order from this table.
 */
const VIEWS = {
  world: (localisations, basemap) =>
    renderViewerMap(
      {
        title: 'Where the viewers are',
        projection: equalEarth,
        bounds: { west: -180, east: 180, south: -58, north: 84 },
        cellDegrees: 2,
        hiddenContinents: ['Antarctica'],
      },
      localisations,
      basemap,
    ),
  europe: (localisations, basemap) =>
    renderViewerMap(
      regionalMap('Where the viewers are in Europe', { west: -25, east: 45, south: 34, north: 71 }),
      localisations,
      basemap,
    ),
  north_america: (localisations, basemap) =>
    renderViewerMap(
      regionalMap('Where the viewers are in North America', { west: -170, east: -52, south: 7, north: 72 }),
      localisations,
      basemap,
    ),
  south_america: (localisations, basemap) =>
    renderViewerMap(
      regionalMap('Where the viewers are in South America', { west: -82, east: -34, south: -56, north: 13 }),
      localisations,
      basemap,
    ),
  countries: (localisations) => renderCountryBreakdown(localisations),
} satisfies Record<string, ViewRenderer>;

export type ViewName = keyof typeof VIEWS;

export const VIEW_NAMES = Object.keys(VIEWS) as ViewName[];

export function isViewName(name: unknown): name is ViewName {
  return typeof name === 'string' && Object.hasOwn(VIEWS, name);
}

/** Renders one view: pure, from the counted localisations and the basemap. */
export function renderView(name: ViewName, localisations: CountedLocalisation[], basemap: Basemap): RenderedView {
  return VIEWS[name](localisations, basemap);
}

import type { Basemap } from './basemap.ts';
import { renderCountryBreakdown } from './countryBreakdown.ts';
import { equalEarth } from './projections.ts';
import { regionalMap, renderViewerMap, type Bounds } from './viewerMap.ts';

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

/** `periodLabel`: what the subtitle says of the period the localisations are limited to, if any. */
type ViewRenderer = (localisations: CountedLocalisation[], basemap: Basemap, periodLabel?: string) => RenderedView;

/** The regional viewer maps, in publication order. Adding a region is adding an entry here. */
const REGIONS = {
  europe: { title: 'Where the viewers are in Europe', bounds: { west: -25, east: 45, south: 34, north: 71 } },
  north_america: {
    title: 'Where the viewers are in North America',
    bounds: { west: -170, east: -52, south: 7, north: 72 },
  },
  south_america: {
    title: 'Where the viewers are in South America',
    bounds: { west: -82, east: -34, south: -56, north: 13 },
  },
} satisfies Record<string, { title: string; bounds: Bounds }>;

const REGION_VIEWS = Object.fromEntries(
  Object.entries(REGIONS).map(([name, { title, bounds }]): [string, ViewRenderer] => [
    name,
    (localisations, basemap, periodLabel) => renderViewerMap(regionalMap(title, bounds), localisations, basemap, periodLabel),
  ]),
) as Record<keyof typeof REGIONS, ViewRenderer>;

/**
 * Every view, in publication order. Adding a view is adding an entry here:
 * the tools take their names and their order from this table.
 */
const VIEWS = {
  world: (localisations, basemap, periodLabel) =>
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
      periodLabel,
    ),
  ...REGION_VIEWS,
  countries: (localisations, _basemap, periodLabel) => renderCountryBreakdown(localisations, periodLabel),
} satisfies Record<string, ViewRenderer>;

export type ViewName = keyof typeof VIEWS;

export const VIEW_NAMES = Object.keys(VIEWS) as ViewName[];

export function isViewName(name: unknown): name is ViewName {
  return typeof name === 'string' && Object.hasOwn(VIEWS, name);
}

/** Renders one view: pure, from the counted localisations, the basemap and the label of their period, if any. */
export function renderView(
  name: ViewName,
  localisations: CountedLocalisation[],
  basemap: Basemap,
  periodLabel?: string,
): RenderedView {
  return VIEWS[name](localisations, basemap, periodLabel);
}

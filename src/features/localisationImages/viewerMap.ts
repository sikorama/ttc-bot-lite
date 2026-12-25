import type { Basemap } from './basemap.ts';
import { lambertAzimuthal, type Projection } from './projections.ts';
import { COLORS, HEADER_HEIGHT, IMAGE_WIDTH, MARGIN, fixed, header, plural, svgDocument, text, withPeriod } from './svg.ts';
import type { CountedLocalisation, RenderedView } from './views.ts';

export interface Bounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

/** What sets one viewer map apart from another. */
export interface MapView {
  title: string;
  projection: Projection;
  /** Localisations outside are not counted; the image frames this box. */
  bounds: Bounds;
  /** Side of the square cells, in degrees of latitude and longitude. */
  cellDegrees: number;
  /** Basemap continents not drawn (Natural Earth names). */
  hiddenContinents?: string[];
  /** How many of the most populated cells get the name of their city; none when absent. */
  cityNames?: number;
}

/** A region: Lambert azimuthal equal-area centred on its bounds, 0.5° cells. */
export function regionalMap(title: string, bounds: Bounds): MapView {
  return {
    title,
    projection: lambertAzimuthal((bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2),
    bounds,
    cellDegrees: 0.5,
    cityNames: 8,
  };
}

/** A circle of the map: the viewers of one cell, at their barycentre. */
export interface MapCell {
  latitude: number;
  longitude: number;
  viewers: number;
}

export interface MapSummary {
  title: string;
  subtitle: string;
  /** Viewers placed on the map. */
  viewers: number;
  /** Countries of the viewers placed on the map. */
  countries: number;
  /** Most viewers first, then north first, then west first. */
  cells: MapCell[];
  /** City names written on the map, from the most populated cell down. */
  cityNames: string[];
}

/** Radius of the largest circle of an image, in SVG units. */
const MAX_RADIUS = 34;
/** On an image limited to a period, a cell under this many viewers gets less than the maximum radius. */
const FULL_SIZE_VIEWERS = 20;
/** Radius under which a circle would not be seen. */
const MIN_RADIUS = 2;
const FOOTER_HEIGHT = 44;
const KEY_LINE_HEIGHT = 18;

interface Placed {
  latitude: number;
  longitude: number;
  iso2: string | null;
  city: string | null;
}

/** A cell and the city that counts most viewers in it. */
interface NamedCell {
  cell: MapCell;
  city: string | null;
}

function inBounds(l: Placed, b: Bounds): boolean {
  return l.latitude >= b.south && l.latitude <= b.north && l.longitude >= b.west && l.longitude <= b.east;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** The city most localisations name, the first in alphabetical order on a tie. */
function mainCity(group: Placed[]): string | null {
  const counts = new Map<string, number>();
  for (const { city } of group) if (city !== null) counts.set(city, (counts.get(city) ?? 0) + 1);
  return [...counts].sort(([a, m], [b, n]) => n - m || a.localeCompare(b))[0]?.[0] ?? null;
}

/** Groups the localisations into square cells, each at the barycentre of its localisations. */
function cellsOf(placed: Placed[], cellDegrees: number): NamedCell[] {
  const groups = new Map<string, Placed[]>();
  for (const l of placed) {
    const key = `${Math.floor(l.latitude / cellDegrees)},${Math.floor(l.longitude / cellDegrees)}`;
    const group = groups.get(key);
    if (group) group.push(l);
    else groups.set(key, [l]);
  }
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  return [...groups.values()]
    .map((g) => ({
      cell: {
        latitude: round2(mean(g.map((l) => l.latitude))),
        longitude: round2(mean(g.map((l) => l.longitude))),
        viewers: g.length,
      },
      city: mainCity(g),
    }))
    .sort(({ cell: a }, { cell: b }) => b.viewers - a.viewers || b.latitude - a.latitude || a.longitude - b.longitude);
}

/** Plane frame of the bounds once projected, and the scale that fits it to the image width. */
function frameOf(view: MapView) {
  const { west, east, south, north } = view.bounds;
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (lon: number, lat: number) => {
    const [x, y] = view.projection(lon, lat);
    xs.push(x);
    ys.push(y);
  };
  for (let lon = west; lon <= east; lon += 1) {
    add(lon, south);
    add(lon, north);
    add(lon, (south + north) / 2);
  }
  for (let lat = south; lat <= north; lat += 1) {
    add(west, lat);
    add(east, lat);
  }
  const xMin = Math.min(...xs);
  const yMax = Math.max(...ys);
  const scale = IMAGE_WIDTH / (Math.max(...xs) - xMin);
  const mapHeight = (yMax - Math.min(...ys)) * scale;
  const toPixels = (lon: number, lat: number): [number, number] => {
    const [x, y] = view.projection(lon, lat);
    return [(x - xMin) * scale, HEADER_HEIGHT + (yMax - y) * scale];
  };
  return { toPixels, mapHeight };
}

function landPaths(view: MapView, basemap: Basemap, toPixels: (lon: number, lat: number) => [number, number]) {
  const hidden = new Set(view.hiddenContinents ?? []);
  return basemap.countries
    .filter((c) => !hidden.has(c.continent))
    .map((c) => {
      const d = c.rings
        .map((ring) => `M${ring.map(([lon, lat]) => toPixels(lon, lat).map(fixed).join(',')).join('L')}Z`)
        .join('');
      return `<path d="${d}"/>`;
    });
}

/** Round values (1, 2 or 5 × 10ⁿ) for the size key: the largest at most `max`, then about a third each time. */
export function sizeKeyValues(max: number): number[] {
  const roundAtMost = (n: number): number | undefined => {
    if (n < 1) return undefined;
    const power = 10 ** Math.floor(Math.log10(n));
    return [5, 2, 1].map((m) => m * power).find((v) => v <= n);
  };
  const values: number[] = [];
  for (let v = roundAtMost(max); v !== undefined && values.length < 3; v = roundAtMost(v / 3)) values.push(v);
  return values;
}

/** Look of the circles, on the map and in the size key: separated by a rim of the background colour. */
const CIRCLES_GROUP = `<g fill="${COLORS.data}" fill-opacity="0.85" stroke="${COLORS.background}" stroke-width="1.5"`;

function circle(x: number, y: number, r: number): string {
  return `<circle cx="${fixed(x)}" cy="${fixed(y)}" r="${fixed(r)}"/>`;
}

/** Nested reference circles in the bottom-left corner of the map, with their values. */
function sizeKey(max: number, radius: (viewers: number) => number, mapBottom: number): string[] {
  const values = sizeKeyValues(max);
  if (values.length === 0) return [];
  const centreX = MARGIN + MAX_RADIUS;
  const base = mapBottom - MARGIN;
  const labelX = centreX + MAX_RADIUS + 26;
  const out = [text(MARGIN, base - 2 * radius(values[0]!) - 16, 'Viewers', { size: 15, bold: true })];
  out.push(`${CIRCLES_GROUP}>`);
  for (const v of values) out.push(circle(centreX, base - radius(v), radius(v)));
  out.push('</g>');
  // Labels from the largest value down, kept a line apart when the circle tops are close.
  let labelY = -Infinity;
  for (const v of values) {
    const top = base - 2 * radius(v);
    labelY = Math.max(top, labelY + KEY_LINE_HEIGHT);
    out.push(
      `<polyline points="${fixed(centreX)},${fixed(top)} ${fixed(labelX - 16)},${fixed(top)} ${fixed(labelX - 4)},${fixed(labelY)}" ` +
        `fill="none" stroke="${COLORS.mutedText}" stroke-width="1" stroke-dasharray="2,2"/>`,
    );
    out.push(text(labelX, labelY + 5, String(v), { size: 14, color: COLORS.mutedText }));
  }
  return out;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const CITY_FONT_SIZE = 15;
/** Width of a character of the city names, a little over the DejaVu Sans Bold average. */
const CITY_CHAR_WIDTH = CITY_FONT_SIZE * 0.68;

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * The names of the cities of the first `count` cells, beside their circle (on
 * the left when the right edge is too close); a name that would overlap a name
 * already placed is left out.
 */
function cityLabels(
  named: NamedCell[],
  count: number,
  place: (cell: MapCell) => { x: number; y: number; r: number },
): { names: string[]; svg: string[] } {
  const boxes: Box[] = [];
  const names: string[] = [];
  const svg: string[] = [];
  for (const { cell, city } of named.slice(0, count)) {
    if (city === null) continue;
    const { x, y, r } = place(cell);
    const width = city.length * CITY_CHAR_WIDTH;
    const onLeft = x + r + 4 + width > IMAGE_WIDTH - MARGIN;
    const left = onLeft ? x - r - 4 - width : x + r + 4;
    const box = { left, right: left + width, top: y - CITY_FONT_SIZE / 2 - 2, bottom: y + CITY_FONT_SIZE / 2 + 2 };
    if (boxes.some((b) => overlaps(b, box))) continue;
    boxes.push(box);
    names.push(city);
    svg.push(text(left, y + CITY_FONT_SIZE * 0.35, city, { size: CITY_FONT_SIZE, bold: true }));
  }
  return { names, svg };
}

/**
 * The viewer map of `view`: one circle per cell, its area proportional to its
 * viewers, the largest circle of the image having the maximum radius (less when a
 * period leaves only small cells).
 */
export function renderViewerMap(
  view: MapView,
  localisations: CountedLocalisation[],
  basemap: Basemap,
  periodLabel?: string,
): RenderedView<MapSummary> {
  const placed = localisations.filter(
    (l): l is CountedLocalisation & Placed => l.latitude !== null && l.longitude !== null,
  );
  const inView = placed.filter((l) => inBounds(l, view.bounds));
  const named = cellsOf(inView, view.cellDegrees);
  const cells = named.map(({ cell }) => cell);
  const countries = new Set(inView.map((l) => l.iso2).filter((c) => c !== null)).size;
  const subtitle = withPeriod(
    periodLabel,
    `${plural(inView.length, 'viewer')} placed on the map, in ${plural(countries, 'country', 'countries')}` +
      ` · grouped by ${view.cellDegrees}° cells, circle area = number of viewers`,
  );

  const { toPixels, mapHeight } = frameOf(view);
  const mapBottom = HEADER_HEIGHT + mapHeight;
  const max = cells[0]?.viewers ?? 0;
  // Without a period the largest circle always has the maximum radius, even in a sparse region.
  const fullSize = periodLabel === undefined ? max : Math.max(max, FULL_SIZE_VIEWERS);
  const radius = (viewers: number) => Math.max(MIN_RADIUS, MAX_RADIUS * Math.sqrt(viewers / fullSize));
  const labels = cityLabels(named, view.cityNames ?? 0, (cell) => {
    const [x, y] = toPixels(cell.longitude, cell.latitude);
    return { x, y, r: radius(cell.viewers) };
  });

  const body = [
    `<clipPath id="map"><rect x="0" y="${HEADER_HEIGHT}" width="${IMAGE_WIDTH}" height="${fixed(mapHeight)}"/></clipPath>`,
    `<g clip-path="url(#map)" fill="${COLORS.land}" stroke="${COLORS.background}" stroke-width="0.8" stroke-linejoin="round">`,
    ...landPaths(view, basemap, toPixels),
    '</g>',
    `${CIRCLES_GROUP} clip-path="url(#map)">`,
    ...cells.map((c) => {
      const [x, y] = toPixels(c.longitude, c.latitude);
      return circle(x, y, radius(c.viewers));
    }),
    '</g>',
    `<g stroke="${COLORS.background}" stroke-width="3" stroke-linejoin="round" paint-order="stroke">`,
    ...labels.svg,
    '</g>',
    ...sizeKey(max, radius, mapBottom),
    ...header(view.title, subtitle),
    text(MARGIN, mapBottom + 28, 'Basemap: Natural Earth', { size: 14, color: COLORS.mutedText }),
  ];

  return {
    summary: { title: view.title, subtitle, viewers: inView.length, countries, cells, cityNames: labels.names },
    svg: svgDocument(IMAGE_WIDTH, mapBottom + FOOTER_HEIGHT, body),
  };
}

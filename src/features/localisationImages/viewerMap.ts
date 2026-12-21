import type { Basemap } from './basemap.ts';
import type { Projection } from './projections.ts';
import { COLORS, HEADER_HEIGHT, IMAGE_WIDTH, MARGIN, fixed, header, plural, svgDocument, text } from './svg.ts';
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
}

/** Radius of the largest circle of an image, in SVG units. */
const MAX_RADIUS = 34;
/** Radius under which a circle would not be seen. */
const MIN_RADIUS = 2;
const FOOTER_HEIGHT = 44;
const KEY_LINE_HEIGHT = 18;

interface Placed {
  latitude: number;
  longitude: number;
  iso2: string | null;
}

function inBounds(l: Placed, b: Bounds): boolean {
  return l.latitude >= b.south && l.latitude <= b.north && l.longitude >= b.west && l.longitude <= b.east;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Groups the localisations into square cells, each at the barycentre of its localisations. */
function cellsOf(placed: Placed[], cellDegrees: number): MapCell[] {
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
      latitude: round2(mean(g.map((l) => l.latitude))),
      longitude: round2(mean(g.map((l) => l.longitude))),
      viewers: g.length,
    }))
    .sort((a, b) => b.viewers - a.viewers || b.latitude - a.latitude || a.longitude - b.longitude);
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
  out.push(`<g fill="${COLORS.data}" fill-opacity="0.85" stroke="${COLORS.background}" stroke-width="1.5">`);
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

/**
 * The viewer map of `view`: one circle per cell, its area proportional to its
 * viewers, the largest circle of the image having the maximum radius.
 */
export function renderViewerMap(
  view: MapView,
  localisations: CountedLocalisation[],
  basemap: Basemap,
): RenderedView<MapSummary> {
  const placed = localisations.filter(
    (l): l is CountedLocalisation & Placed => l.latitude !== null && l.longitude !== null,
  );
  const inView = placed.filter((l) => inBounds(l, view.bounds));
  const cells = cellsOf(inView, view.cellDegrees);
  const countries = new Set(inView.map((l) => l.iso2).filter((c) => c !== null)).size;
  const subtitle =
    `${plural(inView.length, 'viewer')} placed on the map, in ${plural(countries, 'country', 'countries')}` +
    ` · grouped by ${view.cellDegrees}° cells, circle area = number of viewers`;

  const { toPixels, mapHeight } = frameOf(view);
  const mapBottom = HEADER_HEIGHT + mapHeight;
  const max = cells[0]?.viewers ?? 0;
  const radius = (viewers: number) => Math.max(MIN_RADIUS, MAX_RADIUS * Math.sqrt(viewers / max));

  const body = [
    `<clipPath id="map"><rect x="0" y="${HEADER_HEIGHT}" width="${IMAGE_WIDTH}" height="${fixed(mapHeight)}"/></clipPath>`,
    `<g clip-path="url(#map)" fill="${COLORS.land}" stroke="${COLORS.background}" stroke-width="0.8" stroke-linejoin="round">`,
    ...landPaths(view, basemap, toPixels),
    '</g>',
    `<g clip-path="url(#map)" fill="${COLORS.data}" fill-opacity="0.85" stroke="${COLORS.background}" stroke-width="1.5">`,
    ...cells.map((c) => {
      const [x, y] = toPixels(c.longitude, c.latitude);
      return circle(x, y, radius(c.viewers));
    }),
    '</g>',
    ...sizeKey(max, radius, mapBottom),
    ...header(view.title, subtitle),
    text(MARGIN, mapBottom + 28, 'Basemap: Natural Earth', { size: 14, color: COLORS.mutedText }),
  ];

  return {
    summary: { title: view.title, subtitle, viewers: inView.length, countries, cells },
    svg: svgDocument(IMAGE_WIDTH, mapBottom + FOOTER_HEIGHT, body),
  };
}

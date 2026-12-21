import { readFileSync } from 'node:fs';

/** A ring of [longitude, latitude] points, closed. */
export type Ring = [number, number][];

export interface BasemapCountry {
  continent: string;
  rings: Ring[];
}

/** Country outlines drawn under the viewer maps. */
export interface Basemap {
  countries: BasemapCountry[];
}

const NATURAL_EARTH = new URL('../../../assets/natural-earth/countries-110m.geojson', import.meta.url);

interface GeoJsonFeature {
  properties: { continent: string };
  geometry:
    | { type: 'Polygon'; coordinates: Ring[] }
    | { type: 'MultiPolygon'; coordinates: Ring[][] };
}

let cached: Basemap | undefined;

/** The Natural Earth 1:110m countries shipped in assets/, read once. */
export function naturalEarthBasemap(): Basemap {
  cached ??= {
    countries: (JSON.parse(readFileSync(NATURAL_EARTH, 'utf8')).features as GeoJsonFeature[]).map((f) => ({
      continent: f.properties.continent,
      rings: f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates.flat(),
    })),
  };
  return cached;
}

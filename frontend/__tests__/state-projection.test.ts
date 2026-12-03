import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { geoBounds, geoPath } from 'd3-geo';
import { stateProjection } from '@/lib/state-projection';

const SHAPES = JSON.parse(
  readFileSync(
    path.resolve(__dirname, '../public/data/geojson/congressional_districts.geojson'),
    'utf8',
  ),
) as GeoJSON.FeatureCollection;

const EXTENT: [[number, number], [number, number]] = [
  [12, 12],
  [848, 508],
];

function stateShapes(fips: string): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: SHAPES.features.filter((f) => f.properties?.STATEFP === fips),
  };
}

/** The state's middle meridian and parallel, from its bounds (wrapping for Alaska). */
function middle(collection: GeoJSON.FeatureCollection) {
  const [[west, south], [east, north]] = geoBounds(collection);
  const span = east >= west ? east - west : east - west + 360;
  return { west, east: west + span, south, north, lon: west + span / 2, lat: (south + north) / 2 };
}

// Far from 96°W, where a national US projection tilts a state most, plus
// Alaska (crosses the antimeridian), Hawaii and the largest states.
const STATES: Record<string, string> = {
  WA: '53',
  OR: '41',
  CA: '06',
  ME: '23',
  FL: '12',
  NY: '36',
  TX: '48',
  AK: '02',
  HI: '15',
};

describe('stateProjection', () => {
  for (const [state, fips] of Object.entries(STATES)) {
    it(`draws ${state} upright: its middle meridian vertical, its middle parallel level`, () => {
      const collection = stateShapes(fips);
      expect(collection.features.length).toBeGreaterThan(0);
      const projection = stateProjection(collection, EXTENT);
      const m = middle(collection);

      const top = projection([m.lon, m.north])!;
      const bottom = projection([m.lon, m.south])!;
      expect(Math.abs(top[0] - bottom[0])).toBeLessThan(0.5);
      expect(top[1]).toBeLessThan(bottom[1]); // north is up

      const left = projection([m.west, m.lat])!;
      const right = projection([m.east, m.lat])!;
      expect(Math.abs(left[1] - right[1])).toBeLessThan(0.5);
      expect(left[0]).toBeLessThan(right[0]); // west is left
    });

    it(`fits ${state} inside the map area`, () => {
      const collection = stateShapes(fips);
      const [[x0, y0], [x1, y1]] = geoPath(stateProjection(collection, EXTENT)).bounds(collection);
      expect(x0).toBeGreaterThanOrEqual(11.5);
      expect(y0).toBeGreaterThanOrEqual(11.5);
      expect(x1).toBeLessThanOrEqual(848.5);
      expect(y1).toBeLessThanOrEqual(508.5);
      // Fitted, not shrunk: the state spans the full width or height.
      expect(Math.max((x1 - x0) / 836, (y1 - y0) / 496)).toBeGreaterThan(0.99);
    });
  }
});

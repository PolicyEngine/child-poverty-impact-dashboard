import { geoBounds, geoConicEqualArea, type GeoProjection } from 'd3-geo';

/**
 * A map projection that draws one state upright and fills the given area.
 *
 * A national projection such as geoAlbersUsa turns every state around
 * 96°W, so a state far from that meridian comes out tilted: Washington by
 * 15°, Maine by 16°. This one is an equal-area conic (like Albers) whose
 * central meridian runs through the middle of the state, with standard
 * parallels at one sixth and five sixths of the state's height, so the
 * state's middle meridian is vertical and areas stay comparable within the
 * state.
 */
export function stateProjection(
  collection: GeoJSON.FeatureCollection,
  extent: [[number, number], [number, number]],
): GeoProjection {
  const [[west, south], [east, north]] = geoBounds(collection);
  // Alaska's Aleutians cross the antimeridian, so its bounds wrap (west > east).
  const span = east >= west ? east - west : east - west + 360;
  const lon = west + span / 2;
  const lat = (south + north) / 2;
  const sixth = (north - south) / 6;
  return geoConicEqualArea()
    .parallels([south + sixth, north - sixth])
    .rotate([-lon, 0])
    .center([0, lat])
    .fitExtent(extent, collection);
}

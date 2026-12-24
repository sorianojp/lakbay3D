/** Shared geometry helpers. Points are [lng, lat] in degrees unless stated otherwise. */

import polygonClipping from 'polygon-clipping';

const RAD = Math.PI / 180;

export function tileBounds(z, x, y) {
  const n = 2 ** z;
  const lat = (row) => Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) / RAD;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, north: lat(y), south: lat(y + 1) };
}

export function tileKeyAt(lng, lat, z) {
  const n = 2 ** z;
  const y = ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * n;
  return `${z}/${Math.floor(((lng + 180) / 360) * n)}/${Math.floor(y)}`;
}

/** Local meters around a reference latitude: accurate to well under 1% across a city */
export function toMeters([lng, lat], refLat) {
  return [lng * 111320 * Math.cos(refLat * RAD), lat * 110574];
}

export function lineLength(points, refLat) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    const a = toMeters(points[i - 1], refLat);
    const b = toMeters(points[i], refLat);
    sum += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return sum;
}

export function boundsOf(points) {
  const b = { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity };
  for (const [lng, lat] of points) {
    b.west = Math.min(b.west, lng);
    b.east = Math.max(b.east, lng);
    b.south = Math.min(b.south, lat);
    b.north = Math.max(b.north, lat);
  }
  return b;
}

export const boundsOverlap = (a, b) =>
  a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;

export function padBounds(b, meters) {
  const dLat = meters / 110574;
  const dLng = meters / (111320 * Math.cos(((b.north + b.south) / 2) * RAD));
  return { west: b.west - dLng, east: b.east + dLng, south: b.south - dLat, north: b.north + dLat };
}

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const pointInPolygon = (p, rings) => pointInRing(p, rings[0]) && !rings.slice(1).some((h) => pointInRing(p, h));

/** Join open way pieces end to end into closed rings; pieces that never close are returned separately */
export function assembleRings(pieces) {
  const key = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  const left = pieces.filter((p) => p.length > 1).map((p) => [...p]);
  const rings = [];
  const open = [];
  while (left.length > 0) {
    let ring = left.pop();
    while (key(ring[0]) !== key(ring[ring.length - 1])) {
      const end = key(ring[ring.length - 1]);
      const i = left.findIndex((p) => key(p[0]) === end || key(p[p.length - 1]) === end);
      if (i < 0) break;
      const [next] = left.splice(i, 1);
      if (key(next[0]) !== end) next.reverse();
      ring = ring.concat(next.slice(1));
    }
    if (ring.length >= 4 && key(ring[0]) === key(ring[ring.length - 1])) rings.push(ring.slice(0, -1));
    else open.push(ring);
  }
  return { rings, open };
}

/** Clip a polygon to a box. Returns separate polygons, so pieces of a river never get joined along the box edge */
export function clipPolygon(rings, b) {
  const box = [[[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north], [b.west, b.south]]];
  const closed = rings.map((r) => [...r, r[0]]);
  return polygonClipping.intersection([closed], [box]).map((poly) => poly.map((r) => r.slice(0, -1)));
}

/** True when two segments cross at a point strictly inside both */
export function segmentsCross(a, b, c, d) {
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

export function linesCross(p, q) {
  for (let i = 1; i < p.length; i++) {
    for (let k = 1; k < q.length; k++) if (segmentsCross(p[i - 1], p[i], q[k - 1], q[k])) return true;
  }
  return false;
}

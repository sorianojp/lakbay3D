import type { LocalProjection } from '../../geo/projection';
import data from './boundary.json';

/**
 * Exact Pangasinan province outline, including Dagupan City and municipal waters.
 * Source: OpenStreetMap relation 1504701 (© OpenStreetMap contributors, ODbL).
 * Refresh with `npm run province:fetch`. Points are [lng, lat].
 */
export const BOUNDARY: ReadonlyArray<readonly [number, number]> = Array.from(
  { length: data.outline.length / 2 },
  (_, i) => [data.outline[i * 2], data.outline[i * 2 + 1]] as const
);

const lngs = BOUNDARY.map((p) => p[0]);
const lats = BOUNDARY.map((p) => p[1]);

export const PANGASINAN_BOUNDS = {
  west: Math.min(...lngs),
  east: Math.max(...lngs),
  south: Math.min(...lats),
  north: Math.max(...lats),
};

export function isInPangasinan(lat: number, lng: number): boolean {
  let inside = false;
  for (let i = 0, j = BOUNDARY.length - 1; i < BOUNDARY.length; j = i++) {
    const [xi, yi] = BOUNDARY[i];
    const [xj, yj] = BOUNDARY[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

const EDGE_MARGIN_M = 1;

/** Null when the point is inside the province, otherwise the closest spot just inside its border */
export function pullIntoPangasinan(x: number, z: number, projection: LocalProjection): { x: number; z: number } | null {
  const here = projection.localToLatLng(x, z);
  if (isInPangasinan(here.lat, here.lng)) return null;
  let best = { x, z };
  let bestDist = Infinity;
  let a = projection.latLngToLocal(BOUNDARY[BOUNDARY.length - 1][1], BOUNDARY[BOUNDARY.length - 1][0]);
  for (const [lng, lat] of BOUNDARY) {
    const b = projection.latLngToLocal(lat, lng);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    const p = { x: a.x + dx * t, z: a.z + dz * t };
    const dist = Math.hypot(p.x - x, p.z - z);
    if (dist < bestDist) {
      bestDist = dist;
      best = p;
    }
    a = b;
  }
  // Step inside, trying every direction because the nearest point may be a sharp corner
  const towards = Math.atan2(best.z - z, best.x - x);
  for (let i = 0; i < 16; i++) {
    const angle = towards + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8);
    const p = { x: best.x + Math.cos(angle) * EDGE_MARGIN_M, z: best.z + Math.sin(angle) * EDGE_MARGIN_M };
    const at = projection.localToLatLng(p.x, p.z);
    if (isInPangasinan(at.lat, at.lng)) return p;
  }
  return best;
}

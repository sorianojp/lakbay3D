import polygonClipping from 'polygon-clipping';
import { LocalPoint, orientRings, pointInPolygon } from '../../geo/polygon';
import type { LocalProjection } from '../../geo/projection';
import type { ParsedLine, ParsedPolygon, ParsedTileData } from '../../world/TileFetcher';
import { BOUNDARY } from './boundary';

type Coverage = 'inside' | 'outside' | Array<Array<Array<[number, number]>>>;

/** Map data runs a little past its tile, so the land shape must too */
const PAD = 0.1;
/** Shorter road scraps left along the border are dropped */
const MIN_ROAD_M = 8;

const coverageCache = new Map<string, Coverage>();

function tileBox(z: number, x: number, y: number, pad: number) {
  const n = 2 ** z;
  const lat = (v: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) * 180) / Math.PI;
  return {
    west: ((x - pad) / n) * 360 - 180,
    east: ((x + 1 + pad) / n) * 360 - 180,
    north: lat(y - pad),
    south: lat(y + 1 + pad),
  };
}

/** How much of a tile (with a small margin) lies in the province: all, none, or these [lng, lat] polygons */
export function provinceCoverage(z: number, x: number, y: number): Coverage {
  const key = `${z}/${x}/${y}`;
  let found = coverageCache.get(key);
  if (!found) {
    const b = tileBox(z, x, y, PAD);
    const box: Array<[number, number]> = [[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north]];
    const land = polygonClipping.intersection([BOUNDARY.map(([lng, lat]) => [lng, lat] as [number, number])], [box]);
    const area = (ring: Array<[number, number]>) =>
      Math.abs(ring.reduce((sum, p, i) => sum + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0));
    const core = tileBox(z, x, y, 0);
    const touchesTile = polygonClipping.intersection(land, [
      [[core.west, core.south], [core.east, core.south], [core.east, core.north], [core.west, core.north]],
    ]).length > 0;
    if (!touchesTile) found = 'outside';
    else if (land.length === 1 && land[0].length === 1 && area(land[0][0]) > area(box) * (1 - 1e-9)) found = 'inside';
    else found = land;
    coverageCache.set(key, found);
  }
  return found;
}

function clipLine(line: ParsedLine, land: LocalPoint[][][]): ParsedLine[] {
  const contains = (x: number, z: number) => land.some((rings) => pointInPolygon(x, z, rings));
  const out: ParsedLine[] = [];
  let run: LocalPoint[] = [];
  const flush = () => {
    let length = 0;
    for (let i = 1; i < run.length; i++) length += Math.hypot(run[i].x - run[i - 1].x, run[i].z - run[i - 1].z);
    if (length >= MIN_ROAD_M) out.push({ points: run, props: line.props });
    run = [];
  };
  for (let i = 1; i < line.points.length; i++) {
    const a = line.points[i - 1];
    const b = line.points[i];
    const at = (t: number) => (t === 0 ? a : t === 1 ? b : { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    const cuts = [0, 1];
    for (const rings of land) {
      for (const ring of rings) {
        ring.forEach((c, k) => {
          const d = ring[(k + 1) % ring.length];
          const den = (b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x);
          if (den === 0) return;
          const t = ((c.x - a.x) * (d.z - c.z) - (c.z - a.z) * (d.x - c.x)) / den;
          const u = ((c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x)) / den;
          if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
        });
      }
    }
    cuts.sort((p, q) => p - q);
    for (let k = 1; k < cuts.length; k++) {
      const mid = (cuts[k - 1] + cuts[k]) / 2;
      const m = { x: a.x + (b.x - a.x) * mid, z: a.z + (b.z - a.z) * mid };
      if (contains(m.x, m.z)) {
        if (run.length === 0) run.push(at(cuts[k - 1]));
        run.push(at(cuts[k]));
      } else {
        flush();
      }
    }
  }
  flush();
  return out;
}

function clipArea(poly: ParsedPolygon, land: LocalPoint[][][]): ParsedPolygon[] {
  const flat = (rings: LocalPoint[][]) => rings.map((r) => r.map((p) => [p.x, p.z] as [number, number]));
  try {
    return polygonClipping.intersection([flat(poly.rings)], land.map(flat)).map((rings) => ({
      rings: orientRings(rings.map((r) => r.slice(0, -1).map(([x, z]) => ({ x, z })))),
      props: poly.props,
    }));
  } catch {
    // Rare broken shapes cannot be clipped; keep them only when they are fully inside
    return poly.rings[0].every((p) => land.some((rings) => pointInPolygon(p.x, p.z, rings))) ? [poly] : [];
  }
}

/** Cut a border tile's contents along the province line */
export function clipTileToProvince(data: ParsedTileData, projection: LocalProjection): void {
  const coverage = provinceCoverage(data.z, data.x, data.y);
  if (coverage === 'inside' || coverage === 'outside') return;
  const land = coverage.map((rings) => rings.map((r) => r.slice(0, -1).map(([lng, lat]) => projection.latLngToLocal(lat, lng))));
  const contains = (p: LocalPoint) => land.some((rings) => pointInPolygon(p.x, p.z, rings));

  data.provinceLand = land;
  data.buildings = data.buildings.filter((b) => b.rings[0].every(contains));
  data.roads = data.roads.flatMap((r) => clipLine(r, land));
  data.waterways = data.waterways.flatMap((w) => clipLine(w, land));
  data.water = data.water.flatMap((w) => clipArea(w, land));
  data.parks = data.parks.flatMap((p) => clipArea(p, land));
  data.pois = data.pois.filter(contains);
  data.places = data.places.filter(contains);
  data.roadNames = data.roadNames
    .map((n) => ({ ...n, points: n.points.filter(contains) }))
    .filter((n) => n.points.length > 0)
    .map((n) => {
      const mid = n.points[Math.floor(n.points.length / 2)];
      return { ...n, x: mid.x, z: mid.z };
    });
}

/** The pieces of the province line that cross this tile, in local meters */
export function provinceEdges(z: number, x: number, y: number, projection: LocalProjection): Array<{ a: LocalPoint; b: LocalPoint }> {
  const box = tileBox(z, x, y, 0);
  const out: Array<{ a: LocalPoint; b: LocalPoint }> = [];
  BOUNDARY.forEach((p, i) => {
    const q = BOUNDARY[(i + 1) % BOUNDARY.length];
    let t0 = 0;
    let t1 = 1;
    const limit = (from: number, step: number, min: number, max: number) => {
      if (step === 0) {
        if (from < min || from > max) t1 = -1;
        return;
      }
      const u = (min - from) / step;
      const v = (max - from) / step;
      t0 = Math.max(t0, Math.min(u, v));
      t1 = Math.min(t1, Math.max(u, v));
    };
    limit(p[0], q[0] - p[0], box.west, box.east);
    limit(p[1], q[1] - p[1], box.south, box.north);
    if (t0 >= t1) return;
    const at = (t: number) => projection.latLngToLocal(p[1] + (q[1] - p[1]) * t, p[0] + (q[0] - p[0]) * t);
    const length = Math.hypot(at(t1).x - at(t0).x, at(t1).z - at(t0).z);
    const parts = Math.max(1, Math.ceil(length / 12));
    for (let k = 0; k < parts; k++) {
      out.push({ a: at(t0 + ((t1 - t0) * k) / parts), b: at(t0 + ((t1 - t0) * (k + 1)) / parts) });
    }
  });
  return out;
}

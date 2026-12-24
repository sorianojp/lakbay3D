/** Building footprints from Overture Maps, with heights sampled from Google Open Buildings 2.5D Temporal */
import { fromUrl } from 'geotiff';
import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { pointInRing } from './geo.mjs';
import { toUtm } from './utm.mjs';

const STAC = 'https://stac.overturemaps.org/';
const HEIGHTS = 'https://storage.googleapis.com/open-buildings-temporal-data/';
const HEIGHT_PIXEL_M = 2; // the data's real detail is about 4 m, so the 0.5 m originals add nothing

async function json(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(50_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const overlaps = (b, [west, south, east, north]) => b.west <= east && b.east >= west && b.south <= north && b.north >= south;

export async function fetchFootprints(b) {
  const { latest } = await json(`${STAC}catalog.json`);
  const base = `${STAC}${latest}/buildings/building/collection.json`;
  const links = (await json(base)).links.filter((l) => l.rel === 'item');
  const items = [];
  for (let i = 0; i < links.length; i += 40) {
    items.push(...(await Promise.all(links.slice(i, i + 40).map((l) => json(new URL(l.href, base))))));
  }
  const buildings = [];
  for (const item of items.filter((f) => overlaps(b, f.bbox))) {
    const file = await asyncBufferFromUrl({ url: item.assets.aws.href });
    const metadata = await parquetMetadataAsync(file);
    const groups = [];
    let rowStart = 0;
    for (const g of metadata.row_groups) {
      const rowEnd = rowStart + Number(g.num_rows);
      const stat = (name, k) => g.columns.find((c) => c.meta_data.path_in_schema.join('.') === `bbox.${name}`)?.meta_data.statistics?.[k];
      const box = [stat('xmin', 'min_value') ?? -180, stat('ymin', 'min_value') ?? -90, stat('xmax', 'max_value') ?? 180, stat('ymax', 'max_value') ?? 90];
      if (overlaps(b, box)) groups.push({ rowStart, rowEnd });
      rowStart = rowEnd;
    }
    const columns = ['id', 'geometry', 'bbox', 'sources', 'names', 'class', 'height', 'min_height', 'num_floors', 'roof_shape', 'is_underground'];
    const rows = (await Promise.all(groups.map((g) => parquetReadObjects({ file, metadata, ...g, columns, compressors })))).flat();
    for (const r of rows) {
      if (r.is_underground || !overlaps(b, [r.bbox.xmin, r.bbox.ymin, r.bbox.xmax, r.bbox.ymax])) continue;
      const polygons = r.geometry.type === 'MultiPolygon' ? r.geometry.coordinates : [r.geometry.coordinates];
      polygons.forEach((rings, part) => buildings.push({
        id: part ? `${r.id}/${part}` : r.id,
        source: r.sources?.[0]?.dataset ?? 'unknown',
        rings: rings.map((ring) => ring.slice(0, -1).map(([x, y]) => [Number(x.toFixed(7)), Number(y.toFixed(7))])),
        name: r.names?.primary ?? undefined, class: r.class ?? undefined, height: r.height ?? undefined,
        minHeight: r.min_height ?? undefined, floors: r.num_floors ?? undefined, roof: r.roof_shape ?? undefined,
      }));
    }
  }
  return { release: latest, buildings };
}

const SHIFT_REACH = 5; // pixels searched each way
const SHIFT_BLOCK_M = 2000;
const SHIFT_MIN_BUILDINGS = 150;

const boxOf = (ring) => {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
};

/**
 * How far the height grid sits from the outlines, as [east, north] in meters: the move that puts the most
 * detected building under the outlines. Undefined when no clear best fit lies within reach.
 */
export function findShift(rings, { west, north, size, width, height, presence }) {
  const n = 2 * SHIFT_REACH + 1;
  const score = new Float64Array(n * n);
  for (const ring of rings) {
    const [x0, y0, x1, y1] = boxOf(ring);
    const c0 = Math.floor((x0 - west) / size);
    const c1 = Math.floor((x1 - west) / size);
    const r0 = Math.floor((north - y1) / size);
    const r1 = Math.floor((north - y0) / size);
    if (c0 < SHIFT_REACH || r0 < SHIFT_REACH || c1 >= width - SHIFT_REACH || r1 >= height - SHIFT_REACH) continue;
    const inside = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (pointInRing([west + (c + 0.5) * size, north - (r + 0.5) * size], ring)) inside.push(r * width + c);
      }
    }
    for (let k = 0; k < n * n; k++) {
      const move = (k % n) - SHIFT_REACH - (Math.floor(k / n) - SHIFT_REACH) * width;
      let sum = 0;
      for (const i of inside) sum += presence[i + move];
      if (inside.length) score[k] += sum / inside.length;
    }
  }
  const best = score.indexOf(Math.max(...score));
  const col = best % n;
  const row = Math.floor(best / n);
  if (score[best] === 0 || col === 0 || row === 0 || col === n - 1 || row === n - 1) return undefined;
  const peak = (before, after) => (before - after) / (2 * (before - 2 * score[best] + after) || 1);
  return [
    (col - SHIFT_REACH + peak(score[best - 1], score[best + 1])) * size,
    (row - SHIFT_REACH + peak(score[best - n], score[best + n])) * size,
  ];
}

/** Measure the shift block by block, then read each building's height from where the grid really shows it */
export function sampleHeights(buildings, raster) {
  const blocks = new Map();
  for (const b of buildings) {
    const key = b.utm[0].map((v) => Math.floor(v / SHIFT_BLOCK_M)).join();
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(b);
  }
  const usable = (list) => list.map((b) => b.utm).filter((ring) => {
    const [x0, y0, x1, y1] = boxOf(ring);
    return (x1 - x0) * (y1 - y0) >= 60;
  });
  const overall = findShift(usable(buildings), raster) ?? [0, 0];
  const shifts = [];
  for (const list of blocks.values()) {
    const rings = usable(list);
    const [east, north] = (rings.length >= SHIFT_MIN_BUILDINGS && findShift(rings, raster)) || overall;
    shifts.push({ east, north, buildings: list.length });
    for (const b of list) b.sampledHeight = heightInside(b.utm.map(([x, y]) => [x + east, y + north]), raster);
  }
  return shifts;
}

/** Height of one footprint: the upper-middle of its pixels, because heights blur toward the ground at the edges */
export function heightInside(ring, raster) {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const { west, north, size, width, height, heights, presence } = raster;
  const c0 = Math.max(0, Math.floor((Math.min(...xs) - west) / size));
  const c1 = Math.min(width - 1, Math.floor((Math.max(...xs) - west) / size));
  const r0 = Math.max(0, Math.floor((north - Math.max(...ys)) / size));
  const r1 = Math.min(height - 1, Math.floor((north - Math.min(...ys)) / size));
  const found = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (!pointInRing([west + (c + 0.5) * size, north - (r + 0.5) * size], ring)) continue;
      const i = r * width + c;
      if (presence[i] >= 0.2 && heights[i] > 0) found.push(heights[i]);
    }
  }
  if (found.length === 0) return undefined;
  found.sort((a, b) => a - b);
  return Math.round(found[Math.floor((found.length - 1) * 0.75)] * 10) / 10;
}

export async function addHeights(buildings, { utmZone, heightTile, heightYear }) {
  const manifest = await json(`${HEIGHTS}v1/manifests/${heightTile}_EPSG_${32600 + utmZone}_${heightYear}_06_30.json`);
  const band = (id) => {
    const b = manifest.bands.find((x) => x.id === id);
    if (!b) throw new Error(`height data has no ${id} band`);
    return b.tilesetBandIndex ?? 0;
  };
  const samples = [band('building_height'), band('building_presence')];
  for (const b of buildings) b.utm = b.rings[0].map(([lng, lat]) => toUtm(lng, lat, utmZone));

  const shifts = [];
  await Promise.all(manifest.tilesets[0].sources.map(async (src) => {
    const { translateX: west, translateY: north, scaleX } = src.affineTransform;
    const span = src.dimensions.width * scaleX;
    const inside = buildings.filter(({ utm: [[x, y]] }) => x >= west && x < west + span && y <= north && y > north - span);
    if (inside.length === 0) return;
    const tiff = await fromUrl(manifest.uriPrefix.replace('gs://open-buildings-temporal-data/', HEIGHTS) + src.uris[0]);
    let image;
    for (let i = 0; i < (await tiff.getImageCount()); i++) {
      const candidate = await tiff.getImage(i);
      if (candidate.getWidth() === Math.round(span / HEIGHT_PIXEL_M)) image = candidate;
    }
    if (!image) throw new Error(`no ${HEIGHT_PIXEL_M} m overview in ${src.uris[0]}`);
    const W = image.getWidth();
    const PAD = 2 * SHIFT_REACH; // room for the shift
    const clamp = (v) => Math.max(0, Math.min(W, v));
    const cols = inside.flatMap((b) => b.utm.map((p) => (p[0] - west) / HEIGHT_PIXEL_M));
    const rows = inside.flatMap((b) => b.utm.map((p) => (north - p[1]) / HEIGHT_PIXEL_M));
    const lo = (list) => clamp(Math.floor(list.reduce((a, v) => Math.min(a, v), Infinity)) - PAD);
    const hi = (list) => clamp(Math.ceil(list.reduce((a, v) => Math.max(a, v), -Infinity)) + PAD);
    const window = [lo(cols), lo(rows), hi(cols), hi(rows)];
    const [heights, presence] = await image.readRasters({ window, samples });
    const raster = {
      west: west + window[0] * HEIGHT_PIXEL_M, north: north - window[1] * HEIGHT_PIXEL_M, size: HEIGHT_PIXEL_M,
      width: window[2] - window[0], height: window[3] - window[1], heights, presence,
    };
    shifts.push(...sampleHeights(inside, raster));
  }));
  for (const b of buildings) delete b.utm;
  return shifts;
}

const FLOOR_M = 3.2; // keep in step with EXPLORER_CONFIG.scale.floorHeightM
const MIN_HEIGHT_M = 2.6;
const FALLBACK_HEIGHT_M = 4;

const MODELS = ['dagupan-cathedral', 'luzon-entrance', 'luzon-panel']; // drawn in src/regions/pangasinan/dagupan/
const OVERRIDE_FIELDS = ['height', 'floors', 'wallColor', 'accentColor', 'shutterColor', 'facade', 'ground', 'sign', 'signColor', 'signTextColor', 'signAt', 'signFrom', 'class', 'roof', 'model', 'name', 'source', 'note'];

/** Problems in overrides/buildings.json, as readable messages */
export function checkBuildingOverrides(overrides, buildings) {
  const ids = new Set(buildings.map((b) => b.id));
  return Object.entries(overrides).flatMap(([id, o]) => {
    const bad = Object.keys(o).filter((k) => !OVERRIDE_FIELDS.includes(k)).map((k) => `unknown field ${k}`);
    if (!ids.has(id)) bad.push('no such building');
    if (!['surveyed', 'photo'].includes(o.source)) bad.push('source must be surveyed or photo');
    if (o.height !== undefined && !(o.height > 1 && o.height < 200)) bad.push('height must be in meters');
    if (o.floors !== undefined && !(Number.isInteger(o.floors) && o.floors > 0 && o.floors < 60)) bad.push('floors must be a whole number');
    if (o.facade !== undefined && !['windows', 'ribbon', 'balcony', 'glass', 'plain'].includes(o.facade)) bad.push('no such facade');
    if (o.ground !== undefined && !(o.facade && ['shutters', 'glass'].includes(o.ground))) bad.push('ground must be shutters or glass, and needs a facade');
    if (o.sign !== undefined && !(o.facade && o.signTextColor && o.sign.trim() && o.sign.length <= 40)) bad.push('sign needs a facade, signTextColor and at most 40 letters');
    if (o.signAt !== undefined && !(o.sign && ['roof', 'band'].includes(o.signAt))) bad.push('signAt can be roof or band, and needs a sign');
    if (o.signFrom !== undefined && !(o.sign && o.signFrom.length === 2 && o.signFrom[0] > 119 && o.signFrom[0] < 121 && o.signFrom[1] > 15 && o.signFrom[1] < 17)) bad.push('signFrom must be [lng, lat] in Pangasinan, and needs a sign');
    if (o.model?.startsWith('luzon-') && !o.facade) bad.push('this model needs a facade');
    if (o.model !== undefined && !MODELS.includes(o.model)) bad.push('no such model');
    for (const k of ['wallColor', 'accentColor', 'shutterColor', 'signColor', 'signTextColor']) {
      if (o[k] !== undefined && !/^#[0-9a-f]{6}$/i.test(o[k])) bad.push(`${k} must look like #d8c9a0`);
    }
    return bad.map((m) => `building override ${id}: ${m}`);
  });
}

/** Best available height and where it came from */
export function pickHeight(b, override = {}) {
  if (override.height) return [override.height, override.source];
  if (override.floors) return [override.floors * FLOOR_M, override.source];
  if (b.height > 0) return [b.height, 'osm'];
  if (b.floors > 0) return [b.floors * FLOOR_M, 'derived'];
  if (b.sampledHeight !== undefined) return [Math.max(MIN_HEIGHT_M, b.sampledHeight), 'satellite'];
  return [FALLBACK_HEIGHT_M, 'estimated'];
}

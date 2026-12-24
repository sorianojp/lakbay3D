import { fromArrayBuffer } from 'geotiff';
import { boundsOverlap, padBounds, pointInPolygon, tileBounds } from './geo.mjs';

/** Land is kept at least this far above the tidal water level */
export const MIN_BANK_M = 0.3;

export async function readDem(buffer) {
  const image = await (await fromArrayBuffer(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length))).getImage();
  const [west, south, east, north] = image.getBoundingBox();
  const [data] = await image.readRasters();
  return { west, south, east, north, width: image.getWidth(), height: image.getHeight(), nodata: image.getGDALNoData(), data };
}

/** Bilinear height that ignores empty cells; null where the DEM has nothing (open water) */
export function sampleDem(dem, lng, lat) {
  const px = ((lng - dem.west) / (dem.east - dem.west)) * dem.width - 0.5;
  const py = ((dem.north - lat) / (dem.north - dem.south)) * dem.height - 0.5;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  let sum = 0;
  let weight = 0;
  for (const [x, y] of [[x0, y0], [x0 + 1, y0], [x0, y0 + 1], [x0 + 1, y0 + 1]]) {
    if (x < 0 || y < 0 || x >= dem.width || y >= dem.height) continue;
    const v = dem.data[y * dem.width + x];
    if (v === dem.nodata || !Number.isFinite(v)) continue;
    const w = (1 - Math.abs(px - x)) * (1 - Math.abs(py - y));
    sum += v * w;
    weight += w;
  }
  return weight > 0.25 ? sum / weight : null;
}

/** Fill gaps smoothly from the surrounding known heights */
export function fillGaps(grid, cols, rows, passes = 400) {
  const known = grid.map((v) => v !== null);
  const out = Float64Array.from(grid, (v) => v ?? 0);
  // Start each gap from its nearest known height, then relax
  let front = [];
  const done = Uint8Array.from(known);
  known.forEach((k, i) => k && front.push(i));
  if (front.length === 0) throw new Error('no known heights');
  const neighbors = (i) => {
    const c = i % cols;
    const list = [];
    if (c > 0) list.push(i - 1);
    if (c < cols - 1) list.push(i + 1);
    if (i >= cols) list.push(i - cols);
    if (i < cols * (rows - 1)) list.push(i + cols);
    return list;
  };
  while (front.length > 0) {
    const next = [];
    for (const i of front) {
      for (const n of neighbors(i)) {
        if (done[n]) continue;
        done[n] = 1;
        out[n] = out[i];
        next.push(n);
      }
    }
    front = next;
  }
  const gaps = [];
  known.forEach((k, i) => !k && gaps.push([i, neighbors(i)]));
  for (let p = 0; p < passes; p++) {
    for (const [i, ns] of gaps) out[i] = ns.reduce((s, n) => s + out[n], 0) / ns.length;
  }
  return out;
}

/** Height grid over the city's tiles, evenly spaced in tile coordinates; rows run north to south */
export function buildTerrain(dems, water, { zoom, tiles, cellsPerTile, tidalLevelM }) {
  const cols = (tiles.maxX - tiles.minX + 1) * cellsPerTile + 1;
  const rows = (tiles.maxY - tiles.minY + 1) * cellsPerTile + 1;
  const lngAt = (c) => tileBounds(zoom, tiles.minX + c / cellsPerTile, 0).west;
  const latAt = (r) => tileBounds(zoom, 0, tiles.minY + r / cellsPerTile).north;
  const grid = new Array(cols * rows).fill(null);
  let land = 0;
  let found = 0;
  for (let r = 0; r < rows; r++) {
    const lat = latAt(r);
    const row = water.filter((w) => w.bounds.south <= lat && w.bounds.north >= lat);
    for (let c = 0; c < cols; c++) {
      const lng = lngAt(c);
      if (row.some((w) => w.bounds.west <= lng && w.bounds.east >= lng && pointInPolygon([lng, lat], w.rings))) continue;
      land++;
      for (const dem of dems) {
        const v = sampleDem(dem, lng, lat);
        if (v === null) continue;
        grid[r * cols + c] = v;
        found++;
        break;
      }
    }
  }
  const filled = fillGaps(grid, cols, rows);
  const heights = new Float64Array(filled.length);
  let raised = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let weight = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (r + dr < 0 || r + dr >= rows || c + dc < 0 || c + dc >= cols) continue;
          const w = (2 - Math.abs(dr)) * (2 - Math.abs(dc));
          sum += filled[(r + dr) * cols + c + dc] * w;
          weight += w;
        }
      }
      const h = sum / weight;
      if (h < tidalLevelM + MIN_BANK_M) raised++;
      heights[r * cols + c] = Math.max(tidalLevelM + MIN_BANK_M, h);
    }
  }
  const at = (lng, lat) => {
    const c = Math.round(((lng - lngAt(0)) / (lngAt(cols - 1) - lngAt(0))) * (cols - 1));
    let r = Math.round(((latAt(0) - lat) / (latAt(0) - latAt(rows - 1))) * (rows - 1));
    r = Math.max(0, Math.min(rows - 1, r));
    return heights[r * cols + Math.max(0, Math.min(cols - 1, c))];
  };
  return { cols, rows, heights, at, coverage: found / land, raised };
}

/** Rivers sit at the tidal level; ponds sit a little below their lowest banks */
export function setWaterLevels(polygons, terrain, region, tidalLevelM) {
  for (const p of polygons) {
    if (p.kind === 'river' || !boundsOverlap(p.bounds, padBounds(region, 0))) {
      p.level = tidalLevelM;
      continue;
    }
    const banks = p.rings[0].map(([lng, lat]) => terrain.at(lng, lat)).sort((a, b) => a - b);
    p.level = Math.max(tidalLevelM, banks[Math.floor(banks.length * 0.1)] - MIN_BANK_M);
  }
}

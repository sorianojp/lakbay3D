/**
 * Download a city's source data: node pipeline/fetch.mjs pangasinan/dagupan [roads] [water] [elevation] [buildings]
 * With no parts named, everything is refreshed.
 */
import fs from 'node:fs/promises';
import { padBounds, tileBounds } from './lib/geo.mjs';
import { addHeights, fetchFootprints } from './lib/buildings.mjs';
import { listEntries, readEntry } from './lib/remote-zip.mjs';

/** DeltaDTM v1.1 (Pronk et al.), CC BY 4.0, doi:10.4121/21997565.v4. Heights are meters above EGM2008. */
const DELTADTM_ASIA = {
  url: 'https://data.4tu.nl/file/1da2e70f-6c4d-4b03-86bd-b53e789cc629/672eba4c-1334-44c6-8119-8879ded25912',
  size: 17279481550,
};

const city = process.argv[2] ?? 'pangasinan/dagupan';
const dir = new URL(`../data/${city}/`, import.meta.url);
const { zoom, tiles, elevation, buildings: buildingConfig } = JSON.parse(await fs.readFile(new URL('city.json', dir), 'utf8'));
const nw = tileBounds(zoom, tiles.minX, tiles.minY);
const se = tileBounds(zoom, tiles.maxX, tiles.maxY);
const b = padBounds({ west: nw.west, north: nw.north, east: se.east, south: se.south }, 400);
const bbox = [b.south, b.west, b.north, b.east].map((v) => v.toFixed(6)).join(',');

const queries = {
  roads: `way["highway"](${bbox});out body geom;`,
  water: `(nwr["natural"="water"](${bbox});way["waterway"](${bbox});nwr["landuse"~"^(aquaculture|basin|reservoir)$"](${bbox});way["man_made"="bridge"](${bbox}););out body geom;`,
};

async function download(name, ql) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'User-Agent': 'city-data-pipeline/1.0' },
      body: new URLSearchParams({ data: `[out:json][timeout:50];${ql}` }),
      signal: AbortSignal.timeout(55_000),
    });
    if (res.ok) {
      const json = await res.json();
      // Overpass reports timeouts inside a successful response, which would leave a partial snapshot
      if (json.remark) throw new Error(`${name}: ${json.remark}`);
      return json;
    }
    if (attempt === 3 || ![429, 504].includes(res.status)) throw new Error(`${name}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, attempt * 5000));
  }
}

/** This DEM release never changes, so tiles already on disk are kept */
async function downloadDem(wanted) {
  const missing = [];
  for (const id of wanted) {
    const file = new URL(`raw/DeltaDTM_v1_1_${id}.tif`, dir);
    await fs.access(file).catch(() => missing.push({ id, file }));
  }
  if (missing.length === 0) return;
  const entries = await listEntries(DELTADTM_ASIA.url, DELTADTM_ASIA.size);
  await Promise.all(missing.map(async ({ id, file }) => {
    const entry = entries.find((e) => e.name === `DeltaDTM_v1_1_${id}.tif`);
    if (!entry) throw new Error(`DeltaDTM has no tile ${id}`);
    await fs.writeFile(file, await readEntry(DELTADTM_ASIA.url, entry));
    console.log(`elevation: ${entry.name}, ${(entry.size / 1e6).toFixed(1)} MB`);
  }));
}

async function downloadBuildings() {
  const region = { west: nw.west, north: nw.north, east: se.east, south: se.south };
  const { release, buildings } = await fetchFootprints(region);
  await addHeights(buildings, buildingConfig);
  await fs.writeFile(new URL('raw/buildings.json', dir), JSON.stringify({ release, buildings }));
  const withHeight = buildings.filter((x) => x.sampledHeight !== undefined).length;
  console.log(`buildings: ${buildings.length} from Overture ${release}, ${withHeight} with a sampled height`);
}

await fs.mkdir(new URL('raw/', dir), { recursive: true });
const parts = process.argv.slice(3);
const unknown = parts.filter((p) => !['roads', 'water', 'elevation', 'buildings'].includes(p));
if (unknown.length > 0) throw new Error(`unknown part: ${unknown.join(', ')}`);
const wants = (part) => parts.length === 0 || parts.includes(part);
const names = Object.keys(queries).filter(wants);
const [results] = await Promise.all([
  Promise.all(names.map((n) => download(n, queries[n]))),
  wants('elevation') && downloadDem(elevation.demTiles),
  wants('buildings') && downloadBuildings(),
]);
for (const [i, name] of names.entries()) {
  await fs.writeFile(new URL(`raw/${name}.json`, dir), JSON.stringify(results[i]));
  console.log(`${name}: ${results[i].elements.length} elements, OSM data as of ${results[i].osm3s.timestamp_osm_base}`);
}

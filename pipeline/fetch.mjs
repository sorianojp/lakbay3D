/** Download an OpenStreetMap snapshot for a city: node pipeline/fetch.mjs pangasinan/dagupan */
import fs from 'node:fs/promises';
import { padBounds, tileBounds } from './lib/geo.mjs';

const city = process.argv[2] ?? 'pangasinan/dagupan';
const dir = new URL(`../data/${city}/`, import.meta.url);
const { zoom, tiles } = JSON.parse(await fs.readFile(new URL('city.json', dir), 'utf8'));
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

const names = Object.keys(queries);
const results = await Promise.all(names.map((n) => download(n, queries[n])));
await fs.mkdir(new URL('raw/', dir), { recursive: true });
for (const [i, name] of names.entries()) {
  await fs.writeFile(new URL(`raw/${name}.json`, dir), JSON.stringify(results[i]));
  console.log(`${name}: ${results[i].elements.length} elements, OSM data as of ${results[i].osm3s.timestamp_osm_base}`);
}

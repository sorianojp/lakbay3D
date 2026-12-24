/** Refresh the exact Pangasinan outline used to cut the map: npm run province:fetch */
import fs from 'node:fs/promises';
import { assembleRings } from './lib/geo.mjs';
import { overpass } from './lib/overpass.mjs';

const RELATION = 1504701; // Pangasinan, including Dagupan City and municipal waters

const json = await overpass('boundary', `rel(${RELATION});out geom;`);
const ways = json.elements[0].members.filter((m) => m.type === 'way');
if (ways.some((m) => m.role !== 'outer')) throw new Error('the province now has holes, which the app does not support');
const { rings, open } = assembleRings(ways.map((m) => m.geometry.map((p) => [p.lon, p.lat])));
if (rings.length !== 1 || open.length > 0) throw new Error(`expected one closed outline, got ${rings.length} closed and ${open.length} open`);
const outline = rings[0].flatMap(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
const file = new URL('../src/regions/pangasinan/boundary.json', import.meta.url);
await fs.writeFile(file, `${JSON.stringify({ relation: RELATION, snapshot: json.osm3s.timestamp_osm_base, outline })}\n`);
console.log(`boundary: ${rings[0].length} points, OSM data as of ${json.osm3s.timestamp_osm_base}`);

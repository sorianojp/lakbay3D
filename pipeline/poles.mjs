/**
 * Get street poles seen in Mapillary photos: node --env-file=.env.local pipeline/poles.mjs pangasinan/dagupan
 * Needs MAPILLARY_TOKEN. Writes data/<city>/poles.json, which is kept in the project so the bake needs no token.
 */
import fs from 'node:fs/promises';
import { normalizeRoads } from './lib/normalize.mjs';
import { alignPoles, mergePoles } from './lib/poles.mjs';

const token = process.env.MAPILLARY_TOKEN;
if (!token) throw new Error('MAPILLARY_TOKEN is not set in .env.local');
const dir = new URL(`../data/${process.argv[2] ?? 'pangasinan/dagupan'}/`, import.meta.url);
const read = async (f) => JSON.parse(await fs.readFile(new URL(f, dir), 'utf8'));
const [city, overrides, raw] = await Promise.all(['city.json', 'overrides/roads.json', 'raw/roads.json'].map(read));
const roads = normalizeRoads(raw.elements, overrides).filter((r) => city.poleRoads.includes(r.name));

const STEP = 0.002; // about 215 m
const NEAR_M = 20;
const MIN_PHOTOS = 5;
const LIMIT = 2000;
const cells = new Set();
for (const r of roads) {
  r.points.slice(1).forEach((b, i) => {
    const a = r.points[i];
    for (let t = 0; t <= 1; t += 0.05) {
      for (const dx of [-2e-4, 2e-4]) for (const dy of [-2e-4, 2e-4]) {
        cells.add(`${Math.floor((a[0] + (b[0] - a[0]) * t + dx) / STEP)},${Math.floor((a[1] + (b[1] - a[1]) * t + dy) / STEP)}`);
      }
    }
  });
}

async function load(kind, fields) {
  const found = new Map();
  const list = [...cells].map((c) => c.split(',').map(Number));
  for (let i = 0; i < list.length; i += 8) {
    await Promise.all(list.slice(i, i + 8).map(async ([x, y]) => {
      const bbox = [x, y, x + 1, y + 1].map((v) => (v * STEP).toFixed(6)).join();
      const res = await fetch(`https://graph.mapillary.com/${kind}?${new URLSearchParams({ fields, bbox, limit: LIMIT })}`, {
        headers: { Authorization: `OAuth ${token}` },
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`Mapillary answered HTTP ${res.status} for ${kind}`);
      const { data } = await res.json();
      if (data.length >= LIMIT) console.warn(`${kind}: area ${bbox} hit the ${LIMIT} limit, some are missing`);
      for (const d of data) found.set(d.id, d);
    }));
  }
  return [...found.values()];
}

const features = await load('map_features', 'id,object_value,geometry,last_seen_at,images');

const distanceTo = (road, p) => Math.min(...road.flatMap((r) => r.points.slice(1).map((b, i) => {
  const [kx, ky] = [106990, 110650];
  const a = r.points[i];
  const [dx, dy, px, py] = [(b[0] - a[0]) * kx, (b[1] - a[1]) * ky, (p[0] - a[0]) * kx, (p[1] - a[1]) * ky];
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - t * dx, py - t * dy);
})));
const seen = features.filter((f) => f.object_value === 'object--support--utility-pole');
const byRoad = {};
const nearestRoad = (p) => city.poleRoads.map((n) => [n, distanceTo(roads.filter((r) => r.name === n), p)]).sort((a, b) => a[1] - b[1])[0];
const poles = seen.map((f) => ({ p: f.geometry.coordinates, photos: f.images?.data?.length ?? 0, road: nearestRoad(f.geometry.coordinates) })).filter((p) => p.road[1] < NEAR_M);
for (const name of city.poleRoads) {
  const own = roads.filter((r) => r.name === name);
  const mine = poles.filter((p) => p.road[0] === name);
  const aligned = alignPoles(mine, own);
  const merged = mergePoles(aligned.filter((p) => p.photos >= MIN_PHOTOS), 3);
  const shifts = aligned.map((p) => p.shift).sort((a, b) => a - b);
  console.log(`${name}: ${mine.length} detections, ${merged.length} poles, moved sideways ${shifts[0].toFixed(1)} to ${shifts.at(-1).toFixed(1)} m (middle ${shifts[shifts.length >> 1].toFixed(1)})`);
  byRoad[name] = merged.map((p) => [+p.p[0].toFixed(6), +p.p[1].toFixed(6), p.photos]).sort((a, b) => a[1] - b[1]);
}
const lastSeen = seen.map((f) => f.last_seen_at).sort().at(-1).slice(0, 10);
const body = Object.entries(byRoad).map(([n, l]) => `    ${JSON.stringify(n)}: [\n${l.map((p) => `      ${JSON.stringify(p)}`).join(',\n')}\n    ]`).join(',\n');
await fs.writeFile(new URL('poles.json', dir), `{
  "attribution": "Pole positions detected by Mapillary in street photos, CC BY-SA 4.0; duplicates merged and lined up with OpenStreetMap roads",
  "lastSeen": "${lastSeen}",
  "fields": "longitude, latitude, photos it was seen in",
  "roads": {
${body}
  }
}
`);

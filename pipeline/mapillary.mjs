/**
 * Count Mapillary street photos over a city's downtown: node --env-file=.env.local pipeline/mapillary.mjs
 * Needs MAPILLARY_TOKEN. The name has no VITE_ prefix on purpose, so it never reaches the browser.
 */
const token = process.env.MAPILLARY_TOKEN;
if (!token) throw new Error('MAPILLARY_TOKEN is not set in .env.local');

const [west, south, east, north] = [120.325, 16.034, 120.349, 16.052]; // downtown Dagupan
const STEP = 0.003; // about 330 m
const LIMIT = 2000;

async function photosIn(bbox) {
  const query = new URLSearchParams({ fields: 'id,captured_at,computed_geometry,geometry,is_pano', bbox: bbox.map((v) => v.toFixed(6)).join(), limit: LIMIT });
  const res = await fetch(`https://graph.mapillary.com/images?${query}`, {
    headers: { Authorization: `OAuth ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Mapillary answered HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).data;
}

const cells = [];
for (let y = south; y < north - 1e-9; y += STEP) {
  for (let x = west; x < east - 1e-9; x += STEP) cells.push([x, y, x + STEP, y + STEP]);
}
const photos = new Map();
let full = 0;
for (let i = 0; i < cells.length; i += 4) {
  for (const list of await Promise.all(cells.slice(i, i + 4).map(photosIn))) {
    if (list.length >= LIMIT) full++;
    for (const p of list) photos.set(p.id, p);
  }
}
const years = {};
const spots = new Set();
let panoramas = 0;
for (const p of photos.values()) {
  const year = new Date(p.captured_at).getFullYear();
  years[year] = (years[year] ?? 0) + 1;
  if (p.is_pano) panoramas++;
  const [lng, lat] = (p.computed_geometry ?? p.geometry).coordinates;
  spots.add(`${Math.round(lng * 5000)},${Math.round(lat * 5000)}`); // about 20 m
}
console.log(`${photos.size} photos at ${spots.size} separate 20 m spots, ${panoramas} panoramas`);
console.log('by year', years);
if (full) console.log(`${full} areas hit the ${LIMIT}-photo limit, so the real count is higher`);

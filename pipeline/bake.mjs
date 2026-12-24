/** Turn a city snapshot into app tiles: node pipeline/bake.mjs pangasinan/dagupan */
import fs from 'node:fs/promises';
import { checkBuildingOverrides, pickHeight } from './lib/buildings.mjs';
import { boundsOf, boundsOverlap, clipPolygon, padBounds, pointInRing, tileBounds, tileKeyAt } from './lib/geo.mjs';
import { checkOverrides, normalizeRoads, normalizeWater, outsideWater, roadsForTile, solveBridges } from './lib/normalize.mjs';
import { placePoles } from './lib/poles.mjs';
import { buildTerrain, readDem, setWaterLevels } from './lib/terrain.mjs';

const FORMAT = 3;
const BUFFER_M = 60;
const cityPath = process.argv[2] ?? 'pangasinan/dagupan';
const dir = new URL(`../data/${cityPath}/`, import.meta.url);
const read = async (f) => JSON.parse(await fs.readFile(new URL(f, dir), 'utf8'));
const [city, overrides, rawRoads, rawWater, rawBuildings, buildingOverrides, polesSeen] = await Promise.all(
  ['city.json', 'overrides/roads.json', 'raw/roads.json', 'raw/water.json', 'raw/buildings.json', 'overrides/buildings.json', 'poles.json'].map(read)
);
const { zoom, tiles } = city;
const top = tileBounds(zoom, tiles.minX, tiles.minY).north;
const refLat = (top + tileBounds(zoom, tiles.minX, tiles.maxY).south) / 2;

const roads = normalizeRoads(rawRoads.elements, overrides);
const water = normalizeWater(rawWater.elements);
const bridges = solveBridges(roads, water.bridgeAreas, water.polygons, refLat);
const streams = water.lines.flatMap((l) => outsideWater(l, water.polygons, refLat).map((points) => ({ ...l, points })));

const se = tileBounds(zoom, tiles.maxX, tiles.maxY);
const nw = tileBounds(zoom, tiles.minX, tiles.minY);
const dems = await Promise.all(city.elevation.demTiles.map(async (id) => readDem(await fs.readFile(new URL(`raw/DeltaDTM_v1_1_${id}.tif`, dir)))));
const terrain = buildTerrain(dems, water.polygons, { zoom, tiles, ...city.elevation });
setWaterLevels(water.polygons, terrain, { west: nw.west, north: nw.north, east: se.east, south: se.south }, city.elevation.tidalLevelM);

const problems = checkOverrides(overrides, new Set(roads.map((r) => r.id)));
if (roads.length < city.minRoads) problems.push(`only ${roads.length} roads, expected at least ${city.minRoads}`);
if (water.polygons.length < city.minWaterPolygons) problems.push(`only ${water.polygons.length} water polygons, expected at least ${city.minWaterPolygons}`);
for (const name of city.requiredBridges) if (!bridges.some((b) => b.name === name)) problems.push(`missing bridge: ${name}`);
for (const r of roads) if (r.points.length < 2 || r.points.flat().some((v) => !Number.isFinite(v))) problems.push(`road ${r.id}: bad geometry`);
problems.push(...checkBuildingOverrides(buildingOverrides, rawBuildings.buildings));
if (rawBuildings.buildings.length < city.buildings.minCount) problems.push(`only ${rawBuildings.buildings.length} buildings, expected at least ${city.buildings.minCount}`);
if (terrain.heights.some((h) => !Number.isFinite(h) || h > 300)) problems.push('terrain has impossible heights');
if (problems.length > 0) {
  console.error(`Nothing written. Fix these first:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}

const q = (points) => points.flatMap(([lng, lat]) => [Math.round(lng * 1e6), Math.round(lat * 1e6)]);
const packRoad = (r) => ({
  id: r.id, class: r.cls, points: q(r.points), width: r.width, widthSource: r.widthSource, lanes: r.lanes,
  name: r.name, ref: r.ref, surface: r.surface, oneway: r.oneway || undefined, ramp: r.link || undefined,
  tunnel: r.tunnel || undefined,
  bridge: r.group ? (r.group.passesOver ? 'flyover' : 'low') : undefined,
  layer: r.group?.passesOver ? Math.max(1, r.layer) : undefined,
});

/** First point absolute, the rest as steps from the previous point, in millionths of a degree */
const qSteps = (ring) => {
  const flat = q(ring);
  return flat.map((v, i) => (i < 2 ? v : v - flat[i - 2]));
};
const HEIGHT_SOURCE_CODES = { osm: 'o', derived: 'd', satellite: 's', estimated: 'e', surveyed: 'm', photo: 'p' };
const heightSources = {};
const packBuilding = (b) => {
  const fixed = buildingOverrides[b.id] ?? {};
  const [height, source] = pickHeight(b, fixed);
  heightSources[source] = (heightSources[source] ?? 0) + 1;
  return {
    r: b.rings.map(qSteps), h: Math.round(height * 10) / 10, s: HEIGHT_SOURCE_CODES[source], w: fixed.wallColor, a: fixed.accentColor, u: fixed.facade, g: fixed.ground, t: fixed.shutterColor,
    x: fixed.sign ? [fixed.sign, fixed.signTextColor, fixed.signColor ?? '', fixed.signAt ?? '', ...(fixed.signFrom ?? []).map((v) => Math.round(v * 1e6))] : undefined,
    k: fixed.class ? 1 : undefined, l: fixed.model,
    c: fixed.class ?? b.class, n: fixed.name ?? b.name, f: fixed.roof ?? b.roof, m: b.minHeight || undefined,
  };
};
// Each building belongs to exactly one tile: the one holding the middle of its bounds
const buildingsByTile = new Map();
for (const b of rawBuildings.buildings) {
  const box = boundsOf(b.rings[0]);
  const key = tileKeyAt((box.west + box.east) / 2, (box.south + box.north) / 2, zoom);
  if (!buildingsByTile.has(key)) buildingsByTile.set(key, []);
  buildingsByTile.get(key).push(b);
}

// Poles seen in photos, set beside their road. Each pole and wire goes to the tile holding it (wires: their middle).
const WALL_GAP = [[0, 0], [3e-6, 0], [-3e-6, 0], [0, 3e-6], [0, -3e-6]]; // about 30 cm each way
const polesByTile = new Map();
const wiresByTile = new Map();
const addTo = (map, key, item) => map.set(key, [...(map.get(key) ?? []), item]);
const micro = (v) => Math.round(v * 1e6);
for (const [name, seen] of Object.entries(polesSeen.roads)) {
  const road = roads.filter((r) => r.name === name);
  const near = padBounds(boundsOf(road.flatMap((r) => r.points)), 40);
  const rings = rawBuildings.buildings.map((b) => ({ ring: b.rings[0], box: boundsOf(b.rings[0]) })).filter((b) => boundsOverlap(b.box, near));
  const insideBuilding = (p) => rings.some(({ ring, box }) => p[0] >= box.west && p[0] <= box.east && p[1] >= box.south && p[1] <= box.north && pointInRing(p, ring));
  const wet = water.polygons.filter((w) => boundsOverlap(w.bounds, near));
  const inWater = (p) => wet.some((w) => pointInRing(p, w.rings[0]) && !w.rings.slice(1).some((hole) => pointInRing(p, hole)));
  const set = placePoles(seen.map(([lng, lat, photos]) => ({ p: [lng, lat], photos })), road, roads, { isFree: (p) => !inWater(p) && WALL_GAP.every(([dx, dy]) => !insideBuilding([p[0] + dx, p[1] + dy])) });
  for (const { at, tall, u, estimated } of set.poles) {
    addTo(polesByTile, tileKeyAt(...at, zoom), [...at.map(micro), tall ? 1 : 0, Math.round((Math.atan2(u[1], u[0]) * 180) / Math.PI), ...(estimated ? [1] : [])]);
  }
  for (const { a, b, power } of set.wires) {
    addTo(wiresByTile, tileKeyAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, zoom), [...a.map(micro), ...b.map(micro), power ? 1 : 0]);
  }
  console.log(`poles ${name}: ${seen.length} seen, ${set.poles.length} placed (${set.poles.filter((p) => p.tall).length} tall, ${set.estimated} estimated), left out: ${set.onBridge} on bridges, ${set.unsure} with an unclear side and ${set.dropped} with no free spot; ${set.wires.length} wire spans`);
}

const outDir = new URL(`../public/cities/${city.id}/`, import.meta.url);
await fs.rm(outDir, { recursive: true, force: true });
await fs.mkdir(new URL('tiles/', outDir), { recursive: true });
let bytes = 0;
const keys = [];
for (let x = tiles.minX; x <= tiles.maxX; x++) {
  for (let y = tiles.minY; y <= tiles.maxY; y++) {
    const b = tileBounds(zoom, x, y);
    const tile = {
      buildings: (buildingsByTile.get(`${zoom}/${x}/${y}`) ?? []).map(packBuilding),
      roads: roadsForTile(roads, b, BUFFER_M).map(packRoad),
      water: water.polygons.filter((p) => boundsOverlap(p.bounds, b)).flatMap((p) =>
        clipPolygon(p.rings, b).map((rings) => ({ kind: p.kind, name: p.name, level: Math.round(p.level * 100) / 100, rings: rings.map(q) }))
      ),
      waterways: streams.filter((s) => s.points.some(([lng, lat]) => lng >= b.west && lng < b.east && lat >= b.south && lat < b.north))
        .map((s) => ({ kind: s.kind, name: s.name, points: q(s.points) })),
    };
    const key = `${zoom}/${x}/${y}`;
    if (polesByTile.has(key)) tile.poles = polesByTile.get(key);
    if (wiresByTile.has(key)) tile.wires = wiresByTile.get(key);
    const json = JSON.stringify(tile);
    bytes += json.length;
    keys.push(`${zoom}/${x}/${y}`);
    await fs.writeFile(new URL(`tiles/${zoom}-${x}-${y}.json`, outDir), json);
  }
}

// Little-endian Int16 centimeters
const packed = Buffer.alloc(terrain.heights.length * 2);
terrain.heights.forEach((h, i) => packed.writeInt16LE(Math.round(h * 100), i * 2));
await fs.writeFile(new URL('terrain.bin', outDir), packed);

const count = (list, f) => list.reduce((m, r) => ({ ...m, [f(r)]: (m[f(r)] ?? 0) + 1 }), {});
await fs.writeFile(new URL('manifest.json', outDir), JSON.stringify({
  format: FORMAT, id: city.id, name: city.name, snapshot: rawRoads.osm3s.timestamp_osm_base, overtureRelease: rawBuildings.release,
  attribution: '© OpenStreetMap contributors, Overture Maps Foundation (ODbL); buildings also from Microsoft Global ML Building Footprints (ODbL), Google Open Buildings (CC BY 4.0) and Esri Community Maps contributors (CC BY 4.0); building heights: Google Open Buildings 2.5D Temporal (CC BY 4.0); terrain: DeltaDTM v1.1 (CC BY 4.0), produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018',
  terrain: { zoom, ...tiles, cols: terrain.cols, rows: terrain.rows, tidalLevelM: city.elevation.tidalLevelM },
  tiles: keys, bridges,
}, null, 1));

console.log(`${keys.length} tiles, ${(bytes / 1e6).toFixed(2)} MB, snapshot ${rawRoads.osm3s.timestamp_osm_base}`);
console.log('roads', roads.length, count(roads, (r) => r.cls), 'width source', count(roads, (r) => r.widthSource));
console.log(`water ${water.polygons.length} polygons (${water.openRings} unclosed rings skipped), ${streams.length} stream pieces`);
console.log(`bridges ${bridges.length}, passing over roads: ${bridges.filter((b) => b.passesOver).map((b) => `${b.name ?? b.road ?? b.cls} ${b.lengthM}m x${b.crosses} @${b.at}`).join('; ') || 'none'}`);
const sorted = Float64Array.from(terrain.heights).sort();
const pct = (p) => sorted[Math.floor(p * (sorted.length - 1))].toFixed(2);
console.log(`terrain ${terrain.cols}x${terrain.rows}, heights ${pct(0)} / ${pct(0.5)} / ${pct(1)} m (min / median / max), DEM covers ${(terrain.coverage * 100).toFixed(0)}% of cells outside mapped ponds and rivers, ${terrain.raised} cells raised above the tide`);
console.log('buildings', rawBuildings.buildings.length, count(rawBuildings.buildings, (b) => b.source), 'height source', heightSources);

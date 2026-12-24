import test from 'node:test';
import assert from 'node:assert/strict';
import { checkBuildingOverrides, findShift, heightInside, pickHeight, sampleHeights } from './buildings.mjs';
import { assembleRings, clipPolygon, tileBounds, tileKeyAt } from './geo.mjs';
import { toUtm } from './utm.mjs';
import { checkOverrides, normalizeRoads, normalizeWater, outsideWater, roadsForTile, solveBridges } from './normalize.mjs';

import { parseDirectory } from './remote-zip.mjs';
import { alignPoles, mergePoles, placePoles } from './poles.mjs';
import { fillGaps, sampleDem, setWaterLevels } from './terrain.mjs';

const way = (id, nodes, pts, tags) => ({ type: 'way', id, nodes, tags, geometry: pts.map(([lon, lat]) => ({ lon, lat })) });
const D = 0.001; // about 110 m

test('assembles rings from pieces in any direction', () => {
  const { rings, open } = assembleRings([[[0, 0], [1, 0]], [[0, 1], [1, 1], [1, 0]], [[0, 1], [0, 0]], [[5, 5], [6, 6]]]);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 4);
  assert.equal(open.length, 1);
});

test('clips a polygon to a box without joining separate pieces', () => {
  const box = { west: 0, east: 5, south: 0, north: 1 };
  assert.deepEqual(clipPolygon([[[9, 9], [10, 9], [10, 10]]], box), []);
  // A U shape whose base lies below the box: only its two arms are inside
  const u = [[0, -2], [5, -2], [5, 1], [4, 1], [4, -1], [1, -1], [1, 1], [0, 1]];
  const parts = clipPolygon([u], box);
  assert.equal(parts.length, 2);
  assert.ok(parts.every(([ring]) => ring.length === 4));
});

test('width comes from override, then OSM width, then lanes, then class', () => {
  const p = [[0, 16], [D, 16]];
  const els = [
    way(1, [1, 2], p, { highway: 'primary', width: '9', lanes: '4' }),
    way(2, [1, 2], p, { highway: 'primary', width: '9 m', lanes: '4' }),
    way(3, [1, 2], p, { highway: 'primary', lanes: '4' }),
    way(4, [1, 2], p, { highway: 'residential' }),
    way(5, [1, 2], p, { highway: 'proposed' }),
  ];
  const got = normalizeRoads(els, { 1: { width: 12, source: 'surveyed' } }).map((r) => [r.width, r.widthSource]);
  assert.deepEqual(got, [[12, 'surveyed'], [9, 'osm'], [14, 'derived'], [5.4, 'estimated']]);
});

test('oneway=-1 reverses the road', () => {
  const [r] = normalizeRoads([way(1, [1, 2], [[0, 16], [D, 16]], { highway: 'primary', oneway: '-1' })]);
  assert.deepEqual([r.oneway, r.nodes], [true, [2, 1]]);
});

test('a river bridge is low; a bridge over a road is a flyover', () => {
  const roads = normalizeRoads([
    way(1, [1, 2], [[0, 16], [D, 16]], { highway: 'primary', bridge: 'yes', layer: '1' }),
    way(2, [2, 3], [[D, 16], [2 * D, 16]], { highway: 'primary' }),
    way(3, [5, 6], [[0, 17], [D, 17]], { highway: 'primary', bridge: 'yes', layer: '1' }),
    way(4, [7, 8], [[D / 2, 17 - D], [D / 2, 17 + D]], { highway: 'residential' }),
  ]);
  assert.deepEqual(solveBridges(roads, [], [], 16).map((b) => b.passesOver), [false, true]);
});

test('a tile gets every piece of a bridge that reaches it', () => {
  const roads = normalizeRoads([
    way(1, [1, 2], [[0, 16], [5 * D, 16]], { highway: 'primary', bridge: 'yes' }),
    way(2, [2, 3], [[5 * D, 16], [10 * D, 16]], { highway: 'primary', bridge: 'yes' }),
    way(3, [3, 4], [[10 * D, 16], [12 * D, 16]], { highway: 'primary' }),
    way(4, [8, 9], [[30 * D, 16], [31 * D, 16]], { highway: 'primary' }),
  ]);
  solveBridges(roads, [], [], 16);
  const got = roadsForTile(roads, { west: -D, east: D, south: 16 - D, north: 16 + D }, 10).map((r) => r.id);
  assert.deepEqual(got, [1, 2, 3]);
});

test('stream lines stop at water polygons; islands stay as holes', () => {
  const sq = (s) => [[-s, -s], [s, -s], [s, s], [-s, s], [-s, -s]].map(([lon, lat]) => ({ lon, lat }));
  const { polygons } = normalizeWater([{
    type: 'relation', id: 1, tags: { natural: 'water', water: 'river' },
    members: [{ type: 'way', role: 'outer', geometry: sq(D) }, { type: 'way', role: 'inner', geometry: sq(D / 4) }],
  }]);
  assert.equal(polygons[0].rings.length, 2);
  const parts = outsideWater({ points: [[-3 * D, D / 2], [3 * D, D / 2]] }, polygons, 0);
  assert.equal(parts.length, 2);
});

test('rejects bad overrides', () => {
  assert.equal(checkOverrides({ 9: { width: 99 } }, new Set([1])).length, 3);
});

test('DEM sampling skips empty cells', () => {
  const dem = { west: 0, east: 2, south: 0, north: 1, width: 2, height: 1, nodata: -9999, data: [4, -9999] };
  assert.equal(sampleDem(dem, 0.6, 0.5), 4);
  assert.equal(sampleDem(dem, 1.5, 0.5), null);
});

test('gaps fill smoothly between their banks', () => {
  const out = fillGaps([1, null, null, null, 5], 5, 1);
  assert.deepEqual([...out].map((v) => Math.round(v * 100) / 100), [1, 2, 3, 4, 5]);
});

test('rivers use the tidal level and ponds sit below their banks', () => {
  const ring = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const bounds = { west: 0, east: 1, south: 0, north: 1 };
  const polys = [{ kind: 'river', rings: [ring], bounds }, { kind: 'pond', rings: [ring], bounds }];
  setWaterLevels(polys, { at: () => 2 }, bounds, 0);
  assert.deepEqual(polys.map((p) => p.level), [0, 1.7]);
});

test('reads ZIP64 offsets from an archive index', () => {
  const dir = Buffer.alloc(46 + 5 + 12);
  dir.writeUInt32LE(0x02014b50, 0);
  dir.writeUInt32LE(7, 20);
  dir.writeUInt32LE(7, 24);
  dir.writeUInt16LE(5, 28);
  dir.writeUInt16LE(12, 30);
  dir.writeUInt32LE(0xffffffff, 42);
  dir.write('a.tif', 46);
  dir.writeUInt16LE(1, 51);
  dir.writeUInt16LE(8, 53);
  dir.writeBigUInt64LE(6536458566n, 55);
  assert.deepEqual(parseDirectory(dir).map((e) => [e.name, e.size, e.offset]), [['a.tif', 7, 6536458566]]);
});

test('converts to UTM', () => {
  const [x, y] = toUtm(0, 0, 31);
  assert.ok(Math.abs(x - 166021.443) < 0.01 && Math.abs(y) < 0.01);
  assert.ok(Math.abs(toUtm(123, 16, 51)[0] - 500000) < 1e-6);
});

test('finds the tile holding a point', () => {
  const b = tileBounds(14, 13668, 7452);
  assert.equal(tileKeyAt((b.west + b.east) / 2, (b.south + b.north) / 2, 14), '14/13668/7452');
});

test('building height uses only pixels inside the footprint that look built', () => {
  const raster = { west: 0, north: 4, size: 1, width: 4, height: 4, heights: new Array(16).fill(5), presence: new Array(16).fill(0.9) };
  raster.heights[0] = 90; // outside the footprint
  raster.heights[5] = 80;
  raster.presence[5] = 0; // inside, but not a building
  assert.equal(heightInside([[1, 0], [4, 0], [4, 3], [1, 3]], raster), 5);
  assert.equal(heightInside([[20, 20], [21, 20], [21, 21]], raster), undefined);
});

test('mapped floors beat satellite heights', () => {
  assert.deepEqual(pickHeight({ floors: 2, sampledHeight: 9 }), [6.4, 'derived']);
  assert.deepEqual(pickHeight({ sampledHeight: 1 }), [2.6, 'satellite']);
  assert.deepEqual(pickHeight({}), [4, 'estimated']);
});

test('confirmed building facts win and mistakes are reported', () => {
  assert.deepEqual(pickHeight({ floors: 2, sampledHeight: 9 }, { height: 12.4, source: 'surveyed' }), [12.4, 'surveyed']);
  const known = [{ id: 'a' }];
  assert.deepEqual(checkBuildingOverrides({ a: { floors: 3, wallColor: '#d8c9a0', source: 'photo' } }, known), []);
  assert.equal(checkBuildingOverrides({ b: { height: 900, color: 'red' } }, known).length, 4);
});

test('lines the height grid up with the outlines', () => {
  const size = 2;
  const width = 200;
  const height = 200;
  const grid = { west: 0, north: 400, size, width, height, heights: new Float32Array(width * height), presence: new Float32Array(width * height) };
  // 12 m squares at uneven spacing, painted 2 m east and 4 m north of their outlines
  const rings = [];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      const x = 40 + i * 48 + (j % 3) * 4;
      const y = 40 + j * 48 + (i % 3) * 4;
      rings.push([[x, y], [x + 12, y], [x + 12, y + 12], [x, y + 12]]);
      for (let c = (x + 2) / size; c < (x + 14) / size; c++) {
        for (let r = (400 - y - 16) / size; r < (400 - y - 4) / size; r++) {
          grid.presence[r * width + c] = 1;
          grid.heights[r * width + c] = 9;
        }
      }
    }
  }
  const [east, north] = findShift(rings, grid);
  assert.ok(Math.abs(east - 2) < 0.1 && Math.abs(north - 4) < 0.1, `${east}, ${north}`);
  const buildings = rings.map((utm) => ({ utm }));
  sampleHeights(buildings, grid);
  assert.ok(buildings.every((b) => b.sampledHeight === 9));
  assert.equal(findShift(rings, { ...grid, presence: new Float32Array(width * height) }), undefined);
});

test('poles seen off to one side are moved back to the road edges', () => {
  const road = [{ id: 1, width: 10, points: [[120.33, 16.04], [120.34, 16.04]] }];
  const kx = 111320 * Math.cos((16.04 * Math.PI) / 180);
  const at = (x, y) => [120.33 + x / kx, 16.04 + y / 110650];
  // Two rows 6 m from the center, all photographed 3 m too far north
  const poles = Array.from({ length: 24 }, (_, i) => ({ p: at(20 + i * 20, (i % 2 ? 6 : -6) + 3), photos: 9 }));
  const aligned = alignPoles(poles, road);
  assert.ok(aligned.every((p, i) => Math.abs((p.p[1] - 16.04) * 110650 - (i % 2 ? 6 : -6)) < 0.3));
  assert.equal(mergePoles([...aligned, { ...aligned[0], photos: 2 }], 3).length, 24);

  const cross = { id: 2, width: 8, points: [at(20, -50), at(20, 50)] };
  const set = placePoles([...aligned, { p: at(300, 0.5), photos: 9 }], road, [...road, cross]);
  assert.equal(set.unsure, 1);
  // Poles were seen along the first 480 m; the last 590 m or so gets estimated ones
  const seen = set.poles.filter((p) => !p.estimated);
  assert.equal(seen.length, 24);
  assert.ok(set.estimated >= 15 && set.estimated <= 22, `${set.estimated} estimated`);
  assert.equal(placePoles(aligned, [{ ...road[0], group: {} }], road).poles.length, 0, 'none beside a bridge');
  assert.ok(set.poles.every((p) => Math.abs((p.at[1] - 16.04) * 110650) > 5.4), 'none stands on its road');
  assert.ok(set.poles.every((p) => Math.abs((p.at[0] - 120.33) * kx - 20) > 4.3), 'none stands on the side street');
  assert.ok(set.wires.length > 20 && set.wires.every((w) => Math.sign(w.a[1] - 16.04) === Math.sign(w.b[1] - 16.04)), 'wires stay on one side');
});

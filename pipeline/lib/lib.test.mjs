import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleRings, clipPolygon } from './geo.mjs';
import { checkOverrides, normalizeRoads, normalizeWater, outsideWater, roadsForTile, solveBridges } from './normalize.mjs';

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

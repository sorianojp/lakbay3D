import { assembleRings, boundsOf, boundsOverlap, lineLength, linesCross, padBounds, pointInPolygon, pointInRing } from './geo.mjs';

const LANE_WIDTH_M = 3.5; // keep in step with EXPLORER_CONFIG.scale.laneWidthM

/** OSM highway value -> [app road class, estimated two-way width in meters] */
const ROAD_CLASSES = {
  motorway: ['motorway', 14], trunk: ['trunk', 14], primary: ['primary', 10.5],
  secondary: ['secondary', 7], tertiary: ['tertiary', 7],
  residential: ['residential', 5.4], unclassified: ['residential', 5.4], living_street: ['residential', 4.5],
  service: ['service', 3.6], track: ['track', 2.6],
  footway: ['path', 2], path: ['path', 2], pedestrian: ['path', 3], steps: ['path', 2], cycleway: ['path', 2],
};
const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'track']);
const OVERRIDE_FIELDS = new Set(['width', 'lanes', 'name', 'bridgeName', 'passesOver', 'source']);

const toPoints = (geometry) => geometry.map((g) => [g.lon, g.lat]);

function positive(raw, max) {
  const m = /^(\d+(?:\.\d+)?)\s*m?$/.exec(String(raw ?? '').trim());
  const v = m ? Number(m[1]) : NaN;
  return v > 0 && v <= max ? v : undefined;
}

export function checkOverrides(overrides, wayIds) {
  const problems = [];
  for (const [id, o] of Object.entries(overrides)) {
    if (!wayIds.has(Number(id))) problems.push(`override ${id}: no such road in the snapshot`);
    if (o.source !== 'surveyed' && o.source !== 'estimated') problems.push(`override ${id}: source must be surveyed or estimated`);
    for (const k of Object.keys(o)) if (!OVERRIDE_FIELDS.has(k)) problems.push(`override ${id}: unknown field ${k}`);
    if (o.width !== undefined && !(o.width >= 1 && o.width <= 40)) problems.push(`override ${id}: width out of range`);
    if (o.lanes !== undefined && !(o.lanes >= 1 && o.lanes <= 12)) problems.push(`override ${id}: lanes out of range`);
  }
  return problems;
}

export function normalizeRoads(elements, overrides = {}) {
  const roads = [];
  for (const el of elements) {
    if (el.type !== 'way' || !el.tags?.highway || !el.geometry) continue;
    const link = /^(\w+)_link$/.exec(el.tags.highway);
    const [cls, defaultWidth] = ROAD_CLASSES[link ? link[1] : el.tags.highway] ?? [];
    if (!cls || el.tags.area === 'yes') continue;
    const t = el.tags;
    const o = overrides[el.id] ?? {};
    const oneway = ['yes', '1', 'true', '-1'].includes(t.oneway) || t.junction === 'roundabout';
    const lanes = o.lanes ?? positive(t.lanes, 12);
    const osmWidth = positive(t.width, 40);

    let width, widthSource;
    if (o.width !== undefined) [width, widthSource] = [o.width, o.source];
    else if (osmWidth) [width, widthSource] = [osmWidth, 'osm'];
    else if (lanes) [width, widthSource] = [Math.max(4.2, lanes * LANE_WIDTH_M), 'derived'];
    else [width, widthSource] = [link ? 6.2 : oneway && defaultWidth > 5.4 ? Math.max(5.6, defaultWidth * 0.72) : defaultWidth, 'estimated'];

    const points = toPoints(el.geometry);
    const nodes = [...el.nodes];
    if (t.oneway === '-1') {
      points.reverse();
      nodes.reverse();
    }
    roads.push({
      id: el.id, cls, link: Boolean(link), oneway, lanes, width: Math.round(width * 100) / 100, widthSource,
      name: o.name ?? t['name:en'] ?? t.name, ref: t.ref, surface: t.surface, layer: Number(t.layer) || 0,
      bridge: Boolean(t.bridge && t.bridge !== 'no'), tunnel: Boolean(t.tunnel && t.tunnel !== 'no'),
      bridgeName: o.bridgeName ?? t['bridge:name'], passesOverOverride: o.passesOver,
      points, nodes, bounds: boundsOf(points),
    });
  }
  return roads;
}

/**
 * Group connected bridge ways and decide, from the whole city network, whether each bridge passes over a road
 * (a flyover) or only over water or open ground (a low bridge). OSM's layer tag alone cannot tell them apart.
 */
export function solveBridges(roads, bridgeAreas, waters, refLat) {
  const decks = roads.filter((r) => r.bridge && !r.tunnel);
  const groups = [];
  const seen = new Set();
  for (const seed of decks) {
    if (seen.has(seed)) continue;
    const ways = [seed];
    seen.add(seed);
    for (const way of ways) {
      const ends = [way.nodes[0], way.nodes.at(-1)];
      for (const other of decks) {
        if (!seen.has(other) && (ends.includes(other.nodes[0]) || ends.includes(other.nodes.at(-1)))) {
          seen.add(other);
          ways.push(other);
        }
      }
    }
    const over = [];
    for (const deck of ways) {
      for (const r of roads) {
        if (ways.includes(r) || !DRIVABLE.has(r.cls) || r.layer > deck.layer) continue;
        if (boundsOverlap(r.bounds, deck.bounds) && linesCross(r.points, deck.points)) over.push(r.id);
      }
    }
    const points = ways.flatMap((w) => w.points);
    const mid = seed.points.length > 2 ? seed.points[seed.points.length >> 1] : seed.points[0].map((v, i) => (v + seed.points[1][i]) / 2);
    const area = bridgeAreas.find((a) => a.name && ways.some((w) => w.points.some((p) => pointInRing(p, a.ring)) || linesCross(w.points, [...a.ring, a.ring[0]])));
    const forced = ways.map((w) => w.passesOverOverride).find((v) => v !== undefined);
    const group = {
      name: ways.map((w) => w.bridgeName).find(Boolean) ?? area?.name,
      road: ways.map((w) => w.name).find(Boolean),
      wayIds: ways.map((w) => w.id),
      cls: seed.cls,
      at: mid.map((v) => Math.round(v * 1e6) / 1e6),
      lengthM: Math.round(ways.reduce((s, w) => s + lineLength(w.points, refLat), 0)),
      passesOver: forced ?? over.length > 0,
      crosses: [...new Set(over)],
      overWater: waters.some((w) => points.some((p) => pointInPolygon(p, w.rings)) || pointInPolygon(mid, w.rings)),
    };
    groups.push(group);
    for (const w of ways) w.group = group;
  }
  return groups;
}

export function normalizeWater(elements) {
  const polygons = [];
  const lines = [];
  const bridgeAreas = [];
  let openRings = 0;
  for (const el of elements) {
    const t = el.tags ?? {};
    if (t.man_made === 'bridge') {
      if (el.type === 'way' && el.geometry) bridgeAreas.push({ name: t.name, ring: toPoints(el.geometry).slice(0, -1) });
      continue;
    }
    const kind =
      t.natural === 'water' ? t.water ?? 'water'
      : t.waterway === 'riverbank' ? 'river'
      : t.landuse === 'aquaculture' ? 'fishpond'
      : t.landuse === 'basin' || t.landuse === 'reservoir' ? 'basin'
      : undefined;
    if (kind) {
      const add = (rings) => polygons.push({ id: `${el.type[0]}${el.id}`, kind, name: t.name, isArea: t.landuse === 'aquaculture', rings, bounds: boundsOf(rings[0]) });
      if (el.type === 'way' && el.geometry) {
        const { rings, open } = assembleRings([toPoints(el.geometry)]);
        openRings += open.length;
        for (const r of rings) add([r]);
      } else if (el.type === 'relation') {
        const pieces = (inner) => el.members
          .filter((m) => m.type === 'way' && m.geometry && (m.role === 'inner') === inner)
          .map((m) => toPoints(m.geometry));
        const outer = assembleRings(pieces(false));
        const inner = assembleRings(pieces(true));
        openRings += outer.open.length + inner.open.length;
        for (const r of outer.rings) add([r, ...inner.rings.filter((h) => pointInRing(h[0], r))]);
      }
    } else if (el.type === 'way' && el.geometry && /^(river|canal|stream|drain|ditch)$/.test(t.waterway ?? '') && !(t.tunnel && t.tunnel !== 'no')) {
      lines.push({ id: el.id, kind: t.waterway, name: t.name, points: toPoints(el.geometry) });
    }
  }
  // A relation's outer way can carry the same tags, and a fish farm can enclose ponds mapped one by one
  const ponds = polygons.filter((p) => !p.isArea);
  const kept = polygons.filter((p) => {
    if (p.isArea) return !ponds.some((q) => boundsOverlap(p.bounds, q.bounds) && q.rings[0].some((v) => pointInRing(v, p.rings[0])));
    return !(p.id[0] === 'w' && polygons.some((q) => q.id[0] === 'r' && ['west', 'east', 'south', 'north'].every((k) => q.bounds[k] === p.bounds[k])));
  });
  return { polygons: kept, lines, bridgeAreas, openRings };
}

/** Keep only the parts of a waterway line that are not already drawn as a water polygon */
export function outsideWater(line, polygons, refLat) {
  const near = polygons.filter((p) => boundsOverlap(p.bounds, boundsOf(line.points)));
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length > 1) out.push(run);
    run = [];
  };
  for (let i = 1; i < line.points.length; i++) {
    const a = line.points[i - 1];
    const b = line.points[i];
    const steps = Math.max(1, Math.ceil(lineLength([a, b], refLat) / 10));
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for (let s = 0; s < steps; s++) {
      if (near.some((p) => pointInPolygon(at((s + 0.5) / steps), p.rings))) flush();
      else {
        if (run.length === 0) run.push(at(s / steps));
        run.push(at((s + 1) / steps));
      }
    }
  }
  flush();
  return out;
}

/** Whole roads near a tile, plus every road around any bridge that reaches it, so neighbors solve bridges alike */
export function roadsForTile(roads, bounds, bufferM) {
  const picked = new Set(roads.filter((r) => boundsOverlap(r.bounds, padBounds(bounds, bufferM))));
  const groups = new Set([...picked].map((r) => r.group).filter(Boolean));
  for (const g of groups) {
    const decks = roads.filter((r) => r.group === g);
    const around = padBounds(boundsOf(decks.flatMap((d) => d.points)), 30);
    for (const r of roads) if (boundsOverlap(r.bounds, around)) picked.add(r);
  }
  return roads.filter((r) => picked.has(r));
}

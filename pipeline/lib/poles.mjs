/** Street poles: cleaning up detected positions, setting them beside the road and stringing wires */

const KY = 110650;
const toMeters = (lat0) => {
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  return { to: ([lng, lat]) => [lng * kx, lat * KY], from: ([x, y]) => [x / kx, y / KY] };
};
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

/** Nearest point on a set of segments, with the segment's direction */
function nearest(p, segments) {
  let best = null;
  for (const s of segments) {
    const dx = s.b[0] - s.a[0];
    const dy = s.b[1] - s.a[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.01) continue;
    const t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / (len * len)));
    const q = [s.a[0] + t * dx, s.a[1] + t * dy];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (!best || d < best.d) best = { d, q, u: [dx / len, dy / len], half: s.half, bridge: s.bridge, side: (dx * (p[1] - q[1]) - dy * (p[0] - q[0])) / len };
  }
  return best;
}

const segmentsOf = (roads, to) =>
  roads.flatMap((r) => r.points.slice(1).map((p, i) => ({ a: to(r.points[i]), b: to(p), half: (r.width ?? 0) / 2, bridge: !!r.group })));

/** Sideways position of each pole from the center line, positive on the same side however the road was drawn */
export function sidewaysOf(poles, roads) {
  const { to } = toMeters(roads[0].points[0][1]);
  const segments = segmentsOf(roads, to);
  return poles.map((pole) => {
    const p = to(pole.p);
    const n = nearest(p, segments);
    const forward = n.u[Math.abs(n.u[0]) > Math.abs(n.u[1]) ? 0 : 1] >= 0 ? 1 : -1;
    return { m: p, side: n.side * forward, u: n.u.map((v) => v * forward), half: n.half };
  });
}

const EDGE_M = 1; // poles usually stand about this far outside the road edge
const MAX_SHIFT_M = 6;

/** How badly poles miss the two road edges if everything is moved by `shift`; far misses count no more than 3 m */
export const edgeMiss = (list, shift) =>
  list.reduce((sum, r) => sum + Math.min(3, Math.abs(Math.abs(r.side - shift) - r.half - EDGE_M)), 0) / list.length;

/** The sideways shift that best puts the poles within `reach` meters of `at` on the two road edges */
export function shiftNear(rows, at, reach = 150) {
  const near = rows.filter((r) => Math.hypot(r.m[0] - at[0], r.m[1] - at[1]) < reach);
  if (near.length < 8) return 0;
  let best = { shift: 0, cost: Infinity };
  for (let shift = -MAX_SHIFT_M; shift <= MAX_SHIFT_M; shift += 0.25) {
    const cost = edgeMiss(near, shift) + Math.abs(shift) * 0.03; // prefer the smaller of two equal shifts
    if (cost < best.cost) best = { shift, cost };
  }
  return best.shift;
}

/** Photo positions can sit a few meters off the map sideways: line the two rows of poles up with the road edges */
export function alignPoles(poles, roads) {
  const { from } = toMeters(roads[0].points[0][1]);
  const rows = sidewaysOf(poles, roads);
  return poles.map((pole, i) => {
    const { m, u } = rows[i];
    const shift = shiftNear(rows, m);
    return { ...pole, p: from([m[0] + u[1] * shift, m[1] - u[0] * shift]), shift };
  });
}

/** One entry per real pole: detections closer than `radius` meters are the same one, the best-seen wins */
export function mergePoles(poles, radius) {
  if (poles.length === 0) return [];
  const { to } = toMeters(poles[0].p[1]);
  const kept = [];
  for (const pole of [...poles].sort((a, b) => b.photos - a.photos)) {
    const m = to(pole.p);
    if (!kept.some((k) => Math.hypot(k.m[0] - m[0], k.m[1] - m[1]) < radius)) kept.push({ ...pole, m });
  }
  return kept.map(({ m, ...pole }) => pole);
}

/**
 * Set poles of one road at its edge, clear of every carriageway, and join neighbors on the same side with wires.
 * Which poles carry power lines cannot be told from the detections, so tall ones are picked at typical spacing.
 * Stretches with nothing detected on either side for `gapM` get estimated poles; `isFree` keeps all of them off
 * buildings and water, and poles beside a bridge are left out.
 */
export function placePoles(poles, road, allRoads, { tallEvery = 28, maxSpan = 60, unsureM = 1.5, gapM = 60, isFree = () => true } = {}) {
  const { to, from } = toMeters(road[0].points[0][1]);
  const own = segmentsOf(road, to);
  const ids = new Set(road.map((r) => r.id));
  const ends = own.flatMap((s) => [s.a, s.b]);
  const box = [0, 1].map((k) => [Math.min(...ends.map((e) => e[k])) - 40, Math.max(...ends.map((e) => e[k])) + 40]);
  const others = segmentsOf(allRoads.filter((r) => !ids.has(r.id)), to).filter((s) =>
    [0, 1].every((k) => Math.max(s.a[k], s.b[k]) > box[k][0] && Math.min(s.a[k], s.b[k]) < box[k][1]));
  const blocked = (p) => {
    const o = nearest(p, own);
    if (o.d < o.half + 0.5) return true;
    return others.some((s) => {
      const n = nearest(p, [s]);
      return n && n.d < n.half + 0.4;
    });
  };
  const span = [0, 1].map((k) => box[k][1] - box[k][0]);
  const axis = span[0] > span[1] ? 0 : 1;

  const placed = [];
  let dropped = 0;
  let unsure = 0;
  let onBridge = 0;
  const stand = (n, off) => {
    for (const slide of [0, 1, -1, 2, -2, 3, -3, 4, -4, 6, -6, 8, -8]) {
      const p = [n.q[0] - n.u[1] * off + n.u[0] * slide, n.q[1] + n.u[0] * off + n.u[1] * slide];
      if (!blocked(p) && isFree(from(p))) return p;
    }
    return null;
  };
  for (const pole of poles) {
    const n = nearest(to(pole.p), own);
    if (n.bridge) {
      onBridge++;
      continue;
    }
    // This close to the center line, the side it stands on is a guess
    if (n.d < unsureM) {
      unsure++;
      continue;
    }
    const sign = n.side >= 0 ? 1 : -1;
    const off = Math.min(Math.max(n.d, n.half + 0.7), n.half + 2.2) * sign;
    const spot = stand(n, off);
    if (!spot) {
      dropped++;
      continue;
    }
    const forward = n.u[axis] >= 0 ? 1 : -1;
    placed.push({ p: spot, photos: pole.photos, side: sign * forward, u: n.u.map((v) => v * forward), s: spot[axis], tall: false });
  }

  // Walk the road and fill stretches where nothing was detected, on the side the last pole stood on
  const seenAt = placed.map((p) => p.p);
  const far = (p, list, reach) => list.every((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) > reach);
  let estimated = 0;
  for (const s of own) {
    if (s.bridge) continue;
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    for (let d = 0; d < len; d += 5) {
      const q = [s.a[0] + ((s.b[0] - s.a[0]) * d) / len, s.a[1] + ((s.b[1] - s.a[1]) * d) / len];
      if (!far(q, seenAt, gapM / 2) || !far(q, placed.map((p) => p.p), tallEvery)) continue;
      const n = nearest(q, own);
      if (n.bridge) continue;
      const forward = n.u[axis] >= 0 ? 1 : -1;
      const close = [...placed].sort((a, b) => Math.hypot(a.p[0] - q[0], a.p[1] - q[1]) - Math.hypot(b.p[0] - q[0], b.p[1] - q[1]))[0];
      const side = close?.side ?? 1;
      const p = stand({ ...n, q }, (n.half + 1) * side * forward);
      if (!p) continue;
      placed.push({ p, photos: 0, side, u: n.u.map((v) => v * forward), s: p[axis], tall: false });
      estimated++;
    }
  }

  const out = { poles: [], wires: [] };
  for (const side of [1, -1]) {
    const row = [];
    for (const pole of placed.filter((p) => p.side === side).sort((a, b) => b.photos - a.photos)) {
      if (!row.some((r) => Math.hypot(r.p[0] - pole.p[0], r.p[1] - pole.p[1]) < 5)) row.push(pole);
    }
    row.sort((a, b) => a.s - b.s);
    let lastTall = null;
    row.forEach((pole, i) => {
      const gap = (q) => Math.hypot(q.p[0] - pole.p[0], q.p[1] - pole.p[1]);
      const before = row[i - 1];
      if (before && gap(before) <= maxSpan) out.wires.push({ a: before, b: pole, power: false });
      if (!lastTall || gap(lastTall) >= tallEvery) {
        pole.tall = true;
        if (lastTall && gap(lastTall) <= maxSpan) out.wires.push({ a: lastTall, b: pole, power: true });
        lastTall = pole;
      }
    });
    out.poles.push(...row);
  }
  const ll = new Map(out.poles.map((p) => [p, from(p.p)]));
  return {
    dropped,
    unsure,
    onBridge,
    estimated,
    poles: out.poles.map((p) => ({ at: ll.get(p), tall: p.tall, u: p.u, estimated: p.photos === 0 })),
    wires: out.wires.map((w) => ({ a: ll.get(w.a), b: ll.get(w.b), power: w.power })),
  };
}

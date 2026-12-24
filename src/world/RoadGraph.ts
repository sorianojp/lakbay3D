import type { RoadSurface } from './RoadSurface';

export interface GraphPoint {
  x: number;
  z: number;
}

export interface RawGraphRoad {
  roadId: number;
  cls: string;
  surface: RoadSurface;
  isOneWay: boolean;
  isRamp: boolean;
  width: number;
  halfW: number;
  sidewalkW: number;
  pts: GraphPoint[];
  tint: number;
  hasSidewalk: boolean;
  hasLamps: boolean;
  hasCrosswalk: boolean;
  hasTrafficLight: boolean;
  centerStyle: 'double_yellow' | 'dashed_white' | 'none';
  multiLane: boolean;
  /**
   * Set on the first stretch of a bridge that lands on ground roads at pts[0]. It takes part in solving that
   * junction as an ordinary arm, but never crosses other roads and is not drawn as a ground road.
   */
  isBridgeStub?: boolean;
}

export interface RoadNode {
  id: number;
  x: number;
  z: number;
  arms: NodeArm[];
  isMajorJunction: boolean;
  maxHalfW: number;
  minSweepRad: number; // smallest angle between any two consecutive arms at this node
  inscribedRadius: number; // safe radius strictly inside junction asphalt (never clips curbs!)
}

export interface NodeArm {
  edgeId: number;
  isStart: boolean; // true if edge starts at this node, false if edge ends at this node
  dirX: number; // unit vector pointing OUTWARD from node along edge
  dirZ: number;
  angle: number; // atan2(dirZ, dirX)
  halfW: number;
  sidewalkW: number;
  trimDist: number; // trimmed distance back from node center
  leftPt: GraphPoint; // trimmed left edge point (looking outward from node)
  rightPt: GraphPoint; // trimmed right edge point (looking outward from node)
  swLeftPt: GraphPoint; // outer sidewalk point on left
  swRightPt: GraphPoint; // outer sidewalk point on right
}

export interface CornerFillet {
  nodeId: number;
  armA: NodeArm;
  armB: NodeArm;
  asphaltArc: GraphPoint[]; // smooth curve from armA.leftPt -> armB.rightPt (CCW around node)
  sidewalkArc: GraphPoint[]; // outer sidewalk curve if both arms have sidewalks
  hasSidewalk: boolean;
  paintedCurb: boolean;
  sweepRad: number;
}

export interface RoadGraphEdge {
  edgeId: number;
  source: RawGraphRoad;
  startNodeId: number;
  endNodeId: number;
  pts: GraphPoint[]; // full polyline from startNode to endNode
  trimmedPts: GraphPoint[]; // trimmed polyline strictly outside both intersection polygons
  trimmedCumDist: Float64Array;
  trimmedLen: number;
  trimStart: number;
  trimEnd: number;
  startIsJunction: boolean; // true if startNode is a real pedestrian-crossable 3+ arm intersection
  endIsJunction: boolean; // true if endNode is a real pedestrian-crossable 3+ arm intersection
  startIsNode: boolean; // true if startNode has a solved junction polygon
  endIsNode: boolean; // true if endNode has a solved junction polygon
}

export interface SolvedRoadGraph {
  nodes: RoadNode[];
  edges: RoadGraphEdge[];
  junctionPolygons: Array<{
    node: RoadNode;
    perimeter: GraphPoint[];
    fillets: CornerFillet[];
    tint: number;
  }>;
}

/** Endpoints closer than this (meters) share one node; small enough to keep divided carriageways separate */
const NODE_SNAP = 1.6;

function segIntersectParams(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number
): { t: number; u: number; x: number; z: number } | null {
  const rx = bx - ax;
  const rz = bz - az;
  const sx = dx - cx;
  const sz = dz - cz;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-6) return null;
  const qpx = cx - ax;
  const qpz = cz - az;
  const t = (qpx * sz - qpz * sx) / denom;
  const u = (qpx * rz - qpz * rx) / denom;
  // Inclusive ends: OSM roads normally cross at a SHARED vertex (t or u exactly 0 or 1)
  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    return { t, u, x: ax + rx * t, z: az + rz * t };
  }
  return null;
}

function lineLineIntersect(
  p1x: number, p1z: number, d1x: number, d1z: number,
  p2x: number, p2z: number, d2x: number, d2z: number
): { t1: number; t2: number; x: number; z: number } | null {
  const denom = d1x * d2z - d1z * d2x;
  if (Math.abs(denom) < 1e-4) return null;
  const dx = p2x - p1x;
  const dz = p2z - p1z;
  const t1 = (dx * d2z - dz * d2x) / denom;
  const t2 = (dx * d1z - dz * d1x) / denom;
  return { t1, t2, x: p1x + d1x * t1, z: p1z + d1z * t1 };
}

function polylineLength(pts: GraphPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  }
  return len;
}

export function samplePointAtDist(pts: GraphPoint[], dist: number): { x: number; z: number; dirX: number; dirZ: number } {
  if (pts.length < 2) {
    return { x: pts[0]?.x ?? 0, z: pts[0]?.z ?? 0, dirX: 1, dirZ: 0 };
  }
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz);
    if (l < 1e-5) continue;
    if (acc + l >= dist || i === pts.length - 2) {
      const t = Math.max(0, Math.min(1, (dist - acc) / l));
      return {
        x: a.x + dx * t,
        z: a.z + dz * t,
        dirX: dx / l,
        dirZ: dz / l,
      };
    }
    acc += l;
  }
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const l = Math.hypot(last.x - prev.x, last.z - prev.z) || 1;
  return { x: last.x, z: last.z, dirX: (last.x - prev.x) / l, dirZ: (last.z - prev.z) / l };
}

function trimPolyline(pts: GraphPoint[], trimStart: number, trimEnd: number): GraphPoint[] {
  const total = polylineLength(pts);
  if (total <= trimStart + trimEnd + 0.02) return [];

  const startD = trimStart;
  const endD = total - trimEnd;
  const out: GraphPoint[] = [];

  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l = Math.hypot(dx, dz);
    if (l < 1e-5) continue;

    const segStart = acc;
    const segEnd = acc + l;

    if (segEnd < startD) {
      acc = segEnd;
      continue;
    }
    if (segStart > endD) break;

    const t0 = Math.max(0, (startD - segStart) / l);
    const t1 = Math.min(1, (endD - segStart) / l);

    if (out.length === 0) {
      out.push({ x: a.x + dx * t0, z: a.z + dz * t0 });
    }
    const ex = a.x + dx * t1;
    const ez = a.z + dz * t1;
    const prev = out[out.length - 1];
    if (Math.hypot(ex - prev.x, ez - prev.z) >= 0.2 || out.length === 1) {
      out.push({ x: ex, z: ez });
    } else {
      // Slide the previous vertex instead of dropping this one, so the ribbon always reaches its trim point
      prev.x = ex;
      prev.z = ez;
    }

    acc = segEnd;
    if (segEnd >= endD) break;
  }

  return out.length >= 2 ? out : [];
}

/** Distance from point P to segment AB */
function distPointToSeg(
  px: number, pz: number,
  ax: number, az: number, bx: number, bz: number
): number {
  const abx = bx - ax, abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq)) : 0;
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

/**
 * Build a true topological ground-road Node/Edge graph:
 * 1. Detects all planar road-to-road crossings & T-junctions and splits polylines cleanly at junction nodes.
 * 2. Clusters co-located endpoints into canonical RoadNodes (1.6m snap preserves divided carriageways!).
 * 3. Solves exact non-overlapping intersection setbacks, acute Y-fork gore clearances, degree-2
 *    bend/width-taper transitions, and smooth 6-step quadratic Bezier curb-return fillets at every node.
 * 4. Trims incoming road edges cleanly back from every junction so NO TWO ROAD RIBBONS EVER OVERLAP!
 */
export function buildSolvedRoadGraph(rawRoads: RawGraphRoad[]): SolvedRoadGraph {
  if (rawRoads.length === 0) {
    return { nodes: [], edges: [], junctionPolygons: [] };
  }

  // 1. Collect per-road split distances (from exact segment crossings + endpoint T-junctions)
  const cumDists = rawRoads.map((r) => {
    const cum = new Float64Array(r.pts.length);
    for (let i = 1; i < r.pts.length; i++) {
      cum[i] = cum[i - 1] + Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].z - r.pts[i - 1].z);
    }
    return cum;
  });
  const splitDists: number[][] = rawRoads.map(() => []);
  const teePoints: GraphPoint[] = [];
  const addSplit = (roadIdx: number, segIdx: number, t: number) => {
    const cum = cumDists[roadIdx];
    splitDists[roadIdx].push(cum[segIdx] + (cum[segIdx + 1] - cum[segIdx]) * Math.max(0, Math.min(1, t)));
  };

  // Precompute road AABBs for fast spatial filtering
  const aabbs = rawRoads.map((r) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of r.pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    return { minX: minX - 2.5, maxX: maxX + 2.5, minZ: minZ - 2.5, maxZ: maxZ + 2.5 };
  });

  // 1a. Segment-segment planar intersections & T-junction endpoint snaps
  for (let i = 0; i < rawRoads.length; i++) {
    const ri = rawRoads[i];
    const bi = aabbs[i];
    for (let j = i + 1; j < rawRoads.length; j++) {
      const bj = aabbs[j];
      if (bi.maxX < bj.minX || bi.minX > bj.maxX || bi.maxZ < bj.minZ || bi.minZ > bj.maxZ) {
        continue;
      }
      const rj = rawRoads[j];
      if (ri.isBridgeStub && rj.isBridgeStub) continue;
      const canCross = !ri.isBridgeStub && !rj.isBridgeStub;
      for (let si = 0; canCross && si < ri.pts.length - 1; si++) {
        const a = ri.pts[si];
        const b = ri.pts[si + 1];
        const sMinX = Math.min(a.x, b.x) - 1.8, sMaxX = Math.max(a.x, b.x) + 1.8;
        const sMinZ = Math.min(a.z, b.z) - 1.8, sMaxZ = Math.max(a.z, b.z) + 1.8;

        for (let sj = 0; sj < rj.pts.length - 1; sj++) {
          const c = rj.pts[sj];
          const d = rj.pts[sj + 1];
          if (
            Math.max(c.x, d.x) < sMinX ||
            Math.min(c.x, d.x) > sMaxX ||
            Math.max(c.z, d.z) < sMinZ ||
            Math.min(c.z, d.z) > sMaxZ
          ) {
            continue;
          }
          const hit = segIntersectParams(a.x, a.z, b.x, b.z, c.x, c.z, d.x, d.z);
          if (hit) {
            addSplit(i, si, hit.t);
            addSplit(j, sj, hit.u);
          }
        }
      }

      // Check T-junctions: endpoints of ri touching interior of rj, and vice versa
      const snapEndpointToRoad = (ep: GraphPoint, targetIdx: number) => {
        const target = rawRoads[targetIdx];
        let bestDistSq = NODE_SNAP * NODE_SNAP;
        let bestSeg = -1;
        let bestT = 0;
        for (let s = 0; s < target.pts.length - 1; s++) {
          const a = target.pts[s];
          const b = target.pts[s + 1];
          const abx = b.x - a.x, abz = b.z - a.z;
          const lenSq = abx * abx + abz * abz;
          if (lenSq < 1e-4) continue;
          const t = Math.max(0, Math.min(1, ((ep.x - a.x) * abx + (ep.z - a.z) * abz) / lenSq));
          const px = a.x + abx * t;
          const pz = a.z + abz * t;
          const d2 = (ep.x - px) * (ep.x - px) + (ep.z - pz) * (ep.z - pz);
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestSeg = s;
            bestT = t;
          }
        }
        if (bestSeg >= 0) {
          const cum = cumDists[targetIdx];
          const dist = cum[bestSeg] + (cum[bestSeg + 1] - cum[bestSeg]) * bestT;
          // Touching the target's own end is a plain end-to-end join, handled by node clustering
          if (dist < NODE_SNAP || cum[cum.length - 1] - dist < NODE_SNAP) return;
          const a = target.pts[bestSeg];
          const b = target.pts[bestSeg + 1];
          teePoints.push({ x: a.x + (b.x - a.x) * bestT, z: a.z + (b.z - a.z) * bestT });
          addSplit(targetIdx, bestSeg, bestT);
        }
      };

      if (!rj.isBridgeStub) {
        snapEndpointToRoad(ri.pts[0], j);
        if (!ri.isBridgeStub) snapEndpointToRoad(ri.pts[ri.pts.length - 1], j);
      }
      if (!ri.isBridgeStub) {
        snapEndpointToRoad(rj.pts[0], i);
        if (!rj.isBridgeStub) snapEndpointToRoad(rj.pts[rj.pts.length - 1], i);
      }
    }
  }

  // 2. Materialize split polylines & cluster vertices into spatial RoadNodes (1.6m snap keeps divided lanes separate!)
  const nodes: RoadNode[] = [];
  const GRID_CELL = 3.5;
  const nodeGrid = new Map<string, number[]>();

  const getOrCreateNode = (x: number, z: number): number => {
    const gx = Math.floor(x / GRID_CELL);
    const gz = Math.floor(z / GRID_CELL);
    let bestId = -1;
    let bestD2 = NODE_SNAP * NODE_SNAP;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = nodeGrid.get(`${gx + ox},${gz + oz}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const n = nodes[list[k]];
          const d2 = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestId = n.id;
          }
        }
      }
    }
    if (bestId >= 0) return bestId;
    return createNode(x, z, true);
  };

  const createNode = (x: number, z: number, joinable: boolean): number => {
    const id = nodes.length;
    nodes.push({
      id,
      x,
      z,
      arms: [],
      isMajorJunction: false,
      maxHalfW: 0,
      minSweepRad: Math.PI,
      inscribedRadius: 0,
    });
    if (!joinable) return id;
    const key = `${Math.floor(x / GRID_CELL)},${Math.floor(z / GRID_CELL)}`;
    let bucket = nodeGrid.get(key);
    if (!bucket) {
      bucket = [];
      nodeGrid.set(key, bucket);
    }
    bucket.push(id);
    return id;
  };

  // Seed T-junction nodes on the through road first, so side roads bend to meet it (never the reverse)
  for (const p of teePoints) getOrCreateNode(p.x, p.z);

  // Register all split sub-polylines as canonical graph edges
  const edges: RoadGraphEdge[] = [];

  for (let rIdx = 0; rIdx < rawRoads.length; rIdx++) {
    const road = rawRoads[rIdx];
    const cum = cumDists[rIdx];
    const roadLen = cum[cum.length - 1];

    // Merge near-duplicate splits (a shared vertex is reported once per touching segment)
    const cuts: number[] = [];
    for (const d of splitDists[rIdx].sort((u, v) => u - v)) {
      if (d < 0.75 || roadLen - d < 0.75) continue;
      if (cuts.length > 0 && d - cuts[cuts.length - 1] < 0.75) continue;
      cuts.push(d);
    }

    const subPolys: GraphPoint[][] = [];
    let currentPoly: GraphPoint[] = [{ x: road.pts[0].x, z: road.pts[0].z }];
    let cutIdx = 0;
    for (let s = 0; s < road.pts.length - 1; s++) {
      const a = road.pts[s];
      const b = road.pts[s + 1];
      const segLen = cum[s + 1] - cum[s];
      while (cutIdx < cuts.length && cuts[cutIdx] <= cum[s + 1]) {
        const t = segLen > 1e-6 ? (cuts[cutIdx] - cum[s]) / segLen : 0;
        const cut = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        const prev = currentPoly[currentPoly.length - 1];
        if (currentPoly.length > 1 && Math.hypot(cut.x - prev.x, cut.z - prev.z) < 0.05) currentPoly.pop();
        currentPoly.push(cut);
        subPolys.push(currentPoly);
        currentPoly = [{ x: cut.x, z: cut.z }];
        cutIdx++;
      }
      const prev = currentPoly[currentPoly.length - 1];
      if (Math.hypot(b.x - prev.x, b.z - prev.z) >= 0.05) currentPoly.push({ x: b.x, z: b.z });
    }
    if (currentPoly.length >= 2) subPolys.push(currentPoly);

    for (const poly of subPolys) {
      const startNodeId = getOrCreateNode(poly[0].x, poly[0].z);
      const tail = poly[poly.length - 1];
      // A stub's far end is mid-deck, so nothing on the ground may join it
      const endNodeId = road.isBridgeStub ? createNode(tail.x, tail.z, false) : getOrCreateNode(tail.x, tail.z);
      if (startNodeId === endNodeId && polylineLength(poly) < 10) continue;

      poly[0] = { x: nodes[startNodeId].x, z: nodes[startNodeId].z };
      poly[poly.length - 1] = { x: nodes[endNodeId].x, z: nodes[endNodeId].z };

      const edgeId = edges.length;
      const edge: RoadGraphEdge = {
        edgeId,
        source: road,
        startNodeId,
        endNodeId,
        pts: poly,
        trimmedPts: poly,
        trimmedCumDist: new Float64Array(0),
        trimmedLen: 0,
        trimStart: 0,
        trimEnd: 0,
        startIsJunction: false,
        endIsJunction: false,
        startIsNode: false,
        endIsNode: false,
      };
      edges.push(edge);

      const polyLen = polylineLength(poly);
      const sampleDist = Math.min(3.0, polyLen * 0.38);

      const sSample = samplePointAtDist(poly, sampleDist);
      const sDx = sSample.x - poly[0].x;
      const sDz = sSample.z - poly[0].z;
      const sLen = Math.hypot(sDx, sDz) || 1;
      const sDirX = sDx / sLen;
      const sDirZ = sDz / sLen;

      const revPoly = [...poly].reverse();
      const eSample = samplePointAtDist(revPoly, sampleDist);
      const eDx = eSample.x - revPoly[0].x;
      const eDz = eSample.z - revPoly[0].z;
      const eLen = Math.hypot(eDx, eDz) || 1;
      const eDirX = eDx / eLen;
      const eDirZ = eDz / eLen;

      const zeroPt = { x: 0, z: 0 };
      nodes[startNodeId].arms.push({
        edgeId,
        isStart: true,
        dirX: sDirX,
        dirZ: sDirZ,
        angle: Math.atan2(sDirZ, sDirX),
        halfW: road.halfW,
        sidewalkW: road.sidewalkW,
        trimDist: 0,
        leftPt: zeroPt,
        rightPt: zeroPt,
        swLeftPt: zeroPt,
        swRightPt: zeroPt,
      });
      nodes[endNodeId].arms.push({
        edgeId,
        isStart: false,
        dirX: eDirX,
        dirZ: eDirZ,
        angle: Math.atan2(eDirZ, eDirX),
        halfW: road.halfW,
        sidewalkW: road.sidewalkW,
        trimDist: 0,
        leftPt: zeroPt,
        rightPt: zeroPt,
        swLeftPt: zeroPt,
        swRightPt: zeroPt,
      });
    }
  }

  // 3. Solve exact non-overlapping intersection setbacks, acute Y-fork gores & smooth fillets at every Node!
  const junctionPolygons: SolvedRoadGraph['junctionPolygons'] = [];

  for (const node of nodes) {
    if (node.arms.length < 2) continue;

    // Sort arms strictly CCW around node when viewed from +Y above (descending atan2(z, x))
    node.arms.sort((a, b) => b.angle - a.angle);

    let maxHalfW = 0;
    let bestTint = 0xa8b0bd;
    let isMajor = false;
    for (const arm of node.arms) {
      const src = edges[arm.edgeId].source;
      if (arm.halfW > maxHalfW) {
        maxHalfW = arm.halfW;
        bestTint = src.tint;
      }
      if (src.cls === 'trunk' || src.cls === 'primary' || src.cls === 'secondary') {
        isMajor = true;
      }
    }
    node.maxHalfW = maxHalfW;

    // Degree-2 smooth continuation check:
    // ONLY skip creating a transition polygon when the two arms are nearly perfectly straight (< 4 deg)
    // AND identical width (< 0.08m diff). Otherwise emit a seamless tapered/curved transition polygon!
    if (node.arms.length === 2) {
      const a0 = node.arms[0];
      const a1 = node.arms[1];
      const dot = a0.dirX * a1.dirX + a0.dirZ * a1.dirZ;
      if (dot < -0.9975 && Math.abs(a0.halfW - a1.halfW) < 0.08 && Math.abs(a0.sidewalkW - a1.sidewalkW) < 0.08) {
        continue;
      }
    }

    const nArms = node.arms.length;
    const cornerPts: GraphPoint[] = [];
    const pairSweeps: number[] = [];
    let minSweepRad = Math.PI * 2;

    // Left normal (CCW +90 deg from outward dir in XZ viewed from +Y): (+dirZ, -dirX)
    // Right normal (CW -90 deg): (-dirZ, +dirX)
    const leftNorm = (arm: NodeArm) => ({ x: arm.dirZ, z: -arm.dirX });
    const rightNorm = (arm: NodeArm) => ({ x: -arm.dirZ, z: arm.dirX });

    for (let k = 0; k < nArms; k++) {
      const armA = node.arms[k];
      const armB = node.arms[(k + 1) % nArms];

      // Exact CCW sweep angle from armA to armB in (0, 2*PI]
      let sweep = armA.angle - armB.angle;
      while (sweep <= 0) sweep += Math.PI * 2;
      while (sweep > Math.PI * 2) sweep -= Math.PI * 2;
      pairSweeps.push(sweep);
      if (sweep < minSweepRad) minSweepRad = sweep;

      const lA = leftNorm(armA);
      const rB = rightNorm(armB);

      const p1x = node.x + lA.x * armA.halfW;
      const p1z = node.z + lA.z * armA.halfW;
      const p2x = node.x + rB.x * armB.halfW;
      const p2z = node.z + rB.z * armB.halfW;

      const edgeALen = polylineLength(edges[armA.edgeId].pts);
      const edgeBLen = polylineLength(edges[armB.edgeId].pts);

      // For acute Y-forks (sweep < 55 deg), allow larger trim so the two branches clear each other cleanly!
      const isAcuteGore = sweep < 1.05; // < ~60 deg
      const goreClearDist = isAcuteGore
        ? (armA.halfW + armB.halfW) / Math.max(0.24, Math.sin(sweep)) + 1.2
        : maxHalfW * 2.2 + 3.5;

      const maxTrimA = Math.min(edgeALen * 0.45, Math.max(maxHalfW * 2.4 + 4.0, Math.min(28, goreClearDist)));
      const maxTrimB = Math.min(edgeBLen * 0.45, Math.max(maxHalfW * 2.4 + 4.0, Math.min(28, goreClearDist)));

      const hit = lineLineIntersect(p1x, p1z, armA.dirX, armA.dirZ, p2x, p2z, armB.dirX, armB.dirZ);
      let setA = nArms === 2 ? Math.max(1.2, Math.abs(armA.halfW - armB.halfW) * 1.4 + 1.4) : maxHalfW * 0.85;
      let setB = setA;

      if (hit && hit.t1 >= -0.5 && hit.t2 >= -0.5 && sweep < Math.PI - 0.14) {
        // Smaller fillet on acute Y-gores (crisp nose), classic 1.8m-2.4m radius on 90-deg city corners
        const filletR = isAcuteGore
          ? 0.75
          : Math.min(2.4, Math.min(armA.halfW, armB.halfW) * 0.48);
        setA = Math.max(0.7, Math.min(maxTrimA, Math.max(0, hit.t1) + filletR));
        setB = Math.max(0.7, Math.min(maxTrimB, Math.max(0, hit.t2) + filletR));

        // Keep Bezier control point at the real curb intersection (clamped smoothly only if extreme)
        const hitDist = Math.hypot(hit.x - node.x, hit.z - node.z);
        const maxCtrlDist = isAcuteGore ? Math.min(26, goreClearDist) : maxHalfW * 3.0;
        const scale = hitDist > maxCtrlDist ? maxCtrlDist / hitDist : 1;
        cornerPts.push({
          x: node.x + (hit.x - node.x) * scale,
          z: node.z + (hit.z - node.z) * scale,
        });
      } else {
        // Nearly straight / reflex corner (>= 172 deg, e.g. T-junction flat side or degree-2 width taper!)
        setA = Math.min(maxTrimA, nArms === 2 ? Math.max(1.4, Math.abs(armA.halfW - armB.halfW) * 1.8 + 1.2) : Math.max(armA.halfW, armB.halfW) * 0.85);
        setB = Math.min(maxTrimB, nArms === 2 ? Math.max(1.4, Math.abs(armA.halfW - armB.halfW) * 1.8 + 1.2) : Math.max(armA.halfW, armB.halfW) * 0.85);
        cornerPts.push({
          x: (p1x + p2x) * 0.5,
          z: (p1z + p2z) * 0.5,
        });
      }

      if (setA > armA.trimDist) armA.trimDist = setA;
      if (setB > armB.trimDist) armB.trimDist = setB;
    }

    node.minSweepRad = minSweepRad;
    // Only mark as major pedestrian/Yellow-Box junction when 3+ arms meet at real crossing angles (not an acute Y-split!)
    const isRealCrossing = nArms >= 3 && minSweepRad >= 0.78; // >= ~45 deg
    node.isMajorJunction = isRealCrossing && isMajor;

    // Clamp every arm's trim distance & compute exact trimmed left/right asphalt & sidewalk attachment points
    for (const arm of node.arms) {
      const edge = edges[arm.edgeId];
      const eLen = polylineLength(edge.pts);
      arm.trimDist = Math.max(0.6, Math.min(eLen * 0.45, arm.trimDist));

      const poly = arm.isStart ? edge.pts : [...edge.pts].reverse();
      const s = samplePointAtDist(poly, arm.trimDist);
      const dX = s.dirX;
      const dZ = s.dirZ;
      const lX = dZ, lZ = -dX;
      const rX = -dZ, rZ = dX;

      arm.leftPt = { x: s.x + lX * arm.halfW, z: s.z + lZ * arm.halfW };
      arm.rightPt = { x: s.x + rX * arm.halfW, z: s.z + rZ * arm.halfW };
      const swTotal = arm.halfW + arm.sidewalkW;
      arm.swLeftPt = { x: s.x + lX * swTotal, z: s.z + lZ * swTotal };
      arm.swRightPt = { x: s.x + rX * swTotal, z: s.z + rZ * swTotal };

      if (arm.isStart) {
        edge.trimStart = arm.trimDist;
        edge.startIsJunction = isRealCrossing;
        edge.startIsNode = true;
      } else {
        edge.trimEnd = arm.trimDist;
        edge.endIsJunction = isRealCrossing;
        edge.endIsNode = true;
      }
    }

    // Build unified CCW intersection asphalt perimeter + smooth 6-segment quadratic Bezier curb-return fillets!
    const perimeter: GraphPoint[] = [];
    const fillets: CornerFillet[] = [];

    for (let k = 0; k < nArms; k++) {
      const armA = node.arms[k];
      const armB = node.arms[(k + 1) % nArms];
      const sweep = pairSweeps[k];
      let ctrl = cornerPts[k];

      // Arm A's trimmed entry edge: right -> left (CCW)
      perimeter.push(armA.rightPt);
      perimeter.push(armA.leftPt);

      const chordLen = Math.hypot(armA.leftPt.x - armB.rightPt.x, armA.leftPt.z - armB.rightPt.z);
      const midX = (armA.leftPt.x + armB.rightPt.x) * 0.5;
      const midZ = (armA.leftPt.z + armB.rightPt.z) * 0.5;

      // Guard against inverted / self-intersecting control points on acute Y-forks or reflex corners!
      // Verify ctrl lies on the outward side (or cleanly near midpoint) of the chord armA.leftPt -> armB.rightPt.
      const isReflexOrStraight = sweep >= Math.PI - 0.18;
      if (isReflexOrStraight || chordLen < 0.8) {
        ctrl = { x: midX, z: midZ };
      } else {
        // Ensure ctrl isn't pulled closer to node center than the chord midpoint when acute
        const midDist = Math.hypot(midX - node.x, midZ - node.z);
        const ctrlDist = Math.hypot(ctrl.x - node.x, ctrl.z - node.z);
        if (sweep < 1.15 && ctrlDist < midDist * 0.72) {
          ctrl = {
            x: midX * 0.7 + ctrl.x * 0.3,
            z: midZ * 0.7 + ctrl.z * 0.3,
          };
        }
      }

      const arcPts: GraphPoint[] = [];
      const swArcPts: GraphPoint[] = [];
      const steps = 6;
      const hasBothSw = armA.sidewalkW > 0 && armB.sidewalkW > 0;

      // Check whether the outer sidewalk wedge fits cleanly without self-intersecting inside an acute Y-gore!
      const swW = (armA.sidewalkW + armB.sidewalkW) * 0.5;
      const isTightAcuteGore = sweep < 1.05 && chordLen < swW * 2.1;

      const cdx = ctrl.x - node.x;
      const cdz = ctrl.z - node.z;
      const cLen = Math.hypot(cdx, cdz) || 1;

      // Project outward sidewalk control point cleanly along bisector (mitering smoothly for 90 deg corners)
      const bisMiter = sweep < Math.PI - 0.18 ? Math.min(1.42, 1 / Math.max(0.55, Math.sin(sweep * 0.5))) : 1.0;
      const swCtrl = isReflexOrStraight
        ? {
            x: (armA.swLeftPt.x + armB.swRightPt.x) * 0.5,
            z: (armA.swLeftPt.z + armB.swRightPt.z) * 0.5,
          }
        : {
            x: ctrl.x + (cdx / cLen) * swW * bisMiter,
            z: ctrl.z + (cdz / cLen) * swW * bisMiter,
          };

      for (let st = 0; st <= steps; st++) {
        const t = st / steps;
        const omt = 1 - t;
        const ax = omt * omt * armA.leftPt.x + 2 * omt * t * ctrl.x + t * t * armB.rightPt.x;
        const az = omt * omt * armA.leftPt.z + 2 * omt * t * ctrl.z + t * t * armB.rightPt.z;
        arcPts.push({ x: ax, z: az });
        if (st > 0 && st < steps) {
          perimeter.push({ x: ax, z: az });
        }

        if (hasBothSw && !isTightAcuteGore) {
          const sx = omt * omt * armA.swLeftPt.x + 2 * omt * t * swCtrl.x + t * t * armB.swRightPt.x;
          const sz = omt * omt * armA.swLeftPt.z + 2 * omt * t * swCtrl.z + t * t * armB.swRightPt.z;
          swArcPts.push({ x: sx, z: sz });
        }
      }

      const srcA = edges[armA.edgeId].source;
      const srcB = edges[armB.edgeId].source;
      const painted =
        (isRealCrossing ||
          srcA.cls === 'trunk' ||
          srcA.cls === 'primary' ||
          srcB.cls === 'trunk' ||
          srcB.cls === 'primary') &&
        !isTightAcuteGore;

      fillets.push({
        nodeId: node.id,
        armA,
        armB,
        asphaltArc: arcPts,
        sidewalkArc: swArcPts,
        hasSidewalk: hasBothSw && !isTightAcuteGore && chordLen > 0.45,
        paintedCurb: painted,
        sweepRad: sweep,
      });
    }

    // Compute exact inscribed radius from node center to nearest perimeter segment (keeps Yellow Box 100% inside asphalt!)
    let minEdgeDist = Infinity;
    for (let k = 0; k < perimeter.length; k++) {
      const p0 = perimeter[k];
      const p1 = perimeter[(k + 1) % perimeter.length];
      const d = distPointToSeg(node.x, node.z, p0.x, p0.z, p1.x, p1.z);
      if (d < minEdgeDist) minEdgeDist = d;
    }
    node.inscribedRadius = Number.isFinite(minEdgeDist) ? minEdgeDist : 0;

    if (perimeter.length >= 3) {
      junctionPolygons.push({
        node,
        perimeter,
        fillets,
        tint: bestTint,
      });
    }
  }

  // 4. Trim every edge cleanly outside its junction polygons!
  for (const edge of edges) {
    const trimmed = trimPolyline(edge.pts, edge.trimStart, edge.trimEnd);
    edge.trimmedPts = trimmed;
    const cum = new Float64Array(trimmed.length);
    let total = 0;
    for (let i = 1; i < trimmed.length; i++) {
      total += Math.hypot(trimmed[i].x - trimmed[i - 1].x, trimmed[i].z - trimmed[i - 1].z);
      cum[i] = total;
    }
    edge.trimmedCumDist = cum;
    edge.trimmedLen = total;
  }

  return { nodes, edges, junctionPolygons };
}

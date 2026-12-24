import * as THREE from 'three';
import { ParsedPolygon } from './TileFetcher';

type Point = { x: number; z: number };
type TileFrac = (x: number, z: number) => { u: number; v: number };

/** A stretch of shoreline, with water on one side and land on the other */
export interface BankEdge {
  a: Point;
  b: Point;
  level: number;
}

const MAX_EDGE_M = 12;
/** Edges this close to the tile border (in tiles, about 0.7 m) were made by clipping and are not real banks */
const BORDER_EPS = 3e-4;
const MASK_SIZE = 1024;
const CUT_DEPTH_M = 400;

const levelOf = (poly: ParsedPolygon) => Number(poly.props['level']);

function boundsOf(ring: Point[]) {
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const p of ring) {
    b.minX = Math.min(b.minX, p.x);
    b.maxX = Math.max(b.maxX, p.x);
    b.minZ = Math.min(b.minZ, p.z);
    b.maxZ = Math.max(b.maxZ, p.z);
  }
  return b;
}

function insideRing(x: number, z: number, ring: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** Real shorelines only: skips tile borders and lines where two mapped water areas touch */
export function findBankEdges(water: ParsedPolygon[], tileFrac: TileFrac): BankEdge[] {
  const bounds = water.map((w) => boundsOf(w.rings[0]));
  const out: BankEdge[] = [];
  water.forEach((poly, self) => {
    const level = levelOf(poly);
    const inOtherWater = (x: number, z: number) =>
      water.some((w, i) => {
        const b = bounds[i];
        if (i === self || x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return false;
        return insideRing(x, z, w.rings[0]) && !w.rings.slice(1).some((h) => insideRing(x, z, h));
      });
    for (const ring of poly.rings) {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i];
        const q = ring[(i + 1) % ring.length];
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        if (len < 0.05) continue;
        const nx = -(q.z - p.z) / len;
        const nz = (q.x - p.x) / len;
        const parts = Math.ceil(len / MAX_EDGE_M);
        const at = (t: number) => ({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
        for (let k = 0; k < parts; k++) {
          const m = at((k + 0.5) / parts);
          const { u, v } = tileFrac(m.x, m.z);
          if (Math.min(u, v, 1 - u, 1 - v) < BORDER_EPS) continue;
          if (inOtherWater(m.x + nx, m.z + nz) || inOtherWater(m.x - nx, m.z - nz)) continue;
          out.push({ a: at(k / parts), b: at((k + 1) / parts), level });
        }
      }
    }
  });
  return out;
}

/** Flat water surfaces. `toLocalY` turns meters above sea level into scene height. */
export function buildWaterSurface(water: ParsedPolygon[], toLocalY: (level: number) => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (const poly of water) {
    const y = toLocalY(levelOf(poly));
    const rings = poly.rings.map((r) => r.map((p) => new THREE.Vector2(p.x, p.z)));
    const points = rings.flat();
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) {
      const [a, b, c] = [points[i], points[j], points[k]];
      const facesUp = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0;
      for (const p of facesUp ? [a, b, c] : [a, c, b]) {
        positions.push(p.x, y, p.y);
        normals.push(0, 1, 0);
        uvs.push(p.x * 0.08, p.y * 0.08);
      }
    }
  }
  return toGeometry(positions, normals, uvs);
}

/** Walls from just below the water up to the ground, closing the gap at the shoreline */
export function buildBankWalls(
  banks: BankEdge[],
  getY: (x: number, z: number) => number,
  toLocalY: (level: number) => number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (const { a, b, level } of banks) {
    const base = toLocalY(level) - 0.4;
    const ya = Math.max(base, getY(a.x, a.z));
    const yb = Math.max(base, getY(b.x, b.z));
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / len;
    const nz = (b.x - a.x) / len;
    positions.push(a.x, base, a.z, b.x, base, b.z, b.x, yb, b.z, a.x, base, a.z, b.x, yb, b.z, a.x, ya, a.z);
    for (let i = 0; i < 6; i++) normals.push(nx, 0, nz);
    uvs.push(0, 0, len, 0, len, yb - base, 0, 0, len, yb - base, 0, ya - base);
  }
  return toGeometry(positions, normals, uvs);
}

/** Side face of the cut map: hangs from the ground along the province line, deep enough to pass below the horizon plane */
export function buildCutFace(edges: Array<{ a: Point; b: Point }>, getY: (x: number, z: number) => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (const { a, b } of edges) {
    const ya = getY(a.x, a.z) + 0.1;
    const yb = getY(b.x, b.z) + 0.1;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    positions.push(a.x, ya - CUT_DEPTH_M, a.z, b.x, yb - CUT_DEPTH_M, b.z, b.x, yb, b.z);
    positions.push(a.x, ya - CUT_DEPTH_M, a.z, b.x, yb, b.z, a.x, ya, a.z);
    for (let i = 0; i < 6; i++) normals.push(-(b.z - a.z) / len, 0, (b.x - a.x) / len);
    uvs.push(0, 0, len, 0, len, CUT_DEPTH_M, 0, 0, len, CUT_DEPTH_M, 0, CUT_DEPTH_M);
  }
  return toGeometry(positions, normals, uvs);
}

/**
 * Texture that cuts water areas, and anything outside the province, out of the terrain.
 * Banks keep a thin rim so land always reaches the wall.
 */
export function buildLandMask(
  water: ParsedPolygon[],
  banks: BankEdge[],
  tileFrac: TileFrac,
  provinceLand?: Point[][][]
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = MASK_SIZE;
  canvas.height = MASK_SIZE;
  const ctx = canvas.getContext('2d')!;
  const move = (p: Point, first: boolean) => {
    const { u, v } = tileFrac(p.x, p.z);
    if (first) ctx.moveTo(u * MASK_SIZE, v * MASK_SIZE);
    else ctx.lineTo(u * MASK_SIZE, v * MASK_SIZE);
  };
  ctx.fillStyle = '#fff';
  if (provinceLand) {
    ctx.beginPath();
    for (const ring of provinceLand.flat()) {
      ring.forEach((p, i) => move(p, i === 0));
      ctx.closePath();
    }
    ctx.fill('evenodd');
  } else {
    ctx.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
  }
  ctx.fillStyle = '#000';
  for (const poly of water) {
    ctx.beginPath();
    for (const ring of poly.rings) {
      ring.forEach((p, i) => move(p, i === 0));
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (const { a, b } of banks) {
    move(a, true);
    move(b, false);
  }
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

function toGeometry(positions: number[], normals: number[], uvs: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

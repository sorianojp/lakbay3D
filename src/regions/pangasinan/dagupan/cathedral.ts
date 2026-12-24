import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { wallFrame } from '../../../world/Facades';
import { signedArea } from '../../../geo/polygon';

/**
 * St. John the Evangelist Cathedral. The stepped plan comes from its mapped outline, the wall details from
 * photos, and the heights from the satellite grid. The front peak is estimated: the grid blurs it to 16 m
 * and scaling a photo gives at most 20 m.
 */
const PEAK_M = 17;
const CORNER_M = 13.5;
const ALTAR_M = 9;
const CANOPY_M = 4.6;
/** Altar and entrance, measured east and south from the middle of the outline's bounds */
const ALTAR = { x: 26.4, z: 9 };
const ENTRANCE = { x: -26.6, z: -10 };
const HALF_FRONT_M = 27;

const CREAM = 0xe6dfcc;
const WHITE = 0xf2f0ea;
const GLASS = 0x3b5a5c;
const OCHRE = 0x8f7a45;
const DARK = 0x17191b;
const DOOR = 0x5e2a20;

type Point = { x: number; z: number };

class Surface {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly colors: number[] = [];

  /** Corners run counter-clockwise as seen from the visible side */
  public quad(corners: number[][], uvs: number[][], color: THREE.Color): void {
    const [a, b, , d] = corners.map((p) => new THREE.Vector3(...p));
    const n = b.sub(a).cross(d.sub(a)).normalize();
    for (const k of [0, 1, 2, 0, 2, 3]) this.vertex(corners[k], n, uvs[k], color);
  }

  public triangle(corners: number[][], color: THREE.Color): void {
    const [a, b, c] = corners.map((p) => new THREE.Vector3(...p));
    const n = b.sub(a).cross(c.sub(a)).normalize();
    const order = n.y < 0 ? [0, 2, 1] : [0, 1, 2];
    if (n.y < 0) n.negate();
    for (const k of order) this.vertex(corners[k], n, [corners[k][0] * 0.08, corners[k][2] * 0.08], color);
  }

  public geometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    return geo;
  }

  private vertex(p: number[], n: THREE.Vector3, uv: number[], color: THREE.Color): void {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n.x, n.y, n.z);
    this.uvs.push(uv[0], uv[1]);
    this.colors.push(color.r, color.g, color.b);
  }
}

export function buildCathedral(ring: Point[], groundY: number, bottomY: number, brickColor: number, roofColor: number) {
  const xs = ring.map((p) => p.x);
  const zs = ring.map((p) => p.z);
  const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
  const altar = { x: mid.x + ALTAR.x, z: mid.z + ALTAR.z };
  const depth = Math.hypot(ENTRANCE.x - ALTAR.x, ENTRANCE.z - ALTAR.z);
  const axis = { x: (ENTRANCE.x - ALTAR.x) / depth, z: (ENTRANCE.z - ALTAR.z) / depth };
  /** How far a point is toward the entrance (0 to 1) and to the side of the middle line (meters) */
  const place = (p: Point) => {
    const dx = p.x - altar.x;
    const dz = p.z - altar.z;
    return { toward: (dx * axis.x + dz * axis.z) / depth, side: dz * axis.x - dx * axis.z };
  };
  const roofY = (p: Point) => {
    const { toward, side } = place(p);
    const front = PEAK_M - (PEAK_M - CORNER_M) * Math.min(1, Math.abs(side) / HALF_FRONT_M);
    return groundY + ALTAR_M + (front - ALTAR_M) * Math.max(0, Math.min(1, toward / 0.72));
  };

  const brick = new Surface();
  const trim = new Surface();
  const roof = new Surface();
  const boxes: THREE.BufferGeometry[] = [];
  const brickTint = new THREE.Color(brickColor);
  const roofTint = new THREE.Color(roofColor);
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, along: Point, color: number) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.rotateY(-Math.atan2(along.z, along.x));
    g.translate(x, y, z);
    const c = new THREE.Color(color);
    const colors = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    boxes.push(g);
  };

  const area = signedArea(ring);
  ring.forEach((p, i) => {
    const f = wallFrame(p, ring[(i + 1) % ring.length], area);
    if (f.len < 0.2) return;
    const along = { x: (f.right.x - f.left.x) / f.len, z: (f.right.z - f.left.z) / f.len };
    const at = (d: number, out: number): Point => ({
      x: f.left.x + along.x * d + f.nx * out,
      z: f.left.z + along.z * d + f.nz * out,
    });
    const topAt = (d: number) => roofY(at(d, 0));
    const wall = (s: Surface, d0: number, d1: number, y0: number, y1: number[], out: number, color: THREE.Color) => {
      const a = at(d0, out);
      const b = at(d1, out);
      s.quad(
        [[a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1[1], b.z], [a.x, y1[0], a.z]],
        [[d0, y0 - groundY], [d1, y0 - groundY], [d1, y1[1] - groundY], [d0, y1[0] - groundY]],
        color
      );
    };
    wall(brick, 0, f.len, bottomY, [topAt(0), topAt(f.len)], 0, brickTint);

    // Pale coping that follows the sloping roof line, and a pale base course
    const cream = new THREE.Color(CREAM);
    wall(trim, 0, f.len, bottomY, [groundY + 0.6, groundY + 0.6], 0.08, cream);
    const y0 = topAt(0);
    const y1 = topAt(f.len);
    const [ol, or, il, ir] = [at(0, 0.25), at(f.len, 0.25), at(0, -0.25), at(f.len, -0.25)];
    const flatUv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    trim.quad([[ol.x, y0 - 0.4, ol.z], [or.x, y1 - 0.4, or.z], [or.x, y1 + 0.35, or.z], [ol.x, y0 + 0.35, ol.z]], flatUv, cream);
    trim.quad([[ol.x, y0 + 0.35, ol.z], [or.x, y1 + 0.35, or.z], [ir.x, y1 + 0.35, ir.z], [il.x, y0 + 0.35, il.z]], flatUv, cream);
    trim.quad([[ir.x, y1 - 0.1, ir.z], [il.x, y0 - 0.1, il.z], [il.x, y0 + 0.35, il.z], [ir.x, y1 + 0.35, ir.z]], flatUv, cream);

    const { toward, side } = place(at(f.len / 2, 0));
    const offset = Math.abs(side);
    if (toward < 0.7 || offset > HALF_FRONT_M) return;
    // The short steps between panels are plain brick; only the one at the very front is glazed
    if (f.len < 6 && offset > 2.5) return;

    const window = (from: number, to: number, sill: number, head: number, panes: number) => {
      const top = groundY + head;
      wall(trim, from - 0.3, to + 0.3, groundY + sill - 0.3, [top + 0.3, top + 0.3], 0.1, cream);
      const rows = Math.max(2, Math.round((head - sill) / 0.9));
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < panes; c++) {
          const w = (to - from) / panes;
          const h = (head - sill) / rows;
          const tone = new THREE.Color((r * 7 + c * 3) % 5 < 2 ? OCHRE : GLASS).multiplyScalar(0.75 + ((r * 5 + c) % 4) * 0.1);
          const y = groundY + sill + r * h;
          wall(trim, from + c * w + 0.04, from + (c + 1) * w - 0.04, y + 0.04, [y + h - 0.04, y + h - 0.04], 0.14, tone);
        }
      }
    };
    const m = f.len / 2;
    const low = Math.min(y0, y1) - groundY;
    if (offset < 8) {
      // The tall glass front behind white fins, over the doors
      window(0.4, f.len - 0.4, CANOPY_M + 1, low - 1.2, Math.max(1, Math.round(f.len / 1.6)));
      const fins = Math.max(2, Math.round(f.len / 1.6) + 1);
      for (let k = 0; k < fins; k++) {
        const q = at(0.4 + ((f.len - 0.8) * k) / (fins - 1), 0.4);
        box(0.22, low - CANOPY_M - 2, 0.8, q.x, groundY + (CANOPY_M + low) / 2, q.z, along, WHITE);
      }
      wall(trim, 0.3, f.len - 0.3, groundY + 0.2, [groundY + 3.9, groundY + 3.9], 0.12, new THREE.Color(f.len < 5 ? DARK : DOOR));
    } else if (offset < 17) {
      window(m - 0.7, m + 0.7, 5.6, low - 1.4, 1);
      window(m - 0.7, m + 0.7, 0.9, 4.4, 1);
    } else {
      window(m - 1.4, m + 1.4, 5.2, low - 1.6, 2);
      window(m - 1.4, m + 1.4, 0.9, 3.4, 2);
    }
  });

  // The roof slopes from the front peak down to the altar
  const center = { x: mid.x, z: mid.z };
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    roof.triangle([[center.x, roofY(center), center.z], [p.x, roofY(p), p.z], [q.x, roofY(q), q.z]], roofTint);
  });

  // Entrance canopy and the two-barred cross on the peak
  const across = { x: -axis.z, z: axis.x };
  const prow = { x: mid.x + ENTRANCE.x, z: mid.z + ENTRANCE.z };
  box(15, 0.9, 6, prow.x + axis.x, groundY + CANOPY_M + 0.45, prow.z + axis.z, across, WHITE);
  const inset = { x: prow.x - axis.x * 1.2, z: prow.z - axis.z * 1.2 };
  const base = roofY(inset);
  box(1.4, 0.8, 1.4, inset.x, base + 0.5, inset.z, across, WHITE);
  box(0.32, 3.4, 0.32, inset.x, base + 2.4, inset.z, across, WHITE);
  box(2.1, 0.32, 0.32, inset.x, base + 2.6, inset.z, across, WHITE);
  box(1.4, 0.32, 0.32, inset.x, base + 3.4, inset.z, across, WHITE);

  const trimGeo = trim.geometry();
  const details = mergeGeometries([trimGeo, ...boxes]);
  for (const g of [trimGeo, ...boxes]) g.dispose();
  return { brick: brick.geometry(), details, roof: roof.geometry() };
}

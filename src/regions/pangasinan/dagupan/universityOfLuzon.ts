import * as THREE from 'three';
import { orientedBox, WallFrame } from '../../../world/Facades';

/**
 * Street front of the University of Luzon, from January 2026 street photos. Positions along the wall come
 * from the photos; heights are shares of the five-floor wall, because the photos carry no exact scale.
 */
const WHITE = 0xf3f3f0;
const YELLOW = 0xe0ab12;
const BROWN = 0x3b2422;
const DARK = 0x1d1c1e;
const CREST = 0x8a4a1c;

/** Middle of the entrance as a share of the wall, and how far its porch stands out */
export const LUZON_ENTRANCE_AT = 0.4425;
export const LUZON_PORCH_M = 1.8;

export type LuzonPart = 'luzon-entrance' | 'luzon-panel';

export function buildLuzonFront(part: LuzonPart, f: WallFrame, groundY: number, topY: number): THREE.BufferGeometry[] {
  const along = { x: (f.right.x - f.left.x) / f.len, z: (f.right.z - f.left.z) / f.len };
  const tall = topY - groundY;
  /** Box placed by its middle along the wall and how far it stands out; y values are shares of wall height */
  const box = (mid: number, width: number, y0: number, y1: number, out0: number, out1: number, color: number) => {
    const out = (out0 + out1) / 2;
    return orientedBox(
      [width, (y1 - y0) * tall, out1 - out0],
      [f.left.x + along.x * mid + f.nx * out, groundY + ((y0 + y1) / 2) * tall, f.left.z + along.z * mid + f.nz * out],
      along,
      color
    );
  };

  /** Turn a shape drawn in wall coordinates (along, up, out) to stand on the wall */
  const place = (source: THREE.BufferGeometry, color: number) => {
    const g = source.index ? source.toNonIndexed() : source;
    if (g !== source) source.dispose();
    g.applyMatrix4(new THREE.Matrix4().set(
      along.x, 0, f.nx, f.left.x,
      0, 1, 0, groundY,
      along.z, 0, f.nz, f.left.z,
      0, 0, 0, 1
    ));
    const c = new THREE.Color(color);
    const colors = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return g;
  };
  const shape = (outline: THREE.Shape, y: number, out0: number, out1: number) => {
    const g = new THREE.ExtrudeGeometry(outline, { depth: out1 - out0, bevelEnabled: false, curveSegments: 14 });
    g.translate(f.len * LUZON_ENTRANCE_AT, y * tall, out0);
    return place(g, WHITE);
  };

  if (part === 'luzon-panel') {
    const right = f.len;
    return [
      box(right - 4, 5, 0.24, 0.98, 0, 0.5, BROWN),
      box(right - 0.75, 1.5, 0.24, 1.08, 0, 0.6, YELLOW),
      box(right - 3.25, 6.5, 0.98, 1.08, 0, 0.6, YELLOW),
    ];
  }

  const mid = f.len * LUZON_ENTRANCE_AT;
  const width = 9.6;
  const depth = LUZON_PORCH_M;
  const parts = [
    box(mid, width, 0.55, 1.09, 0, 0.5, YELLOW),
    box(mid + 5.9 - width - 2.2, 0.3, 0.5, 1.09, 0, 0.9, YELLOW),
    box(mid, 6.4, 0, 0.42, 0.02, 0.12, DARK),
    box(mid, width, 0.42, 0.58, 0, depth, WHITE),
    box(mid, width + 0.6, 0.565, 0.59, 0, depth + 0.3, WHITE),
  ];
  for (const x of [-4.4, -3.2, 3.2, 4.4]) {
    const column = new THREE.CylinderGeometry(0.27, 0.32, 0.42 * tall, 14);
    column.translate(mid + x, 0.21 * tall, depth - 0.45);
    parts.push(place(column, WHITE));
    parts.push(box(mid + x, 0.85, 0.39, 0.42, depth - 0.85, depth - 0.05, WHITE));
  }
  const half = (width + 0.6) / 2;
  const gable = new THREE.Shape([new THREE.Vector2(-half, 0), new THREE.Vector2(half, 0), new THREE.Vector2(0, 0.18 * tall)]);
  parts.push(shape(gable, 0.59, 0, depth));
  parts.push(box(mid, 1.2, 0.6, 0.68, depth, depth + 0.08, CREST));
  // White arch over the doors
  const arch = new THREE.Shape();
  arch.moveTo(-1.1, 0).lineTo(-1.1, 1.3).absarc(0, 1.3, 1.1, Math.PI, 0, true).lineTo(1.1, 0).lineTo(0.8, 0);
  arch.lineTo(0.8, 1.3).absarc(0, 1.3, 0.8, 0, Math.PI, false).lineTo(-0.8, 0).lineTo(-1.1, 0);
  parts.push(shape(arch, 0.22, 0.12, 0.4));
  return parts;
}

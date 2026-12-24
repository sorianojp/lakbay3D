import * as THREE from 'three';
import { WallFrame, orientedBox } from './Facades';

/** Name read from a photo, drawn in plain lettering. Not a copy of the real logo. */
export interface SignText {
  text: string;
  ink: string;
  /** Board color, or none for letters fixed straight to the wall */
  board: string | null;
}

export interface PlacedSign extends SignText {
  /** Middle of the sign */
  x: number;
  y: number;
  z: number;
  /** Unit vector to the right, as read from the street */
  ax: number;
  az: number;
  nx: number;
  nz: number;
  width: number;
  height: number;
}

const CELL_W = 512;
const CELL_H = 64;
const COLUMNS = 2;
const FONT = '700 44px Arial, Helvetica, sans-serif';
const BOARD_DEPTH = 0.12;

let measure: CanvasRenderingContext2D | null = null;

function textWidthM(text: string, height: number): number {
  measure ??= document.createElement('canvas').getContext('2d')!;
  measure.font = FONT;
  return (measure.measureText(text).width / CELL_H) * height;
}

/** Fit a sign on a wall. `mid` is meters from the wall's left end, `out` how far the face already stands out. */
export function placeSign(
  sign: SignText, f: WallFrame, mid: number, y: number, out: number, height: number, maxWidth: number,
  fullWidth = false
): { placed: PlacedSign; board: THREE.BufferGeometry | null } {
  const ax = (f.right.x - f.left.x) / f.len;
  const az = (f.right.z - f.left.z) / f.len;
  // A long name gets a lower board rather than squeezed letters
  const fit = Math.min(1, (maxWidth - 0.4) / textWidthM(sign.text, height));
  const h = fullWidth ? height : height * fit;
  const width = fullWidth ? maxWidth : textWidthM(sign.text, h) + 0.4;
  const at = (d: number) => [f.left.x + ax * mid + f.nx * d, y, f.left.z + az * mid + f.nz * d];
  const depth = sign.board ? BOARD_DEPTH : 0;
  const [x, , z] = at(out + depth + 0.03);
  return {
    placed: { ...sign, x, y, z, ax, az, nx: f.nx, nz: f.nz, width, height: h },
    board: sign.board ? orientedBox([width, h, depth], at(out + depth / 2), { x: ax, z: az }, sign.board) : null,
  };
}

/** The wall a photo was taken of: near the camera, facing it, and not a sliver */
export function wallSeenFrom(frames: WallFrame[], camera: { x: number; z: number }): WallFrame | undefined {
  let best: WallFrame | undefined;
  let bestScore = 0;
  for (const f of frames) {
    const dx = camera.x - (f.left.x + f.right.x) / 2;
    const dz = camera.z - (f.left.z + f.right.z) / 2;
    const dist = Math.hypot(dx, dz) || 1;
    const score = (((dx * f.nx + dz * f.nz) / dist) * Math.min(1, f.len / 6)) / (10 + dist);
    if (score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  return best;
}

/** One mesh for all signs of a tile, sharing a single picture */
export function buildSignMesh(signs: PlacedSign[]): THREE.Mesh | null {
  if (signs.length === 0) return null;
  const rows = Math.ceil(signs.length / COLUMNS);
  const canvas = document.createElement('canvas');
  canvas.width = COLUMNS * CELL_W;
  canvas.height = rows * CELL_H;
  const c = canvas.getContext('2d')!;
  c.font = FONT;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  signs.forEach((s, i) => {
    const px = (i % COLUMNS) * CELL_W;
    const py = Math.floor(i / COLUMNS) * CELL_H;
    if (s.board) {
      c.fillStyle = s.board;
      c.fillRect(px, py, CELL_W, CELL_H);
    }
    // The cell is stretched to the sign's shape, so the letters are drawn pre-squeezed
    c.save();
    c.translate(px + CELL_W / 2, py + CELL_H / 2 + 2);
    const fit = Math.min(1, (s.width - 0.2) / textWidthM(s.text, s.height));
    c.scale((CELL_W / s.width) * (s.height / CELL_H) * fit, fit);
    c.fillStyle = s.ink;
    c.fillText(s.text, 0, 0);
    c.restore();

    const hw = s.width / 2;
    const y0 = s.y - s.height / 2;
    const y1 = s.y + s.height / 2;
    const l = [s.x - s.ax * hw, s.z - s.az * hw];
    const r = [s.x + s.ax * hw, s.z + s.az * hw];
    positions.push(l[0], y0, l[1], r[0], y0, r[1], r[0], y1, r[1], l[0], y0, l[1], r[0], y1, r[1], l[0], y1, l[1]);
    const u0 = (px + 1) / canvas.width;
    const u1 = (px + CELL_W - 1) / canvas.width;
    const v0 = 1 - (py + CELL_H - 1) / canvas.height;
    const v1 = 1 - (py + 1) / canvas.height;
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    for (let k = 0; k < 6; k++) normals.push(s.nx, 0, s.nz);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = new THREE.MeshStandardMaterial({ map, transparent: true, alphaTest: 0.2, roughness: 0.7 });
  material.addEventListener('dispose', () => map.dispose());
  return new THREE.Mesh(geo, material);
}

import * as THREE from 'three';

/**
 * Wall images for ordinary Philippine shops and houses, laid out as a sheet of 8 bays by 4 bands:
 * two upper-floor styles, a plain side wall, and the ground floor.
 * Shop names are generic on purpose: real tenants are not in the map data.
 */
export type TownKind = 'commercial' | 'house';
export type WallRole = 'front' | 'side' | 'party';

export interface WallBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
}

type Point = { x: number; z: number };

const BAYS = 8;
const BANDS = 4;
const CELL = 256;
const BAND = { upperA: 0, upperB: 1, plain: 2, ground: 3 } as const;
const BAY_M: Record<TownKind, number> = { commercial: 4, house: 3 };
const FLOOR_M = 3.2;

const SIGNS = ['SARI-SARI STORE', 'HARDWARE', 'BAKERY', 'BOTIKA', 'CARINDERIA', 'CELLPHONE REPAIR', 'UKAY-UKAY', 'SCHOOL SUPPLIES'];
const SIGN_COLORS = ['#b3261e', '#1f4e9c', '#d9a514', '#1c7a45', '#c4571b', '#263f6a', '#8c2f63', '#2c6f78'];

const noise = (a: number, b: number) => Math.abs(Math.sin(a * 127.1 + b * 311.7) * 43758.5453) % 1;

/** Draws the color, night light, roughness and relief images together so they always line up */
class Sheet {
  private readonly layers = [0, 1, 2, 3].map(() => {
    const canvas = document.createElement('canvas');
    canvas.width = BAYS * CELL;
    canvas.height = BANDS * CELL;
    return canvas.getContext('2d')!;
  });

  constructor() {
    const base = ['#efede8', '#000000', '#dcdcdc', '#a8a8a8'];
    this.layers.forEach((c, i) => {
      c.fillStyle = base[i];
      c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    });
  }

  /** depth: 0 is deep in the wall, 1 stands out */
  public rect(x: number, y: number, w: number, h: number, color: string, depth?: number, rough?: number): void {
    const [albedo, , roughness, bump] = this.layers;
    albedo.fillStyle = color;
    albedo.fillRect(x, y, w, h);
    if (depth !== undefined) {
      const v = Math.round(depth * 255);
      bump.fillStyle = `rgb(${v},${v},${v})`;
      bump.fillRect(x, y, w, h);
    }
    if (rough !== undefined) {
      const v = Math.round(rough * 255);
      roughness.fillStyle = `rgb(${v},${v},${v})`;
      roughness.fillRect(x, y, w, h);
    }
  }

  public light(x: number, y: number, w: number, h: number, color: string): void {
    const glow = this.layers[1];
    const g = glow.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, color);
    g.addColorStop(1, '#4a3018');
    glow.fillStyle = g;
    glow.fillRect(x, y, w, h);
  }

  public text(label: string, x: number, y: number, maxWidth: number, color: string): void {
    for (const [layer, fill] of [[this.layers[0], color], [this.layers[1], '#8a8266']] as const) {
      layer.fillStyle = fill;
      layer.font = '900 30px Arial, sans-serif';
      layer.textAlign = 'center';
      layer.textBaseline = 'middle';
      layer.fillText(label, x, y, maxWidth);
    }
  }

  /** Rain streaks and dirt */
  public weather(x: number, y: number, seed: number, amount: number): void {
    const c = this.layers[0];
    for (let i = 0; i < amount; i++) {
      const sx = x + noise(seed, i) * (CELL - 24);
      const len = 40 + noise(i, seed + 3) * 150;
      const g = c.createLinearGradient(0, y, 0, y + len);
      g.addColorStop(0, `rgba(70,66,58,${0.03 + noise(seed + 7, i) * 0.06})`);
      g.addColorStop(1, 'rgba(70,66,58,0)');
      c.fillStyle = g;
      // Two overlapping strips give the streak a soft edge
      const wide = 8 + noise(i, seed) * 16;
      c.fillRect(sx, y, wide, len);
      c.fillRect(sx + wide * 0.3, y, wide * 0.4, len);
    }
  }

  public material(roughness: number): THREE.MeshStandardMaterial {
    const [map, emissiveMap, roughnessMap, bumpMap] = this.layers.map((c, i) => {
      const tex = new THREE.CanvasTexture(c.canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.anisotropy = 8;
      if (i < 2) tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    });
    return new THREE.MeshStandardMaterial({
      map,
      emissiveMap,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.04,
      roughnessMap,
      bumpMap,
      bumpScale: 0.5,
      roughness,
      metalness: 0.04,
      vertexColors: true,
    });
  }
}

function drawWindow(s: Sheet, x: number, y: number, w: number, h: number, seed: number, jalousie: boolean): void {
  s.rect(x - 6, y - 6, w + 12, h + 12, '#d9d6cf', 0.8);
  s.rect(x, y, w, h, '#2e4150', 0.15, 0.25);
  if (jalousie) {
    for (let k = y + 5; k < y + h - 3; k += 11) s.rect(x + 2, k, w - 4, 4, '#7d929e', 0.4);
    s.rect(x + w / 2 - 3, y, 6, h, '#d9d6cf', 0.7);
  } else {
    s.rect(x, y, w, h * 0.3, '#465d6d');
    for (let k = 1; k < 3; k++) s.rect(x + (w * k) / 3 - 2, y, 4, h, '#e6e4de', 0.7);
  }
  s.rect(x - 10, y + h + 6, w + 20, 8, '#bdb8ad', 1);
  if (noise(seed, 5) > 0.5) s.light(x + 3, y + 3, w - 6, h - 6, noise(seed, 8) > 0.5 ? '#ffd58c' : '#dcecf5');
}

function drawGrille(s: Sheet, x: number, y: number, w: number, h: number): void {
  for (let k = x + 8; k < x + w; k += 16) s.rect(k, y, 3, h, '#41454a', 0.9);
  for (let k = y + 14; k < y + h; k += 34) s.rect(x, k, w, 3, '#41454a', 0.9);
}

function drawAircon(s: Sheet, x: number, y: number): void {
  s.rect(x, y, 58, 38, '#d5d5d0', 1);
  for (let k = y + 6; k < y + 34; k += 5) s.rect(x + 5, k, 34, 2, '#85888a');
}

function drawPlainBand(s: Sheet, bareBlock: boolean): void {
  const y = BAND.plain * CELL;
  for (let bay = 0; bay < BAYS; bay++) {
    const x = bay * CELL;
    if (bareBlock && bay % 4 === 3) {
      s.rect(x, y, CELL, CELL, '#b4b0a7', 0.6);
      for (let r = 0; r < 16; r++) {
        s.rect(x, y + r * 16, CELL, 2, '#918d84', 0.3);
        for (let k = r % 2 ? 0 : 16; k < CELL; k += 32) s.rect(x + k, y + r * 16, 2, 16, '#918d84', 0.3);
      }
    }
    s.weather(x, y, bay + 40, 16);
  }
}

function drawShops(): THREE.MeshStandardMaterial {
  const s = new Sheet();
  for (let bay = 0; bay < BAYS; bay++) {
    const x = bay * CELL;
    for (const band of [BAND.upperA, BAND.upperB]) {
      const y = band * CELL;
      const seed = bay * 3 + band * 31;
      s.rect(x, y, CELL, 10, '#cfcbc1', 0.9);
      s.weather(x, y + 10, seed, 7);
      if (band === BAND.upperA) {
        drawWindow(s, x + 34, y + 62, CELL - 68, 108, seed, bay % 3 === 0);
        if (bay % 3 === 1) drawAircon(s, x + 150, y + 188);
      } else {
        drawWindow(s, x + 26, y + 58, 88, 112, seed, true);
        drawWindow(s, x + 142, y + 58, 88, 112, seed + 1, true);
        if (bay % 2) drawGrille(s, x + 26, y + 58, 88, 112);
        if (bay % 4 === 2) drawAircon(s, x + 38, y + 192);
      }
      if (bay % 2 === 0) s.rect(x, y, 14, CELL, '#ddd9d0', 1);
    }

    const y = BAND.ground * CELL;
    s.rect(x, y, CELL, CELL, '#cbc6ba', 0.7);
    // Name board
    s.rect(x + 6, y + 8, CELL - 12, 54, SIGN_COLORS[bay], 1);
    s.text(SIGNS[bay], x + CELL / 2, y + 36, CELL - 34, bay === 2 ? '#3b1d10' : '#fffaf0');
    const top = y + 72;
    const high = CELL - 72;
    if (bay % 4 === 1) {
      // Closed roll-up steel shutter
      s.rect(x + 14, top, CELL - 28, high, '#a3a8aa', 0.5, 0.5);
      for (let k = top + 4; k < y + CELL - 6; k += 9) s.rect(x + 14, k, CELL - 28, 3, '#7b8083', 0.2);
      s.rect(x + 14, y + CELL - 12, CELL - 28, 8, '#62676a', 0.9);
    } else if (bay % 4 === 3) {
      // Half-open shutter with goods behind it
      s.rect(x + 14, top, CELL - 28, high, '#2a2622', 0.05);
      for (let k = 0; k < 4; k++) {
        for (let g = 0; g < 11; g++) {
          const color = ['#b5523b', '#d8b14a', '#5b8a6a', '#4f7296', '#d9d2c3'][Math.floor(noise(bay + g, k) * 5)];
          s.rect(x + 22 + g * 19, top + 62 + k * 28, 15, 20, color, 0.2);
        }
      }
      s.light(x + 18, top + 50, CELL - 36, high - 54, '#ffe2a6');
      for (let k = top; k < top + 48; k += 9) s.rect(x + 14, k, CELL - 28, 6, '#9da2a4', 0.6);
    } else {
      // Glass front with a door
      s.rect(x + 14, top, CELL - 28, high - 26, '#33434d', 0.1, 0.18);
      s.rect(x + 22, top + 60, 92, 74, '#6f6a5c');
      s.rect(x + 14, y + CELL - 26, CELL - 28, 26, '#8d877a', 0.8);
      s.rect(x + 164, top, 62, high, '#3f525e', 0.1, 0.18);
      for (const k of [14, 120, 160, 228]) s.rect(x + k, top, 5, high, '#d5d8d8', 0.8);
      s.light(x + 20, top + 4, CELL - 44, high - 40, '#fff0c9');
    }
    s.rect(x, y, 12, CELL, '#ddd9d0', 1);
  }
  drawPlainBand(s, false);
  return s.material(0.85);
}

function drawHouses(): THREE.MeshStandardMaterial {
  const s = new Sheet();
  for (let bay = 0; bay < BAYS; bay++) {
    const x = bay * CELL;
    for (const band of [BAND.upperA, BAND.upperB, BAND.ground]) {
      const y = band * CELL;
      const seed = bay * 5 + band * 17;
      const ground = band === BAND.ground;
      if (ground) s.rect(x, y + CELL - 34, CELL, 34, '#b5afa2', 0.8);
      else s.rect(x, y + CELL - 10, CELL, 10, '#d3cec3', 0.9);
      s.weather(x, y, seed, 6);
      if (ground && bay % 4 === 1) {
        s.rect(x + 72, y + 46, 112, CELL - 46, '#d9d6cf', 0.9);
        s.rect(x + 80, y + 54, 96, CELL - 54, bay === 1 ? '#6b4527' : '#7b8790', 0.3);
        s.rect(x + 92, y + 70, 72, 62, bay === 1 ? '#57371e' : '#69757d', 0.2);
        s.rect(x + 160, y + 156, 8, 8, '#c9b26a', 1);
      } else if (bay % 4 === 3 && band !== BAND.upperB) {
        // Small high window, usually a bathroom or stair
        drawWindow(s, x + 98, y + 60, 60, 44, seed, true);
      } else {
        const jalousie = band !== BAND.upperB;
        drawWindow(s, x + 48, y + 66, 160, 96, seed, jalousie);
        if (ground) drawGrille(s, x + 48, y + 66, 160, 96);
        if (!ground && bay % 4 === 2) drawAircon(s, x + 100, y + 186);
      }
    }
  }
  drawPlainBand(s, true);
  return s.material(0.9);
}

export function createTownMaterials(): Record<TownKind, THREE.MeshStandardMaterial> {
  return { commercial: drawShops(), house: drawHouses() };
}

/** Outward direction of a wall, and its ends as seen from outside, left to right */
export function wallFrame(a: Point, b: Point, ringArea: number) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const [left, right] = ringArea > 0 ? [a, b] : [b, a];
  return { left, right, len, nx: -(right.z - left.z) / len, nz: (right.x - left.x) / len };
}

/** Add walls with whole windows and whole floors, so nothing is sliced at a corner or roof line */
export function pushTownWalls(
  out: WallBuffers,
  kind: TownKind,
  outer: Point[],
  ringArea: number,
  bottomY: number,
  groundY: number,
  topY: number,
  tint: THREE.Color,
  hash: number,
  roleOf: (edge: number) => WallRole
): void {
  const floors = Math.max(1, Math.round((topY - groundY) / FLOOR_M));
  const floorM = (topY - groundY) / floors;
  const pad = 1.5 / (BANDS * CELL);
  const quad = (
    f: ReturnType<typeof wallFrame>, y0: number, y1: number, u0: number, u1: number, band: number, shade0: number, shade1: number
  ) => {
    const { left: l, right: r } = f;
    const v0 = 1 - (band + 1) / BANDS + pad;
    const v1 = 1 - band / BANDS - pad;
    out.positions.push(l.x, y0, l.z, r.x, y0, r.z, r.x, y1, r.z, l.x, y0, l.z, r.x, y1, r.z, l.x, y1, l.z);
    out.uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    for (const s of [shade0, shade0, shade1, shade0, shade1, shade1]) out.colors.push(tint.r * s, tint.g * s, tint.b * s);
    for (let i = 0; i < 6; i++) out.normals.push(f.nx, 0, f.nz);
  };

  for (let i = 0; i < outer.length; i++) {
    const f = wallFrame(outer[i], outer[(i + 1) % outer.length], ringArea);
    if (f.len < 0.05) continue;
    const role = f.len < BAY_M[kind] * 0.5 ? 'party' : roleOf(i);
    const bays = Math.max(1, Math.round(f.len / BAY_M[kind]));
    const start = Math.floor(noise(hash * 97, i) * BAYS);
    const u0 = start / BAYS;
    const u1 = (start + (role === 'party' ? f.len / BAY_M[kind] : bays)) / BAYS;
    const upper = hash > 0.5 ? BAND.upperA : BAND.upperB;
    if (bottomY < groundY) quad(f, bottomY, groundY, u0, u0, BAND.plain, 0.7, 0.78);
    for (let k = 0; k < floors; k++) {
      // Shops show their goods only to the street; their other ground-floor walls are usually plain
      const band =
        role === 'party' || (kind === 'commercial' && role === 'side' && k === 0) ? BAND.plain : k === 0 ? BAND.ground : upper;
      quad(f, groundY + k * floorM, groundY + (k + 1) * floorM, u0, u1, band, k === 0 ? 0.8 : 1, 1);
    }
  }
}

/** Share of the ground floor below the name boards, where canopies attach */
export const CANOPY_HEIGHT = 1 - 68 / CELL;

/** Sloping metal canopy over a shopfront */
export function pushCanopy(
  out: { positions: number[]; uvs: number[]; colors: number[] },
  f: ReturnType<typeof wallFrame>,
  y: number,
  depth: number,
  color: THREE.Color
): void {
  const { left: l, right: r, nx, nz, len } = f;
  const ol = { x: l.x + nx * depth, z: l.z + nz * depth };
  const or = { x: r.x + nx * depth, z: r.z + nz * depth };
  const yo = y - 0.14;
  out.positions.push(ol.x, yo, ol.z, or.x, yo, or.z, r.x, y, r.z, ol.x, yo, ol.z, r.x, y, r.z, l.x, y, l.z);
  out.uvs.push(0, 0, len * 0.25, 0, len * 0.25, 0.25, 0, 0, len * 0.25, 0.25, 0, 0.25);
  const lip = yo - 0.1;
  out.positions.push(ol.x, lip, ol.z, or.x, lip, or.z, or.x, yo, or.z, ol.x, lip, ol.z, or.x, yo, or.z, ol.x, yo, ol.z);
  for (let i = 0; i < 6; i++) out.uvs.push(0.02, 0.5);
  for (let i = 0; i < 12; i++) out.colors.push(color.r, color.g, color.b);
}

import * as THREE from 'three';
import { addGrain } from './SurfaceGrain';

export type RoadSurface = 'asphalt' | 'concrete' | 'unpaved';
export const ROAD_SURFACES: readonly RoadSurface[] = ['asphalt', 'concrete', 'unpaved'];

/** Meters of road covered by one height of each picture; the width always covers the whole road */
export const SURFACE_LENGTH_M: Record<RoadSurface, number> = { asphalt: 12, concrete: 9, unpaved: 8 };

const TAGS: Record<string, RoadSurface> = {
  asphalt: 'asphalt', chipseal: 'asphalt',
  concrete: 'concrete', 'concrete:plates': 'concrete', 'concrete:lanes': 'concrete', paving_stones: 'concrete',
  unpaved: 'unpaved', gravel: 'unpaved', fine_gravel: 'unpaved', dirt: 'unpaved', ground: 'unpaved', earth: 'unpaved',
  sand: 'unpaved', compacted: 'unpaved', grass: 'unpaved', mud: 'unpaved',
};

/**
 * OSM's surface tag where a mapper recorded one. Otherwise a guess: three in four of Dagupan's tagged back streets
 * are concrete (274 of 361), and most of its larger roads are asphalt.
 */
export function roadSurface(cls: string, tag: unknown): RoadSurface {
  return TAGS[String(tag ?? '')] ?? (cls === 'residential' || cls === 'minor' ? 'concrete' : 'asphalt');
}

/** Neutral greys, a little different from road to road */
export function surfaceTint(surface: RoadSurface, classTint: number, roadId: number, out: THREE.Color): THREE.Color {
  const vary = 0.92 + ((roadId * 37) % 17) / 100;
  if (surface !== 'asphalt') return out.setScalar(vary);
  out.setHex(classTint);
  const grey = out.r * 0.3 + out.g * 0.59 + out.b * 0.11;
  return out.setRGB(grey * 1.02, grey, grey * 0.97).multiplyScalar(vary);
}

const random = (a: number, b: number) => Math.abs(Math.sin(a * 127.1 + b * 311.7) * 43758.5453) % 1;

function canvas(w: number, h: number): CanvasRenderingContext2D {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return el.getContext('2d')!;
}

function texture(c: CanvasRenderingContext2D, srgb = true, repeat = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c.canvas);
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 16;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function crack(contexts: CanvasRenderingContext2D[], x: number, y: number, steps: number, seed: number, step = 26, lean = 0): void {
  for (const c of contexts) {
    c.beginPath();
    c.moveTo(x, y);
    let [px, py] = [x, y];
    for (let i = 0; i < steps; i++) {
      px += (random(seed + i, 3) - 0.5) * step * 1.7 + lean * step;
      py += (random(seed + i, 7) - 0.25) * step;
      c.lineTo(px, py);
    }
    c.stroke();
  }
}

function specks(c: CanvasRenderingContext2D, count: number, color: (n: number) => string, size: number, seed: number): void {
  const { width, height } = c.canvas;
  for (let i = 0; i < count; i++) {
    const n = random(i, seed);
    c.fillStyle = color(n);
    const s = size * (0.6 + n);
    c.fillRect(random(i, seed + 1) * width, random(i, seed + 2) * height, s, s);
  }
}

/** Dirt that collects along both edges */
function dirtyEdges(c: CanvasRenderingContext2D, rgb: string, reach: number, alpha: number): void {
  const { width, height } = c.canvas;
  for (const [from, to] of [[0, reach], [width, width - reach]]) {
    const g = c.createLinearGradient(from, 0, to, 0);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(Math.min(from, to), 0, reach, height);
  }
}

function tireTracks(c: CanvasRenderingContext2D, rgb: string, alpha: number): void {
  const { width, height } = c.canvas;
  for (const at of [0.17, 0.35, 0.65, 0.83]) {
    const half = width * 0.075;
    const x = width * at;
    const g = c.createLinearGradient(x - half, 0, x + half, 0);
    g.addColorStop(0, `rgba(${rgb},0)`);
    g.addColorStop(0.5, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(x - half, 0, half * 2, height);
  }
}

function asphalt(): THREE.MeshStandardMaterial {
  const [c, bump] = [canvas(1024, 2048), canvas(1024, 2048)];
  c.fillStyle = '#5f6164';
  c.fillRect(0, 0, 1024, 2048);
  bump.fillStyle = '#808080';
  bump.fillRect(0, 0, 1024, 2048);
  tireTracks(c, '36,36,38', 0.3);
  // Aggregate stones showing through
  specks(c, 60000, (n) => `rgba(${n > 0.5 ? '168,166,160' : '28,28,30'},${0.12 + n * 0.16})`, 2.2, 11);
  specks(bump, 60000, (n) => `rgba(${n > 0.5 ? '255,255,255' : '0,0,0'},0.22)`, 2.2, 11);
  // Seam between the two paving passes
  c.fillStyle = 'rgba(24,24,26,0.5)';
  c.fillRect(510, 0, 4, 2048);
  c.strokeStyle = 'rgba(22,22,24,0.55)';
  bump.strokeStyle = 'rgba(20,20,20,0.8)';
  c.lineWidth = bump.lineWidth = 2;
  for (let i = 0; i < 9; i++) crack([c, bump], random(i, 71) * 1024, random(i, 73) * 1800, 9, i * 19);
  dirtyEdges(c, '118,108,90', 70, 0.5);
  return addGrain(new THREE.MeshStandardMaterial({ map: texture(c), bumpMap: texture(bump, false), bumpScale: 0.5, roughness: 0.94 }), { amount: 0.16 });
}

function concrete(): THREE.MeshStandardMaterial {
  const [c, bump] = [canvas(1024, 1024), canvas(1024, 1024)];
  bump.fillStyle = '#909090';
  bump.fillRect(0, 0, 1024, 1024);
  // Two lanes of slabs, each poured separately
  for (let k = 0; k < 4; k++) {
    const v = 126 + Math.floor(random(k, 5) * 16);
    c.fillStyle = `rgb(${v},${v - 3},${v - 11})`;
    c.fillRect((k % 2) * 512, k < 2 ? 0 : 512, 512, 512);
  }
  // Broom lines across the lane
  for (let y = 0; y < 1024; y += 4) {
    c.fillStyle = `rgba(${random(y, 2) > 0.5 ? '255,255,250' : '40,38,34'},0.045)`;
    c.fillRect(0, y, 1024, 2);
  }
  tireTracks(c, '62,60,56', 0.26);
  specks(c, 26000, (n) => `rgba(${n > 0.5 ? '205,200,188' : '66,63,56'},${0.1 + n * 0.12})`, 2, 23);
  c.strokeStyle = 'rgba(48,46,42,0.6)';
  bump.strokeStyle = 'rgba(30,30,30,0.9)';
  c.lineWidth = bump.lineWidth = 2;
  crack([c, bump], 120, 80, 14, 5);
  crack([c, bump], 700, 560, 12, 41);
  crack([c, bump], 560, 300, 6, 77, 20, 0.6);
  // Joints, sealed with tar
  for (const layer of [c, bump]) {
    layer.fillStyle = layer === c ? 'rgba(38,36,33,0.85)' : '#202020';
    for (const y of [0, 512]) layer.fillRect(0, y - 4, 1024, 9);
    layer.fillRect(0, 1020, 1024, 4);
    layer.fillRect(508, 0, 8, 1024);
  }
  dirtyEdges(c, '104,92,72', 110, 0.6);
  return addGrain(new THREE.MeshStandardMaterial({ map: texture(c), bumpMap: texture(bump, false), bumpScale: 0.6, roughness: 0.93 }), { amount: 0.2 });
}

function unpaved(): THREE.MeshStandardMaterial {
  const [c, bump] = [canvas(512, 1024), canvas(512, 1024)];
  c.fillStyle = '#7d6e58';
  c.fillRect(0, 0, 512, 1024);
  bump.fillStyle = '#707070';
  bump.fillRect(0, 0, 512, 1024);
  // Grass in the middle and along the sides, bare earth where the wheels go
  specks(c, 7000, () => 'rgba(92,98,58,0.3)', 5, 31);
  tireTracks(c, '142,126,102', 0.75);
  specks(c, 16000, (n) => `rgba(${n > 0.45 ? '176,166,146' : '58,49,38'},${0.25 + n * 0.3})`, 3.4, 37);
  specks(bump, 16000, (n) => (n > 0.45 ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.4)'), 3.4, 37);
  dirtyEdges(c, '94,98,60', 80, 0.6);
  return addGrain(new THREE.MeshStandardMaterial({ map: texture(c), bumpMap: texture(bump, false), bumpScale: 1.2, roughness: 1 }), { amount: 0.3 });
}

/** Strip of earth and weeds beside streets without a sidewalk, fading out into the aerial photo */
function shoulder(): THREE.MeshStandardMaterial {
  const c = canvas(256, 1024);
  for (let i = 0; i < 26000; i++) {
    // Denser near the road at the left
    const x = Math.pow(random(i, 3), 1.7) * 256;
    const n = random(i, 9);
    const fade = 1 - x / 256;
    c.fillStyle = `rgba(${n > 0.62 ? '88,96,56' : n > 0.3 ? '122,108,86' : '92,80,62'},${fade * 0.7})`;
    const s = 3 + n * 7;
    c.fillRect(x, random(i, 5) * 1024, s, s);
  }
  const map = texture(c);
  map.wrapS = THREE.ClampToEdgeWrapping;
  return new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
}

/** Kinds of wear in the picture sheet, four across and two down, with their size on the road in meters [across, along] */
export const WEAR: ReadonlyArray<{ size: [number, number]; asphaltOnly?: boolean; turn?: boolean }> = [
  { size: [2.2, 2.6] }, // web of cracks
  { size: [1.2, 4] }, // long crack
  { size: [2.4, 3.2], asphaltOnly: true }, // dark repair
  { size: [1.1, 1.3], turn: true }, // oil
  { size: [1.4, 1.6] }, // small dark repair
  { size: [1.6, 5] }, // skid marks
  { size: [3, 3], turn: true }, // dust
  { size: [1.2, 1.1], turn: true }, // broken hole
];

function wear(): THREE.MeshStandardMaterial {
  const c = canvas(1024, 512);
  const cell = (i: number, draw: () => void) => {
    c.save();
    c.translate((i % 4) * 256, Math.floor(i / 4) * 256);
    c.beginPath();
    c.rect(4, 4, 248, 248);
    c.clip();
    draw();
    c.restore();
  };
  const blob = (rgb: string, alpha: number, count: number, spread: number, size: number, seed: number) => {
    for (let i = 0; i < count; i++) {
      const angle = random(i, seed) * 6.283;
      const reach = random(i, seed + 1) * spread;
      const [x, y] = [128 + Math.cos(angle) * reach, 128 + Math.sin(angle) * reach];
      const r = size * (0.4 + random(i, seed + 2) * 0.8);
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${rgb},${alpha})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  };
  const patch = (inset: number, rgb: string) => {
    c.beginPath();
    const w = 256 - inset * 2;
    for (let i = 0; i <= 40; i++) {
      const t = (i % 40) / 10;
      const [side, f] = [Math.floor(t), t % 1];
      const wobble = (random(i % 40, inset) - 0.5) * 7;
      const [x, y] = [[f, 0], [1, f], [1 - f, 1], [0, 1 - f]][side];
      c.lineTo(inset + x * w + wobble, inset + y * w + wobble);
    }
    c.fillStyle = `rgba(${rgb},0.78)`;
    c.fill();
    c.strokeStyle = 'rgba(14,14,15,0.8)';
    c.lineWidth = 5;
    c.stroke();
  };
  cell(0, () => {
    c.strokeStyle = 'rgba(18,17,16,0.72)';
    c.lineWidth = 2;
    for (let i = 0; i < 16; i++) crack([c], 70 + random(i, 3) * 116, 30 + random(i, 5) * 140, 7, i * 13, 17, random(i, 8) - 0.5);
  });
  cell(1, () => {
    c.strokeStyle = 'rgba(16,15,14,0.8)';
    c.lineWidth = 4;
    crack([c], 120, 6, 40, 3, 24);
    c.lineWidth = 2;
    crack([c], 130, 70, 14, 91, 18, 0.35);
  });
  cell(2, () => patch(14, '43,43,45'));
  cell(3, () => blob('16,15,15', 0.3, 26, 60, 42, 17));
  cell(4, () => patch(26, '52,51,50'));
  cell(5, () => {
    for (const x of [70, 176]) {
      const g = c.createLinearGradient(0, 6, 0, 250);
      g.addColorStop(0, 'rgba(18,18,19,0)');
      g.addColorStop(0.35, 'rgba(18,18,19,0.5)');
      g.addColorStop(1, 'rgba(18,18,19,0)');
      c.fillStyle = g;
      c.fillRect(x, 6, 16, 244);
    }
  });
  cell(6, () => blob('136,122,98', 0.16, 44, 78, 46, 29));
  cell(7, () => {
    blob('40,36,30', 0.7, 14, 34, 40, 43);
    for (let i = 0; i < 50; i++) {
      c.fillStyle = `rgba(${i % 2 ? '150,144,132' : '30,28,25'},0.8)`;
      const [a, d] = [random(i, 51) * 6.283, 34 + random(i, 53) * 40];
      c.fillRect(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 5, 5);
    }
  });
  return new THREE.MeshStandardMaterial({
    map: texture(c, true, false), transparent: true, depthWrite: false, roughness: 0.95,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
}

export interface RoadMaterials {
  surface: Record<RoadSurface, THREE.MeshStandardMaterial>;
  shoulder: THREE.MeshStandardMaterial;
  wear: THREE.MeshStandardMaterial;
  paint: THREE.MeshStandardMaterial;
}

export function createRoadMaterials(): RoadMaterials {
  const surface = { asphalt: asphalt(), concrete: concrete(), unpaved: unpaved() };
  for (const m of Object.values(surface)) {
    m.vertexColors = true;
    m.polygonOffset = true;
    m.polygonOffsetFactor = m.polygonOffsetUnits = -2;
  }
  const paint = addGrain(
    new THREE.MeshStandardMaterial({ color: 0xbdb9ae, vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    { amount: 0.12, wornPaint: true }
  );
  return { surface, shoulder: shoulder(), wear: wear(), paint };
}

/** Flat pieces laid on the ground, collected into one mesh */
export class GroundQuads {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];

  /** Corners in order around the piece, each with its picture position */
  public add(corners: Array<[x: number, y: number, z: number, u: number, v: number]>): void {
    const [a, b, , d] = corners;
    // Turn it over if it would face down
    const up = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]);
    for (const i of up >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
      const [x, y, z, u, v] = corners[i];
      this.positions.push(x, y, z);
      this.uvs.push(u, v);
    }
  }

  public geometry(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('normal', upNormals(this.positions.length));
    return geo;
  }
}

function upNormals(length: number): THREE.Float32BufferAttribute {
  const normals = new Float32Array(length);
  for (let i = 1; i < length; i += 3) normals[i] = 1;
  return new THREE.Float32BufferAttribute(normals, 3);
}

/** Road paint is written in mixed winding order; make every triangle face up so sunlight and shadow fall on it */
export function paintGeometry(positions: number[], colors: number[]): THREE.BufferGeometry {
  const p = new Float32Array(positions);
  const c = new Float32Array(colors);
  for (let i = 0; i < p.length; i += 9) {
    const up = (p[i + 5] - p[i + 2]) * (p[i + 6] - p[i]) - (p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]);
    if (up >= 0) continue;
    for (const data of [p, c]) {
      for (let k = 3; k < 6; k++) [data[i + k], data[i + k + 3]] = [data[i + k + 3], data[i + k]];
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  geo.setAttribute('normal', upNormals(p.length));
  return geo;
}

import * as THREE from 'three';
import { signedArea } from '../geo/polygon';
import { SheetKind, StripLook, WALL_SHEETS, isSheetKind, stripOpenings, wallRise, wallSpans } from './WallSheets';
import { BAYS, CELL, ConfirmedFacade, TownKind, WallFrame, WallRole, bayLayout, floorsOf, wallFrame, wallLayout } from './Facades';

/**
 * Solid parts of buildings: window frames, glass, sunshades, grilles, aircon units, balconies, gutters
 * and roof edges. They sit on the windows painted on the walls and exist only close to the player, because a city
 * of 73,000 buildings would not fit in memory this way.
 *
 * On buildings matched to photos only parts already painted there are made solid; sunshades, grilles, balconies
 * and the like are added to other buildings, as typical of the area.
 */
export interface DetailedBuilding {
  kind: TownKind | SheetKind;
  /** Larger buildings: size in meters of their repeating wall picture */
  picture?: [width: number, height: number];
  ring: Array<{ x: number; z: number }>;
  /** One per wall; `clear` means nothing but sidewalk within reach of a balcony */
  walls: Array<{ role: WallRole; clear: boolean }>;
  cx: number;
  cz: number;
  groundY: number;
  topY: number;
  wall: number;
  hash: number;
  confirmed?: ConfirmedFacade;
  /** Matched to a photo, so no typical extras may be added */
  matched: boolean;
  /** Street floor of a taller building, which carries its own upper floors and roof */
  podium?: boolean;
  /** Outline of a pitched roof's lower edge */
  eaves?: Array<{ x: number; z: number }>;
  /** Flat roof that has no raised edge yet */
  bareRoof: boolean;
  /** Room for a small water tank in the middle of a flat roof */
  tankFits: boolean;
}

const BLOCK_M = 48;
const LIGHT_DEVICE = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const SHOW_M = LIGHT_DEVICE ? 75 : 150;
const DROP_M = SHOW_M + 40;
const BUILD_MS = 3; // per frame

const FRAME_COLORS = [0xe4e1d9, 0xb9bcbd, 0x5c4a3b, 0x3c4144, 0xd8d3c6];
const GRILLE_COLORS = [0x3d4145, 0xe2dfd8, 0x5b3a2c, 0x2f4b3c];
const PIPE_COLORS = [0xb06a3e, 0xd6d3cb, 0x9a9d9e, 0x56728a];
const GUTTER_COLORS = [0xa9acad, 0xcfccc4, 0x6d5140];

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitPane = new THREE.PlaneGeometry(1, 1);
const unitTank = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);

const partMaterial = new THREE.MeshStandardMaterial({ color: 0xdbdad6, roughness: 0.82, metalness: 0.02 });
const tankMaterial = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.35 });
const glassMaterial = new THREE.MeshStandardMaterial({
  color: 0xb8c9d4,
  roughness: 0.08,
  metalness: 1,
  transparent: true,
  opacity: 0.34,
  depthWrite: false,
});

/** Simple street scene for the glass to mirror: sky, haze and a dark row of buildings */
function reflectedStreet(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const sky = c.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#3f78b5');
  sky.addColorStop(0.4, '#a9cbe4');
  sky.addColorStop(0.5, '#e6eef2');
  sky.addColorStop(0.505, '#6d6b66');
  sky.addColorStop(1, '#4b4b4a');
  c.fillStyle = sky;
  c.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 40; i++) {
    const h = 6 + (Math.abs(Math.sin(i * 12.9)) * 1000 % 1) * 26;
    c.fillStyle = ['#7c786f', '#8f8a80', '#66686a', '#a39c8e'][i % 4];
    c.fillRect(i * 13, 130 - h, 13, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function setDetailNightFactor(factor: number): void {
  glassMaterial.envMapIntensity = 1 - factor * 0.94;
  glassMaterial.opacity = 0.34 - factor * 0.2;
}

/** Many copies of one shape, each stretched and turned to lie along a wall */
class Parts {
  private readonly matrices: number[] = [];
  private readonly colors: number[] = [];

  /** Axes: along the wall, up, and out from it */
  public add(ax: number, az: number, x: number, y: number, z: number, w: number, h: number, d: number, color: THREE.Color, tilt = 0): void {
    // Tilt turns the piece like a clock hand on the wall
    const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
    this.matrices.push(ax * cos * w, sin * w, az * cos * w, 0, -ax * sin * h, cos * h, -az * sin * h, 0, -az * d, 0, ax * d, 0, x, y, z, 1);
    this.colors.push(color.r, color.g, color.b);
  }

  public mesh(shape: THREE.BufferGeometry, material: THREE.Material, shadows: boolean): THREE.InstancedMesh | null {
    const count = this.matrices.length / 16;
    if (count === 0) return null;
    const mesh = new THREE.InstancedMesh(shape, material, count);
    (mesh.instanceMatrix.array as Float32Array).set(this.matrices);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.colors), 3);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    return mesh;
  }
}

class WallParts {
  private readonly ax: number;
  private readonly az: number;

  constructor(private readonly f: WallFrame, private readonly boxes: Parts, private readonly panes: Parts) {
    this.ax = (f.right.x - f.left.x) / f.len;
    this.az = (f.right.z - f.left.z) / f.len;
  }

  /** `d` is meters from the wall's left end, `y` the middle height, `out` how far the middle stands off the wall */
  public box(d: number, y: number, out: number, w: number, h: number, depth: number, color: THREE.Color, tilt = 0): void {
    const { f, ax, az } = this;
    this.boxes.add(ax, az, f.left.x + ax * d + f.nx * out, y, f.left.z + az * d + f.nz * out, w, h, depth, color, tilt);
  }

  public pane(d: number, y: number, w: number, h: number, out = 0.03): void {
    const { f, ax, az } = this;
    this.panes.add(ax, az, f.left.x + ax * d + f.nx * out, y, f.left.z + az * d + f.nz * out, w, h, 1, WHITE);
  }
}

const WHITE = new THREE.Color(0xffffff);
const DARK = new THREE.Color(0x4a4d50);
const AIRCON = new THREE.Color(0xd9d8d2);
const RUST = new THREE.Color(0x7a4a35);
const CONCRETE = new THREE.Color(0xa09c93);

const STEEL = new THREE.Color(0x55595d);
const DARK_WOOD = new THREE.Color(0x5b3f2c);

interface OpeningPlace {
  /** Middle, from the wall's left end and in world height */
  d: number;
  y: number;
  w: number;
  h: number;
}

function addOpening(w: WallParts, look: StripLook, { d, y, w: ow, h: oh }: OpeningPlace, ledge: THREE.Color, clear: boolean, matched: boolean): void {
  const frame = (color: THREE.Color, thick: number, depth: number) => {
    for (const side of [-1, 1]) {
      w.box(d + side * (ow / 2), y, depth / 2, thick, oh + thick, depth, color);
      w.box(d, y + side * (oh / 2), depth / 2, ow, thick, depth, color);
    }
  };
  if (look !== 'loading' && look !== 'arch') w.pane(d, y, ow, oh);
  switch (look) {
    case 'curtain':
      frame(STEEL, 0.07, 0.12);
      break;
    case 'ribbon':
      frame(AIRCON, 0.07, 0.12);
      w.box(d, y - oh / 2 - 0.08, 0.1, ow + 0.14, 0.09, 0.2, ledge);
      break;
    case 'window':
      frame(AIRCON, 0.07, 0.1);
      w.box(d, y, 0.04, 0.05, oh, 0.05, AIRCON);
      w.box(d, y - oh / 2 - 0.08, 0.1, ow + 0.2, 0.09, 0.2, ledge);
      break;
    case 'shopfront':
      frame(STEEL, 0.1, 0.14);
      w.box(d, y, 0.05, 0.07, oh, 0.08, STEEL);
      break;
    case 'capiz': {
      frame(DARK_WOOD, 0.14, 0.16);
      for (const k of [-0.25, 0, 0.25]) w.box(d + k * ow, y, 0.05, 0.05, oh, 0.06, DARK_WOOD);
      // Wooden bars of the small vent below the window
      const foot = y - oh / 2 - 0.35;
      for (let k = 0; k < 7; k++) w.box(d + (k / 6 - 0.5) * (ow - 0.1), foot, 0.09, 0.06, 0.4, 0.06, DARK_WOOD);
      w.box(d, foot - 0.22, 0.1, ow + 0.3, 0.08, 0.2, DARK_WOOD);
      break;
    }
    case 'arch': {
      // Straight sides up to the spring line, then a half circle of stone
      const radius = Math.min(ow / 2, oh / 2);
      const spring = y + oh / 2 - radius;
      const foot = y - oh / 2;
      for (const side of [-1, 1]) w.box(d + side * (ow / 2 + 0.1), (foot + spring) / 2, 0.12, 0.22, spring - foot, 0.24, ledge);
      const steps = 8;
      for (let k = 0; k < steps; k++) {
        const angle = ((k + 0.5) / steps) * Math.PI;
        const reach = radius + 0.1;
        w.box(d + Math.cos(angle) * reach, spring + Math.sin(angle) * reach, 0.12, 0.22, (Math.PI * reach) / steps + 0.06, 0.24, ledge, angle);
      }
      w.box(d, foot - 0.1, 0.16, ow + 0.6, 0.18, 0.32, ledge);
      w.box(d, (foot + spring) / 2, 0.05, 0.08, spring - foot, 0.08, STEEL);
      break;
    }
    case 'loading':
      for (const side of [-1, 1]) w.box(d + side * (ow / 2 + 0.06), y, 0.08, 0.14, oh, 0.18, STEEL);
      w.box(d, y + oh / 2, 0.2, ow + 0.26, 0.42, 0.4, AIRCON); // roll of the shutter
      for (let k = 1; k * 0.35 < oh; k++) w.box(d, y - oh / 2 + k * 0.35, 0.02, ow, 0.04, 0.04, DARK);
      break;
    case 'balcony': {
      frame(AIRCON, 0.07, 0.1);
      w.box(d, y, 0.05, 0.07, oh, 0.08, AIRCON);
      if (!clear) break;
      const reach = matched ? 0.25 : 0.95;
      const width = ow + 0.35;
      const floor = y - oh / 2;
      w.box(d, floor - 0.08, reach / 2, width, 0.16, reach, ledge);
      w.pane(d, floor + 0.48, width - 0.1, 0.86, reach - 0.04);
      w.box(d, floor + 0.96, reach - 0.04, width, 0.06, 0.06, STEEL);
      for (const side of [-1, 1]) {
        w.box(d + side * (width / 2 - 0.03), floor + 0.48, reach - 0.04, 0.05, 0.96, 0.05, STEEL);
        w.box(d + side * (width / 2 - 0.03), floor + 0.96, reach / 2, 0.05, 0.05, reach, STEEL);
        w.box(d + side * (width / 2 - 0.03), floor + 0.5, reach / 2, 0.03, 0.05, reach, STEEL);
      }
      break;
    }
  }
}

/** Solid parts for a building whose walls carry one repeating picture */
function addSheetWalls(b: DetailedBuilding, kind: SheetKind, [pictureW, pictureH]: [number, number], ledge: THREE.Color, boxes: Parts, panes: Parts): void {
  const { size, strips, fit } = WALL_SHEETS[kind];
  const height = b.topY - b.groundY;
  const rise = wallRise(height, pictureH, fit.floorM);
  const heightAt = (v: number) => b.groundY + (v / rise) * height;
  for (const { edge, f, u0, u1 } of wallSpans(b.ring, signedArea(b.ring), pictureW, fit.bayM)) {
    const { role, clear } = b.walls[edge];
    if (role === 'party' || f.len < 1) continue;
    const w = new WallParts(f, boxes, panes);
    const alongAt = (u: number) => ((u - u0) / (u1 - u0)) * f.len;
    for (const strip of strips) {
      const openings = stripOpenings(size, strip);
      for (let level = 0; level < rise; level++) {
        const top = Math.min(rise, level + 1 - strip.y / size);
        const bottom = level + 1 - (strip.y + strip.h) / size;
        if (top - bottom < (strip.h / size) * 0.6) continue; // cut off by the roof
        const [y0, y1] = [heightAt(bottom), heightAt(top)];
        for (let n = Math.floor(u0 + 1e-6); n < u1 - 1e-6; n++) {
          for (const o of openings) {
            const from = Math.max(u0, n + o.x / size);
            const to = Math.min(u1, n + (o.x + o.w) / size);
            if (to - from < (o.w / size) * 0.6) continue; // on another wall
            const [d0, d1] = [alongAt(from), alongAt(to)];
            addOpening(w, strip.look, { d: (d0 + d1) / 2, y: (y0 + y1) / 2, w: d1 - d0, h: y1 - y0 }, ledge, clear, b.matched);
          }
        }
        if (b.matched) continue;
        const along = (y: number, h: number, depth: number, color = ledge) => w.box(f.len / 2, y, depth / 2, f.len, h, depth, color);
        if (kind === 'school') along(y1 + 0.2, 0.09, clear ? 0.7 : 0.2);
        else if (kind === 'hospital' || kind === 'skyscraper') along(y1 + 0.2, 0.16, 0.16);
        else if (kind === 'mall' && strip.look === 'shopfront') along(y1 + 0.35, 0.3, clear && role === 'front' ? 2.2 : 0.25, STEEL);
      }
    }
    if (kind === 'church' && !b.matched) {
      const count = Math.max(1, Math.round(f.len / fit.bayM));
      for (let k = 0; k <= count; k++) {
        const d = Math.min(f.len - 0.35, Math.max(0.35, (k / count) * f.len));
        w.box(d, b.groundY + height * 0.42, 0.25, 0.7, height * 0.84, 0.5, ledge);
        w.box(d, b.groundY + height * 0.85, 0.2, 0.8, 0.16, 0.6, ledge);
      }
    }
  }
}

function addBuilding(b: DetailedBuilding, boxes: Parts, panes: Parts, tanks: Parts): void {
  const pick = (n: number) => ((b.hash * 1000 * n) % 1 + 1) % 1; // separate dice from one number
  const typical = !b.matched;
  const area = signedArea(b.ring);
  const { floors, floorM } = floorsOf(b.groundY, b.topY);
  const wall = new THREE.Color(b.wall);
  const ledge = wall.clone().lerp(WHITE, 0.12);
  const frame = new THREE.Color(FRAME_COLORS[Math.floor(pick(3.7) * FRAME_COLORS.length)]);
  const bars = new THREE.Color(GRILLE_COLORS[Math.floor(pick(5.3) * GRILLE_COLORS.length)]);
  const pipe = new THREE.Color(PIPE_COLORS[Math.floor(pick(7.9) * PIPE_COLORS.length)]);
  const sunshades = typical && pick(11.3) < 0.5;
  const grilles = b.kind === 'house' ? pick(13.7) < 0.6 : pick(13.7) < 0.25;
  const balcony = typical && floors >= 2 && pick(17.1) < (b.kind === 'house' ? 0.4 : 0.28);
  if (isSheetKind(b.kind) && b.picture) addSheetWalls(b, b.kind, b.picture, ledge, boxes, panes);
  const townKind = isSheetKind(b.kind) ? null : b.kind;
  let metered = false;
  let balconyDone = false;

  b.walls.forEach(({ role, clear }, i) => {
    const f = wallFrame(b.ring[i], b.ring[(i + 1) % b.ring.length], area);
    if (f.len < 0.6) return;
    const w = new WallParts(f, boxes, panes);
    if (b.bareRoof) w.box(f.len / 2, b.topY + 0.14, -0.04, f.len + 0.14, 0.4, 0.22, ledge);
    if (b.podium) w.box(f.len / 2, b.topY + 0.02, 0.12, f.len + 0.24, 0.28, 0.28, ledge);
    if (!townKind) return;

    const { party, bays, start, bandAt } = wallLayout(townKind, f.len, i, b.hash, role, b.confirmed);
    if (party) return;
    const bayW = f.len / bays;
    for (let k = 0; k < floors; k++) {
      const y0 = b.groundY + k * floorM;
      if (typical && k > 0) w.box(f.len / 2, y0 + 0.02, 0.04, f.len + 0.08, 0.14, 0.12, ledge);
      const band = bandAt(k);
      for (let n = 0; n < bays; n++) {
        const { openings, aircon } = bayLayout(townKind, band, (start + n) % BAYS);
        const alongAt = (px: number) => (n + px / CELL) * bayW;
        const heightAt = (py: number) => y0 + (1 - py / CELL) * floorM;
        for (const o of openings) {
          const d = alongAt(o.x + o.w / 2);
          const y = heightAt(o.y + o.h / 2);
          const ow = (o.w / CELL) * bayW;
          const oh = (o.h / CELL) * floorM;
          if (o.kind === 'door') {
            for (const side of [-1, 1]) w.box(d + side * (ow / 2 + 0.05), y, 0.05, 0.1, oh, 0.14, frame);
            w.box(d, y + oh / 2 + 0.05, 0.05, ow + 0.2, 0.1, 0.14, frame);
            w.box(d, b.groundY + 0.07, 0.25, ow + 0.3, 0.14, 0.5, CONCRETE);
            if (typical) w.box(d, y + oh / 2 + 0.28, 0.45, ow + 0.7, 0.08, 0.9, ledge);
            continue;
          }
          w.pane(d, y, ow, oh);
          if (o.kind === 'shopfront') {
            w.box(d, y + oh / 2, 0.05, ow, 0.07, 0.1, AIRCON);
            w.box(d, y - oh / 2, 0.05, ow, 0.1, 0.12, AIRCON);
          } else if (o.kind === 'curtain') {
            for (let m = 0; m < 4; m++) {
              w.box(alongAt(m * 64), y, 0.05, 0.06, oh, 0.1, AIRCON);
              w.box(d, heightAt(30 + m * 57), 0.04, ow, 0.05, 0.08, AIRCON);
            }
          } else if (o.kind === 'strip') {
            w.box(d, y + oh / 2, 0.06, ow, 0.08, 0.12, frame);
            w.box(d, y - oh / 2 - 0.02, 0.09, ow, 0.1, 0.18, ledge);
            for (let m = 0; m < 4; m++) w.box(alongAt(m * 64), y, 0.05, m ? 0.05 : 0.12, oh, 0.1, frame);
          } else {
            w.box(d, y + oh / 2 + 0.03, 0.06, ow + 0.12, 0.07, 0.12, frame);
            w.box(d, y - oh / 2 - 0.05, 0.1, ow + 0.24, 0.09, 0.2, ledge);
            for (const side of [-1, 1]) w.box(d + side * (ow / 2 + 0.03), y, 0.06, 0.07, oh, 0.12, frame);
            w.box(d, y, 0.045, 0.05, oh, 0.05, frame);
            if (sunshades) w.box(d, y + oh / 2 + 0.17, 0.27, ow + 0.4, 0.07, 0.54, ledge);
            if (o.grille && (grilles || !typical)) {
              const count = Math.max(3, Math.round(ow / 0.24));
              for (let m = 0; m <= count; m++) w.box(d + (m / count - 0.5) * ow, y, 0.17, 0.02, oh, 0.02, bars);
              for (const up of [-0.46, 0, 0.46]) w.box(d, y + up * oh, 0.17, ow, 0.025, 0.025, bars);
            }
          }
        }
        if (aircon) {
          const [d, y] = [alongAt(aircon[0] + 29), heightAt(aircon[1] + 19)];
          w.box(d, y, 0.17, 0.78, 0.5, 0.4, AIRCON);
          w.box(d - 0.08, y, 0.375, 0.5, 0.38, 0.02, DARK);
          for (const side of [-0.28, 0.28]) w.box(d + side, y - 0.28, 0.18, 0.04, 0.05, 0.42, DARK);
        }
        // Corner posts painted on every second bay of a shop
        if (typical && b.kind === 'commercial' && k > 0 && ((start + n) % BAYS) % 2 === 0) {
          w.box(alongAt(7), y0 + floorM / 2, 0.05, (14 / CELL) * bayW, floorM, 0.12, ledge);
        }
      }
    }
    if (!typical || role !== 'front') return;

    // Rain pipe and electric meter
    w.box(0.16, (b.groundY + b.topY) / 2, 0.08, 0.09, b.topY - b.groundY, 0.09, pipe);
    if (!metered && f.len > 2) {
      metered = true;
      w.box(f.len - 0.4, b.groundY + 1.75, 0.09, 0.24, 0.36, 0.16, AIRCON);
      w.box(f.len - 0.4, (b.groundY + 1.93 + b.groundY + floorM) / 2, 0.04, 0.04, Math.max(0.1, floorM - 1.93), 0.04, DARK);
    }

    if (balcony && !balconyDone && clear && f.len >= 4) {
      balconyDone = true;
      const width = Math.min(f.len - 0.5, bayW * (pick(19.9) < 0.5 ? 1 : 2));
      const mid = Math.min(f.len - width / 2 - 0.25, Math.max(width / 2 + 0.25, bayW * (Math.floor(bays / 2) + 0.5)));
      const reach = 1;
      const solid = pick(23.3) < 0.35;
      for (let k = 1; k < floors; k++) {
        const y = b.groundY + k * floorM;
        w.box(mid, y - 0.06, reach / 2, width, 0.14, reach, ledge);
        if (solid) {
          w.box(mid, y + 0.45, reach - 0.05, width, 0.9, 0.1, ledge);
          for (const side of [-1, 1]) w.box(mid + side * (width / 2 - 0.05), y + 0.45, reach / 2, 0.1, 0.9, reach, ledge);
          continue;
        }
        const rail = (up: number, thick: number) => {
          w.box(mid, y + up, reach - 0.04, width, thick, 0.05, bars);
          for (const side of [-1, 1]) w.box(mid + side * (width / 2 - 0.03), y + up, reach / 2, 0.05, thick, reach, bars);
        };
        rail(0.95, 0.06);
        rail(0.12, 0.04);
        const count = Math.max(4, Math.round(width / 0.2));
        for (let m = 0; m <= count; m++) w.box(mid + (m / count - 0.5) * (width - 0.05), y + 0.52, reach - 0.04, 0.025, 0.82, 0.025, bars);
        for (const side of [-1, 1]) {
          for (let m = 1; m < 5; m++) w.box(mid + side * (width / 2 - 0.03), y + 0.52, (m / 5) * reach, 0.025, 0.82, 0.025, bars);
        }
      }
    }
  });

  if (b.podium) return;
  if (b.eaves) {
    const edge = new THREE.Color(GUTTER_COLORS[Math.floor(pick(29.3) * GUTTER_COLORS.length)]);
    b.eaves.forEach((p, i) => {
      const f = wallFrame(p, b.eaves![(i + 1) % b.eaves!.length], area);
      if (f.len < 0.4) return;
      const w = new WallParts(f, boxes, panes);
      w.box(f.len / 2, b.topY - 0.07, -0.02, f.len, 0.2, 0.05, edge);
      if (typical) w.box(f.len / 2, b.topY - 0.02, 0.06, f.len, 0.1, 0.12, edge);
    });
  } else if (typical && townKind && b.topY - b.groundY < 11) {
    const dice = pick(31.7);
    if (dice < 0.22 && b.ring.length <= 6) {
      // Column stubs with bare steel, left for a floor that may be added later
      for (const p of b.ring) {
        const dist = Math.hypot(b.cx - p.x, b.cz - p.z) || 1;
        const [x, z] = [p.x + ((b.cx - p.x) / dist) * 0.35, p.z + ((b.cz - p.z) / dist) * 0.35];
        boxes.add(1, 0, x, b.topY + 0.35, z, 0.3, 0.7, 0.3, CONCRETE);
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) boxes.add(1, 0, x + sx * 0.1, b.topY + 1, z + sz * 0.1, 0.02, 0.7, 0.02, RUST);
      }
    } else if (dice > 0.72 && b.tankFits) {
      const color = new THREE.Color(pick(37.1) < 0.6 ? 0xc9d0d4 : 0x2f62a3);
      boxes.add(1, 0, b.cx, b.topY + 0.3, b.cz, 1.1, 0.6, 1.1, CONCRETE);
      tanks.add(1, 0, b.cx, b.topY + 1.25, b.cz, 1.05, 1.3, 1.05, color);
      tanks.add(1, 0, b.cx, b.topY + 1.94, b.cz, 0.4, 0.1, 0.4, color);
    }
  }
}

interface Block {
  buildings: DetailedBuilding[];
  group: THREE.Group | null;
}

const blockKey = (ix: number, iz: number) => `${ix},${iz}`;

/** Nearest blocks first */
const NEARBY = (() => {
  const reach = Math.ceil(SHOW_M / BLOCK_M);
  const out: Array<[number, number]> = [];
  for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) out.push([i, j]);
  return out.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
})();

/** The detailed buildings of one map tile, built and thrown away block by block as the player moves */
export class BuildingDetails {
  public readonly root = new THREE.Group();
  private readonly blocks = new Map<string, Block>();
  private readonly shown = new Set<string>();
  /** Where everything in reach was last found to be built */
  private settled: { x: number; z: number } | null = null;

  constructor(buildings: DetailedBuilding[]) {
    glassMaterial.envMap ??= reflectedStreet();
    for (const b of buildings) {
      const key = blockKey(Math.floor(b.cx / BLOCK_M), Math.floor(b.cz / BLOCK_M));
      const block = this.blocks.get(key);
      if (block) block.buildings.push(b);
      else this.blocks.set(key, { buildings: [b], group: null });
    }
  }

  /** Returns the time left in this frame's budget, so several tiles can share it */
  public update(x: number, z: number, budgetMs = BUILD_MS): number {
    if (this.settled && Math.hypot(this.settled.x - x, this.settled.z - z) < 4) return budgetMs;
    this.settled = null;
    const far = (key: string) => {
      const [ix, iz] = key.split(',').map(Number);
      return Math.hypot((ix + 0.5) * BLOCK_M - x, (iz + 0.5) * BLOCK_M - z);
    };
    for (const key of this.shown) if (far(key) > DROP_M) this.drop(key);

    const start = performance.now();
    const [px, pz] = [Math.floor(x / BLOCK_M), Math.floor(z / BLOCK_M)];
    for (const [i, j] of NEARBY) {
      const key = blockKey(px + i, pz + j);
      const block = this.blocks.get(key);
      if (!block || block.group || far(key) > SHOW_M) continue;
      const spent = performance.now() - start;
      if (spent >= budgetMs) return 0;
      this.show(key, block);
    }
    this.settled = { x, z };
    return Math.max(0, budgetMs - (performance.now() - start));
  }

  private show(key: string, block: Block): void {
    const [boxes, panes, tanks] = [new Parts(), new Parts(), new Parts()];
    for (const b of block.buildings) addBuilding(b, boxes, panes, tanks);
    const group = new THREE.Group();
    const meshes = [boxes.mesh(unitBox, partMaterial, true), panes.mesh(unitPane, glassMaterial, false), tanks.mesh(unitTank, tankMaterial, true)];
    for (const mesh of meshes) if (mesh) group.add(mesh);
    block.group = group;
    this.root.add(group);
    this.shown.add(key);
  }

  private drop(key: string): void {
    const block = this.blocks.get(key);
    if (block?.group) {
      this.root.remove(block.group);
      // Shapes and materials are shared; only the lists of copies belong to this block
      for (const mesh of block.group.children) (mesh as THREE.InstancedMesh).dispose();
      block.group = null;
    }
    this.shown.delete(key);
  }

  public dispose(): void {
    for (const key of [...this.shown]) this.drop(key);
    this.blocks.clear();
  }
}

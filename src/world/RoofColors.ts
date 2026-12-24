import * as THREE from 'three';
import { pointInPolygon } from '../geo/polygon';

export interface RoofPatch {
  /** Mapped footprint, before any nudging, so it lines up with the photo */
  ring: Array<{ x: number; z: number }>;
  /** Color the roof was built with */
  base: number;
  pitched: boolean;
  start: number;
  count: number;
}

/** Roof textures are darker than white, so photo colors are lifted to compensate */
const TEXTURE_GAIN = 1.25;

/** Give each roof its real color: the middle-brightness pixel inside its footprint on the aerial photo */
export function colorRoofsFromPhoto(
  patches: RoofPatch[],
  flat: THREE.BufferGeometry | null,
  pitched: THREE.BufferGeometry | null,
  photo: ImageData,
  tileFrac: (x: number, z: number) => { u: number; v: number }
): void {
  const { width, height, data } = photo;
  const base = new THREE.Color();
  const real = new THREE.Color();
  for (const patch of patches) {
    const colors = (patch.pitched ? pitched : flat)?.attributes.color as THREE.BufferAttribute | undefined;
    if (!colors) continue;
    const ring = patch.ring.map((p) => {
      const { u, v } = tileFrac(p.x, p.z);
      return { x: u * width, z: v * height };
    });
    const xs = ring.map((p) => p.x);
    const zs = ring.map((p) => p.z);
    const found: Array<{ i: number; light: number }> = [];
    const add = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const i = (y * width + x) * 4;
      found.push({ i, light: data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11 });
    };
    const x0 = Math.floor(Math.min(...xs));
    const x1 = Math.ceil(Math.max(...xs));
    const y0 = Math.floor(Math.min(...zs));
    const y1 = Math.ceil(Math.max(...zs));
    const step = Math.max(1, Math.floor(Math.max(x1 - x0, y1 - y0) / 16));
    for (let y = y0; y < y1; y += step) {
      for (let x = x0; x < x1; x += step) if (pointInPolygon(x + 0.5, y + 0.5, [ring])) add(x, y);
    }
    if (found.length === 0) add(Math.floor((x0 + x1) / 2), Math.floor((y0 + y1) / 2));
    if (found.length === 0) continue;
    found.sort((a, b) => a.light - b.light);
    const { i } = found[Math.floor(found.length / 2)];
    real.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace).multiplyScalar(TEXTURE_GAIN);
    base.setHex(patch.base);
    const baseLight = base.r + base.g + base.b;
    for (let k = patch.start; k < patch.start + patch.count; k++) {
      // Keep the shading already baked into each corner
      const shade = (colors.getX(k) + colors.getY(k) + colors.getZ(k)) / baseLight;
      colors.setXYZ(k, Math.min(1, real.r * shade), Math.min(1, real.g * shade), Math.min(1, real.b * shade));
    }
  }
  for (const geo of [flat, pitched]) if (geo) geo.attributes.color.needsUpdate = true;
}

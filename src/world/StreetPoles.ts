import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A power or telecom pole; `dir` is the way the road runs there */
export interface StreetPole {
  x: number;
  z: number;
  tall: boolean;
  dir: { x: number; z: number };
}

/** Wires between two poles: power lines at the top of tall ones, or the thick telecom bundle lower down */
export interface PoleWire {
  a: { x: number; z: number };
  b: { x: number; z: number };
  power: boolean;
}

const TALL_M = 10;
const SHORT_M = 7.5;
const ARM_M = 2;
const POWER_Y = TALL_M - 0.25;
const BUNDLE_Y = 6.1;
const SAG = 0.02; // of the span
const STEPS = 8;
/** Loose telecom cables around the bundle: height above it, sideways offset, extra sag */
const LOOSE = [[0.35, 0.1, 1], [0.6, -0.08, 0.7], [0.85, 0.05, 1.3], [-0.25, -0.05, 1.6]] as const;

const poleMaterial = new THREE.MeshStandardMaterial({ color: 0x8f8c85, roughness: 0.92 });
const wireMaterial = new THREE.LineBasicMaterial({ color: 0x15171a });
const bundleMaterial = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.9 });

function poleGeometry(height: number, withArm: boolean): THREE.BufferGeometry {
  const post = new THREE.CylinderGeometry(0.11, 0.17, height, 7);
  post.translate(0, height / 2, 0);
  if (!withArm) return post;
  const arm = new THREE.BoxGeometry(ARM_M, 0.1, 0.1);
  arm.translate(0, POWER_Y - 0.12, 0);
  const merged = mergeGeometries([post, arm], false);
  post.dispose();
  arm.dispose();
  return merged;
}

const tallGeometry = poleGeometry(TALL_M, true);
const shortGeometry = poleGeometry(SHORT_M, false);

/** Poles and hanging wires of one tile. Pole shapes and materials are shared; only `wireGeometries` need disposal. */
export function buildStreetPoles(
  poles: StreetPole[],
  wires: PoleWire[],
  getY: (x: number, z: number) => number
): { objects: THREE.Object3D[]; wireGeometries: THREE.BufferGeometry[] } {
  const objects: THREE.Object3D[] = [];
  const wireGeometries: THREE.BufferGeometry[] = [];
  const dummy = new THREE.Object3D();
  for (const tall of [true, false]) {
    const list = poles.filter((p) => p.tall === tall);
    if (list.length === 0) continue;
    const mesh = new THREE.InstancedMesh(tall ? tallGeometry : shortGeometry, poleMaterial, list.length);
    list.forEach((p, i) => {
      dummy.position.set(p.x, getY(p.x, p.z), p.z);
      dummy.rotation.set(0, Math.atan2(-p.dir.x, -p.dir.z), 0); // cross-arm square to the road
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.castShadow = true;
    objects.push(mesh);
  }

  const lines: number[] = [];
  const tubes: THREE.BufferGeometry[] = [];
  for (const { a, b, power } of wires) {
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    if (span < 0.5) continue;
    const ya = getY(a.x, a.z);
    const yb = getY(b.x, b.z);
    const px = -(b.z - a.z) / span;
    const pz = (b.x - a.x) / span;
    const at = (t: number, height: number, out: number, sag: number) =>
      new THREE.Vector3(
        a.x + (b.x - a.x) * t + px * out,
        ya + (yb - ya) * t + height - 4 * sag * span * t * (1 - t),
        a.z + (b.z - a.z) * t + pz * out
      );
    const hang = (height: number, out: number, sag: number) => {
      for (let i = 0; i < STEPS; i++) {
        const p = at(i / STEPS, height, out, sag);
        const q = at((i + 1) / STEPS, height, out, sag);
        lines.push(p.x, p.y, p.z, q.x, q.y, q.z);
      }
    };
    if (power) {
      for (const out of [-0.45, 0, 0.45]) hang(POWER_Y, out * ARM_M, SAG * 0.7);
    } else {
      for (const [up, out, more] of LOOSE) hang(BUNDLE_Y + up, out, SAG * more);
      const curve = new THREE.CatmullRomCurve3(Array.from({ length: 5 }, (_, i) => at(i / 4, BUNDLE_Y, 0, SAG)));
      tubes.push(new THREE.TubeGeometry(curve, STEPS, 0.05, 4));
    }
  }
  if (lines.length > 0) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    wireGeometries.push(geometry);
    objects.push(new THREE.LineSegments(geometry, wireMaterial));
  }
  if (tubes.length > 0) {
    const geometry = mergeGeometries(tubes, false);
    tubes.forEach((t) => t.dispose());
    wireGeometries.push(geometry);
    objects.push(new THREE.Mesh(geometry, bundleMaterial));
  }
  return { objects, wireGeometries };
}

import * as THREE from 'three';
import { WorldManager } from './WorldManager';

interface HeroLandmarkDef {
  id: string;
  name: string;
  lat: number;
  lng: number;
  build: () => THREE.Group;
}

const stoneMat = new THREE.MeshStandardMaterial({ color: 0xe2d9c8, roughness: 0.85 });
const darkStoneMat = new THREE.MeshStandardMaterial({ color: 0x646b73, roughness: 0.82 });
const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x3b352e, metalness: 0.65, roughness: 0.4 });
const terracottaMat = new THREE.MeshStandardMaterial({ color: 0xa44a32, roughness: 0.78 });
const goldMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.75, roughness: 0.25 });
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.7 });
const blueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.6 });
const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.6 });

function buildRizalMonument(): THREE.Group {
  const g = new THREE.Group();

  // Stepped marble plaza base
  const step1 = new THREE.Mesh(new THREE.BoxGeometry(14, 0.8, 14), stoneMat);
  step1.position.y = 0.4;
  const step2 = new THREE.Mesh(new THREE.BoxGeometry(9.5, 1.2, 9.5), stoneMat);
  step2.position.y = 1.4;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.6, 3.2, 4.6), darkStoneMat);
  plinth.position.y = 3.6;

  // Iconic tapering granite obelisk
  const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.45, 13.5, 4), stoneMat);
  obelisk.rotation.y = Math.PI / 4;
  obelisk.position.y = 11.8;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.6, 4), stoneMat);
  cap.rotation.y = Math.PI / 4;
  cap.position.y = 19.3;

  // Jose Rizal bronze statue figure in front
  const statue = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 2.2, 6, 8), bronzeMat);
  statue.position.set(0, 6.2, 1.9);

  // Towering Philippine Flagpole beside monument
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 22, 8), whiteMat);
  pole.position.set(9.5, 11, 0);
  const flagBlue = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.1, 0.08), blueMat);
  flagBlue.position.set(11.6, 20.8, 0);
  const flagRed = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.1, 0.08), redMat);
  flagRed.position.set(11.6, 19.7, 0);
  const flagSun = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.4, 3), whiteMat);
  flagSun.rotation.z = -Math.PI / 2;
  flagSun.position.set(10.1, 20.25, 0.02);

  g.add(step1, step2, plinth, obelisk, cap, statue, pole, flagBlue, flagRed, flagSun);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  return g;
}

function buildManilaCathedralDome(): THREE.Group {
  const g = new THREE.Group();
  // Grand Renaissance Dome + Drum + Golden Cross rising visibly above Intramuros roofline
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.6, 6.5, 16), stoneMat);
  drum.position.y = 24.5;
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(7.2, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
    terracottaMat
  );
  dome.position.y = 27.5;
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 3.6, 10), stoneMat);
  lantern.position.y = 35.8;
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.6, 0.4), goldMat);
  crossV.position.y = 39.2;
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.4, 0.4), goldMat);
  crossH.position.y = 39.8;

  // Separate flanking bell tower
  const belfry = new THREE.Mesh(new THREE.BoxGeometry(5.8, 32, 5.8), stoneMat);
  belfry.position.set(14, 16, 10);
  const belfryRoof = new THREE.Mesh(new THREE.ConeGeometry(4.5, 5.0, 4), terracottaMat);
  belfryRoof.rotation.y = Math.PI / 4;
  belfryRoof.position.set(14, 34.5, 10);

  g.add(drum, dome, lantern, crossV, crossH, belfry, belfryRoof);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  return g;
}

function buildMagellansCrossPavilion(): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6.0, 0.9, 8), stoneMat);
  base.position.y = 0.45;
  g.add(base);

  // 8 Heritage stone columns
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 4.6, 8), stoneMat);
    col.position.set(Math.cos(a) * 4.4, 3.1, Math.sin(a) * 4.4);
    g.add(col);
  }

  const roof = new THREE.Mesh(new THREE.ConeGeometry(6.2, 3.8, 8), terracottaMat);
  roof.position.y = 7.2;
  const finial = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.8, 0.28), goldMat);
  finial.position.y = 9.7;
  const crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.25, 0.25), goldMat);
  crossBar.position.y = 10.0;

  // Central wooden cross inside kiosk
  const innerV = new THREE.Mesh(new THREE.BoxGeometry(0.42, 4.2, 0.42), bronzeMat);
  innerV.position.y = 3.0;
  const innerH = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.42, 0.42), bronzeMat);
  innerH.position.y = 3.9;

  g.add(roof, finial, crossBar, innerV, innerH);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  return g;
}

function buildBgcSculptureArch(): THREE.Group {
  const g = new THREE.Group();
  const archMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    metalness: 0.72,
    roughness: 0.22,
  });
  const arch = new THREE.Mesh(new THREE.TorusGeometry(6.5, 0.65, 10, 24, Math.PI), archMat);
  arch.position.y = 0.2;
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.4, 8, 24, Math.PI), goldMat);
  ring2.position.y = 0.2;
  ring2.rotation.y = 0.45;
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(8, 8.5, 0.5, 16), whiteMat);
  plinth.position.y = 0.25;
  g.add(plinth, arch, ring2);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  return g;
}

const HERO_LANDMARKS: HeroLandmarkDef[] = [
  {
    id: 'rizal-monument',
    name: 'Rizal Monument',
    lat: 14.5818,
    lng: 120.9769,
    build: buildRizalMonument,
  },
  {
    id: 'manila-cathedral',
    name: 'Manila Cathedral',
    lat: 14.5917,
    lng: 120.9733,
    build: buildManilaCathedralDome,
  },
  {
    id: 'magellans-cross',
    name: "Magellan's Cross",
    lat: 10.2934,
    lng: 123.9021,
    build: buildMagellansCrossPavilion,
  },
  {
    id: 'bgc-arch',
    name: 'BGC High Street Art Arch',
    lat: 14.5506,
    lng: 121.0504,
    build: buildBgcSculptureArch,
  },
];

/** Places custom 3D Philippine Hero Landmarks at their exact real-world GPS coordinates */
export class HeroLandmarkManager {
  public readonly group = new THREE.Group();
  private placed = new Map<string, THREE.Group>();

  public syncForOrigin(world: WorldManager): void {
    // Clear existing placements and dispose GPU resources cleanly
    for (const mesh of this.placed.values()) {
      this.group.remove(mesh);
      mesh.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          const mat = m.material;
          if (Array.isArray(mat)) {
            mat.forEach((entry) => entry.dispose());
          } else if (mat) {
            mat.dispose();
          }
        }
      });
    }
    this.placed.clear();

    for (const def of HERO_LANDMARKS) {
      const local = world.projection.latLngToLocal(def.lat, def.lng);
      // Only instantiate hero landmarks within 2.5km of current location
      if (Math.hypot(local.x, local.z) > 2500) continue;

      const mesh = def.build();
      const gy = world.getGroundY(local.x, local.z);
      mesh.position.set(local.x, gy, local.z);
      this.group.add(mesh);
      this.placed.set(def.id, mesh);
    }
  }
}

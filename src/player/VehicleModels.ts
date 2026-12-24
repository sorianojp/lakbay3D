import * as THREE from 'three';

export type VehicleType = 'jeepney' | 'sedan' | 'scooter';

export interface BuiltVehicle {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: THREE.Object3D[];
  frontWheelPivots: THREE.Object3D[];
  headlightBeam: THREE.SpotLight;
  label: string;
  icon: string;
  maxSpeed: number; // m/s
  accel: number;
  turnSpeed: number;
  radius: number;
}

const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.75, roughness: 0.22 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, metalness: 0.88, roughness: 0.16 });
const glassMat = new THREE.MeshStandardMaterial({
  color: 0x0f172a,
  metalness: 0.45,
  roughness: 0.12,
  transparent: true,
  opacity: 0.78,
});
const headlightMat = new THREE.MeshStandardMaterial({
  color: 0xfef08a,
  emissive: 0xfef08a,
  emissiveIntensity: 1.4,
});
const taillightMat = new THREE.MeshStandardMaterial({
  color: 0xef4444,
  emissive: 0xdc2626,
  emissiveIntensity: 1.15,
});

function createJeepneySignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 248, 56);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 28px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('MANILA · PH', 128, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWheel(radius = 0.44, width = 0.3): { pivot: THREE.Group; spin: THREE.Group } {
  const pivot = new THREE.Group();
  const spin = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 16), wheelMat);
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.025, 10),
    rimMat
  );
  rim.rotation.z = Math.PI / 2;
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.22, radius * 0.22, width + 0.05, 8),
    chromeMat
  );
  hub.rotation.z = Math.PI / 2;
  spin.add(tire, rim, hub);
  pivot.add(spin);
  return { pivot, spin };
}

function attachHeadlightBeam(parent: THREE.Group, zFront: number): THREE.SpotLight {
  const spot = new THREE.SpotLight(0xfff5cc, 0, 65, Math.PI / 4.8, 0.48, 1.15);
  spot.position.set(0, 1.35, zFront);
  const target = new THREE.Object3D();
  target.position.set(0, 0.2, zFront + 26);
  parent.add(spot, target);
  spot.target = target;
  return spot;
}

/** Iconic detailed stylized Philippine Jeepney facing +Z */
export function createJeepney(): BuiltVehicle {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Object3D[] = [];

  const blueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.32, metalness: 0.35 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.25 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.25 });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 });

  // Main rear passenger body
  const rearBody = new THREE.Mesh(new THREE.BoxGeometry(2.08, 1.48, 3.65), blueMat);
  rearBody.position.set(0, 1.26, -0.75);
  rearBody.castShadow = true;
  rearBody.receiveShadow = true;
  bodyGroup.add(rearBody);

  // Decorative Philippine tricolour racing stripes
  const yellowStripe = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.22, 3.68), yellowMat);
  yellowStripe.position.set(0, 1.0, -0.75);
  const redStripe = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.14, 3.68), redMat);
  redStripe.position.set(0, 0.78, -0.75);
  const chromeTrim = new THREE.Mesh(new THREE.BoxGeometry(2.13, 0.06, 3.68), chromeMat);
  chromeTrim.position.set(0, 1.18, -0.75);
  bodyGroup.add(yellowStripe, redStripe, chromeTrim);

  // Side open passenger windows + vertical chrome window bars
  const sideWin = new THREE.Mesh(new THREE.BoxGeometry(2.11, 0.52, 2.85), glassMat);
  sideWin.position.set(0, 1.56, -0.78);
  bodyGroup.add(sideWin);

  // Open rear entrance recess + chrome step board & grab rails
  const rearDoor = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.12, 0.14), interiorMat);
  rearDoor.position.set(0, 1.24, -2.54);
  const rearStep = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 0.42), chromeMat);
  rearStep.position.set(0, 0.48, -2.72);
  bodyGroup.add(rearDoor, rearStep);

  for (const sx of [-0.62, 0.62]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.18, 6), chromeMat);
    rail.position.set(sx, 1.25, -2.62);
    bodyGroup.add(rail);
  }

  // Roof + chrome roof rack railing
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.14, 4.2), chromeMat);
  roof.position.set(0, 2.06, -0.48);
  roof.castShadow = true;
  bodyGroup.add(roof);

  for (const sx of [-0.92, 0.92]) {
    const roofBar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3.6, 6), chromeMat);
    roofBar.rotation.x = Math.PI / 2;
    roofBar.position.set(sx, 2.22, -0.6);
    bodyGroup.add(roofBar);
  }

  // Classic elongated chrome front hood + wheel fenders
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.92, 1.68), chromeMat);
  hood.position.set(0, 0.98, 1.86);
  hood.castShadow = true;
  bodyGroup.add(hood);

  for (const sx of [-0.98, 0.98]) {
    const fender = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 1.25), blueMat);
    fender.position.set(sx, 0.88, 1.72);
    bodyGroup.add(fender);

    // Side mirrors
    const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.04), chromeMat);
    mirrorArm.position.set(sx * 1.12, 1.62, 1.15);
    const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.28, 0.14), chromeMat);
    mirrorHead.position.set(sx * 1.28, 1.64, 1.15);
    bodyGroup.add(mirrorArm, mirrorHead);
  }

  // Front grille + vertical slats
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.56, 0.12), wheelMat);
  grille.position.set(0, 0.92, 2.7);
  bodyGroup.add(grille);

  for (let i = -3; i <= 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.5, 0.15), chromeMat);
    slat.position.set(i * 0.18, 0.92, 2.71);
    bodyGroup.add(slat);
  }

  // Heavy chrome front bumper + bullbar
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.24, 0.26), chromeMat);
  bumper.position.set(0, 0.45, 2.76);
  bodyGroup.add(bumper);

  // Windshield + Destination Signboard ("MANILA · PH") + Red Sun Visor
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.64, 0.1), glassMat);
  windshield.position.set(0, 1.68, 1.12);
  windshield.rotation.x = -0.18;
  bodyGroup.add(windshield);

  const signMat = new THREE.MeshBasicMaterial({ map: createJeepneySignTexture() });
  const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.23), signMat);
  signBoard.position.set(0, 1.54, 1.2);
  bodyGroup.add(signBoard);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.12, 0.48), redMat);
  visor.position.set(0, 2.04, 1.6);
  visor.rotation.x = 0.2;
  bodyGroup.add(visor);

  // Iconic chrome/gold hood crest & antennas
  const ornament = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.36, 6), yellowMat);
  ornament.position.set(0, 1.62, 2.46);
  bodyGroup.add(ornament);

  for (const sx of [-0.72, 0.72]) {
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.75, 5), chromeMat);
    antenna.position.set(sx, 1.72, 2.55);
    antenna.rotation.x = -0.18;
    bodyGroup.add(antenna);
  }

  // Headlights & Taillights
  for (const sx of [-0.66, 0.66]) {
    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.12, 12), headlightMat);
    hl.rotation.x = Math.PI / 2;
    hl.position.set(sx, 1.0, 2.72);
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.08), taillightMat);
    tl.position.set(sx * 1.18, 0.92, -2.59);
    bodyGroup.add(tl);
  }

  // Wheels (front wheels steerable!)
  const wheelSpecs: Array<[number, number, number, boolean]> = [
    [-1.08, 0.45, 1.65, true],
    [1.08, 0.45, 1.65, true],
    [-1.08, 0.45, -1.45, false],
    [1.08, 0.45, -1.45, false],
  ];
  for (const [wx, wy, wz, isFront] of wheelSpecs) {
    const { pivot, spin } = makeWheel(0.45, 0.32);
    pivot.position.set(wx, wy, wz);
    group.add(pivot);
    wheels.push(spin);
    if (isFront) frontWheelPivots.push(pivot);
  }

  const headlightBeam = attachHeadlightBeam(bodyGroup, 2.78);

  return {
    group,
    bodyGroup,
    wheels,
    frontWheelPivots,
    headlightBeam,
    label: 'Jeepney',
    icon: '🚐',
    maxSpeed: 28,
    accel: 18,
    turnSpeed: 2.1,
    radius: 1.5,
  };
}

/** Modern Stylized City Car facing +Z */
export function createSedan(): BuiltVehicle {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);
  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Object3D[] = [];

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.25, metalness: 0.48 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.68, 4.38), bodyMat);
  chassis.position.set(0, 0.72, 0);
  chassis.castShadow = true;
  bodyGroup.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.62, 2.2), bodyMat);
  cabin.position.set(0, 1.32, -0.22);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  const windows = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.48, 2.02), glassMat);
  windows.position.set(0, 1.34, -0.22);
  bodyGroup.add(windows);

  for (const sx of [-0.66, 0.66]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.08), headlightMat);
    hl.position.set(sx, 0.78, 2.2);
    bodyGroup.add(hl);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.08), taillightMat);
    tl.position.set(sx, 0.8, -2.2);
    bodyGroup.add(tl);
  }

  const wheelSpecs: Array<[number, number, number, boolean]> = [
    [-0.98, 0.38, 1.32, true],
    [0.98, 0.38, 1.32, true],
    [-0.98, 0.38, -1.32, false],
    [0.98, 0.38, -1.32, false],
  ];
  for (const [wx, wy, wz, isFront] of wheelSpecs) {
    const { pivot, spin } = makeWheel(0.38, 0.26);
    pivot.position.set(wx, wy, wz);
    group.add(pivot);
    wheels.push(spin);
    if (isFront) frontWheelPivots.push(pivot);
  }

  const headlightBeam = attachHeadlightBeam(bodyGroup, 2.22);

  return {
    group,
    bodyGroup,
    wheels,
    frontWheelPivots,
    headlightBeam,
    label: 'City Car',
    icon: '🚗',
    maxSpeed: 38,
    accel: 26,
    turnSpeed: 2.5,
    radius: 1.35,
  };
}

/** Zippy Philippine City Scooter facing +Z */
export function createScooter(): BuiltVehicle {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);
  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Object3D[] = [];

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.32, metalness: 0.28 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.45, 1.75), bodyMat);
  body.position.set(0, 0.62, -0.05);
  body.castShadow = true;
  bodyGroup.add(body);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.18, 0.85), darkMat);
  seat.position.set(0, 0.92, -0.25);
  bodyGroup.add(seat);

  const frontShield = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.85, 0.22), bodyMat);
  frontShield.position.set(0, 0.88, 0.72);
  frontShield.rotation.x = -0.2;
  bodyGroup.add(frontShield);

  const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.85, 8), chromeMat);
  handlebar.rotation.z = Math.PI / 2;
  handlebar.position.set(0, 1.3, 0.66);
  bodyGroup.add(handlebar);

  const hl = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 10), headlightMat);
  hl.position.set(0, 1.24, 0.78);
  bodyGroup.add(hl);

  const riderTorso = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.22, 0.45, 4, 8),
    new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.6 })
  );
  riderTorso.position.set(0, 1.45, -0.15);
  riderTorso.castShadow = true;
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
  );
  helmet.position.set(0, 1.98, -0.1);
  bodyGroup.add(riderTorso, helmet);

  for (const [wz, isFront] of [
    [0.85, true] as const,
    [-0.75, false] as const,
  ]) {
    const { pivot, spin } = makeWheel(0.32, 0.16);
    pivot.position.set(0, 0.32, wz);
    group.add(pivot);
    wheels.push(spin);
    if (isFront) frontWheelPivots.push(pivot);
  }

  const headlightBeam = attachHeadlightBeam(bodyGroup, 0.9);

  return {
    group,
    bodyGroup,
    wheels,
    frontWheelPivots,
    headlightBeam,
    label: 'Scooter',
    icon: '🛵',
    maxSpeed: 30,
    accel: 28,
    turnSpeed: 3.1,
    radius: 0.85,
  };
}

/** Stylized Explorer Character for Walk Mode */
export function createWalkerMesh(): {
  group: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
} {
  const group = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a074, roughness: 0.7 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.65 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });
  const packMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.7 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.32), shirtMat);
  torso.position.y = 1.15;
  torso.castShadow = true;
  group.add(torso);

  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.2), packMat);
  backpack.position.set(0, 1.18, -0.24);
  backpack.castShadow = true;
  group.add(backpack);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), skinMat);
  head.position.y = 1.72;
  head.castShadow = true;
  group.add(head);

  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.23, 0.24, 0.12, 12),
    new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.6 })
  );
  cap.position.set(0, 1.88, 0.02);
  group.add(cap);

  const legGeo = new THREE.BoxGeometry(0.18, 0.72, 0.2);
  legGeo.translate(0, -0.36, 0);
  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.set(-0.14, 0.8, 0);
  leftLeg.castShadow = true;
  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.set(0.14, 0.8, 0);
  rightLeg.castShadow = true;
  group.add(leftLeg, rightLeg);

  const armGeo = new THREE.BoxGeometry(0.15, 0.58, 0.16);
  armGeo.translate(0, -0.26, 0);
  const leftArm = new THREE.Mesh(armGeo, shirtMat);
  leftArm.position.set(-0.36, 1.44, 0);
  const rightArm = new THREE.Mesh(armGeo, shirtMat);
  rightArm.position.set(0.36, 1.44, 0);
  group.add(leftArm, rightArm);

  return { group, leftLeg, rightLeg, leftArm, rightArm };
}

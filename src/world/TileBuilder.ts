import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildCathedral } from '../regions/pangasinan/dagupan/cathedral';
import { PlacedSign, SignText, buildSignMesh, placeSign, wallSeenFrom } from './BuildingSigns';
import { LUZON_ENTRANCE_AT, LUZON_PORCH_M, buildLuzonFront } from '../regions/pangasinan/dagupan/universityOfLuzon';
import { EXPLORER_CONFIG } from '../config';
import { LocalProjection } from '../geo/projection';
import { BuildingKind, classifyBuilding, parseHexColor } from './BuildingClassifier';
import { ProjectedOverpassData } from './OverpassEnricher';
import { buildBankWalls, buildCutFace, buildLandMask, buildWaterSurface, findBankEdges } from './LevelWater';
import { pointInPolygon, signedArea } from '../geo/polygon';
import { buildStreetPoles } from './StreetPoles';
import { BuildingDetails, DetailedBuilding } from './BuildingDetails';
import { GroundQuads, ROAD_SURFACES, RoadSurface, SURFACE_LENGTH_M, WEAR, paintGeometry, roadSurface, surfaceTint } from './RoadSurface';
import { addGrain } from './SurfaceGrain';
import { WALL_SHEETS, isSheetKind, wallRise, wallSpans } from './WallSheets';
import { RoofPatch, colorRoofsFromPhoto } from './RoofColors';
import { CANOPY_HEIGHT, ConfirmedFacade, FACADE_STYLES, WallRole, balconies, pushCanopy, pushShutters, pushTownWalls, wallFrame } from './Facades';
import { provinceEdges } from '../regions/pangasinan/clip';
import { FacadeMaterialSet } from './ProceduralTextures';
import { RawGraphRoad, SolvedRoadGraph, buildSolvedRoadGraph, samplePointAtDist } from './RoadGraph';
import { TerrainElevation } from './TerrainElevation';
import {
  ParsedLanduseZone,
  ParsedLine,
  ParsedPOI,
  ParsedPolygon,
  ParsedTileData,
} from './TileFetcher';

export interface BuildingCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  ring: Array<{ x: number; z: number }>;
}

interface BuildingFootprint extends BuildingCollider {
  ring: Array<{ x: number; z: number }>;
}

interface RoadClearanceSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfW: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const MAIN_ROAD_CLASSES = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'residential', // Baked city tiles only: live tiles call these 'minor' and leave them out
]);

export interface MainRoadSegment {
  roadId: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  deckYa: number; // Exact 3D deck Y at endpoint A
  deckYb: number; // Exact 3D deck Y at endpoint B
  deckLift: number; // Elevation offset above ground (0 = ground, 8.5+ = Skyway)
  isSkyway: boolean;
  halfW: number;
  sidewalkW: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface BuiltTile {
  key: string;
  z: number;
  x: number;
  y: number;
  group: THREE.Group;
  data: ParsedTileData;
  colliders: BuildingCollider[];
  mainRoadSegs: MainRoadSegment[];
  poiMeshes: Array<{ poi: ParsedPOI; mesh: THREE.Mesh; baseY: number }>;
  /** Solid window frames, balconies and the like, shown only near the player */
  details: BuildingDetails;
  dispose: () => void;
}

interface RoadStyle {
  width: number;
  sidewalkWidth: number;
  y: number;
  tint: number;
  centerStyle: 'double_yellow' | 'dashed_white' | 'none';
  multiLane: boolean;
  hasSidewalk: boolean;
  hasLamps: boolean;
  hasCrosswalk: boolean;
  hasTrafficLight: boolean;
}

const ROAD_STYLES: Record<string, RoadStyle> = {
  motorway: { width: 14.0, sidewalkWidth: 0, y: 0.282, tint: 0x9aa3b2, centerStyle: 'double_yellow', multiLane: true, hasSidewalk: false, hasLamps: true, hasCrosswalk: false, hasTrafficLight: false },
  trunk: { width: 14.0, sidewalkWidth: EXPLORER_CONFIG.scale.footwayWidthM, y: 0.274, tint: 0xa2abb8, centerStyle: 'double_yellow', multiLane: true, hasSidewalk: true, hasLamps: true, hasCrosswalk: true, hasTrafficLight: true },
  primary: { width: 10.5, sidewalkWidth: EXPLORER_CONFIG.scale.footwayWidthM, y: 0.266, tint: 0xa8b0bd, centerStyle: 'double_yellow', multiLane: true, hasSidewalk: true, hasLamps: true, hasCrosswalk: true, hasTrafficLight: true },
  secondary: { width: 7.0, sidewalkWidth: EXPLORER_CONFIG.scale.footwayWidthM, y: 0.258, tint: 0xb0b8c4, centerStyle: 'dashed_white', multiLane: false, hasSidewalk: true, hasLamps: true, hasCrosswalk: true, hasTrafficLight: true },
  tertiary: { width: 7.0, sidewalkWidth: 1.8, y: 0.250, tint: 0xb7bfcb, centerStyle: 'dashed_white', multiLane: false, hasSidewalk: true, hasLamps: true, hasCrosswalk: true, hasTrafficLight: false },
  residential: { width: 5.4, sidewalkWidth: 0, y: 0.242, tint: 0xc0c7d1, centerStyle: 'none', multiLane: false, hasSidewalk: false, hasLamps: true, hasCrosswalk: false, hasTrafficLight: false },
  minor: { width: 5.4, sidewalkWidth: 1.5, y: 0.22, tint: 0xc0c7d1, centerStyle: 'none', multiLane: false, hasSidewalk: true, hasLamps: true, hasCrosswalk: false, hasTrafficLight: false },
  service: { width: 3.6, sidewalkWidth: 0, y: 0.19, tint: 0xc8ced8, centerStyle: 'none', multiLane: false, hasSidewalk: false, hasLamps: false, hasCrosswalk: false, hasTrafficLight: false },
  track: { width: 2.6, sidewalkWidth: 0, y: 0.17, tint: 0xd8cdb8, centerStyle: 'none', multiLane: false, hasSidewalk: false, hasLamps: false, hasCrosswalk: false, hasTrafficLight: false },
  path: { width: EXPLORER_CONFIG.scale.footwayWidthM, sidewalkWidth: 0, y: 0.17, tint: 0xe0d8c8, centerStyle: 'none', multiLane: false, hasSidewalk: false, hasLamps: false, hasCrosswalk: false, hasTrafficLight: false },
  rail: { width: 3.0, sidewalkWidth: 0, y: 0.29, tint: 0x94a3b8, centerStyle: 'dashed_white', multiLane: false, hasSidewalk: false, hasLamps: false, hasCrosswalk: false, hasTrafficLight: false },
  transit: { width: 3.0, sidewalkWidth: 0, y: 0.29, tint: 0x94a3b8, centerStyle: 'dashed_white', multiLane: false, hasSidewalk: false, hasLamps: false, hasCrosswalk: false, hasTrafficLight: false },
};

const ALL_BUILDING_KINDS: BuildingKind[] = [
  'skyscraper',
  'condo',
  'commercial',
  'mall',
  'house',
  'church',
  'heritage',
  'school',
  'hospital',
  'industrial',
];

const terrainMaterial = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.94,
  metalness: 0.0,
  polygonOffset: true,
  polygonOffsetFactor: 4,
  polygonOffsetUnits: 4,
});

const cutFaceMaterial = new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 1, side: THREE.DoubleSide });
const bankMaterial = new THREE.MeshStandardMaterial({ color: 0x8b8574, roughness: 0.95, side: THREE.DoubleSide });

const parkMaterial = new THREE.MeshStandardMaterial({
  color: 0x3b8f54,
  roughness: 0.94,
  metalness: 0.0,
  transparent: true,
  opacity: 0.36,
  depthWrite: false,
});

const treeTrunkMaterial = new THREE.MeshStandardMaterial({
  color: 0x6b4c35,
  roughness: 0.95,
});

const acaciaLeafMaterial = new THREE.MeshStandardMaterial({
  color: 0x357a47,
  roughness: 0.98,
  metalness: 0.0,
});

const palmLeafMaterial = new THREE.MeshStandardMaterial({
  color: 0x418c4d,
  roughness: 0.94,
  metalness: 0.0,
  side: THREE.DoubleSide,
});

const lampPoleMaterial = new THREE.MeshStandardMaterial({
  color: 0x273140,
  roughness: 0.48,
  metalness: 0.68,
});

export const lampBulbMaterial = new THREE.MeshStandardMaterial({
  color: 0xfff3c4,
  emissive: 0xffc864,
  emissiveIntensity: 0.25,
  roughness: 0.2,
});

const waterTankMat = new THREE.MeshStandardMaterial({
  color: 0xd8e0e8,
  metalness: 0.78,
  roughness: 0.28,
});

const shedCanopyMat = new THREE.MeshStandardMaterial({
  color: 0x1d4ed8,
  roughness: 0.45,
  metalness: 0.25,
});

const bushMat = new THREE.MeshStandardMaterial({
  color: 0x2f7d44,
  roughness: 0.96,
  metalness: 0.0,
});

const concreteViaductMat = new THREE.MeshStandardMaterial({
  color: 0x9aa3ae,
  roughness: 0.88,
  metalness: 0.06,
});

const trafficGreenMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
const trafficRedMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
const bollardBodyMat = new THREE.MeshStandardMaterial({
  color: 0x1e293b,
  roughness: 0.42,
  metalness: 0.65,
});
const bollardBandMat = new THREE.MeshStandardMaterial({
  color: 0xfacc15,
  emissive: 0xca8a04,
  emissiveIntensity: 0.28,
  roughness: 0.3,
  metalness: 0.2,
});
const catEyeAmberMat = new THREE.MeshStandardMaterial({
  color: 0xfef08a,
  emissive: 0xf59e0b,
  emissiveIntensity: 0.95,
  roughness: 0.2,
  metalness: 0.4,
});
const dpwhWarningMat = new THREE.MeshStandardMaterial({
  color: 0xfacc15,
  emissive: 0x854d0e,
  emissiveIntensity: 0.14,
  roughness: 0.35,
  metalness: 0.15,
});
const dpwhRegMat = new THREE.MeshStandardMaterial({
  color: 0xef4444,
  emissive: 0x7f1d1d,
  emissiveIntensity: 0.14,
  roughness: 0.35,
  metalness: 0.15,
});
const dpwhRegInnerMat = new THREE.MeshStandardMaterial({
  color: 0xf8fafc,
  roughness: 0.4,
  metalness: 0.1,
});

const poiPinGeo = new THREE.OctahedronGeometry(2.1, 0);
const poiPinMatUndiscovered = new THREE.MeshStandardMaterial({
  color: 0x38bdf8,
  emissive: 0x0284c7,
  emissiveIntensity: 0.7,
  roughness: 0.22,
  metalness: 0.45,
});
const poiPinMatDiscovered = new THREE.MeshStandardMaterial({
  color: 0xfbbf24,
  emissive: 0xd97706,
  emissiveIntensity: 0.75,
  roughness: 0.22,
  metalness: 0.5,
});

let sharedPalmTrunkGeo: THREE.BufferGeometry | null = null;
let sharedPalmCrownGeo: THREE.BufferGeometry | null = null;
let sharedAcaciaTrunkGeo: THREE.BufferGeometry | null = null;
let sharedAcaciaCrownGeo: THREE.BufferGeometry | null = null;
let sharedLampPoleGeo: THREE.BufferGeometry | null = null;
let sharedLampBulbGeo: THREE.BufferGeometry | null = null;
let sharedLampGlowGeo: THREE.BufferGeometry | null = null;
let sharedTrafficPoleGeo: THREE.BufferGeometry | null = null;
let sharedTrafficLensGeo: THREE.BufferGeometry | null = null;
let sharedBeaconGeo: THREE.BufferGeometry | null = null;
let sharedWaterTankGeo: THREE.BufferGeometry | null = null;
let sharedShedFrameGeo: THREE.BufferGeometry | null = null;
let sharedShedRoofGeo: THREE.BufferGeometry | null = null;
let sharedBillboardPoleGeo: THREE.BufferGeometry | null = null;
let sharedBillboardBoardGeo: THREE.BufferGeometry | null = null;
let sharedGantryFrameGeo: THREE.BufferGeometry | null = null;
let sharedGantrySignGeo: THREE.BufferGeometry | null = null;
let sharedBushGeo: THREE.BufferGeometry | null = null;
let sharedPillarGeo: THREE.BufferGeometry | null = null;
let sharedBollardBodyGeo: THREE.BufferGeometry | null = null;
let sharedBollardBandGeo: THREE.BufferGeometry | null = null;
let sharedCatEyeGeo: THREE.BufferGeometry | null = null;
let sharedSignPostGeo: THREE.BufferGeometry | null = null;
let sharedWarningSignGeo: THREE.BufferGeometry | null = null;
let sharedRegSignRingGeo: THREE.BufferGeometry | null = null;
let sharedRegSignInnerGeo: THREE.BufferGeometry | null = null;

function ensurePropGeometries(): void {
  if (sharedPalmTrunkGeo) return;

  // Smooth single-piece gently curved & tapered tropical palm trunk (no stepped segments!)
  const palmCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.18, 2.5, 0.06),
    new THREE.Vector3(0.42, 5.1, 0.14),
    new THREE.Vector3(0.55, 7.6, 0.2),
  ]);
  const tube = new THREE.TubeGeometry(palmCurve, 12, 0.25, 7, false);
  const tPos = tube.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    const vy = tPos.getY(i);
    const t = Math.max(0, Math.min(1, vy / 7.6));
    const center = palmCurve.getPoint(t);
    const taper = 1.0 - t * 0.42; // wider sturdy base, slender crown neck
    tPos.setX(i, center.x + (tPos.getX(i) - center.x) * taper);
    tPos.setZ(i, center.z + (tPos.getZ(i) - center.z) * taper);
  }
  tube.computeVertexNormals();
  sharedPalmTrunkGeo = tube;

  const fronds: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const frond = new THREE.ConeGeometry(0.68, 3.8, 4);
    frond.scale(1.0, 1.0, 0.2);
    frond.rotateX(Math.PI * 0.62);
    frond.translate(0, 0, 1.65);
    frond.rotateY(angle);
    frond.translate(0.55, 7.55, 0.2);
    fronds.push(frond);
  }
  sharedPalmCrownGeo = mergeGeometries(fronds, false);
  fronds.forEach((g) => g.dispose());

  sharedAcaciaTrunkGeo = new THREE.CylinderGeometry(0.26, 0.42, 3.4, 6);
  sharedAcaciaTrunkGeo.translate(0, 1.7, 0);

  const c1 = new THREE.IcosahedronGeometry(2.3, 1);
  c1.scale(1.25, 0.78, 1.25);
  c1.translate(0, 4.7, 0);
  const c2 = new THREE.IcosahedronGeometry(1.75, 1);
  c2.scale(1.15, 0.75, 1.15);
  c2.translate(1.3, 4.1, 0.7);
  const c3 = new THREE.IcosahedronGeometry(1.65, 1);
  c3.scale(1.15, 0.75, 1.15);
  c3.translate(-1.2, 4.2, -0.6);
  sharedAcaciaCrownGeo = mergeGeometries([c1, c2, c3], false);
  c1.dispose();
  c2.dispose();
  c3.dispose();

  const post = new THREE.CylinderGeometry(0.08, 0.14, 6.4, 6);
  post.translate(0, 3.2, 0);
  const arm = new THREE.CylinderGeometry(0.05, 0.065, 1.85, 5);
  arm.rotateZ(Math.PI / 2);
  arm.translate(0.88, 6.3, 0);
  sharedLampPoleGeo = mergeGeometries([post, arm], false);
  post.dispose();
  arm.dispose();

  sharedLampBulbGeo = new THREE.BoxGeometry(0.6, 0.18, 0.34);
  sharedLampBulbGeo.translate(1.62, 6.22, 0);

  sharedLampGlowGeo = new THREE.PlaneGeometry(11.5, 11.5);
  sharedLampGlowGeo.rotateX(-Math.PI / 2);
  sharedLampGlowGeo.translate(2.0, 0.42, 0);

  const tlPost = new THREE.CylinderGeometry(0.11, 0.16, 6.0, 6);
  tlPost.translate(0, 3.0, 0);
  const tlArm = new THREE.CylinderGeometry(0.07, 0.09, 4.2, 6);
  tlArm.rotateZ(Math.PI / 2);
  tlArm.translate(2.05, 5.85, 0);
  const tlBox = new THREE.BoxGeometry(0.45, 1.15, 0.36);
  tlBox.translate(3.4, 5.65, 0);
  const tlBox2 = new THREE.BoxGeometry(0.38, 1.0, 0.32);
  tlBox2.translate(0.25, 4.1, 0);
  sharedTrafficPoleGeo = mergeGeometries([tlPost, tlArm, tlBox, tlBox2], false);
  tlPost.dispose();
  tlArm.dispose();
  tlBox.dispose();
  tlBox2.dispose();

  const lens1 = new THREE.SphereGeometry(0.14, 6, 6);
  lens1.translate(3.4, 5.9, 0.18);
  const lens2 = new THREE.SphereGeometry(0.14, 6, 6);
  lens2.translate(3.4, 5.9, -0.18);
  sharedTrafficLensGeo = mergeGeometries([lens1, lens2], false);
  lens1.dispose();
  lens2.dispose();

  sharedBeaconGeo = new THREE.SphereGeometry(0.65, 8, 8);

  // Iconic Filipino Stainless-Steel Cylindrical Rooftop Water Tank on tripod legs
  const tankCyl = new THREE.CylinderGeometry(0.85, 0.85, 2.0, 10);
  tankCyl.translate(0, 1.45, 0);
  const tankCap = new THREE.ConeGeometry(0.87, 0.42, 10);
  tankCap.translate(0, 2.65, 0);
  const tankBase = new THREE.CylinderGeometry(0.92, 0.92, 0.5, 8);
  tankBase.translate(0, 0.25, 0);
  sharedWaterTankGeo = mergeGeometries([tankCyl, tankCap, tankBase], false);
  tankCyl.dispose();
  tankCap.dispose();
  tankBase.dispose();

  // Iconic Philippine Waiting Shed (Jeepney Stop): steel posts + bench + sloped blue canopy
  const sp1 = new THREE.CylinderGeometry(0.06, 0.06, 2.7, 6);
  sp1.translate(-1.5, 1.35, -0.5);
  const sp2 = new THREE.CylinderGeometry(0.06, 0.06, 2.7, 6);
  sp2.translate(1.5, 1.35, -0.5);
  const sp3 = new THREE.CylinderGeometry(0.06, 0.06, 2.9, 6);
  sp3.translate(-1.5, 1.45, 0.55);
  const sp4 = new THREE.CylinderGeometry(0.06, 0.06, 2.9, 6);
  sp4.translate(1.5, 1.45, 0.55);
  const bench = new THREE.BoxGeometry(2.8, 0.14, 0.55);
  bench.translate(0, 0.58, -0.35);
  const backPanel = new THREE.BoxGeometry(3.0, 1.5, 0.08);
  backPanel.translate(0, 1.4, -0.54);
  sharedShedFrameGeo = mergeGeometries([sp1, sp2, sp3, sp4, bench, backPanel], false);
  [sp1, sp2, sp3, sp4, bench, backPanel].forEach((g) => g.dispose());

  sharedShedRoofGeo = new THREE.BoxGeometry(3.5, 0.18, 1.65);
  sharedShedRoofGeo.rotateX(0.12);
  sharedShedRoofGeo.translate(0, 2.9, 0.02);

  // Roadside Monopole Billboard (common along Philippine avenues)
  const bbPole = new THREE.CylinderGeometry(0.28, 0.36, 9.5, 8);
  bbPole.translate(0, 4.75, 0);
  const bbBack = new THREE.BoxGeometry(8.8, 4.4, 0.28);
  bbBack.translate(0, 11.4, 0);
  sharedBillboardPoleGeo = mergeGeometries([bbPole, bbBack], false);
  bbPole.dispose();
  bbBack.dispose();

  const bbFront = new THREE.PlaneGeometry(8.4, 4.0);
  bbFront.translate(0, 11.4, 0.16);
  const bbBackFace = new THREE.PlaneGeometry(8.4, 4.0);
  bbBackFace.rotateY(Math.PI);
  bbBackFace.translate(0, 11.4, -0.16);
  sharedBillboardBoardGeo = mergeGeometries([bbFront, bbBackFace], false);
  bbFront.dispose();
  bbBackFace.dispose();

  // Overhead Highway Sign Gantry (spans wide trunk/motorway avenues!)
  const gLeft = new THREE.CylinderGeometry(0.2, 0.24, 7.6, 6);
  gLeft.translate(-6.8, 3.8, 0);
  const gRight = new THREE.CylinderGeometry(0.2, 0.24, 7.6, 6);
  gRight.translate(6.8, 3.8, 0);
  const gBeam = new THREE.BoxGeometry(14.0, 0.45, 0.45);
  gBeam.translate(0, 7.4, 0);
  sharedGantryFrameGeo = mergeGeometries([gLeft, gRight, gBeam], false);
  gLeft.dispose();
  gRight.dispose();
  gBeam.dispose();

  const gSignF = new THREE.PlaneGeometry(8.8, 2.1);
  gSignF.translate(0, 7.4, 0.28);
  const gSignB = new THREE.PlaneGeometry(8.8, 2.1);
  gSignB.rotateY(Math.PI);
  gSignB.translate(0, 7.4, -0.28);
  sharedGantrySignGeo = mergeGeometries([gSignF, gSignB], false);
  gSignF.dispose();
  gSignB.dispose();

  // Trimmed Tropical Sidewalk Planter Bush
  const b1 = new THREE.IcosahedronGeometry(0.75, 1);
  b1.scale(1.3, 0.85, 1.0);
  b1.translate(0, 0.55, 0);
  const b2 = new THREE.IcosahedronGeometry(0.55, 1);
  b2.translate(0.7, 0.42, 0.12);
  const b3 = new THREE.IcosahedronGeometry(0.55, 1);
  b3.translate(-0.7, 0.42, -0.12);
  sharedBushGeo = mergeGeometries([b1, b2, b3], false);
  b1.dispose();
  b2.dispose();
  b3.dispose();

  // Hammerhead Concrete Viaduct Pier (wide T-cap crosshead + sturdy column!)
  const pCol = new THREE.CylinderGeometry(1.1, 1.3, 1.0, 10);
  pCol.translate(0, -0.5, 0);
  const pCap = new THREE.BoxGeometry(7.2, 0.14, 1.9);
  pCap.translate(0, -0.07, 0);
  sharedPillarGeo = mergeGeometries([pCol, pCap], false);
  pCol.dispose();
  pCap.dispose();

  // Street-View Pedestrian Safety Bollard (dark steel post + reflective yellow collar!)
  const bolCyl = new THREE.CylinderGeometry(0.085, 0.095, 0.92, 8);
  bolCyl.translate(0, 0.46, 0);
  const bolCap = new THREE.SphereGeometry(0.085, 8, 6);
  bolCap.translate(0, 0.92, 0);
  sharedBollardBodyGeo = mergeGeometries([bolCyl, bolCap], false);
  bolCyl.dispose();
  bolCap.dispose();

  sharedBollardBandGeo = new THREE.CylinderGeometry(0.092, 0.092, 0.14, 8);
  sharedBollardBandGeo.translate(0, 0.72, 0);

  // Retroreflective Road Stud ("Cat's Eye") for highways, Skyways & curves
  sharedCatEyeGeo = new THREE.BoxGeometry(0.16, 0.045, 0.16);
  sharedCatEyeGeo.translate(0, 0.02, 0);

  // DPWH Roadside Traffic Signs (Galvanized post + Yellow Diamond Warning / Red-Ring Regulatory!)
  sharedSignPostGeo = new THREE.CylinderGeometry(0.045, 0.055, 2.75, 6);
  sharedSignPostGeo.translate(0, 1.375, 0);

  const wDiamond = new THREE.BoxGeometry(0.68, 0.68, 0.05);
  wDiamond.rotateZ(Math.PI / 4);
  wDiamond.translate(0, 2.55, 0.04);
  sharedWarningSignGeo = wDiamond;

  const rOuter = new THREE.CylinderGeometry(0.36, 0.36, 0.05, 16);
  rOuter.rotateX(Math.PI / 2);
  rOuter.translate(0, 2.55, 0.03);
  sharedRegSignRingGeo = rOuter;

  const rInner = new THREE.CylinderGeometry(0.26, 0.26, 0.06, 16);
  rInner.rotateX(Math.PI / 2);
  rInner.translate(0, 2.55, 0.035);
  sharedRegSignInnerGeo = rInner;
}

interface WallBucket {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
}

function createWallBucket(): WallBucket {
  return { positions: [], normals: [], uvs: [], colors: [] };
}

function finalizeWallBucket(bucket: WallBucket): THREE.BufferGeometry | null {
  if (bucket.positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(bucket.colors, 3));
  return geo;
}

/** Determine real-world vertical level (ground road, river bridge, or elevated Skyway/flyover!) */
export function classifyRoadLevel(
  cls: string,
  props: Record<string, unknown>
): { deckLift: number; isSkyway: boolean; isBridge: boolean } {
  const layer = Number(props['layer'] ?? 0);
  const isBridge = props['brunnel'] === 'bridge';

  if (layer >= 2) {
    return { deckLift: 14.5, isSkyway: true, isBridge: true };
  }
  if (layer >= 1 || (cls === 'motorway' && isBridge)) {
    return { deckLift: 8.5, isSkyway: true, isBridge: true };
  }
  if (isBridge) {
    return { deckLift: 1.45, isSkyway: false, isBridge: true };
  }
  return { deckLift: 0, isSkyway: false, isBridge: false };
}

interface PreparedMainRoad {
  roadId: number;
  cls: string;
  surface: RoadSurface;
  style: RoadStyle;
  isOneWay: boolean;
  isRamp: boolean;
  isSkyway: boolean;
  isBridge: boolean;
  isTunnel: boolean;
  /** Bridge type already decided by the city pipeline from the whole road network */
  bakedBridge?: 'low' | 'flyover';
  baseLift: number;
  width: number;
  halfW: number;
  sidewalkW: number;
  pts: Array<{ x: number; z: number }>;
  lifts: Float64Array;
  ptY: Float64Array;
  cumDist: Float64Array;
  totalLen: number;
  /** Elevated roads only: deck drawn between these distances; the rest is covered by the ground junction */
  deckStart: number;
  deckEnd: number;
}

function isElevatedRoad(road: PreparedMainRoad): boolean {
  return road.isSkyway || road.isBridge || road.baseLift >= 0.5;
}

function toGraphRoad(road: PreparedMainRoad): RawGraphRoad {
  return {
    roadId: road.roadId,
    cls: road.cls,
    surface: road.surface,
    isOneWay: road.isOneWay,
    isRamp: road.isRamp,
    width: road.width,
    halfW: road.halfW,
    sidewalkW: road.sidewalkW,
    pts: road.pts,
    tint: road.style.tint,
    hasSidewalk: road.sidewalkW > 0,
    hasLamps: road.style.hasLamps,
    hasCrosswalk: road.style.hasCrosswalk,
    hasTrafficLight: road.style.hasTrafficLight,
    centerStyle: road.style.centerStyle,
    multiLane: road.style.multiLane,
  };
}

/** Deck height of a plain river/creek bridge, and of a flyover that lands within the same tile */
const LOW_BRIDGE_LIFT_M = 1.45;
const FLYOVER_LIFT_M = 6.3;
/** Longest approach ramp, about 9% average grade up to Skyway height */
const MAX_RAMP_M = 95;
const JOIN_M = 1.6;

/** Where an elevated road's end (0 = first point, 1 = last point) comes down onto the ground network */
interface Landing {
  road: PreparedMainRoad;
  end: 0 | 1;
  /** Length of ground junction to clear before the deck starts to climb */
  trim: number;
}

const endPoint = (road: PreparedMainRoad, end: number) => road.pts[end === 0 ? 0 : road.pts.length - 1];

function distToPolyline(p: { x: number; z: number }, pts: Array<{ x: number; z: number }>): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    best = Math.min(best, closestPointOnSegment(p.x, p.z, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z).distSq);
  }
  return Math.sqrt(best);
}

function findLandings(prepared: PreparedMainRoad[]): Landing[] {
  const ground = prepared.filter((r) => !isElevatedRoad(r));
  const elevated = prepared.filter(isElevatedRoad);
  const landings: Landing[] = [];
  const near = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z) < JOIN_M;
  for (const road of elevated) {
    for (const end of [0, 1] as const) {
      const p = endPoint(road, end);
      const meetsGroundEnd = ground.some((g) => near(p, endPoint(g, 0)) || near(p, endPoint(g, 1)));
      const deckContinues = elevated.some((e) => e !== road && (near(p, endPoint(e, 0)) || near(p, endPoint(e, 1))));
      if (meetsGroundEnd || (!deckContinues && ground.some((g) => distToPolyline(p, g.pts) < JOIN_M))) {
        landings.push({ road, end, trim: 0 });
      }
    }
  }
  return landings;
}

/** Distances along `road` where its centerline passes over or under any road in `others` */
function crossingDistances(road: PreparedMainRoad, others: PreparedMainRoad[]): number[] {
  const out: number[] = [];
  for (const other of others) {
    for (let i = 0; i < road.pts.length - 1; i++) {
      const a = road.pts[i], b = road.pts[i + 1];
      for (let k = 0; k < other.pts.length - 1; k++) {
        const q = other.pts[k], r = other.pts[k + 1];
        const d1x = b.x - a.x, d1z = b.z - a.z, d2x = r.x - q.x, d2z = r.z - q.z;
        const denom = d1x * d2z - d1z * d2x;
        if (Math.abs(denom) < 1e-6) continue;
        const t = ((q.x - a.x) * d2z - (q.z - a.z) * d2x) / denom;
        const u = ((q.x - a.x) * d1z - (q.z - a.z) * d1x) / denom;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push(road.cumDist[i] + (road.cumDist[i + 1] - road.cumDist[i]) * t);
      }
    }
    // A viaduct running lengthwise above a ground road never crosses its centerline
    for (let i = 0; i < road.pts.length; i++) {
      if (distToPolyline(road.pts[i], other.pts) < other.halfW * 0.6) out.push(road.cumDist[i]);
    }
  }
  return out;
}

/**
 * Set deck heights for elevated through roads (ramps are handled separately).
 * OSM tags nearly every bridge `layer=1`, so the tag alone cannot tell a creek bridge from a Skyway:
 * a connected deck that lands on ground roads and has no road beneath it is a plain low bridge.
 * Decks climb smoothly away from each landing, and heights stay continuous across joined deck pieces.
 */
function computeDeckLifts(prepared: PreparedMainRoad[], landings: Landing[], tileFrac: TileFrac): void {
  const decks = prepared.filter((r) => isElevatedRoad(r) && !r.isRamp);
  const deckLandings = landings.filter((l) => !l.road.isRamp);
  const seen = new Set<PreparedMainRoad>();
  const joined = (road: PreparedMainRoad, end: number) => {
    const p = endPoint(road, end);
    const out: Array<{ road: PreparedMainRoad; end: 0 | 1 }> = [];
    for (const other of decks) {
      if (other === road) continue;
      for (const oe of [0, 1] as const) {
        const q = endPoint(other, oe);
        if (Math.hypot(p.x - q.x, p.z - q.z) < JOIN_M) out.push({ road: other, end: oe });
      }
    }
    return out;
  };

  for (const seed of decks) {
    if (seen.has(seed)) continue;
    const group: PreparedMainRoad[] = [seed];
    seen.add(seed);
    for (let i = 0; i < group.length; i++) {
      for (const end of [0, 1]) {
        for (const j of joined(group[i], end)) {
          if (!seen.has(j.road)) {
            seen.add(j.road);
            group.push(j.road);
          }
        }
      }
    }

    for (const road of group) road.lifts.fill(road.baseLift);
    const groupLandings = deckLandings.filter((l) => group.includes(l.road));
    if (groupLandings.length === 0) continue;

    const others = prepared.filter((r) => !group.includes(r));
    const landingEnds = new Map<PreparedMainRoad, number[]>();
    for (const l of groupLandings) {
      landingEnds.set(l.road, [...(landingEnds.get(l.road) ?? []), l.end === 0 ? 0 : l.road.totalLen]);
    }
    const crossings = new Map<PreparedMainRoad, number[]>();
    let hasCrossing = false;
    let groupLen = 0;
    let isClipped = false;
    for (const road of group) {
      groupLen += road.totalLen;
      // Baked tiles always carry the whole bridge, so both sides of a tile border agree on its height
      isClipped ||= !road.bakedBridge && [0, 1].some((e) => !tileOwnsPoint(endPoint(road, e).x, endPoint(road, e).z, tileFrac));
      // Roads met right at a landing share that junction; they do not pass underneath
      const ds = road.bakedBridge === 'low' ? [] : crossingDistances(road, others).filter((d) =>
        (landingEnds.get(road) ?? []).every((e) => Math.abs(d - e) > Math.min(12, road.totalLen * 0.3))
      );
      crossings.set(road, ds);
      hasCrossing ||= ds.length > 0;
    }

    for (const road of group) {
      if (!hasCrossing) {
        road.isSkyway = false;
        road.isBridge = true;
        road.baseLift = Math.min(LOW_BRIDGE_LIFT_M, groupLen * 0.035);
      } else if (!isClipped) {
        road.baseLift = Math.min(road.baseLift, FLYOVER_LIFT_M);
      }
      road.lifts.fill(road.baseLift);
    }

    for (const landing of groupLandings) {
      // Shortest distance along the deck from this landing to both ends of every road in the group
      const dist = new Map(group.map((r) => [r, [Infinity, Infinity]] as [PreparedMainRoad, number[]]));
      const queue: Array<{ road: PreparedMainRoad; end: number; d: number }> = [{ road: landing.road, end: landing.end, d: 0 }];
      while (queue.length > 0) {
        const { road, end, d } = queue.shift()!;
        const ds = dist.get(road)!;
        if (d >= ds[end] - 1e-6) continue;
        ds[end] = d;
        queue.push({ road, end: 1 - end, d: d + road.totalLen });
        for (const j of joined(road, end)) queue.push({ road: j.road, end: j.end, d });
      }
      const along = (road: PreparedMainRoad, s: number) => {
        const ds = dist.get(road)!;
        return Math.min(ds[0] + s, ds[1] + road.totalLen - s) - landing.trim;
      };

      let rampLen = hasCrossing ? MAX_RAMP_M : Math.min(18, groupLen * 0.45);
      for (const [road, ds] of crossings) {
        for (const s of ds) rampLen = Math.min(rampLen, Math.max(8, along(road, s) - 4));
      }
      for (const road of group) {
        for (let i = 0; i < road.pts.length; i++) {
          const t = Math.max(0, Math.min(1, along(road, road.cumDist[i]) / rampLen));
          road.lifts[i] = Math.min(road.lifts[i], road.baseLift * t * t * (3 - 2 * t));
        }
      }
    }
  }
}

/** Solve the ground junction graph, with every bridge landing taking part as an arm of its junction */
function solveGroundGraph(prepared: PreparedMainRoad[], landings: Landing[]): SolvedRoadGraph {
  const raw = prepared.filter((r) => !isElevatedRoad(r)).map(toGraphRoad);
  const stubs = landings.map((landing) => {
    const { road, end } = landing;
    const pts = end === 0 ? [...road.pts] : [...road.pts].reverse();
    const stubLen = Math.min(60, road.totalLen * 0.9);
    const out = [pts[0]];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      if (acc + l >= stubLen) {
        const t = (stubLen - acc) / l;
        out.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t });
        break;
      }
      acc += l;
      out.push(pts[i]);
    }
    const stub: RawGraphRoad = { ...toGraphRoad(road), pts: out, sidewalkW: 0, hasSidewalk: false, isBridgeStub: true };
    raw.push(stub);
    return { landing, stub };
  });
  const graph = buildSolvedRoadGraph(raw);
  for (const { landing, stub } of stubs) {
    const edge = graph.edges.find((e) => e.source === stub);
    landing.trim = edge?.trimStart ?? 0;
    const { road, end, trim } = landing;
    if (end === 0) road.deckStart = trim;
    else road.deckEnd = road.totalLen - trim;
  }
  return graph;
}

/** Add a vertex at distance `d` along the road so the deck can start exactly at the junction edge */
function insertVertexAt(road: PreparedMainRoad, d: number): void {
  if (d <= 0.01 || d >= road.totalLen - 0.01) return;
  let i = 0;
  while (road.cumDist[i + 1] < d) i++;
  if (d - road.cumDist[i] < 0.01 || road.cumDist[i + 1] - d < 0.01) return;
  const t = (d - road.cumDist[i]) / (road.cumDist[i + 1] - road.cumDist[i]);
  const a = road.pts[i], b = road.pts[i + 1];
  road.pts.splice(i + 1, 0, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  const cum = Array.from(road.cumDist);
  cum.splice(i + 1, 0, d);
  road.cumDist = Float64Array.from(cum);
  road.lifts = new Float64Array(road.pts.length);
  road.ptY = new Float64Array(road.pts.length);
}

/** Position of a local point inside the current tile: u and v are both in [0, 1) when the tile owns it */
type TileFrac = (x: number, z: number) => { u: number; v: number };

/**
 * MVT tiles carry ~37 m of buffered road past each border. The buffer is needed to solve junctions near a
 * border identically in both tiles, but each stretch of road must be DRAWN by exactly one tile.
 */
function tileOwnsPoint(x: number, z: number, tileFrac: TileFrac): boolean {
  const { u, v } = tileFrac(x, z);
  return u >= 0 && u < 1 && v >= 0 && v < 1;
}

/** Insert a vertex wherever a polyline crosses the tile border, so every segment has exactly one owner */
function splitAtTileBorder(
  pts: Array<{ x: number; z: number }>,
  tileFrac: TileFrac
): Array<{ x: number; z: number }> {
  if (pts.length < 2) return pts;
  const out = [pts[0]];
  let fa = tileFrac(pts[0].x, pts[0].z);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const fb = tileFrac(b.x, b.z);
    const cuts: number[] = [];
    for (const [p, q] of [[fa.u, fb.u], [fa.v, fb.v]]) {
      for (const border of [0, 1]) {
        if ((p < border) !== (q < border)) cuts.push((border - p) / (q - p));
      }
    }
    cuts.sort((m, n) => m - n);
    for (const t of cuts) {
      if (t > 1e-6 && t < 1 - 1e-6) out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
    out.push(b);
    fa = fb;
  }
  return out;
}

/**
 * Compute 1:1 real-world road geometry, auto-connected Skyway/bridge ramp elevation profiles,
 * smooth Chaikin curve arcs, and intersection-safe micro-layering ONCE — shared identically
 * between physics/collision and 3D rendering so visuals and drivable decks match to the centimeter!
 */
function prepareMainRoads(
  roads: ParsedLine[],
  getY: (x: number, z: number) => number,
  overpass: ProjectedOverpassData | null,
  tileFrac: TileFrac
): { roads: PreparedMainRoad[]; graph: SolvedRoadGraph } {
  const prepared: PreparedMainRoad[] = [];

  // Vertices shared by 2+ main roads are real junctions: corner smoothing must never cut them away
  const vertexKey = (p: { x: number; z: number }) => `${Math.round(p.x * 10)},${Math.round(p.z * 10)}`;
  const vertexUse = new Map<string, number>();
  for (const road of roads) {
    if (!MAIN_ROAD_CLASSES.has(String(road.props['class'] ?? ''))) continue;
    for (const key of new Set(road.points.map(vertexKey))) {
      vertexUse.set(key, (vertexUse.get(key) ?? 0) + 1);
    }
  }
  const isSharedVertex = (p: { x: number; z: number }) => (vertexUse.get(vertexKey(p)) ?? 0) > 1;

  for (let roadId = 0; roadId < roads.length; roadId++) {
    const road = roads[roadId];
    const cls = String(road.props['class'] ?? '');
    if (!MAIN_ROAD_CLASSES.has(cls)) continue;
    const style = ROAD_STYLES[cls];
    if (!style) continue;

    // Look up matching live Overpass OSM width / lanes / bridge / layer tag near road midpoint
    let matchedRoadTag = undefined;
    const isBaked = road.props['baked'] === true;
    if (!isBaked && overpass && overpass.roads.length > 0 && road.points.length > 0) {
      const midPt = road.points[Math.floor(road.points.length * 0.5)];
      let bestD2 = 18 * 18;
      for (let oi = 0; oi < overpass.roads.length; oi++) {
        const o = overpass.roads[oi];
        const dx = o.x - midPt.x;
        const dz = o.z - midPt.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          matchedRoadTag = o;
        }
      }
    }

    const isTunnel = road.props['brunnel'] === 'tunnel' || matchedRoadTag?.tunnel === true;
    const isOneWay =
      road.props['oneway'] === 1 ||
      road.props['oneway'] === '1' ||
      road.props['oneway'] === 'yes' ||
      road.props['oneway'] === true;
    const isRamp = Boolean(road.props['ramp']) || Number(road.props['ramp'] ?? 0) === 1;

    const mergedProps = matchedRoadTag
      ? {
          ...road.props,
          layer: matchedRoadTag.layer ?? road.props['layer'],
          brunnel: matchedRoadTag.bridge ? 'bridge' : road.props['brunnel'],
        }
      : road.props;
    const { deckLift: rawLift, isSkyway: rawSkyway, isBridge: rawBridge } = classifyRoadLevel(cls, mergedProps);
    const baseLift = isTunnel ? 0 : rawLift;
    const isSkyway = isTunnel ? false : rawSkyway;
    const isBridge = isTunnel ? false : rawBridge;

    // 1:1 Real-world carriageway width:
    //   (1) Exact OSM `width` tag -> (2) `lanes * 3.5m` -> (3) Realistic class/one-way default
    let width: number;
    if (isBaked) {
      width = Number(road.props['width']);
    } else if (matchedRoadTag?.width && matchedRoadTag.width >= 3.0 && matchedRoadTag.width <= 32) {
      width = matchedRoadTag.width;
    } else if (matchedRoadTag?.lanes && matchedRoadTag.lanes >= 1) {
      width = Math.max(4.2, Math.min(28, matchedRoadTag.lanes * EXPLORER_CONFIG.scale.laneWidthM));
    } else {
      width = isRamp
        ? 6.2
        : isOneWay
          ? Math.max(5.6, Math.round(style.width * 0.72 * 10) / 10)
          : style.width;
    }
    const halfW = width * 0.5;
    const sidewalkW = isSkyway || isBridge || isRamp ? 0 : style.sidewalkWidth;

    const pts = splitAtTileBorder(prepareRoadPolyline(road.points, rawLift > 0 ? 4 : 10, isSharedVertex), tileFrac);
    if (pts.length < 2) continue;

    const cumDist = new Float64Array(pts.length);
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      cumDist[i] = totalLen;
    }

    prepared.push({
      roadId,
      cls,
      surface: roadSurface(cls, road.props['surface']),
      style,
      isOneWay,
      isRamp,
      isSkyway,
      isBridge,
      isTunnel,
      bakedBridge: road.props['bridge'] as PreparedMainRoad['bakedBridge'],
      baseLift,
      width,
      halfW,
      sidewalkW,
      pts,
      lifts: new Float64Array(pts.length),
      ptY: new Float64Array(pts.length),
      cumDist,
      totalLen,
      deckStart: 0,
      deckEnd: totalLen,
    });
  }

  const landings = findLandings(prepared);
  const graph = solveGroundGraph(prepared, landings);
  for (const { road } of landings) {
    insertVertexAt(road, road.deckStart);
    insertVertexAt(road, road.deckEnd);
  }
  computeDeckLifts(prepared, landings, tileFrac);

  // Helper: find vertical lift of any non-ramp main road connecting near (x, z)
  const findConnectedLift = (
    x: number,
    z: number,
    excludeRoadId: number,
    fallback: number
  ): { lift: number; found: boolean } => {
    let bestDistSq = 18 * 18;
    let bestLift = fallback;
    let found = false;
    for (let r = 0; r < prepared.length; r++) {
      const other = prepared[r];
      if (other.roadId === excludeRoadId || other.isRamp) continue;
      const oPts = other.pts;
      for (let i = 0; i < oPts.length; i++) {
        const dx = oPts[i].x - x;
        const dz = oPts[i].z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestLift = other.baseLift;
          found = true;
        }
      }
    }
    return { lift: bestLift, found };
  };

  // Pass 2: compute exact elevation profiles (ground roads match shared DEM heightfield 1:1 -> ZERO intersection steps!)
  for (let r = 0; r < prepared.length; r++) {
    const road = prepared[r];
    const pts = road.pts;
    const n = pts.length;
    const microOffset = (road.roadId % 7) * 0.0012; // < 8mm micro-layer eliminates coplanar intersection Z-fighting

    if (road.isRamp && (road.isSkyway || road.baseLift > 0.5)) {
      const startConn = findConnectedLift(pts[0].x, pts[0].z, road.roadId, 0);
      const endConn = findConnectedLift(pts[n - 1].x, pts[n - 1].z, road.roadId, road.baseLift);
      let startLift = startConn.found ? startConn.lift : 0;
      let endLift = endConn.found ? endConn.lift : road.baseLift;
      if (!startConn.found && !endConn.found) {
        startLift = 0;
        endLift = road.baseLift;
      }
      for (const l of landings) {
        if (l.road !== road) continue;
        if (l.end === 0) startLift = 0;
        else endLift = 0;
      }
      for (let i = 0; i < n; i++) {
        const span = Math.max(0.1, road.deckEnd - road.deckStart);
        const t = Math.max(0, Math.min(1, (road.cumDist[i] - road.deckStart) / span));
        const s = t * t * (3 - 2 * t);
        road.lifts[i] = startLift + (endLift - startLift) * s;
      }
    }
    // Every other elevated road got its lifts from computeDeckLifts(); ground roads stay at zero

    // Ground roads sample exact continuous DEM height so EVERY crossing road meets flush with zero steps!
    // Only elevated Skyways/bridges smooth their longitudinal deck grade.
    const rawY = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      rawY[i] = getY(pts[i].x, pts[i].z) + road.style.y + microOffset + road.lifts[i];
    }
    if (road.isSkyway || road.isBridge) {
      const smoothY = new Float64Array(rawY);
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 1; i < n - 1; i++) {
          if (road.lifts[i] > 0.2) {
            smoothY[i] = rawY[i - 1] * 0.22 + rawY[i] * 0.56 + rawY[i + 1] * 0.22;
          }
        }
        rawY.set(smoothY);
      }
      road.ptY.set(smoothY);
    } else {
      road.ptY.set(rawY);
    }
  }

  return { roads: prepared, graph };
}

/** Build spatial list of MAIN road segments directly from PreparedMainRoad[] (1:1 parity with visual meshes!) */
function collectDrivableRoadSegments(preparedRoads: PreparedMainRoad[]): MainRoadSegment[] {
  const segs: MainRoadSegment[] = [];

  for (let r = 0; r < preparedRoads.length; r++) {
    const road = preparedRoads[r];
    const pts = road.pts;
    const n = pts.length;
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (Math.hypot(b.x - a.x, b.z - a.z) < 0.25) continue;
      const segLift = (road.lifts[i] + road.lifts[i + 1]) * 0.5;

      segs.push({
        roadId: road.roadId,
        ax: a.x,
        az: a.z,
        bx: b.x,
        bz: b.z,
        deckYa: road.ptY[i],
        deckYb: road.ptY[i + 1],
        deckLift: segLift,
        isSkyway: road.isSkyway || segLift >= 3.2,
        halfW: road.halfW,
        sidewalkW: road.sidewalkW,
        minX: Math.min(a.x, b.x) - road.halfW - 3.5,
        maxX: Math.max(a.x, b.x) + road.halfW + 3.5,
        minZ: Math.min(a.z, b.z) - road.halfW - 3.5,
        maxZ: Math.max(a.z, b.z) + road.halfW + 3.5,
      });
    }
  }
  return segs;
}

const SEG_CELL_M = 32;
/** Largest distance beyond a segment's own bounds that any lookup below may search */
const SEG_PAD_M = 28;
type Bounded = Pick<RoadClearanceSeg, 'minX' | 'maxX' | 'minZ' | 'maxZ'>;
const boundsGrids = new WeakMap<readonly Bounded[], Map<string, Bounded[]>>();

/**
 * Road segments or footprints whose bounds, padded by SEG_PAD_M, may contain (x, z), in their original order.
 * The list is indexed on first use, so it must be complete by then.
 */
function segsNear<T extends Bounded>(segs: readonly T[], x: number, z: number): readonly T[] {
  let grid = boundsGrids.get(segs);
  if (!grid) {
    grid = new Map();
    for (const s of segs) {
      const x1 = Math.floor((s.maxX + SEG_PAD_M) / SEG_CELL_M);
      const z1 = Math.floor((s.maxZ + SEG_PAD_M) / SEG_CELL_M);
      for (let cx = Math.floor((s.minX - SEG_PAD_M) / SEG_CELL_M); cx <= x1; cx++) {
        for (let cz = Math.floor((s.minZ - SEG_PAD_M) / SEG_CELL_M); cz <= z1; cz++) {
          const key = `${cx},${cz}`;
          const cell = grid.get(key);
          if (cell) cell.push(s);
          else grid.set(key, [s]);
        }
      }
    }
    boundsGrids.set(segs, grid);
  }
  return (grid.get(`${Math.floor(x / SEG_CELL_M)},${Math.floor(z / SEG_CELL_M)}`) ?? []) as T[];
}

/** Detect if a real crossing intersection (angle > 26 deg) exists at (x, z) on the same vertical level */
function hasCrossingRoadAt(
  x: number,
  z: number,
  ux: number,
  uz: number,
  excludeRoadId: number,
  myDeckLift: number,
  roadSegs: MainRoadSegment[],
  radius = 12
): boolean {
  const r2 = radius * radius;
  for (const s of segsNear(roadSegs, x, z)) {
    if (s.roadId === excludeRoadId) continue;
    if (Math.abs(s.deckLift - myDeckLift) > 3.2) continue;
    if (x < s.minX - radius || x > s.maxX + radius || z < s.minZ - radius || z > s.maxZ + radius) {
      continue;
    }
    const { distSq } = closestPointOnSegment(x, z, s.ax, s.az, s.bx, s.bz);
    if (distSq <= r2) {
      const sdx = s.bx - s.ax;
      const sdz = s.bz - s.az;
      const sl = Math.hypot(sdx, sdz) || 1;
      const dot = Math.abs((sdx / sl) * ux + (sdz / sl) * uz);
      if (dot < 0.89) {
        return true; // Angle > ~27 degrees: genuine intersection!
      }
    }
  }
  return false;
}

/** Check if (x, z) lands inside ANY lower-level drivable road lane (prevents upper Skyway piers blocking lower Skyways or ground roads!) */
function isPointOnLowerRoad(
  x: number,
  z: number,
  myDeckLift: number,
  roadSegs: MainRoadSegment[],
  extraPad = 1.6
): boolean {
  for (const s of segsNear(roadSegs, x, z)) {
    if (s.deckLift >= myDeckLift - 2.0) continue;
    if (x < s.minX - extraPad || x > s.maxX + extraPad || z < s.minZ - extraPad || z > s.maxZ + extraPad) {
      continue;
    }
    const { distSq } = closestPointOnSegment(x, z, s.ax, s.az, s.bx, s.bz);
    const r = s.halfW + extraPad;
    if (distSq < r * r) return true;
  }
  return false;
}

/** Check if (x, z) falls inside ANY OTHER same-level road's asphalt corridor (elevated Skyways won't erase ground sidewalks!) */
function isPointOnOtherRoad(
  x: number,
  z: number,
  excludeRoadId: number,
  myDeckLift: number,
  roadSegs: MainRoadSegment[],
  extraPad = 0.75
): boolean {
  for (const s of segsNear(roadSegs, x, z)) {
    if (s.roadId === excludeRoadId) continue;
    if (Math.abs(s.deckLift - myDeckLift) > 3.5) continue;
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    const { distSq } = closestPointOnSegment(x, z, s.ax, s.az, s.bx, s.bz);
    const r = s.halfW + extraPad;
    if (distSq < r * r) return true;
  }
  return false;
}

/** Nearest point on segment AB to P, plus squared distance */
function closestPointOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { cx: number; cz: number; distSq: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  let t = 0;
  if (lenSq > 1e-6) {
    t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  }
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return { cx, cz, distSq: dx * dx + dz * dz };
}

/** Check if a point lies inside any building footprint (with optional margin) */
function isInsideAnyBuilding(
  x: number,
  z: number,
  footprints: BuildingFootprint[],
  margin = 0
): boolean {
  for (const f of segsNear(footprints, x, z)) {
    if (
      x + margin < f.minX ||
      x - margin > f.maxX ||
      z + margin < f.minZ ||
      z - margin > f.maxZ
    ) {
      continue;
    }
    if (margin <= 0.05) {
      if (pointInRing(x, z, f.ring)) return true;
    } else {
      if (
        pointInRing(x, z, f.ring) ||
        pointInRing(x + margin, z, f.ring) ||
        pointInRing(x - margin, z, f.ring) ||
        pointInRing(x, z + margin, f.ring) ||
        pointInRing(x, z - margin, f.ring)
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Check if a point lies on any drivable road */
function isPointOnDrivableRoad(
  x: number,
  z: number,
  roadSegs: RoadClearanceSeg[],
  extraPad = 0.2
): boolean {
  for (const s of segsNear(roadSegs, x, z)) {
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    const { distSq } = closestPointOnSegment(x, z, s.ax, s.az, s.bx, s.bz);
    const r = s.halfW + extraPad;
    if (distSq < r * r) return true;
  }
  return false;
}

export function buildTileMesh(
  data: ParsedTileData,
  discoveredIds: Set<string>,
  materials: FacadeMaterialSet,
  terrain: TerrainElevation,
  projection: LocalProjection,
  overpass: ProjectedOverpassData | null = null
): BuiltTile {
  ensurePropGeometries();

  const group = new THREE.Group();
  group.name = `tile-${data.key}`;

  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const materialsToDispose: THREE.Material[] = [];
  const colliders: BuildingCollider[] = [];
  const footprints: BuildingFootprint[] = [];
  const poiMeshes: Array<{ poi: ParsedPOI; mesh: THREE.Mesh; baseY: number }> = [];

  const getY = (x: number, z: number) => terrain.getLocalY(x, z, projection);

  // Prepare 1:1 Main Road polylines, widths, smooth curves & auto-connected ramp/bridge elevation profiles FIRST!
  const tileCount = 1 << data.z;
  const tileFrac: TileFrac = (x, z) => {
    const { lat, lng } = projection.localToLatLng(x, z);
    const mercY = Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI;
    return {
      u: ((lng + 180) / 360) * tileCount - data.x,
      v: ((1 - mercY) / 2) * tileCount - data.y,
    };
  };
  const { roads: preparedRoads, graph: solvedGraph } = prepareMainRoads(data.roads, getY, overpass, tileFrac);
  const roadClearanceSegs = collectDrivableRoadSegments(preparedRoads);
  // Residential widths are mostly estimates, so mapped buildings keep their real position beside those streets
  const residentialIds = new Set(preparedRoads.filter((r) => r.cls === 'residential').map((r) => r.roadId));
  const buildingPushSegs = roadClearanceSegs.filter((s) => !residentialIds.has(s.roadId));

  // Baked city tiles have flat water at a known level; live tiles drape water over the terrain
  const tidalLevel = terrain.baked.tidalLevelAt(data.z, data.x, data.y);
  const levelWater =
    tidalLevel === null
      ? []
      : data.water
          .map((w) => (w.props['class'] === 'ocean' ? { ...w, props: { ...w.props, level: tidalLevel } } : w))
          .filter((w) => Number.isFinite(w.props['level']));
  const drapedWater = levelWater.length > 0 ? data.water.filter((w) => w.props['class'] !== 'ocean' && !Number.isFinite(w.props['level'])) : data.water;
  const banks = findBankEdges(levelWater, tileFrac);
  const toLocalY = (level: number) => level - terrain.originElevation;

  let recolorRoofs: ((pixels: ImageData) => void) | null = null;

  // 1. REAL 1:1 Elevation 3D Terrain Mesh draped with Real Satellite World Imagery + Roadbed Carving!
  const terrainGeo = buildTerrainPatch(
    data.x,
    data.y,
    data.z,
    projection,
    terrain,
    roadClearanceSegs,
    tileFrac
  );
  if (terrainGeo) {
    const tileTerrainMat = addGrain(materials.ground.clone(), { amount: 0.3 });
    tileTerrainMat.vertexColors = true;
    if (levelWater.length > 0 || data.provinceLand) {
      const landMask = buildLandMask(levelWater, banks, tileFrac, data.provinceLand);
      tileTerrainMat.alphaMap = landMask;
      tileTerrainMat.alphaTest = 0.5;
      materialsToDispose.push(landMask as unknown as THREE.Material);
    }
    const tMesh = new THREE.Mesh(terrainGeo, tileTerrainMat);
    tMesh.receiveShadow = true;
    tMesh.frustumCulled = false; // Prevent false frustum culling on tall mountain ridges 
    group.add(tMesh);
    geometriesToDispose.push(terrainGeo);
    materialsToDispose.push(tileTerrainMat);

    let isDisposed = false;
    // Stream real Esri World Imagery aerial photo onto this 3D terrain tile!
    terrain.loadSatelliteTexture(data.z, data.x, data.y, (satTex) => {
      if (isDisposed) return;
      tileTerrainMat.map = satTex;
      tileTerrainMat.vertexColors = false; // Show true real-world satellite colors!
      tileTerrainMat.color.setHex(0xc9ccc6);
      tileTerrainMat.needsUpdate = true;
    }, (pixels) => {
      if (!isDisposed) queueMicrotask(() => recolorRoofs?.(pixels));
    });
    materialsToDispose.push({
      dispose: () => {
        isDisposed = true;
      },
    } as unknown as THREE.Material);
  }

  if (data.provinceLand) {
    const cutGeo = buildCutFace(provinceEdges(data.z, data.x, data.y, projection), getY);
    group.add(new THREE.Mesh(cutGeo, cutFaceMaterial));
    geometriesToDispose.push(cutGeo);
  }

  // 2. Parks (subtle translucent blend so real satellite park paths/lawns shine through!)
  const parkGeos = buildDrapedPolygons(data.parks, 0.04, getY);
  if (parkGeos) {
    const mesh = new THREE.Mesh(parkGeos, parkMaterial);
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(parkGeos);
  }

  // 3. Shimmering Water
  if (levelWater.length > 0) {
    const surfaceGeo = buildWaterSurface(levelWater, toLocalY);
    const surface = new THREE.Mesh(surfaceGeo, materials.water);
    surface.receiveShadow = true;
    const wallGeo = buildBankWalls(banks, getY, toLocalY);
    const walls = new THREE.Mesh(wallGeo, bankMaterial);
    walls.receiveShadow = true;
    group.add(surface, walls);
    geometriesToDispose.push(surfaceGeo, wallGeo);
  }
  const waterGeos = buildDrapedPolygons(drapedWater, 0.08, getY, true);
  if (waterGeos) {
    const mesh = new THREE.Mesh(waterGeos, materials.water);
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(waterGeos);
  }

  const waterwayGeo = buildWaterwayRibbons(data.waterways, getY);
  if (waterwayGeo) {
    const mesh = new THREE.Mesh(waterwayGeo, materials.water);
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(waterwayGeo);
  }

  // 4. Build Realistic Type-Aware 3D Buildings FIRST (nudged clear of roads & collecting footprints!)
  const {
    wallGeosByKind,
    brickGeo,
    flatRoofGeo,
    pitchedRoofGeo,
    roofPatches,
    beacons,
    waterTanks,
    signs,
    detailed,
  } = buildRealisticBuildings(
    data.buildings,
    data.pois,
    data.landuseZones,
    roadClearanceSegs,
    buildingPushSegs,
    colliders,
    footprints,
    getY,
    overpass
  );

  const details = new BuildingDetails(detailed);
  group.add(details.root);

  recolorRoofs = (pixels) => colorRoofsFromPhoto(roofPatches, flatRoofGeo, pitchedRoofGeo, pixels, tileFrac);

  for (const kind of ALL_BUILDING_KINDS) {
    const geo = wallGeosByKind[kind];
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, materials.byKind[kind]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(geo);
  }

  if (brickGeo) {
    const mesh = new THREE.Mesh(brickGeo, materials.brick);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(brickGeo);
  }

  if (flatRoofGeo) {
    const mesh = new THREE.Mesh(flatRoofGeo, materials.flatRoof);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(flatRoofGeo);
  }

  if (pitchedRoofGeo) {
    const mesh = new THREE.Mesh(pitchedRoofGeo, materials.pitchedRoof);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(pitchedRoofGeo);
  }

  const signMesh = buildSignMesh(signs);
  if (signMesh) {
    group.add(signMesh);
    geometriesToDispose.push(signMesh.geometry);
    materialsToDispose.push(signMesh.material as THREE.Material);
  }

  if (data.poles?.length || data.poleWires?.length) {
    const { objects, wireGeometries } = buildStreetPoles(data.poles ?? [], data.poleWires ?? [], getY);
    group.add(...objects);
    geometriesToDispose.push(...wireGeometries);
  }

  // 5. Build Aligned Mitered Main Roads, Elevated Skyways (with Viaduct Underdecks & Piers), & Street Props
  const {
    roadGeos,
    shoulderGeo,
    wearGeo,
    sidewalkGeo,
    curbGeo,
    viaductGeo,
    dashGeo,
    lamps,
    trafficLights,
    boulevardPalms,
    waitingSheds,
    billboards,
    gantries,
    bushes,
    skywayPillars,
    bollards,
    catEyes,
    roadSigns,
  } = keepClearOfPoles(
    buildAlignedRoads(preparedRoads, solvedGraph, footprints, roadClearanceSegs, getY, tileFrac),
    data.poles ?? [],
    data.poleWires ?? []
  );

  const flatLayers: Array<[THREE.BufferGeometry | null, THREE.Material]> = [
    ...ROAD_SURFACES.map((s): [THREE.BufferGeometry | null, THREE.Material] => [roadGeos[s], materials.road.surface[s]]),
    [dashGeo, materials.road.paint],
    [shoulderGeo, materials.road.shoulder],
    [wearGeo, materials.road.wear],
  ];
  for (const [geo, material] of flatLayers) {
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(geo);
  }
  if (sidewalkGeo) {
    const mesh = new THREE.Mesh(sidewalkGeo, materials.sidewalk);
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(sidewalkGeo);
  }
  if (curbGeo) {
    const mesh = new THREE.Mesh(curbGeo, materials.curb);
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(curbGeo);
  }
  if (viaductGeo) {
    const mesh = new THREE.Mesh(viaductGeo, concreteViaductMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    geometriesToDispose.push(viaductGeo);
  }

  const dummy = new THREE.Object3D();

  // Elevated Skyway Concrete Support Pillars (dropping from viaduct underdeck into the ground!)
  if (skywayPillars.length > 0 && sharedPillarGeo) {
    const pMesh = new THREE.InstancedMesh(sharedPillarGeo, concreteViaductMat, skywayPillars.length);
    pMesh.castShadow = true;
    pMesh.receiveShadow = true;
    for (let i = 0; i < skywayPillars.length; i++) {
      const p = skywayPillars[i];
      dummy.position.set(p.x, p.topY, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.set(1, p.height, 1);
      dummy.updateMatrix();
      pMesh.setMatrixAt(i, dummy.matrix);
    }
    pMesh.instanceMatrix.needsUpdate = true;
    group.add(pMesh);
  }

  // Stainless-Steel Rooftop Water Tanks
  if (waterTanks.length > 0 && sharedWaterTankGeo) {
    const wtMesh = new THREE.InstancedMesh(sharedWaterTankGeo, waterTankMat, waterTanks.length);
    wtMesh.castShadow = true;
    for (let i = 0; i < waterTanks.length; i++) {
      dummy.position.set(waterTanks[i].x, waterTanks[i].y, waterTanks[i].z);
      dummy.rotation.set(0, i * 1.1, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      wtMesh.setMatrixAt(i, dummy.matrix);
    }
    wtMesh.instanceMatrix.needsUpdate = true;
    group.add(wtMesh);
  }

  // Tall Skyscraper Red Aviation Warning Beacons
  if (beacons.length > 0 && sharedBeaconGeo) {
    const bMesh = new THREE.InstancedMesh(sharedBeaconGeo, materials.beaconMat, beacons.length);
    for (let i = 0; i < beacons.length; i++) {
      dummy.position.set(beacons[i].x, beacons[i].y, beacons[i].z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bMesh.setMatrixAt(i, dummy.matrix);
    }
    bMesh.instanceMatrix.needsUpdate = true;
    group.add(bMesh);
  }

  // 6. Instanced 3D Streetlights + Additive Night Road Glow Pools
  if (lamps.length > 0 && sharedLampPoleGeo && sharedLampBulbGeo && sharedLampGlowGeo) {
    const poles = new THREE.InstancedMesh(sharedLampPoleGeo, lampPoleMaterial, lamps.length);
    const bulbs = new THREE.InstancedMesh(sharedLampBulbGeo, lampBulbMaterial, lamps.length);
    const glows = new THREE.InstancedMesh(sharedLampGlowGeo, materials.lampGlow, lamps.length);
    for (let i = 0; i < lamps.length; i++) {
      const l = lamps[i];
      dummy.position.set(l.x, l.y, l.z);
      dummy.rotation.set(0, l.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      bulbs.setMatrixAt(i, dummy.matrix);
      glows.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    group.add(poles, bulbs, glows);
  }

  // 7. Instanced 3D Traffic Lights at Major Intersections
  if (trafficLights.length > 0 && sharedTrafficPoleGeo && sharedTrafficLensGeo) {
    const tlPoles = new THREE.InstancedMesh(
      sharedTrafficPoleGeo,
      lampPoleMaterial,
      trafficLights.length
    );
    const greenCount = Math.ceil(trafficLights.length / 2);
    const redCount = trafficLights.length - greenCount;
    const greenLenses =
      greenCount > 0
        ? new THREE.InstancedMesh(sharedTrafficLensGeo, trafficGreenMat, greenCount)
        : null;
    const redLenses =
      redCount > 0
        ? new THREE.InstancedMesh(sharedTrafficLensGeo, trafficRedMat, redCount)
        : null;

    let gi = 0;
    let ri = 0;
    for (let i = 0; i < trafficLights.length; i++) {
      const tl = trafficLights[i];
      dummy.position.set(tl.x, tl.y, tl.z);
      dummy.rotation.set(0, tl.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tlPoles.setMatrixAt(i, dummy.matrix);
      if (i % 2 === 0 && greenLenses) {
        greenLenses.setMatrixAt(gi++, dummy.matrix);
      } else if (redLenses) {
        redLenses.setMatrixAt(ri++, dummy.matrix);
      }
    }
    tlPoles.instanceMatrix.needsUpdate = true;
    group.add(tlPoles);
    if (greenLenses) {
      greenLenses.instanceMatrix.needsUpdate = true;
      group.add(greenLenses);
    }
    if (redLenses) {
      redLenses.instanceMatrix.needsUpdate = true;
      group.add(redLenses);
    }
  }

  // 7b. Philippine Waiting Sheds (Jeepney Stops)
  if (waitingSheds.length > 0 && sharedShedFrameGeo && sharedShedRoofGeo) {
    const frames = new THREE.InstancedMesh(sharedShedFrameGeo, lampPoleMaterial, waitingSheds.length);
    const roofs = new THREE.InstancedMesh(sharedShedRoofGeo, shedCanopyMat, waitingSheds.length);
    roofs.castShadow = true;
    for (let i = 0; i < waitingSheds.length; i++) {
      const s = waitingSheds[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      frames.setMatrixAt(i, dummy.matrix);
      roofs.setMatrixAt(i, dummy.matrix);
    }
    frames.instanceMatrix.needsUpdate = true;
    roofs.instanceMatrix.needsUpdate = true;
    group.add(frames, roofs);
  }

  // 7b2. Sidewalk Safety Bollards (pedestrian protection)
  if (bollards.length > 0 && sharedBollardBodyGeo && sharedBollardBandGeo) {
    const bBodies = new THREE.InstancedMesh(sharedBollardBodyGeo, bollardBodyMat, bollards.length);
    const bBands = new THREE.InstancedMesh(sharedBollardBandGeo, bollardBandMat, bollards.length);
    for (let i = 0; i < bollards.length; i++) {
      dummy.position.set(bollards[i].x, bollards[i].y, bollards[i].z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bBodies.setMatrixAt(i, dummy.matrix);
      bBands.setMatrixAt(i, dummy.matrix);
    }
    bBodies.instanceMatrix.needsUpdate = true;
    bBands.instanceMatrix.needsUpdate = true;
    group.add(bBodies, bBands);
  }

  // 7b3. Retroreflective Cat's-Eye Road Studs along Skyways, highways & curves
  if (catEyes.length > 0 && sharedCatEyeGeo) {
    const cMesh = new THREE.InstancedMesh(sharedCatEyeGeo, catEyeAmberMat, catEyes.length);
    for (let i = 0; i < catEyes.length; i++) {
      dummy.position.set(catEyes[i].x, catEyes[i].y, catEyes[i].z);
      dummy.rotation.set(0, catEyes[i].rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cMesh.setMatrixAt(i, dummy.matrix);
    }
    cMesh.instanceMatrix.needsUpdate = true;
    group.add(cMesh);
  }

  // 7b4. DPWH Roadside Warning & Regulatory Traffic Signs
  if (
    roadSigns.length > 0 &&
    sharedSignPostGeo &&
    sharedWarningSignGeo &&
    sharedRegSignRingGeo &&
    sharedRegSignInnerGeo
  ) {
    const posts = new THREE.InstancedMesh(sharedSignPostGeo, lampPoleMaterial, roadSigns.length);
    const warnings = roadSigns.filter((s) => s.kind === 'warning');
    const regs = roadSigns.filter((s) => s.kind === 'regulatory');

    for (let i = 0; i < roadSigns.length; i++) {
      const s = roadSigns[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      posts.setMatrixAt(i, dummy.matrix);
    }
    posts.instanceMatrix.needsUpdate = true;
    group.add(posts);

    if (warnings.length > 0) {
      const wMesh = new THREE.InstancedMesh(sharedWarningSignGeo, dpwhWarningMat, warnings.length);
      for (let i = 0; i < warnings.length; i++) {
        dummy.position.set(warnings[i].x, warnings[i].y, warnings[i].z);
        dummy.rotation.set(0, warnings[i].rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wMesh.setMatrixAt(i, dummy.matrix);
      }
      wMesh.instanceMatrix.needsUpdate = true;
      group.add(wMesh);
    }

    if (regs.length > 0) {
      const rOuter = new THREE.InstancedMesh(sharedRegSignRingGeo, dpwhRegMat, regs.length);
      const rInner = new THREE.InstancedMesh(sharedRegSignInnerGeo, dpwhRegInnerMat, regs.length);
      for (let i = 0; i < regs.length; i++) {
        dummy.position.set(regs[i].x, regs[i].y, regs[i].z);
        dummy.rotation.set(0, regs[i].rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        rOuter.setMatrixAt(i, dummy.matrix);
        rInner.setMatrixAt(i, dummy.matrix);
      }
      rOuter.instanceMatrix.needsUpdate = true;
      rInner.instanceMatrix.needsUpdate = true;
      group.add(rOuter, rInner);
    }
  }

  // 7c. Glowing Roadside Billboards along major avenues
  if (billboards.length > 0 && sharedBillboardPoleGeo && sharedBillboardBoardGeo) {
    const poles = new THREE.InstancedMesh(sharedBillboardPoleGeo, lampPoleMaterial, billboards.length);
    const boards = new THREE.InstancedMesh(sharedBillboardBoardGeo, materials.billboard, billboards.length);
    poles.castShadow = true;
    for (let i = 0; i < billboards.length; i++) {
      const b = billboards[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      boards.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    boards.instanceMatrix.needsUpdate = true;
    group.add(poles, boards);
  }

  // 7d. Overhead Highway Sign Gantries
  if (gantries.length > 0 && sharedGantryFrameGeo && sharedGantrySignGeo) {
    const gFrames = new THREE.InstancedMesh(sharedGantryFrameGeo, lampPoleMaterial, gantries.length);
    const gSigns = new THREE.InstancedMesh(sharedGantrySignGeo, materials.gantrySign, gantries.length);
    for (let i = 0; i < gantries.length; i++) {
      const gn = gantries[i];
      dummy.position.set(gn.x, gn.y, gn.z);
      dummy.rotation.set(0, gn.rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      gFrames.setMatrixAt(i, dummy.matrix);
      gSigns.setMatrixAt(i, dummy.matrix);
    }
    gFrames.instanceMatrix.needsUpdate = true;
    gSigns.instanceMatrix.needsUpdate = true;
    group.add(gFrames, gSigns);
  }

  // 7e. Sidewalk Planter Shrubs & Hedges
  if (bushes.length > 0 && sharedBushGeo) {
    const bMesh = new THREE.InstancedMesh(sharedBushGeo, bushMat, bushes.length);
    bMesh.castShadow = true;
    for (let i = 0; i < bushes.length; i++) {
      const b = bushes[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.rot, 0);
      dummy.scale.set(b.scale, b.scale, b.scale);
      dummy.updateMatrix();
      bMesh.setMatrixAt(i, dummy.matrix);
    }
    bMesh.instanceMatrix.needsUpdate = true;
    group.add(bMesh);
  }

  // 8. Instanced Tropical Trees (parks/forests + real Overpass `natural=tree` points clamped to DEM!)
  const tileBounds = projection.tileBoundsLocal(data.x, data.y, data.z);
  const parkTrees = sampleParkTrees(data.parks, footprints, roadClearanceSegs, getY);
  const palms: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [
    ...boulevardPalms,
  ];
  const acacias: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];

  for (const t of parkTrees) {
    if (t.isPalm) palms.push(t);
    else acacias.push(t);
  }

  // Add exact mapped OSM `natural=tree` points falling within this tile!
  if (overpass && overpass.trees.length > 0) {
    for (const tr of overpass.trees) {
      if (
        tr.x < tileBounds.minX ||
        tr.x > tileBounds.maxX ||
        tr.z < tileBounds.minZ ||
        tr.z > tileBounds.maxZ ||
        (data.provinceLand && !data.provinceLand.some((rings) => pointInPolygon(tr.x, tr.z, rings)))
      ) {
        continue;
      }
      if (
        isInsideAnyBuilding(tr.x, tr.z, footprints, 0.8) ||
        isPointOnDrivableRoad(tr.x, tr.z, roadClearanceSegs, 0.8)
      ) {
        continue;
      }
      const h = Math.abs(Math.sin(tr.x * 12.9898 + tr.z * 78.233) * 43758.5453) % 1;
      const entry = {
        x: tr.x,
        y: getY(tr.x, tr.z),
        z: tr.z,
        scale: 0.85 + h * 0.45,
        rot: h * Math.PI * 2,
      };
      if (tr.leafType === 'palm' || h > 0.68) palms.push(entry);
      else acacias.push(entry);
    }
  }

  if (acacias.length > 0 && sharedAcaciaTrunkGeo && sharedAcaciaCrownGeo) {
    const trunks = new THREE.InstancedMesh(sharedAcaciaTrunkGeo, treeTrunkMaterial, acacias.length);
    const crowns = new THREE.InstancedMesh(sharedAcaciaCrownGeo, acaciaLeafMaterial, acacias.length);
    crowns.castShadow = true;
    crowns.receiveShadow = true;
    for (let i = 0; i < acacias.length; i++) {
      const t = acacias[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.scale, t.scale, t.scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    group.add(trunks, crowns);
  }

  if (palms.length > 0 && sharedPalmTrunkGeo && sharedPalmCrownGeo) {
    const trunks = new THREE.InstancedMesh(sharedPalmTrunkGeo, treeTrunkMaterial, palms.length);
    const crowns = new THREE.InstancedMesh(sharedPalmCrownGeo, palmLeafMaterial, palms.length);
    crowns.castShadow = true;
    for (let i = 0; i < palms.length; i++) {
      const t = palms[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.scale, t.scale, t.scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      crowns.setMatrixAt(i, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    group.add(trunks, crowns);
  }

  // 9. Floating 3D POI Beacons
  const displayPois = data.pois.slice(0, 18);
  for (const poi of displayPois) {
    const isFound = discoveredIds.has(poi.name);
    const baseY = getY(poi.x, poi.z) + 15;
    const pin = new THREE.Mesh(
      poiPinGeo,
      isFound ? poiPinMatDiscovered : poiPinMatUndiscovered
    );
    pin.position.set(poi.x, baseY, poi.z);
    group.add(pin);
    poiMeshes.push({ poi, mesh: pin, baseY });
  }

  return {
    key: data.key,
    z: data.z,
    x: data.x,
    y: data.y,
    group,
    data,
    colliders,
    // Buffered segments stay internal: outside the tile, clipped bridges ramp down to a phantom deck
    mainRoadSegs: roadClearanceSegs.filter((s) =>
      tileOwnsPoint((s.ax + s.bx) * 0.5, (s.az + s.bz) * 0.5, tileFrac)
    ),
    poiMeshes,
    details,
    dispose: () => {
      details.dispose();
      for (const geo of geometriesToDispose) {
        geo.dispose();
      }
      for (const mat of materialsToDispose) {
        mat.dispose();
      }
    },
  };
}

export function setPoiPinDiscovered(mesh: THREE.Mesh): void {
  mesh.material = poiPinMatDiscovered;
}

function buildTerrainPatch(
  tx: number,
  ty: number,
  tz: number,
  projection: LocalProjection,
  terrain: TerrainElevation,
  roadSegs: MainRoadSegment[],
  tileFrac: TileFrac
): THREE.BufferGeometry | null {
  const bounds = projection.tileBoundsLocal(tx, ty, tz);
  const segs = 96; // High-resolution ~24m real terrain grid for crisp mountains, slopes & roadbeds!
  // Small overlap hides hairline gaps: neighboring tiles are not perfectly parallel in local meters
  const geo = new THREE.PlaneGeometry(bounds.width + 4, bounds.height + 4, segs, segs);
  geo.rotateX(-Math.PI / 2);
  geo.translate(bounds.centerX, 0, bounds.centerZ);

  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const colors = new Float32Array(pos.count * 3);
  const lowCol = new THREE.Color(0xb4bfa8);
  const hillCol = new THREE.Color(0x7c9c6e);
  const peakCol = new THREE.Color(0x5b7c54);
  const tmp = new THREE.Color();

  // Filter ground-level roads for gentle roadbed carving so 1:1 steep mountain terrain never pokes through asphalt!
  const groundRoads = roadSegs.filter((s) => !s.isSkyway);

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vz = pos.getZ(i);
    let vy = terrain.getLocalY(vx, vz, projection);
    // Pin the aerial photo and land mask to the tile's true corners, not to the overlapping mesh
    const frac = tileFrac(vx, vz);
    uv.setXY(i, frac.u, 1 - frac.v);

    // Gently depress terrain right underneath ground-level main roads to form a crisp roadbed cut
    let nearRoad = false;
    for (const s of segsNear(groundRoads, vx, vz)) {
      if (vx < s.minX - 10 || vx > s.maxX + 10 || vz < s.minZ - 10 || vz > s.maxZ + 10) continue;
      const { distSq } = closestPointOnSegment(vx, vz, s.ax, s.az, s.bx, s.bz);
      const carveR = s.halfW + 12;
      if (distSq < carveR * carveR) {
        nearRoad = true;
        break;
      }
    }
    pos.setY(i, vy - (nearRoad ? 0.28 : 0.08));

    const { lat, lng } = projection.localToLatLng(vx, vz);
    const absElev = terrain.sampleRawElevation(lat, lng);
    if (absElev < 40) {
      tmp.copy(lowCol);
    } else if (absElev < 300) {
      tmp.copy(lowCol).lerp(hillCol, (absElev - 40) / 260);
    } else {
      tmp.copy(hillCol).lerp(peakCol, Math.min(1, (absElev - 300) / 800));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function ringsToShapes(rings: Array<Array<{ x: number; z: number }>>): THREE.Shape[] {
  const shapes: THREE.Shape[] = [];
  let current: THREE.Shape | null = null;

  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    if (ring.length < 3) continue;
    const area = signedArea(ring);
    if (Math.abs(area) < 0.5) continue;

    if (i === 0 || area < 0) {
      const shape = new THREE.Shape();
      shape.moveTo(ring[0].x, -ring[0].z);
      for (let k = 1; k < ring.length; k++) {
        shape.lineTo(ring[k].x, -ring[k].z);
      }
      shape.closePath();
      shapes.push(shape);
      current = shape;
    } else if (current) {
      const hole = new THREE.Path();
      hole.moveTo(ring[0].x, -ring[0].z);
      for (let k = 1; k < ring.length; k++) {
        hole.lineTo(ring[k].x, -ring[k].z);
      }
      hole.closePath();
      current.holes.push(hole);
    }
  }
  return shapes;
}

function subdivideFlatGeometryXZ(
  geo: THREE.BufferGeometry,
  maxEdgeLen = 18,
  maxPasses = 4,
  maxTris = 2800
): THREE.BufferGeometry {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  if (nonIdx !== geo) geo.dispose();
  const srcPos = nonIdx.attributes.position;
  let verts: number[] = [];
  for (let i = 0; i < srcPos.count; i++) {
    verts.push(srcPos.getX(i), srcPos.getY(i), srcPos.getZ(i));
  }
  nonIdx.dispose();

  const maxLenSq = maxEdgeLen * maxEdgeLen;
  for (let pass = 0; pass < maxPasses; pass++) {
    const triCount = verts.length / 9;
    if (triCount >= maxTris) break;
    let changed = false;
    const next: number[] = [];

    for (let t = 0; t < verts.length; t += 9) {
      const ax = verts[t], ay = verts[t + 1], az = verts[t + 2];
      const bx = verts[t + 3], by = verts[t + 4], bz = verts[t + 5];
      const cx = verts[t + 6], cy = verts[t + 7], cz = verts[t + 8];

      const ab2 = (bx - ax) * (bx - ax) + (bz - az) * (bz - az);
      const bc2 = (cx - bx) * (cx - bx) + (cz - bz) * (cz - bz);
      const ca2 = (ax - cx) * (ax - cx) + (az - cz) * (az - cz);

      if (Math.max(ab2, bc2, ca2) <= maxLenSq || next.length / 9 >= maxTris) {
        next.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        continue;
      }

      changed = true;
      // Split longest edge into 2 triangles (prevents exponential blowup while draping hills cleanly)
      if (ab2 >= bc2 && ab2 >= ca2) {
        const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5, mz = (az + bz) * 0.5;
        next.push(ax, ay, az, mx, my, mz, cx, cy, cz);
        next.push(mx, my, mz, bx, by, bz, cx, cy, cz);
      } else if (bc2 >= ab2 && bc2 >= ca2) {
        const mx = (bx + cx) * 0.5, my = (by + cy) * 0.5, mz = (bz + cz) * 0.5;
        next.push(ax, ay, az, bx, by, bz, mx, my, mz);
        next.push(ax, ay, az, mx, my, mz, cx, cy, cz);
      } else {
        const mx = (cx + ax) * 0.5, my = (cy + ay) * 0.5, mz = (cz + az) * 0.5;
        next.push(ax, ay, az, bx, by, bz, mx, my, mz);
        next.push(mx, my, mz, bx, by, bz, cx, cy, cz);
      }
    }

    verts = next;
    if (!changed) break;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return out;
}

function buildDrapedPolygons(
  polys: ParsedPolygon[],
  yOffset: number,
  getY: (x: number, z: number) => number,
  addWorldUvs = false
): THREE.BufferGeometry | null {
  const geos: THREE.BufferGeometry[] = [];
  for (const poly of polys) {
    const shapes = ringsToShapes(poly.rings);
    for (const shape of shapes) {
      try {
        const raw = new THREE.ShapeGeometry(shape);
        raw.rotateX(-Math.PI / 2);
        const g = subdivideFlatGeometryXZ(raw, 18, 5, 2800);
        const pos = g.attributes.position;
        const uvs = addWorldUvs ? new Float32Array(pos.count * 2) : null;
        for (let i = 0; i < pos.count; i++) {
          const vx = pos.getX(i);
          const vz = pos.getZ(i);
          pos.setY(i, getY(vx, vz) + yOffset);
          if (uvs) {
            uvs[i * 2] = vx * 0.08;
            uvs[i * 2 + 1] = vz * 0.08;
          }
        }
        if (uvs) {
          g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        } else {
          g.deleteAttribute('uv');
        }
        g.computeVertexNormals();
        geos.push(g);
      } catch {
        // Ignore degenerate polygons
      }
    }
  }
  if (geos.length === 0) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

function pushColoredBoxWithUvs(
  geos: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: THREE.Color
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  box.translate(x, y, z);
  const nonIdx = box.toNonIndexed();
  box.dispose();
  const pos = nonIdx.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const uvs = new Float32Array(pos.count * 2);
  for (let k = 0; k < pos.count; k++) {
    cols[k * 3] = color.r;
    cols[k * 3 + 1] = color.g;
    cols[k * 3 + 2] = color.b;
    uvs[k * 2] = pos.getX(k) * 0.1;
    uvs[k * 2 + 1] = pos.getZ(k) * 0.1;
  }
  nonIdx.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  nonIdx.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geos.push(nonIdx);
}

const isTownKind = (kind: BuildingKind): kind is 'commercial' | 'house' => kind === 'commercial' || kind === 'house';

/** Push vertical walls with v=0 anchored EXACTLY at street level `groundY` (never burying ground-floor shopfronts!) */
function pushVerticalWalls(
  bucket: WallBucket,
  rings: Array<Array<{ x: number; z: number }>>,
  bottomY: number,
  topY: number,
  groundY: number,
  uRepeatMeters: number,
  vRepeatMeters: number,
  wallTint: THREE.Color,
  applyBaseAo: boolean,
  fit?: { floorM: number; bayM: number }
): void {
  const v0 = (bottomY - groundY) / vRepeatMeters;
  // Stretch the image slightly so floors and window bays come out whole
  const v1 = wallRise(topY - groundY, vRepeatMeters, fit?.floorM);

  for (let rIdx = 0; rIdx < rings.length; rIdx++) {
    const ring = rings[rIdx];
    if (ring.length < 3) continue;
    const area = signedArea(ring);
    if (Math.abs(area) < 0.5) continue;
    for (const { f, u0, u1 } of wallSpans(ring, area, uRepeatMeters, fit?.bayM)) {
      const { left, right, nx, nz } = f;
      const faceShade = 0.86 + 0.14 * Math.abs(nx * 0.72 + nz * 0.68);
      const topR = wallTint.r * faceShade;
      const topG = wallTint.g * faceShade;
      const topB = wallTint.b * faceShade;
      const baseAo = applyBaseAo ? 0.78 : 0.94;
      const botR = topR * baseAo;
      const botG = topG * baseAo;
      const botB = topB * baseAo;

      bucket.positions.push(
        left.x, bottomY, left.z,
        right.x, bottomY, right.z,
        right.x, topY, right.z,
        left.x, bottomY, left.z,
        right.x, topY, right.z,
        left.x, topY, left.z
      );
      bucket.uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
      bucket.colors.push(
        botR, botG, botB,
        botR, botG, botB,
        topR, topG, topB,
        botR, botG, botB,
        topR, topG, topB,
        topR, topG, topB
      );
      for (let v = 0; v < 6; v++) {
        bucket.normals.push(nx, 0, nz);
      }
    }
  }
}

/** Add a projecting 3D architectural cornice / parapet coping band around a building's roofline */
function pushRoofCorniceAndParapet(
  geos: THREE.BufferGeometry[],
  outer: Array<{ x: number; z: number }>,
  topY: number,
  parapetH: number,
  overhang: number,
  color: THREE.Color
): void {
  const area = signedArea(outer);
  if (Math.abs(area) < 12) return;
  const flip = area > 0 ? -1 : 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];

  // Outer edge, with neighboring sides meeting at each corner
  const normals = outer.map((p, i) => wallFrame(p, outer[(i + 1) % outer.length], area));
  const rim = outer.map((p, i) => {
    const m = normals[(i + outer.length - 1) % outer.length];
    const n = normals[i];
    if (m.len < 0.05 || n.len < 0.05) return p;
    const reach = overhang / Math.max(0.35, 1 + m.nx * n.nx + m.nz * n.nz);
    return { x: p.x + (m.nx + n.nx) * reach, z: p.z + (m.nz + n.nz) * reach };
  });

  const rimTopY = topY + parapetH;
  const corniceBotY = topY - 0.35;
  const cr = color.r * 0.94;
  const cg = color.g * 0.94;
  const cb = color.b * 0.94;
  const underR = color.r * 0.68;
  const underG = color.g * 0.68;
  const underB = color.b * 0.68;

  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.25) continue;

    // Left to right as seen from outside, so every face points the right way
    const p0 = flip > 0 ? b : a;
    const p1 = flip > 0 ? a : b;

    const oa = rim[i];
    const ob = rim[(i + 1) % outer.length];
    const [{ x: o0x, z: o0z }, { x: o1x, z: o1z }] = flip > 0 ? [ob, oa] : [oa, ob];

    // Projecting outer cornice/parapet fascia face
    positions.push(
      o0x, corniceBotY, o0z,
      o1x, corniceBotY, o1z,
      o1x, rimTopY, o1z,
      o0x, corniceBotY, o0z,
      o1x, rimTopY, o1z,
      o0x, rimTopY, o0z
    );
    // Top coping ledge
    positions.push(
      o0x, rimTopY, o0z,
      o1x, rimTopY, o1z,
      p1.x, rimTopY, p1.z,
      o0x, rimTopY, o0z,
      p1.x, rimTopY, p1.z,
      p0.x, rimTopY, p0.z
    );
    // Shaded soffit underside of cornice (catches dark crisp architectural shadow!)
    positions.push(
      p0.x, corniceBotY, p0.z,
      p1.x, corniceBotY, p1.z,
      o1x, corniceBotY, o1z,
      p0.x, corniceBotY, p0.z,
      o1x, corniceBotY, o1z,
      o0x, corniceBotY, o0z
    );
    // Inner parapet face
    positions.push(
      p1.x, topY, p1.z,
      p0.x, topY, p0.z,
      p0.x, rimTopY, p0.z,
      p1.x, topY, p1.z,
      p0.x, rimTopY, p0.z,
      p1.x, rimTopY, p1.z
    );

    for (let v = 0; v < 12; v++) {
      uvs.push(0.5, 0.5);
      colors.push(cr, cg, cb);
    }
    for (let v = 0; v < 6; v++) {
      uvs.push(0.5, 0.5);
      colors.push(underR, underG, underB);
    }
    for (let v = 0; v < 6; v++) {
      uvs.push(0.5, 0.5);
      colors.push(cr * 0.9, cg * 0.9, cb * 0.9);
    }
  }
  if (positions.length === 0) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  geos.push(g);
}

function buildPyramidalRoof(
  outer: Array<{ x: number; z: number }>,
  cx: number,
  cz: number,
  topY: number,
  peakHeight: number,
  color: THREE.Color
): THREE.BufferGeometry | null {
  if (!pointInRing(cx, cz, outer)) return null;
  const area = signedArea(outer);
  if (Math.abs(area) < 4) return null;

  const flip = area > 0 ? 1 : -1; // wind each face so it points up
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const peakY = topY + peakHeight;

  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 0.2) continue;
    const p0 = flip > 0 ? a : b;
    const p1 = flip > 0 ? b : a;
    positions.push(p0.x, topY, p0.z, p1.x, topY, p1.z, cx, peakY, cz);
    uvs.push(p0.x * 0.25, p0.z * 0.25, p1.x * 0.25, p1.z * 0.25, cx * 0.25, cz * 0.25);
    colors.push(
      color.r * 0.88, color.g * 0.88, color.b * 0.88,
      color.r * 0.88, color.g * 0.88, color.b * 0.88,
      Math.min(1, color.r * 1.15), Math.min(1, color.g * 1.15), Math.min(1, color.b * 1.15)
    );
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildRidgedHipRoof(
  outer: Array<{ x: number; z: number }>,
  cx: number,
  cz: number,
  topY: number,
  peakHeight: number,
  color: THREE.Color
): THREE.BufferGeometry | null {
  if (!pointInRing(cx, cz, outer)) return null;
  const area = signedArea(outer);
  if (Math.abs(area) < 4) return null;

  let bestLenSq = 0;
  let dirX = 1;
  let dirZ = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz;
    if (l2 > bestLenSq) {
      bestLenSq = l2;
      const l = Math.sqrt(l2) || 1;
      dirX = dx / l;
      dirZ = dz / l;
    }
  }
  const perpX = -dirZ;
  const perpZ = dirX;

  let minMajor = Infinity, maxMajor = -Infinity;
  let minMinor = Infinity, maxMinor = -Infinity;
  for (const p of outer) {
    const rx = p.x - cx;
    const rz = p.z - cz;
    const maj = rx * dirX + rz * dirZ;
    const min = rx * perpX + rz * perpZ;
    if (maj < minMajor) minMajor = maj;
    if (maj > maxMajor) maxMajor = maj;
    if (min < minMinor) minMinor = min;
    if (min > maxMinor) maxMinor = min;
  }
  const majorSpan = maxMajor - minMajor;
  const minorSpan = maxMinor - minMinor;

  const ridgeHalf =
    majorSpan > minorSpan * 1.2
      ? Math.min((majorSpan - minorSpan * 0.85) * 0.5, majorSpan * 0.34)
      : 0;
  const r1x = cx - dirX * ridgeHalf;
  const r1z = cz - dirZ * ridgeHalf;
  const r2x = cx + dirX * ridgeHalf;
  const r2z = cz + dirZ * ridgeHalf;
  const useRidge =
    ridgeHalf > 0.8 && pointInRing(r1x, r1z, outer) && pointInRing(r2x, r2z, outer);

  const flip = area > 0 ? 1 : -1; // wind each face so it points up
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const peakY = topY + peakHeight;

  const pushTri = (
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    bright2: number
  ) => {
    positions.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
    uvs.push(x0 * 0.25, z0 * 0.25, x1 * 0.25, z1 * 0.25, x2 * 0.25, z2 * 0.25);
    colors.push(
      color.r * 0.9, color.g * 0.9, color.b * 0.9,
      color.r * 0.9, color.g * 0.9, color.b * 0.9,
      Math.min(1, color.r * bright2), Math.min(1, color.g * bright2), Math.min(1, color.b * bright2)
    );
  };

  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 0.2) continue;

    const p0 = flip > 0 ? a : b;
    const p1 = flip > 0 ? b : a;

    if (!useRidge) {
      pushTri(p0.x, topY, p0.z, p1.x, topY, p1.z, cx, peakY, cz, 1.12);
    } else {
      const m0 = (p0.x - cx) * dirX + (p0.z - cz) * dirZ;
      const m1 = (p1.x - cx) * dirX + (p1.z - cz) * dirZ;
      const ra = m0 < 0 ? { x: r1x, z: r1z } : { x: r2x, z: r2z };
      const rb = m1 < 0 ? { x: r1x, z: r1z } : { x: r2x, z: r2z };

      if (ra.x === rb.x && ra.z === rb.z) {
        pushTri(p0.x, topY, p0.z, p1.x, topY, p1.z, ra.x, peakY, ra.z, 1.12);
      } else {
        pushTri(p0.x, topY, p0.z, p1.x, topY, p1.z, rb.x, peakY, rb.z, 1.12);
        pushTri(p0.x, topY, p0.z, rb.x, peakY, rb.z, ra.x, peakY, ra.z, 1.12);
      }
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Check if two 2D segments AB and CD intersect */
function segmentsIntersect(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number
): boolean {
  const cross = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) =>
    (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const d1 = cross(cx, cz, dx, dz, ax, az);
  const d2 = cross(cx, cz, dx, dz, bx, bz);
  const d3 = cross(ax, az, bx, bz, cx, cz);
  const d4 = cross(ax, az, bx, bz, dx, dz);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Check if a building polygon blocks, contains, or crosses any drivable main road */
function buildingCrossesDrivableRoad(
  ring: Array<{ x: number; z: number }>,
  minX: number, maxX: number, minZ: number, maxZ: number,
  roadSegs: RoadClearanceSeg[]
): boolean {
  // The grid covers anything within SEG_PAD_M of the center, which is enough for all but very large buildings
  const isLarge = maxX - minX > SEG_PAD_M * 2 || maxZ - minZ > SEG_PAD_M * 2;
  for (const s of isLarge ? roadSegs : segsNear(roadSegs, (minX + maxX) / 2, (minZ + maxZ) / 2)) {
    if (maxX < s.minX || minX > s.maxX || maxZ < s.minZ || minZ > s.maxZ) continue;

    // 1. Check road endpoints AND midpoint strictly inside the building polygon!
    const rmx = (s.ax + s.bx) * 0.5;
    const rmz = (s.az + s.bz) * 0.5;
    if (
      pointInRing(s.ax, s.az, ring) ||
      pointInRing(s.bx, s.bz, ring) ||
      pointInRing(rmx, rmz, ring)
    ) {
      return true;
    }

    // 2. Check if ANY building edge crosses the drivable road centerline!
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (segmentsIntersect(a.x, a.z, b.x, b.z, s.ax, s.az, s.bx, s.bz)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Rigidly shift a building clear of any adjacent Main Road (preserving exact rectangular shape!),
 * or return null if the building cannot cleanly clear the road (e.g., wedged inside a road/passage/ramp!).
 */
function resolveBuildingClearOfRoads(
  ring: Array<{ x: number; z: number }>,
  cx: number,
  cz: number,
  roadSegs: MainRoadSegment[]
): Array<{ x: number; z: number }> | null {
  const sampleOverlap = (pts: Array<{ x: number; z: number }>) => {
    let maxPen = 0;
    let pushX = 0;
    let pushZ = 0;

    // Sample densely every ~3.5m along EVERY building edge so wide 50m+ walls never slip across roads!
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const edgeLen = Math.hypot(b.x - a.x, b.z - a.z);
      const samples = Math.max(2, Math.min(24, Math.ceil(edgeLen / 3.5)));

      for (let k = 0; k < samples; k++) {
        const f = k / samples;
        const px = a.x + (b.x - a.x) * f;
        const pz = a.z + (b.z - a.z) * f;

        for (const s of segsNear(roadSegs, px, pz)) {
          if (px < s.minX || px > s.maxX || pz < s.minZ || pz > s.maxZ) continue;
          const { cx: rx, cz: rz, distSq } = closestPointOnSegment(px, pz, s.ax, s.az, s.bx, s.bz);
          const minClear = s.halfW + 0.85;
          if (distSq < minClear * minClear) {
            const dist = Math.sqrt(distSq);
            const pen = minClear - dist;
            if (pen > maxPen) {
              maxPen = pen;
              if (dist > 0.05) {
                pushX = ((px - rx) / dist) * pen;
                pushZ = ((pz - rz) / dist) * pen;
              } else {
                const l = Math.hypot(cx - px, cz - pz) || 1;
                pushX = ((cx - px) / l) * pen;
                pushZ = ((cz - pz) / l) * pen;
              }
            }
          }
        }
      }
    }
    return { maxPen, pushX, pushZ };
  };

  let cur = ring;
  let totalShift = 0;

  for (let iter = 0; iter < 3; iter++) {
    const { maxPen, pushX, pushZ } = sampleOverlap(cur);
    if (maxPen <= 0.05) return cur;
    if (totalShift + maxPen > 5.5) {
      // Building is deeply embedded in a road/ramp/gate -> skip cleanly instead of blocking asphalt!
      return null;
    }
    totalShift += maxPen;
    cur = cur.map((p) => ({ x: p.x + pushX, z: p.z + pushZ }));
  }

  // Final check: ensure zero residual asphalt overlap
  const finalCheck = sampleOverlap(cur);
  if (finalCheck.maxPen > 0.35) return null;
  return cur;
}

function insetRing(
  ring: Array<{ x: number; z: number }>,
  cx: number,
  cz: number,
  scale: number
): Array<{ x: number; z: number }> {
  return ring.map((p) => ({
    x: cx + (p.x - cx) * scale,
    z: cz + (p.z - cz) * scale,
  }));
}

/**
 * Architectural 3D Building Builder (Overlap-Free):
 * - Automatically keeps buildings behind adjacent road curbs (ZERO building-on-road overlays!)
 * - Insets upper building:part shafts slightly so nested towers never Z-fight
 * - Adds 3D projecting roof cornices, stepped skyscraper setbacks, stainless rooftop water tanks,
 *   solar panel arrays, HVAC units, church bell towers, hospital helipads & ridged hip roofs!
 */
function buildRealisticBuildings(
  buildings: ParsedPolygon[],
  pois: ParsedPOI[],
  zones: ParsedLanduseZone[],
  roadClearanceSegs: MainRoadSegment[],
  buildingPushSegs: MainRoadSegment[],
  colliders: BuildingCollider[],
  footprints: BuildingFootprint[],
  getY: (x: number, z: number) => number,
  overpass: ProjectedOverpassData | null = null
): {
  wallGeosByKind: Record<BuildingKind, THREE.BufferGeometry | null>;
  brickGeo: THREE.BufferGeometry | null;
  flatRoofGeo: THREE.BufferGeometry | null;
  pitchedRoofGeo: THREE.BufferGeometry | null;
  roofPatches: RoofPatch[];
  beacons: Array<{ x: number; y: number; z: number }>;
  waterTanks: Array<{ x: number; y: number; z: number }>;
  signs: PlacedSign[];
  detailed: DetailedBuilding[];
} {
  const signs: PlacedSign[] = [];
  const detailed: DetailedBuilding[] = [];
  const buckets = {} as Record<BuildingKind, WallBucket>;
  for (const kind of ALL_BUILDING_KINDS) {
    buckets[kind] = createWallBucket();
  }

  let brickGeo: THREE.BufferGeometry | null = null;
  const flatRoofGeos: THREE.BufferGeometry[] = [];
  const pitchedRoofGeos: THREE.BufferGeometry[] = [];
  // Which roof surface belongs to which footprint, so the aerial photo can color it later
  const roofOwners = new Map<THREE.BufferGeometry, { ring: Array<{ x: number; z: number }>; base: number }>();
  const beacons: Array<{ x: number; y: number; z: number }> = [];
  const waterTanks: Array<{ x: number; y: number; z: number }> = [];
  const canopies = { positions: [] as number[], uvs: [] as number[], colors: [] as number[] };

  const wallTint = new THREE.Color();
  const roofColor = new THREE.Color();
  const accentColor = new THREE.Color();

  // Deduplicate & sort buildings (tallest first) so duplicate OSM parent/building:part outlines never Z-fight!
  const sortedBuildings = buildings
    .map((b, origIdx) => {
      const r = b.rings[0];
      if (!r || r.length < 3) return null;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of r) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      return {
        b,
        origIdx,
        cx: (minX + maxX) * 0.5,
        cz: (minZ + maxZ) * 0.5,
        bw: maxX - minX,
        bd: maxZ - minZ,
        area: Math.abs(signedArea(r)),
        rawH: Number(b.props['render_height'] ?? 0),
        minX,
        maxX,
        minZ,
        maxZ,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.rawH - a.rawH || b.area - a.area);

  const acceptedMeta: Array<{ cx: number; cz: number; bw: number; bd: number; area: number; minX: number; maxX: number; minZ: number; maxZ: number }> = [];

  for (let idx = 0; idx < sortedBuildings.length; idx++) {
    const entry = sortedBuildings[idx];
    const b = entry.b;
    const rawOuter = b.rings[0];
    let minX = entry.minX, maxX = entry.maxX, minZ = entry.minZ, maxZ = entry.maxZ;
    const rawCx = entry.cx;
    const rawCz = entry.cz;

    // Skip near-duplicate overlapping footprints (OSM parent outline + identical building:part!)
    let isDuplicate = false;
    let overlapsAnother = false;
    // Baked footprints were already merged and deduplicated by Overture
    for (let k = 0; b.props['baked'] !== true && k < acceptedMeta.length; k++) {
      const m = acceptedMeta[k];
      if (maxX < m.minX || minX > m.maxX || maxZ < m.minZ || minZ > m.maxZ) continue;
      overlapsAnother = true;
      const distC = Math.hypot(rawCx - m.cx, rawCz - m.cz);
      const areaRatio = Math.min(entry.area, m.area) / Math.max(entry.area, m.area, 1);
      if (distC < 3.5 && areaRatio > 0.72) {
        isDuplicate = true;
        break;
      }
    }
    if (isDuplicate) continue;

    // Skip buildings whose center sits on a drivable road OR whose footprint spans straight across a drivable road!
    if (
      isPointOnDrivableRoad(rawCx, rawCz, roadClearanceSegs, 0.1) ||
      buildingCrossesDrivableRoad(rawOuter, minX, maxX, minZ, maxZ, roadClearanceSegs)
    ) {
      continue;
    }

    const minHeight = Number(b.props['render_min_height'] ?? 0);
    const rawArea = entry.area;
    if (minHeight > 6 && rawArea < 400) continue;

    // Rigidly move building clear of adjacent Main Roads (or skip if wedged inside a road/bridge ramp!)
    const resolvedOuter = resolveBuildingClearOfRoads(rawOuter, rawCx, rawCz, buildingPushSegs);
    if (!resolvedOuter) continue;
    let outer = resolvedOuter;
    // Apply subtle deterministic radial inset whenever buildings overlap or have minHeight -> ZERO Z-fighting!
    if (overlapsAnother || minHeight > 0.5) {
      const shrink = 1.0 - (0.012 + (idx % 6) * 0.004);
      outer = insetRing(outer, rawCx, rawCz, shrink);
    }

    // Recompute clean bounds after road-clearance nudge
    minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity;
    for (const p of outer) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const bw = maxX - minX;
    const bd = maxZ - minZ;
    if (bw < 1.8 || bd < 1.8) continue;

    const footprintArea = Math.abs(signedArea(outer));
    if (footprintArea < 6) continue;

    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const centerY = getY(cx, cz);
    let minCornerY = centerY;
    let maxCornerY = centerY;
    for (let vi = 0; vi < outer.length; vi++) {
      const vy = getY(outer[vi].x, outer[vi].z);
      if (vy < minCornerY) minCornerY = vy;
      if (vy > maxCornerY) maxCornerY = vy;
    }
    const slopeDrop = maxCornerY - minCornerY;
    // Anchor buildings deeply into steep hills so no corner ever floats mid-air!
    const groundY = minCornerY + (centerY - minCornerY) * 0.4;

    const hash = Math.abs(Math.sin(minX * 12.9898 + minZ * 78.233) * 43758.5453) % 1;

    // Match live Overpass architectural tags (height, min_height, building:levels, roof:shape)
    let matchedOverpass = undefined;
    if (overpass && overpass.buildings.length > 0 && b.props['baked'] !== true) {
      let bestD2 = 14 * 14;
      for (let oi = 0; oi < overpass.buildings.length; oi++) {
        const ob = overpass.buildings[oi];
        const dx = ob.x - cx;
        const dz = ob.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          matchedOverpass = ob;
        }
      }
    }

    const profile = classifyBuilding(
      cx,
      cz,
      bw,
      bd,
      footprintArea,
      b.props,
      pois,
      zones,
      hash,
      matchedOverpass
    );

    const effectiveMinH = Math.max(minHeight, profile.minHeight);
    const height = profile.height + (idx % 7) * 0.04; // tiny height micro-offset kills coplanar roof Z-fighting
    const isBakedBuilding = b.props['baked'] === true;
    let topY = groundY + height;
    const bottomY =
      effectiveMinH > 0.3
        ? groundY + effectiveMinH
        : minCornerY - Math.max(14.0, slopeDrop + 10.0);
    if (topY <= bottomY + 0.5) continue;

    // Record accepted building metadata & exact polygon collider for EVERY ground-level building (no size cap!)
    acceptedMeta.push({ cx, cz, bw, bd, area: footprintArea, minX, maxX, minZ, maxZ });
    footprints.push({ minX, maxX, minZ, maxZ, ring: outer });
    if (minHeight < 3.5) {
      colliders.push({ minX, maxX, minZ, maxZ, ring: outer });
    }

    const cleanRings = [outer, ...b.rings.slice(1)];
    const bucket = buckets[profile.kind];
    wallTint.setHex(profile.wallTint);
    roofColor.setHex(profile.roofColor);

    if (b.props['model'] === 'dagupan-cathedral') {
      const cathedral = buildCathedral(outer, groundY, bottomY, profile.wallTint, profile.roofColor);
      brickGeo = cathedral.brick;
      flatRoofGeos.push(cathedral.details, cathedral.roof);
      roofOwners.set(cathedral.roof, { ring: rawOuter, base: profile.roofColor });
      continue;
    }

    // Check if tall skyscraper qualifies for a real Multi-Tier Architectural Setback!
    const isSteppedSkyscraper =
      profile.kind === 'skyscraper' &&
      minHeight <= 0 &&
      height >= 44 &&
      b.rings.length === 1 &&
      outer.length <= 10 &&
      bw >= 14 &&
      bd >= 14 &&
      bw <= 75 &&
      bd <= 75 &&
      pointInRing(cx, cz, outer);

    if (isSteppedSkyscraper) {
      // Lower 82% main shaft + stepped upper 18% setback crown shaft!
      const setbackY = groundY + height * 0.82;
      pushVerticalWalls(
        bucket,
        cleanRings,
        bottomY,
        setbackY,
        groundY,
        profile.uRepeatMeters,
        profile.vRepeatMeters,
        wallTint,
        true
      );
      pushRoofCorniceAndParapet(flatRoofGeos, outer, setbackY, 0.9, 0.25, wallTint);

      // Flat terrace roof at setback level
      const baseShapes = ringsToShapes(cleanRings);
      for (const shape of baseShapes) {
        try {
          const rg = new THREE.ShapeGeometry(shape);
          rg.rotateX(-Math.PI / 2);
          rg.translate(0, setbackY, 0);
          const nonIdx = rg.index ? rg.toNonIndexed() : rg;
          if (nonIdx !== rg) rg.dispose();
          const pos = nonIdx.attributes.position;
          const rCols = new Float32Array(pos.count * 3);
          const rUvs = new Float32Array(pos.count * 2);
          for (let k = 0; k < pos.count; k++) {
            rCols[k * 3] = roofColor.r;
            rCols[k * 3 + 1] = roofColor.g;
            rCols[k * 3 + 2] = roofColor.b;
            rUvs[k * 2] = pos.getX(k) * 0.08;
            rUvs[k * 2 + 1] = pos.getZ(k) * 0.08;
          }
          nonIdx.setAttribute('color', new THREE.BufferAttribute(rCols, 3));
          nonIdx.setAttribute('uv', new THREE.BufferAttribute(rUvs, 2));
          flatRoofGeos.push(nonIdx);
        } catch {
          // Ignore degenerate
        }
      }

      // Upper inset crown shaft (82% -> 100% height, 0.78x footprint)
      const crownRing = insetRing(outer, cx, cz, 0.78);
      const crownTint = wallTint.clone().multiplyScalar(1.06);
      pushVerticalWalls(
        bucket,
        [crownRing],
        setbackY - 0.5,
        topY,
        setbackY,
        profile.uRepeatMeters,
        profile.vRepeatMeters,
        crownTint,
        false
      );
      pushRoofCorniceAndParapet(flatRoofGeos, crownRing, topY, 1.15, 0.28, crownTint);

      const crownShapes = ringsToShapes([crownRing]);
      for (const shape of crownShapes) {
        try {
          const rg = new THREE.ShapeGeometry(shape);
          rg.rotateX(-Math.PI / 2);
          rg.translate(0, topY, 0);
          const nonIdx = rg.index ? rg.toNonIndexed() : rg;
          if (nonIdx !== rg) rg.dispose();
          const pos = nonIdx.attributes.position;
          const rCols = new Float32Array(pos.count * 3);
          const rUvs = new Float32Array(pos.count * 2);
          for (let k = 0; k < pos.count; k++) {
            rCols[k * 3] = roofColor.r;
            rCols[k * 3 + 1] = roofColor.g;
            rCols[k * 3 + 2] = roofColor.b;
            rUvs[k * 2] = pos.getX(k) * 0.08;
            rUvs[k * 2 + 1] = pos.getZ(k) * 0.08;
          }
          nonIdx.setAttribute('color', new THREE.BufferAttribute(rCols, 3));
          nonIdx.setAttribute('uv', new THREE.BufferAttribute(rUvs, 2));
          flatRoofGeos.push(nonIdx);
        } catch {
          // Ignore degenerate
        }
      }

      // Communication Spire + Blinking Red Aviation Beacon on tallest towers!
      if (height >= 58 && hash > 0.3) {
        const spireH = 12 + hash * 15;
        accentColor.setHex(0xcbd5e1);
        pushColoredBoxWithUvs(
          flatRoofGeos,
          0.45,
          spireH,
          0.45,
          cx,
          topY + spireH * 0.5 - 0.3,
          cz,
          accentColor
        );
        beacons.push({ x: cx, y: topY + spireH, z: cz });
      }
      continue;
    }

    const confirmedAccent = parseHexColor(b.props['accent']);

    let detail: DetailedBuilding | null = null;

    // 1. Decide the roof first: measured heights reach into a pitched roof, so its walls end lower
    let builtPitched = false;
    const maxPitchedSpan = isBakedBuilding && (profile.kind === 'commercial' || profile.kind === 'house') ? 42 : 26;
    const isSimpleFootprint = b.rings.length === 1 && outer.length <= 8 && bw < maxPitchedSpan && bd < maxPitchedSpan;
    const wantsPitched =
      effectiveMinH <= 0.3 &&
      isSimpleFootprint &&
      (profile.roofStyle === 'hip' ||
        profile.roofStyle === 'gable' ||
        profile.roofStyle === 'pyramidal' ||
        profile.roofStyle === 'church') &&
      pointInRing(cx, cz, outer);
    const peakH =
      profile.roofHeight ??
      (profile.roofStyle === 'church'
        ? Math.min(5.2, Math.min(bw, bd) * 0.28)
        : profile.roofStyle === 'pyramidal'
          ? Math.min(4.2, Math.min(bw, bd) * 0.34)
          : Math.min(3.0, Math.min(bw, bd) * 0.22));
    // Measured heights take in the roof; heights counted from floors are the walls alone
    if (wantsPitched && isBakedBuilding && b.props['wallsOnly'] !== true) topY = Math.max(Math.min(topY, groundY + 2.5), topY - peakH * 0.6);

    // 2. Walls, with floors counted up from street level
    const style = FACADE_STYLES.find((s) => s === b.props['facade']);
    const confirmed: ConfirmedFacade | undefined = style && { style, storefront: b.props['ground'] === 'glass' };
    const townKind = confirmed ? 'commercial' : isTownKind(profile.kind) ? profile.kind : null;
    const area = signedArea(outer);
    /** Which walls face a street, stand open, or touch a neighbor */
    const wallRoles = (): WallRole[] => {
      const roles = outer.map((p, i): WallRole => {
        const f = wallFrame(p, outer[(i + 1) % outer.length], area);
        if (f.len < 1) return 'party';
        const at = (d: number): [number, number] => [(f.left.x + f.right.x) / 2 + f.nx * d, (f.left.z + f.right.z) / 2 + f.nz * d];
        const [tx, tz] = at(0.7);
        for (const n of segsNear(sortedBuildings, tx, tz)) {
          if (n === entry || tx < n.minX || tx > n.maxX || tz < n.minZ || tz > n.maxZ) continue;
          if (pointInRing(tx, tz, n.b.rings[0])) return 'party';
        }
        const facesRoad = [2, 5, 8, 11].some((d) => isPointOnDrivableRoad(...at(d), roadClearanceSegs, 1.5));
        return facesRoad ? 'front' : 'side';
      });
      if (!roles.includes('front')) {
        // Off the mapped streets, the longest open wall is the likeliest front
        let best = -1;
        let bestLen = 0;
        outer.forEach((p, i) => {
          const len = Math.hypot(outer[(i + 1) % outer.length].x - p.x, outer[(i + 1) % outer.length].z - p.z);
          if (roles[i] === 'side' && len > bestLen) {
            best = i;
            bestLen = len;
          }
        });
        if (best >= 0) roles[best] = 'front';
      }
      return roles;
    };
    const wallsWithRoom = (roles: WallRole[]) =>
      roles.map((role, i) => {
        if (role === 'party') return { role, clear: false };
        const f = wallFrame(outer[i], outer[(i + 1) % outer.length], area);
        return { role, clear: !isPointOnDrivableRoad((f.left.x + f.right.x) / 2 + f.nx * 1.2, (f.left.z + f.right.z) / 2 + f.nz * 1.2, roadClearanceSegs, 0.1) };
      });
    const addCanopies = (roles: WallRole[], floorM: number) => {
      if (floorM < 3) return; // too low to walk under
      accentColor.setHex(confirmedAccent ?? [0x9aa0a2, 0x7c5a48, 0x3f6b55, 0x8f3b30, 0x44627f][Math.floor(((hash * 31.3) % 1) * 5)]);
      wallsWithRoom(roles).forEach(({ role, clear }, i) => {
        const f = wallFrame(outer[i], outer[(i + 1) % outer.length], area);
        if (role === 'front' && clear && f.len >= 2.5) pushCanopy(canopies, f, groundY + floorM * CANOPY_HEIGHT, 1.1, accentColor);
      });
    };
    if (townKind && effectiveMinH <= 0.3 && b.rings.length === 1) {
      const roles = wallRoles();
      detail = {
        kind: townKind, ring: outer, cx, cz, groundY, topY, wall: profile.wallTint, hash, confirmed, matched: confirmed !== undefined,
        walls: wallsWithRoom(roles),
        bareRoof: false,
        tankFits: false,
      };
      pushTownWalls(buckets[townKind], townKind, outer, area, bottomY, groundY, topY, wallTint, hash, (i) => roles[i], confirmed);
      if (confirmed) {
        const floorM = (topY - groundY) / Math.max(1, Math.round((topY - groundY) / 3.2));
        const shutter = new THREE.Color(parseHexColor(b.props['shutter']) ?? 0x7d8184);
        const fronts = outer
          .map((p, i) => ({ role: roles[i], f: wallFrame(p, outer[(i + 1) % outer.length], area) }))
          .filter(({ role, f }) => role === 'front' && f.len >= 2.5)
          .map(({ f }) => f)
          .sort((p, q) => q.len - p.len);
        for (const f of fronts) {
          if (!confirmed.storefront) pushShutters(canopies, f, groundY, floorM, shutter);
          const overRoad = isPointOnDrivableRoad((f.left.x + f.right.x) / 2 + f.nx, (f.left.z + f.right.z) / 2 + f.nz, roadClearanceSegs, 0.1);
          if (style === 'balcony' && !overRoad) flatRoofGeos.push(...balconies(f, groundY, topY, 0.9, wallTint));
        }
        const part = b.props['model'];
        if ((part === 'luzon-entrance' || part === 'luzon-panel') && fronts.length > 0) {
          flatRoofGeos.push(...buildLuzonFront(part, fronts[0], groundY, topY));
        }
        const sign = b.props['sign'] as SignText | undefined;
        const camera = b.props['signFrom'] as { x: number; z: number } | undefined;
        const openWalls = outer
          .map((p, i) => ({ role: roles[i], f: wallFrame(p, outer[(i + 1) % outer.length], area) }))
          .filter(({ role, f }) => role !== 'party' && f.len >= 2.5)
          .map(({ f }) => f);
        // The University of Luzon's name belongs on its porch, wherever the photo was taken from
        const f = (camera && part !== 'luzon-entrance' ? wallSeenFrom(openWalls, camera) : undefined) ?? fronts[0];
        if (sign && f) {
          const oneFloor = topY - groundY < floorM * 1.5;
          const overRoad = isPointOnDrivableRoad((f.left.x + f.right.x) / 2 + f.nx, (f.left.z + f.right.z) / 2 + f.nz, roadClearanceSegs, 0.1);
          const { placed, board } =
            part === 'luzon-entrance'
              ? placeSign(sign, f, f.len * LUZON_ENTRANCE_AT, groundY + (topY - groundY) * 0.49, LUZON_PORCH_M, 0.9, 9)
              : b.props['signAt'] === 'roof'
                ? placeSign(sign, f, f.len / 2, topY - (wantsPitched ? 0.4 : 0.15), wantsPitched ? 0.04 : 0.32, wantsPitched ? 0.6 : 1.2, f.len * 0.95)
                : placeSign(
                    sign, f, f.len / 2,
                    groundY + floorM * (oneFloor ? 0.89 : 1.02),
                    style === 'balcony' && !overRoad && fronts.some((w) => w.left === f.left) ? 0.9 : 0.04,
                    oneFloor ? 0.65 : 1.1,
                    f.len * 0.95,
                    b.props['signAt'] === 'band'
                  );
          signs.push(placed);
          if (board) flatRoofGeos.push(board);
        }
      } else if (townKind === 'commercial' && topY - groundY > 3) {
        addCanopies(roles, (topY - groundY) / Math.max(1, Math.round((topY - groundY) / 3.2)));
      }
    } else {
      const sheet = isSheetKind(profile.kind) ? WALL_SHEETS[profile.kind] : null;
      const whole = effectiveMinH <= 0.3 && b.rings.length === 1;
      const roles = whole ? wallRoles() : [];
      // Seen in a photo, so nothing may be made up about its street front
      const matched = b.props['confirmed'] === true || b.props['colour'] !== undefined;
      const common = { ring: outer, cx, cz, wall: profile.wallTint, hash, bareRoof: false, tankFits: false, matched };
      let wallsFrom = bottomY;
      let streetY = groundY;
      const floors = Math.round((topY - groundY) / 3.5);
      if (whole && profile.kind === 'condo' && floors >= 2 && !matched) {
        // Mid-rise blocks have shops at street level and homes or offices above
        streetY = wallsFrom = groundY + (topY - groundY) / floors;
        detailed.push({ ...common, kind: 'commercial', groundY, topY: streetY, walls: wallsWithRoom(roles), podium: true });
        pushTownWalls(buckets.commercial, 'commercial', outer, area, bottomY, groundY, streetY, wallTint, hash, (i) => roles[i]);
        addCanopies(roles, streetY - groundY);
      }
      if (whole && isSheetKind(profile.kind)) {
        detail = {
          ...common, kind: profile.kind, groundY: streetY, topY, walls: wallsWithRoom(roles),
          picture: [profile.uRepeatMeters, profile.vRepeatMeters],
        };
      }
      pushVerticalWalls(
        bucket, cleanRings, wallsFrom, topY, streetY, profile.uRepeatMeters, profile.vRepeatMeters, wallTint, streetY === groundY, sheet?.fit
      );
    }

    // 3. Roofs: ridged metal roofs with eaves, or concrete decks with parapets
    if (wantsPitched) {
      const eave = isBakedBuilding ? Math.min(0.5, Math.min(bw, bd) * 0.06) : 0;
      const roofRing = eave > 0 ? insetRing(outer, cx, cz, 1 + (2 * eave) / Math.min(bw, bd)) : outer;
      const pitched =
        profile.roofStyle === 'pyramidal'
          ? buildPyramidalRoof(roofRing, cx, cz, topY, peakH, roofColor)
          : buildRidgedHipRoof(roofRing, cx, cz, topY, peakH, roofColor);
      if (pitched) {
        pitchedRoofGeos.push(pitched);
        roofOwners.set(pitched, { ring: rawOuter, base: profile.roofColor });
        builtPitched = true;
        if (detail) detail.eaves = roofRing;
      }
    }

    if (!builtPitched) {
      const shapes = ringsToShapes(cleanRings);
      for (const shape of shapes) {
        try {
          const rg = new THREE.ShapeGeometry(shape);
          rg.rotateX(-Math.PI / 2);
          rg.translate(0, topY, 0);
          const nonIdx = rg.index ? rg.toNonIndexed() : rg;
          if (nonIdx !== rg) rg.dispose();
          const pos = nonIdx.attributes.position;
          const rCols = new Float32Array(pos.count * 3);
          const rUvs = new Float32Array(pos.count * 2);
          for (let k = 0; k < pos.count; k++) {
            rCols[k * 3] = roofColor.r;
            rCols[k * 3 + 1] = roofColor.g;
            rCols[k * 3 + 2] = roofColor.b;
            rUvs[k * 2] = pos.getX(k) * 0.08;
            rUvs[k * 2 + 1] = pos.getZ(k) * 0.08;
          }
          nonIdx.setAttribute('color', new THREE.BufferAttribute(rCols, 3));
          nonIdx.setAttribute('uv', new THREE.BufferAttribute(rUvs, 2));
          flatRoofGeos.push(nonIdx);
          roofOwners.set(nonIdx, { ring: rawOuter, base: profile.roofColor });
        } catch {
          // Ignore degenerate roof
        }
      }

      // 3D Projecting Architectural Roof Cornice & Raised Parapet Wall!
      if (detail) {
        detail.bareRoof = !(height >= 8 && outer.length <= 14);
        detail.tankFits = isTownKind(detail.kind) && [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]].every(([dx, dz]) => pointInRing(cx + dx, cz + dz, outer));
      }
      if (height >= 8 && outer.length <= 14) {
        const parapetH = height >= 30 ? 1.0 : 0.65;
        const overhang = height >= 16 ? 0.3 : 0.22;
        const edgeTint = confirmedAccent === null ? wallTint : new THREE.Color(confirmedAccent);
        pushRoofCorniceAndParapet(flatRoofGeos, outer, topY, parapetH, overhang, edgeTint);
      }
    }

    if (detail) detailed.push(detail);

    // 3. Distinctive 3D Rooftop Landmarks, Water Tanks, Solar Panels & HVAC Units
    if (minHeight > 0) continue;

    const fitsCenter = (halfW: number, halfD: number) =>
      pointInRing(cx, cz, outer) &&
      pointInRing(cx - halfW, cz - halfD, outer) &&
      pointInRing(cx + halfW, cz - halfD, outer) &&
      pointInRing(cx - halfW, cz + halfD, outer) &&
      pointInRing(cx + halfW, cz + halfD, outer);

    if (profile.roofStyle === 'church' && bw >= 10 && bd >= 10 && fitsCenter(2.6, 2.6)) {
      const towerH = 9.5;
      accentColor.setHex(0xe8dec9);
      pushColoredBoxWithUvs(flatRoofGeos, 4.4, towerH, 4.4, cx, topY + towerH * 0.5 - 0.5, cz, accentColor);
      accentColor.setHex(0x9a4a35);
      pushColoredBoxWithUvs(flatRoofGeos, 4.8, 1.4, 4.8, cx, topY + towerH, cz, accentColor);
      accentColor.setHex(0xfbbf24);
      pushColoredBoxWithUvs(flatRoofGeos, 0.35, 3.6, 0.35, cx, topY + towerH + 2.3, cz, accentColor);
      pushColoredBoxWithUvs(flatRoofGeos, 2.0, 0.35, 0.35, cx, topY + towerH + 3.0, cz, accentColor);
    } else if (profile.roofStyle === 'hospital' && bw >= 14 && bd >= 14 && fitsCenter(4.5, 4.5)) {
      accentColor.setHex(0xf8fafc);
      pushColoredBoxWithUvs(flatRoofGeos, 8.2, 0.35, 8.2, cx, topY + 0.15, cz, accentColor);
      accentColor.setHex(0xdc2626);
      pushColoredBoxWithUvs(flatRoofGeos, 5.2, 0.42, 1.6, cx, topY + 0.22, cz, accentColor);
      pushColoredBoxWithUvs(flatRoofGeos, 1.6, 0.42, 5.2, cx, topY + 0.22, cz, accentColor);
    } else if (profile.roofStyle === 'mall' && bw >= 22 && bd >= 22 && fitsCenter(6.5, 6.5)) {
      accentColor.setHex(0x9db3be);
      pushColoredBoxWithUvs(
        flatRoofGeos,
        Math.min(bw * 0.42, 18),
        2.4,
        Math.min(bd * 0.42, 14),
        cx,
        topY + 1.0,
        cz,
        accentColor
      );
      // Rooftop solar panel arrays flanking mall skylight!
      accentColor.setHex(0x1e3a5f);
      if (fitsCenter(11, 7)) {
        pushColoredBoxWithUvs(flatRoofGeos, 4.5, 0.35, 8.0, cx - 8.5, topY + 0.3, cz, accentColor);
        pushColoredBoxWithUvs(flatRoofGeos, 4.5, 0.35, 8.0, cx + 8.5, topY + 0.3, cz, accentColor);
      }
    } else if (!builtPitched && height >= 11 && bw >= 11 && bd >= 11 && bw <= 85 && bd <= 85) {
      // Penthouse + HVAC + Iconic Filipino Stainless Rooftop Water Tank or Solar Panels!
      const pw = Math.min(bw * 0.28, 9.0);
      const pd = Math.min(bd * 0.28, 9.0);
      if (fitsCenter(pw * 0.56, pd * 0.56)) {
        const ph = 2.2 + hash * 1.8;
        accentColor.copy(roofColor).multiplyScalar(0.84);
        pushColoredBoxWithUvs(flatRoofGeos, pw, ph, pd, cx, topY + ph * 0.5 - 0.3, cz, accentColor);

        if (bw >= 16 && bd >= 16 && fitsCenter(pw * 0.56 + 2.4, pd * 0.56)) {
          if (hash > 0.55 && waterTanks.length < 90) {
            waterTanks.push({ x: cx + pw * 0.5 + 1.6, y: topY, z: cz });
          } else if (hash < 0.3) {
            // Modern rooftop solar array
            accentColor.setHex(0x1e3a5f);
            pushColoredBoxWithUvs(flatRoofGeos, 3.2, 0.3, 4.6, cx + pw * 0.5 + 2.0, topY + 0.25, cz, accentColor);
          } else {
            accentColor.setHex(0x94a3b8);
            pushColoredBoxWithUvs(flatRoofGeos, 1.8, 1.2, 2.4, cx + pw * 0.5 + 1.4, topY + 0.55, cz, accentColor);
          }
        }
      }
    }
  }

  const wallGeosByKind = {} as Record<BuildingKind, THREE.BufferGeometry | null>;
  for (const kind of ALL_BUILDING_KINDS) {
    wallGeosByKind[kind] = finalizeWallBucket(buckets[kind]);
  }

  const roofPatches: RoofPatch[] = [];
  for (const [list, pitched] of [[flatRoofGeos, false], [pitchedRoofGeos, true]] as const) {
    let start = 0;
    for (const g of list) {
      const count = g.attributes.position.count;
      const owner = roofOwners.get(g);
      if (owner) roofPatches.push({ ...owner, pitched, start, count });
      start += count;
    }
  }

  let flatRoofGeo: THREE.BufferGeometry | null = null;
  if (flatRoofGeos.length > 0) {
    flatRoofGeo = mergeGeometries(flatRoofGeos, false);
    for (const g of flatRoofGeos) g.dispose();
  }

  if (canopies.positions.length > 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(canopies.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(canopies.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(canopies.colors, 3));
    geo.computeVertexNormals();
    pitchedRoofGeos.push(geo);
  }

  let pitchedRoofGeo: THREE.BufferGeometry | null = null;
  if (pitchedRoofGeos.length > 0) {
    pitchedRoofGeo = mergeGeometries(pitchedRoofGeos, false);
    for (const g of pitchedRoofGeos) g.dispose();
  }

  return { wallGeosByKind, brickGeo, flatRoofGeo, pitchedRoofGeo, roofPatches, beacons, waterTanks, signs, detailed };
}

function prepareRoadPolyline(
  rawPts: Array<{ x: number; z: number }>,
  maxSegLen = 10,
  isPinned: (p: { x: number; z: number }) => boolean = () => false
): Array<{ x: number; z: number }> {
  // 1. Deduplicate consecutive micro-steps
  const dedup: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    if (dedup.length === 0) {
      dedup.push({ x: p.x, z: p.z });
      continue;
    }
    const prev = dedup[dedup.length - 1];
    if (Math.hypot(p.x - prev.x, p.z - prev.z) >= 0.45) {
      dedup.push({ x: p.x, z: p.z });
    }
  }
  if (dedup.length < 2) return dedup;

  // 2. Adaptive 1-pass Chaikin corner smoothing on curved bends/roundabouts (pinning exact start/end intersection nodes!)
  let smoothed = dedup;
  if (dedup.length >= 3) {
    smoothed = [dedup[0]];
    for (let i = 1; i < dedup.length - 1; i++) {
      const prev = dedup[i - 1];
      const cur = dedup[i];
      const next = dedup[i + 1];
      const dx1 = cur.x - prev.x, dz1 = cur.z - prev.z;
      const dx2 = next.x - cur.x, dz2 = next.z - cur.z;
      const l1 = Math.hypot(dx1, dz1);
      const l2 = Math.hypot(dx2, dz2);
      if (l1 > 1.2 && l2 > 1.2 && !isPinned(cur)) {
        const dot = (dx1 * dx2 + dz1 * dz2) / (l1 * l2);
        // Smooth gentle/medium bends & roundabouts while preserving straight segments and sharp U-turns
        if (dot < 0.992 && dot > -0.35) {
          const trim1 = Math.min(0.24, 3.2 / l1);
          const trim2 = Math.min(0.24, 3.2 / l2);
          smoothed.push({
            x: cur.x - dx1 * trim1,
            z: cur.z - dz1 * trim1,
          });
          smoothed.push({
            x: cur.x + dx2 * trim2,
            z: cur.z + dz2 * trim2,
          });
          continue;
        }
      }
      smoothed.push(cur);
    }
    smoothed.push(dedup[dedup.length - 1]);
  }

  // 3. Uniform subdivision so terrain elevation & lane dashes stay silky smooth across hills & curves
  const out: Array<{ x: number; z: number }> = [smoothed[0]];
  for (let i = 1; i < smoothed.length; i++) {
    const prev = out[out.length - 1];
    const p = smoothed[i];
    const dx = p.x - prev.x;
    const dz = p.z - prev.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.35) {
      // Never drop the final vertex: it is the node this road shares with its neighbour
      if (i === smoothed.length - 1 && out.length > 1) out[out.length - 1] = { x: p.x, z: p.z };
      continue;
    }

    if (len > maxSegLen) {
      const steps = Math.ceil(len / maxSegLen);
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        out.push({ x: prev.x + dx * t, z: prev.z + dz * t });
      }
    } else {
      out.push({ x: p.x, z: p.z });
    }
  }
  return out;
}

/** True when another road starts or ends at `end` and carries on within ~4 degrees of straight */
function continuesStraight(
  roads: PreparedMainRoad[],
  road: PreparedMainRoad,
  end: { x: number; z: number },
  inner: { x: number; z: number }
): boolean {
  const inLen = Math.hypot(end.x - inner.x, end.z - inner.z) || 1;
  const ux = (end.x - inner.x) / inLen;
  const uz = (end.z - inner.z) / inLen;
  for (const other of roads) {
    if (other === road) continue;
    const last = other.pts.length - 1;
    for (const [e, n] of [[0, 1], [last, last - 1]]) {
      const p = other.pts[e];
      if (Math.hypot(p.x - end.x, p.z - end.z) > 0.7) continue;
      const q = other.pts[n];
      const outLen = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      if (((q.x - p.x) * ux + (q.z - p.z) * uz) / outLen > 0.9975) return true;
    }
  }
  return false;
}

function pushRoadCap(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  col: THREE.Color,
  sampleY: (x: number, z: number) => number
): void {
  const segs = 16;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const ca0 = Math.cos(a0), sa0 = Math.sin(a0);
    const ca1 = Math.cos(a1), sa1 = Math.sin(a1);
    const x0 = cx + ca0 * radius;
    const z0 = cz + sa0 * radius;
    const x1 = cx + ca1 * radius;
    const z1 = cz + sa1 * radius;
    const y0 = sampleY(x0, z0);
    const y1 = sampleY(x1, z1);

    positions.push(cx, cy, cz, x1, y1, z1, x0, y0, z0);
    // Textured asphalt UVs (avoiding single-texel flat blobs!)
    uvs.push(
      0.5, cz / 6.0,
      0.5 + ca1 * 0.35, z1 / 6.0,
      0.5 + ca0 * 0.35, z0 / 6.0
    );
    for (let v = 0; v < 3; v++) {
      normals.push(0, 1, 0);
      colors.push(col.r, col.g, col.b);
    }
  }
}

function pushStripeQuad(
  dashPositions: number[],
  dashColors: number[],
  sx: number, sy: number, sz: number,
  ex: number, ey: number, ez: number,
  nx: number, nz: number,
  col: THREE.Color,
  sampleY?: (x: number, z: number) => number
): void {
  const ySL = sampleY ? sampleY(sx + nx, sz + nz) : sy;
  const yEL = sampleY ? sampleY(ex + nx, ez + nz) : ey;
  const ySR = sampleY ? sampleY(sx - nx, sz - nz) : sy;
  const yER = sampleY ? sampleY(ex - nx, ez - nz) : ey;
  dashPositions.push(
    sx + nx, ySL, sz + nz,
    ex + nx, yEL, ez + nz,
    sx - nx, ySR, sz - nz,
    sx - nx, ySR, sz - nz,
    ex + nx, yEL, ez + nz,
    ex - nx, yER, ez - nz
  );
  for (let v = 0; v < 6; v++) {
    dashColors.push(col.r, col.g, col.b);
  }
}

/**
 * Clamp a sidewalk outer vertex so it terminates cleanly against BOTH adjacent building facades
 * AND any other same-level road corridor (prevents acute Y-fork gore sidewalk collisions!).
 */
function clampSidewalkOuterPoint(
  inX: number,
  inZ: number,
  outX: number,
  outZ: number,
  footprints: BuildingFootprint[],
  excludeRoadId = -1,
  roadSegs?: MainRoadSegment[],
  excludeRoadId2 = -1
): { x: number; z: number } {
  const hitsObstacle = (px: number, pz: number): boolean => {
    if (isInsideAnyBuilding(px, pz, footprints, 0.12)) return true;
    if (roadSegs && excludeRoadId >= 0) {
      for (const s of segsNear(roadSegs, px, pz)) {
        if (s.roadId === excludeRoadId || s.roadId === excludeRoadId2) continue;
        if (s.deckLift > 3.2) continue; // Ignore overhead Skyways when clamping ground sidewalks
        if (px < s.minX || px > s.maxX || pz < s.minZ || pz > s.maxZ) continue;
        const { distSq } = closestPointOnSegment(px, pz, s.ax, s.az, s.bx, s.bz);
        const r = s.halfW + 0.18;
        if (distSq < r * r) return true;
      }
    }
    return false;
  };

  if (!hitsObstacle(outX, outZ)) {
    return { x: outX, z: outZ };
  }
  // Binary shrink along the sidewalk width until strictly outside all buildings & adjacent roads
  let lo = 0.0;
  let hi = 1.0;
  for (let iter = 0; iter < 6; iter++) {
    const mid = (lo + hi) * 0.5;
    const tx = inX + (outX - inX) * mid;
    const tz = inZ + (outZ - inZ) * mid;
    if (hitsObstacle(tx, tz)) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return {
    x: inX + (outX - inX) * lo,
    z: inZ + (outZ - inZ) * lo,
  };
}

/** Real poles come first: drop made-up street furniture that would stand against one or reach into its wires */
function keepClearOfPoles(
  roads: ReturnType<typeof buildAlignedRoads>,
  poles: NonNullable<ParsedTileData['poles']>,
  wires: NonNullable<ParsedTileData['poleWires']>
): ReturnType<typeof buildAlignedRoads> {
  if (poles.length === 0) return roads;
  const clear = <T extends { x: number; z: number }>(list: T[], fromPole: number, fromWire = 0): T[] =>
    list.filter(
      (p) =>
        !poles.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < fromPole) &&
        !(fromWire > 0 && wires.some(({ a, b }) => closestPointOnSegment(p.x, p.z, a.x, a.z, b.x, b.z).distSq < fromWire * fromWire))
    );
  return {
    ...roads,
    lamps: clear(roads.lamps, 4),
    boulevardPalms: clear(roads.boulevardPalms, 4, 3),
    billboards: clear(roads.billboards, 6, 5),
    waitingSheds: clear(roads.waitingSheds, 2.6),
    bushes: clear(roads.bushes, 1.5),
    bollards: clear(roads.bollards, 0.8),
    roadSigns: clear(roads.roadSigns, 1.2),
  };
}

/**
 * Overlap-Free 3D Road & Raised Sidewalk Builder:
 * - Filters out indoor footpaths/driveways (`path`, `track`, `service`) passing through buildings
 * - Clamps miter joins to 1.35x and shrinks sidewalk edges cleanly against building walls
 * - Skips placing streetlights/palms inside buildings or cross-streets
 */
function buildAlignedRoads(
  preparedRoads: PreparedMainRoad[],
  solvedGraph: SolvedRoadGraph,
  footprints: BuildingFootprint[],
  roadClearanceSegs: MainRoadSegment[],
  getY: (x: number, z: number) => number,
  tileFrac: TileFrac
): {
  roadGeos: Record<RoadSurface, THREE.BufferGeometry | null>;
  shoulderGeo: THREE.BufferGeometry | null;
  wearGeo: THREE.BufferGeometry | null;
  sidewalkGeo: THREE.BufferGeometry | null;
  curbGeo: THREE.BufferGeometry | null;
  viaductGeo: THREE.BufferGeometry | null;
  dashGeo: THREE.BufferGeometry | null;
  lamps: Array<{ x: number; y: number; z: number; rot: number }>;
  trafficLights: Array<{ x: number; y: number; z: number; rot: number }>;
  boulevardPalms: Array<{ x: number; y: number; z: number; scale: number; rot: number }>;
  waitingSheds: Array<{ x: number; y: number; z: number; rot: number }>;
  billboards: Array<{ x: number; y: number; z: number; rot: number }>;
  gantries: Array<{ x: number; y: number; z: number; rot: number }>;
  bushes: Array<{ x: number; y: number; z: number; scale: number; rot: number }>;
  skywayPillars: Array<{ x: number; topY: number; z: number; height: number; rot: number }>;
  bollards: Array<{ x: number; y: number; z: number }>;
  catEyes: Array<{ x: number; y: number; z: number; rot: number }>;
  roadSigns: Array<{ x: number; y: number; z: number; rot: number; kind: 'warning' | 'regulatory' }>;
} {
  const surfaces = {} as Record<RoadSurface, WallBucket>;
  for (const s of ROAD_SURFACES) surfaces[s] = createWallBucket();
  const shoulders = new GroundQuads();
  const wearMarks = new GroundQuads();

  const swPositions: number[] = [];
  const swNormals: number[] = [];
  const swUvs: number[] = [];

  const curbPositions: number[] = [];
  const curbNormals: number[] = [];
  const curbColors: number[] = [];

  const viaductPositions: number[] = [];
  const viaductNormals: number[] = [];

  const dashPositions: number[] = [];
  const dashColors: number[] = [];

  const lamps: Array<{ x: number; y: number; z: number; rot: number }> = [];
  const trafficLights: Array<{ x: number; y: number; z: number; rot: number }> = [];
  const boulevardPalms: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];
  const waitingSheds: Array<{ x: number; y: number; z: number; rot: number }> = [];
  const billboards: Array<{ x: number; y: number; z: number; rot: number }> = [];
  const gantries: Array<{ x: number; y: number; z: number; rot: number }> = [];
  const bushes: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];
  const skywayPillars: Array<{ x: number; topY: number; z: number; height: number; rot: number }> = [];
  const bollards: Array<{ x: number; y: number; z: number }> = [];
  const catEyes: Array<{ x: number; y: number; z: number; rot: number }> = [];
  const roadSigns: Array<{ x: number; y: number; z: number; rot: number; kind: 'warning' | 'regulatory' }> = [];

  const maxLampsPerTile = 260;
  const maxTrafficLightsPerTile = 48;
  const maxPalmsPerTile = 110;
  const maxShedsPerTile = 24;
  const maxBillboardsPerTile = 14;
  const maxGantriesPerTile = 8;
  const maxBushesPerTile = 150;
  const maxPillarsPerTile = 180;
  const maxBollardsPerTile = 240;
  const maxCatEyesPerTile = 340;
  const maxSignsPerTile = 64;

  const c = new THREE.Color();
  const yellowLine = new THREE.Color(0xfbbf24);
  const yellowBoxCol = new THREE.Color(0xfacc15);
  const whiteLine = new THREE.Color(0xf1f5f9);
  const edgeLine = new THREE.Color(0xe2e8f0);
  const manholeIron = new THREE.Color(0x2a313d);
  const manholeRim = new THREE.Color(0x475569);
  const curbConcrete = new THREE.Color(0xa6a197);
  const earth = new THREE.Color(0x7a6a52);
  const toeColor = (surface: RoadSurface) => (surface === 'unpaved' ? earth : curbConcrete);
  const curbYellow = new THREE.Color(0xfacc15);
  const curbBlack = new THREE.Color(0x1f2937);

  const pushCurbColor = (count: number, col: THREE.Color) => {
    for (let k = 0; k < count; k++) {
      curbColors.push(col.r, col.g, col.b);
    }
  };

  // Helper: paint crisp thermoplastic directional lane arrow directly on road asphalt (terrain-conforming!)
  const pushLaneArrow = (
    cx: number,
    cy: number,
    cz: number,
    dirX: number,
    dirZ: number,
    pX: number,
    pZ: number,
    sampleY?: (x: number, z: number) => number
  ) => {
    pushStripeQuad(
      dashPositions,
      dashColors,
      cx - dirX * 1.55, cy, cz - dirZ * 1.55,
      cx + dirX * 0.45, cy, cz + dirZ * 0.45,
      pX * 0.14, pZ * 0.14,
      whiteLine,
      sampleY
    );
    const tipX = cx + dirX * 2.0;
    const tipZ = cz + dirZ * 2.0;
    const baseX = cx + dirX * 0.42;
    const baseZ = cz + dirZ * 0.42;
    const bLx = baseX - pX * 0.58, bLz = baseZ - pZ * 0.58;
    const bRx = baseX + pX * 0.58, bRz = baseZ + pZ * 0.58;
    dashPositions.push(
      tipX, sampleY ? sampleY(tipX, tipZ) : cy, tipZ,
      bLx, sampleY ? sampleY(bLx, bLz) : cy, bLz,
      bRx, sampleY ? sampleY(bRx, bRz) : cy, bRz
    );
    for (let k = 0; k < 3; k++) dashColors.push(whiteLine.r, whiteLine.g, whiteLine.b);
  };

  // Helper: paint subtle circular cast-iron manhole cover into road surface (terrain-conforming!)
  const pushManhole = (
    cx: number,
    cy: number,
    cz: number,
    sampleY?: (x: number, z: number) => number
  ) => {
    const segs = 8;
    const rOut = 0.44;
    const rIn = 0.36;
    const yC = sampleY ? sampleY(cx, cz) : cy;
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2;
      const a1 = ((s + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const ix0 = cx + c0 * rIn, iz0 = cz + s0 * rIn;
      const ix1 = cx + c1 * rIn, iz1 = cz + s1 * rIn;
      const ox0 = cx + c0 * rOut, oz0 = cz + s0 * rOut;
      const ox1 = cx + c1 * rOut, oz1 = cz + s1 * rOut;
      const yi0 = sampleY ? sampleY(ix0, iz0) : cy;
      const yi1 = sampleY ? sampleY(ix1, iz1) : cy;
      const yo0 = sampleY ? sampleY(ox0, oz0) : cy;
      const yo1 = sampleY ? sampleY(ox1, oz1) : cy;
      dashPositions.push(
        cx, yC + 0.004, cz,
        ix1, yi1 + 0.004, iz1,
        ix0, yi0 + 0.004, iz0
      );
      for (let k = 0; k < 3; k++) dashColors.push(manholeIron.r, manholeIron.g, manholeIron.b);

      dashPositions.push(
        ix0, yi0, iz0,
        ix1, yi1, iz1,
        ox1, yo1, oz1,
        ix0, yi0, iz0,
        ox1, yo1, oz1,
        ox0, yo0, oz0
      );
      for (let k = 0; k < 6; k++) dashColors.push(manholeRim.r, manholeRim.g, manholeRim.b);
    }
  };

  // Helper: paint DPWH Philippine Yellow Box Junction ("Keep Clear" crisscross grid, terrain-conforming & subdivided over crests!)
  const pushYellowBox = (
    cx: number,
    cy: number,
    cz: number,
    dirX: number,
    dirZ: number,
    pX: number,
    pZ: number,
    halfSize: number,
    sampleY?: (x: number, z: number) => number
  ) => {
    const hs = Math.max(2.6, Math.min(4.6, halfSize));
    const lineW = 0.12;
    const emitBar = (x0: number, z0: number, x1: number, z1: number, nx: number, nz: number) => {
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      pushStripeQuad(dashPositions, dashColors, x0, cy, z0, mx, cy, mz, nx, nz, yellowBoxCol, sampleY);
      pushStripeQuad(dashPositions, dashColors, mx, cy, mz, x1, cy, z1, nx, nz, yellowBoxCol, sampleY);
    };
    emitBar(cx - dirX * hs - pX * hs, cz - dirZ * hs - pZ * hs, cx + dirX * hs - pX * hs, cz + dirZ * hs - pZ * hs, pX * lineW, pZ * lineW);
    emitBar(cx - dirX * hs + pX * hs, cz - dirZ * hs + pZ * hs, cx + dirX * hs + pX * hs, cz + dirZ * hs + pZ * hs, pX * lineW, pZ * lineW);
    emitBar(cx - dirX * hs - pX * hs, cz - dirZ * hs - pZ * hs, cx - dirX * hs + pX * hs, cz - dirZ * hs + pZ * hs, dirX * lineW, dirZ * lineW);
    emitBar(cx + dirX * hs - pX * hs, cz + dirZ * hs - pZ * hs, cx + dirX * hs + pX * hs, cz + dirZ * hs + pZ * hs, dirX * lineW, dirZ * lineW);
    const dnx = (dirX - pX) * 0.7071 * 0.1;
    const dnz = (dirZ - pZ) * 0.7071 * 0.1;
    const dpx = (dirX + pX) * 0.7071 * 0.1;
    const dpz = (dirZ + pZ) * 0.7071 * 0.1;
    emitBar(cx - dirX * hs - pX * hs, cz - dirZ * hs - pZ * hs, cx + dirX * hs + pX * hs, cz + dirZ * hs + pZ * hs, dnx, dnz);
    emitBar(cx - dirX * hs + pX * hs, cz - dirZ * hs + pZ * hs, cx + dirX * hs - pX * hs, cz + dirZ * hs - pZ * hs, dpx, dpz);
  };

  // =========================================================================
  // OPTION 1 + OPTION 2 HYBRID: TOPOLOGICAL ROAD GRAPH FOR ALL GROUND ROADS!
  // - Splits every crossing & T-junction into canonical Nodes & trimmed Edges
  // - Emits ONE unified, non-overlapping, terrain-conforming intersection polygon per Node
  // - Wraps raised sidewalks & DPWH yellow/black curbs smoothly around rounded corner fillets
  // - Eliminates overlapping ribbons, vertical ledges, flat cap blobs, and Y-split V-wedges!
  // =========================================================================
  const UNIFIED_GROUND_Y = 0.265;
  const curbHeight = 0.13;
  const elevatedRoads = preparedRoads.filter(isElevatedRoad);
  const groundSurfY = (vx: number, vz: number) => getY(vx, vz) + UNIFIED_GROUND_Y;

  // Earth and weeds beside a street without a sidewalk. Roads and sidewalks lie higher, so overlaps stay hidden.
  const SHOULDER_M = 1.5;
  const pushShoulder = (
    a: { x: number; z: number }, b: { x: number; z: number },
    outA: { x: number; z: number }, outB: { x: number; z: number }, v0: number, v1: number
  ) => {
    const outer = (p: { x: number; z: number }, o: { x: number; z: number }) => ({ x: p.x + o.x * SHOULDER_M, z: p.z + o.z * SHOULDER_M });
    const [oa, ob] = [outer(a, outA), outer(b, outB)];
    shoulders.add([
      [a.x - outA.x * 0.1, groundSurfY(a.x, a.z) - 0.012, a.z - outA.z * 0.1, 0, v0],
      [oa.x, getY(oa.x, oa.z) + 0.03, oa.z, 1, v0],
      [ob.x, getY(ob.x, ob.z) + 0.03, ob.z, 1, v1],
      [b.x - outB.x * 0.1, groundSurfY(b.x, b.z) - 0.012, b.z - outB.z * 0.1, 0, v1],
    ]);
  };

  // A. Emit Unified, Non-Overlapping 3D Intersection Polygons + Rounded Corner Sidewalk Fillets!
  for (let jIdx = 0; jIdx < solvedGraph.junctionPolygons.length; jIdx++) {
    const junc = solvedGraph.junctionPolygons[jIdx];
    const { node, perimeter, fillets, tint } = junc;
    if (!tileOwnsPoint(node.x, node.z, tileFrac)) continue;
    // A junction continues the surface and direction of its widest road, and among equals the one running straight on
    const weight = (arm: (typeof node.arms)[number]) =>
      arm.halfW * 10 - Math.min(0, ...node.arms.map((o) => o.dirX * arm.dirX + o.dirZ * arm.dirZ));
    const mainArm = node.arms.reduce((best, arm) => (weight(arm) > weight(best) ? arm : best), node.arms[0]);
    const mainRoad = solvedGraph.edges[mainArm?.edgeId]?.source;
    const surface = mainRoad?.surface ?? 'asphalt';
    const { positions, normals, uvs, colors } = surfaces[surface];
    surfaceTint(surface, tint, mainRoad?.roadId ?? 0, c);
    const [alongX, alongZ] = mainArm ? [mainArm.dirX, mainArm.dirZ] : [0, 1];
    const span = 2 * ((mainArm?.halfW ?? 3) + 2.5); // the corners reach a little past the road's own width
    const pushGroundUv = (x: number, z: number) => {
      const across = (x - node.x) * -alongZ + (z - node.z) * alongX;
      uvs.push(0.5 + across / span, (x * alongX + z * alongZ) / SURFACE_LENGTH_M[surface]);
    };

    const cx = node.x;
    const cz = node.z;
    const cy = groundSurfY(cx, cz);
    const nPerim = perimeter.length;

    // Radially subdivided terrain-conforming intersection fan (center -> midRing -> perimeter)
    const midRing: Array<{ x: number; y: number; z: number }> = [];
    const outRing: Array<{ x: number; y: number; z: number }> = [];
    for (let k = 0; k < nPerim; k++) {
      const p = perimeter[k];
      const mx = (cx + p.x) * 0.5;
      const mz = (cz + p.z) * 0.5;
      midRing.push({ x: mx, y: groundSurfY(mx, mz), z: mz });
      outRing.push({ x: p.x, y: groundSurfY(p.x, p.z), z: p.z });
    }

    const pushAsphTri = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      px: number, py: number, pz: number
    ) => {
      positions.push(ax, ay, az, bx, by, bz, px, py, pz);
      pushGroundUv(ax, az);
      pushGroundUv(bx, bz);
      pushGroundUv(px, pz);
      for (let v = 0; v < 3; v++) {
        normals.push(0, 1, 0);
        colors.push(c.r, c.g, c.b);
      }
    };

    for (let k = 0; k < nPerim; k++) {
      const kn = (k + 1) % nPerim;
      const m0 = midRing[k], m1 = midRing[kn];
      const o0 = outRing[k], o1 = outRing[kn];
      // Inner fan triangle + outer ring quad (strictly CCW facing +Y!)
      pushAsphTri(cx, cy, cz, m0.x, m0.y, m0.z, m1.x, m1.y, m1.z);
      pushAsphTri(m0.x, m0.y, m0.z, o0.x, o0.y, o0.z, o1.x, o1.y, o1.z);
      pushAsphTri(m0.x, m0.y, m0.z, o1.x, o1.y, o1.z, m1.x, m1.y, m1.z);
    }

    // Emit Rounded Street-Corner Sidewalk Aprons & Curved DPWH Yellow/Black Curbs!
    for (let fIdx = 0; fIdx < fillets.length; fIdx++) {
      const fillet = fillets[fIdx];
      const arc = fillet.asphaltArc;
      if (arc.length < 2) continue;

      if (fillet.hasSidewalk && fillet.sidewalkArc.length === arc.length) {
        const rIdA = solvedGraph.edges[fillet.armA.edgeId]?.source.roadId ?? -1;
        const rIdB = solvedGraph.edges[fillet.armB.edgeId]?.source.roadId ?? -1;
        let arcDist = 0;
        for (let s = 0; s < arc.length - 1; s++) {
          const in0 = arc[s];
          const in1 = arc[s + 1];
          const out0 = clampSidewalkOuterPoint(
            in0.x, in0.z, fillet.sidewalkArc[s].x, fillet.sidewalkArc[s].z,
            footprints, rIdA, roadClearanceSegs, rIdB
          );
          const out1 = clampSidewalkOuterPoint(
            in1.x, in1.z, fillet.sidewalkArc[s + 1].x, fillet.sidewalkArc[s + 1].z,
            footprints, rIdA, roadClearanceSegs, rIdB
          );
          const segL = Math.hypot(in1.x - in0.x, in1.z - in0.z);
          if (segL < 0.08) continue;

          const rY0 = groundSurfY(in0.x, in0.z);
          const rY1 = groundSurfY(in1.x, in1.z);
          const sInY0 = rY0 + curbHeight;
          const sInY1 = rY1 + curbHeight;
          const sOutY0 = groundSurfY(out0.x, out0.z) + curbHeight;
          const sOutY1 = groundSurfY(out1.x, out1.z) + curbHeight;

          const sv0 = arcDist / 2.6;
          arcDist += segL;
          const sv1 = arcDist / 2.6;

          // Curved sidewalk top slab (CCW facing +Y: in0 -> out0 -> out1, in0 -> out1 -> in1)
          swPositions.push(
            in0.x, sInY0, in0.z,
            out0.x, sOutY0, out0.z,
            out1.x, sOutY1, out1.z,
            in0.x, sInY0, in0.z,
            out1.x, sOutY1, out1.z,
            in1.x, sInY1, in1.z
          );
          swUvs.push(0, sv0, 1, sv0, 1, sv1, 0, sv0, 1, sv1, 0, sv1);
          for (let v = 0; v < 6; v++) swNormals.push(0, 1, 0);

          // Tangent & outward normal along curved corner
          const tdx = (in1.x - in0.x) / segL;
          const tdz = (in1.z - in0.z) / segL;
          const outNx = -tdz;
          const outNz = tdx;
          const curbCol = fillet.paintedCurb ? (s % 2 === 0 ? curbYellow : curbBlack) : curbConcrete;

          // Curved inner curb wall + subtle 0.45m outer ground-sealing toe
          curbPositions.push(
            in0.x, rY0 - 0.02, in0.z, in1.x, rY1 - 0.02, in1.z, in1.x, sInY1, in1.z,
            in0.x, rY0 - 0.02, in0.z, in1.x, sInY1, in1.z, in0.x, sInY0, in0.z,
            out1.x + outNx * 0.2, sOutY1 - 0.45, out1.z + outNz * 0.2,
            out0.x + outNx * 0.2, sOutY0 - 0.45, out0.z + outNz * 0.2,
            out0.x, sOutY0, out0.z,
            out1.x + outNx * 0.2, sOutY1 - 0.45, out1.z + outNz * 0.2,
            out0.x, sOutY0, out0.z,
            out1.x, sOutY1, out1.z
          );
          for (let v = 0; v < 6; v++) curbNormals.push(-outNx, 0, -outNz);
          for (let v = 0; v < 6; v++) curbNormals.push(outNx, 0.3, outNz);
          pushCurbColor(6, curbCol);
          pushCurbColor(6, curbConcrete);
        }
      } else {
        // Subtle 0.45m beveled asphalt edge toe around non-sidewalk rounded corners
        for (let s = 0; s < arc.length - 1; s++) {
          const p0 = arc[s];
          const p1 = arc[s + 1];
          const segL = Math.hypot(p1.x - p0.x, p1.z - p0.z);
          if (segL < 0.08) continue;
          const outNx = -(p1.z - p0.z) / segL;
          const outNz = (p1.x - p0.x) / segL;
          const y0 = groundSurfY(p0.x, p0.z);
          const y1 = groundSurfY(p1.x, p1.z);
          curbPositions.push(
            p1.x + outNx * 0.22, y1 - 0.45, p1.z + outNz * 0.22,
            p0.x + outNx * 0.22, y0 - 0.45, p0.z + outNz * 0.22,
            p0.x, y0, p0.z,
            p1.x + outNx * 0.22, y1 - 0.45, p1.z + outNz * 0.22,
            p0.x, y0, p0.z,
            p1.x, y1, p1.z
          );
          for (let v = 0; v < 6; v++) curbNormals.push(outNx, 0.35, outNz);
          pushCurbColor(6, toeColor(surface));
          const out = { x: outNx, z: outNz };
          pushShoulder(p0, p1, out, out, s * 0.05, (s + 1) * 0.05);
        }
      }
    }

    // Emit ONE clean DPWH Yellow Box Junction STRICTLY inscribed inside real major 3+ arm crossing asphalt!
    if (node.isMajorJunction && node.arms.length >= 3 && node.minSweepRad >= 1.0 && node.inscribedRadius >= 4.2) {
      // Align box to the widest arm so lines run parallel to the main avenue!
      let refArm = node.arms[0];
      for (const a of node.arms) {
        if (a.halfW > refArm.halfW) refArm = a;
      }
      const maxInscribedHalf = (node.inscribedRadius - 0.75) / Math.SQRT2;
      const hs = Math.min(4.6, Math.min(node.maxHalfW * 0.76, maxInscribedHalf));
      if (hs >= 2.2) {
        pushYellowBox(
          cx,
          cy + 0.032,
          cz,
          refArm.dirX,
          refArm.dirZ,
          -refArm.dirZ,
          refArm.dirX,
          hs,
          (vx, vz) => groundSurfY(vx, vz) + 0.032
        );
      }
    }
  }

  // B. Emit Strictly Trimmed, Non-Overlapping Ground Road Edges!
  for (let eIdx = 0; eIdx < solvedGraph.edges.length; eIdx++) {
    const edge = solvedGraph.edges[eIdx];
    const pts = edge.trimmedPts;
    if (pts.length < 2 || edge.trimmedLen < 0.02 || edge.source.isBridgeStub) continue;

    const src = edge.source;
    const {
      roadId,
      cls,
      surface,
      isOneWay,
      isRamp,
      width,
      halfW,
      sidewalkW,
      tint,
      hasLamps,
      hasCrosswalk,
      hasTrafficLight,
      centerStyle,
      multiLane,
    } = src;
    const swOuterW = halfW + sidewalkW;
    const { positions, normals, uvs, colors } = surfaces[surface];
    surfaceTint(surface, tint, roadId, c);
    // Back streets here are not lined, and nobody paints gravel
    const isPainted = cls !== 'residential' && surface !== 'unpaved';

    const n = pts.length;
    const leftX = new Float64Array(n);
    const leftZ = new Float64Array(n);
    const leftY = new Float64Array(n);
    const rightX = new Float64Array(n);
    const rightZ = new Float64Array(n);
    const rightY = new Float64Array(n);
    const centerY = new Float64Array(n);
    const swLeftOutX = new Float64Array(n);
    const swLeftOutZ = new Float64Array(n);
    const swRightOutX = new Float64Array(n);
    const swRightOutZ = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const p = pts[i];
      let nx = 0;
      let nz = 0;
      let miterScale = 1.0;

      if (i === 0) {
        const dx = pts[1].x - p.x;
        const dz = pts[1].z - p.z;
        const l = Math.hypot(dx, dz) || 1;
        nx = -dz / l;
        nz = dx / l;
      } else if (i === n - 1) {
        const dx = p.x - pts[i - 1].x;
        const dz = p.z - pts[i - 1].z;
        const l = Math.hypot(dx, dz) || 1;
        nx = -dz / l;
        nz = dx / l;
      } else {
        const dx1 = p.x - pts[i - 1].x, dz1 = p.z - pts[i - 1].z;
        const l1 = Math.hypot(dx1, dz1) || 1;
        const n1x = -dz1 / l1, n1z = dx1 / l1;
        const dx2 = pts[i + 1].x - p.x, dz2 = pts[i + 1].z - p.z;
        const l2 = Math.hypot(dx2, dz2) || 1;
        const n2x = -dz2 / l2, n2z = dx2 / l2;

        let mx = n1x + n2x;
        let mz = n1z + n2z;
        const mLen = Math.hypot(mx, mz);
        if (mLen < 0.05) {
          nx = n1x;
          nz = n1z;
        } else {
          mx /= mLen;
          mz /= mLen;
          const dot = mx * n1x + mz * n1z;
          miterScale = Math.min(1.25, 1 / Math.max(0.62, dot));
          nx = mx;
          nz = mz;
        }
      }

      // Note: nx = -dz/l, nz = dx/l points RIGHT of travel direction (+perp); -nx, -nz points LEFT!
      // Wait: keep exact same leftX/rightX convention as asphalt ribbon winding below!
      leftX[i] = p.x + nx * halfW * miterScale;
      leftZ[i] = p.z + nz * halfW * miterScale;
      rightX[i] = p.x - nx * halfW * miterScale;
      rightZ[i] = p.z - nz * halfW * miterScale;
      centerY[i] = groundSurfY(p.x, p.z);
      leftY[i] = groundSurfY(leftX[i], leftZ[i]);
      rightY[i] = groundSurfY(rightX[i], rightZ[i]);

      if (sidewalkW > 0) {
        const rawLOutX = p.x + nx * swOuterW * miterScale;
        const rawLOutZ = p.z + nz * swOuterW * miterScale;
        const rawROutX = p.x - nx * swOuterW * miterScale;
        const rawROutZ = p.z - nz * swOuterW * miterScale;
        const clampedL = clampSidewalkOuterPoint(leftX[i], leftZ[i], rawLOutX, rawLOutZ, footprints, roadId, roadClearanceSegs);
        const clampedR = clampSidewalkOuterPoint(rightX[i], rightZ[i], rawROutX, rawROutZ, footprints, roadId, roadClearanceSegs);
        swLeftOutX[i] = clampedL.x;
        swLeftOutZ[i] = clampedL.z;
        swRightOutX[i] = clampedR.x;
        swRightOutZ[i] = clampedR.z;
      } else {
        swLeftOutX[i] = leftX[i];
        swLeftOutZ[i] = leftZ[i];
        swRightOutX[i] = rightX[i];
        swRightOutZ[i] = rightZ[i];
      }
    }

    // Pin exact edge boundary vertices to solved NodeArm points so edge joins junction polygon with 0.00mm gap!
    const startNode = solvedGraph.nodes[edge.startNodeId];
    const endNode = solvedGraph.nodes[edge.endNodeId];
    const startArm = startNode?.arms.find((a) => a.edgeId === edge.edgeId && a.isStart);
    const endArm = endNode?.arms.find((a) => a.edgeId === edge.edgeId && !a.isStart);
    if (startArm && edge.trimStart > 0.1) {
      // Looking outward along startArm: rightPt is (-dirZ, +dirX) == +nx (leftX[0] in our variable naming!), leftPt is -nx (rightX[0])!
      leftX[0] = startArm.rightPt.x;
      leftZ[0] = startArm.rightPt.z;
      leftY[0] = groundSurfY(leftX[0], leftZ[0]);
      rightX[0] = startArm.leftPt.x;
      rightZ[0] = startArm.leftPt.z;
      rightY[0] = groundSurfY(rightX[0], rightZ[0]);
      if (sidewalkW > 0) {
        const cL = clampSidewalkOuterPoint(leftX[0], leftZ[0], startArm.swRightPt.x, startArm.swRightPt.z, footprints, roadId, roadClearanceSegs);
        const cR = clampSidewalkOuterPoint(rightX[0], rightZ[0], startArm.swLeftPt.x, startArm.swLeftPt.z, footprints, roadId, roadClearanceSegs);
        swLeftOutX[0] = cL.x; swLeftOutZ[0] = cL.z;
        swRightOutX[0] = cR.x; swRightOutZ[0] = cR.z;
      }
    }
    if (endArm && edge.trimEnd > 0.1) {
      // Looking outward from endNode is -dir of edge, so endArm.leftPt is edge's right side (leftX[n-1]) and endArm.rightPt is edge's left side (rightX[n-1])!
      const last = n - 1;
      leftX[last] = endArm.leftPt.x;
      leftZ[last] = endArm.leftPt.z;
      leftY[last] = groundSurfY(leftX[last], leftZ[last]);
      rightX[last] = endArm.rightPt.x;
      rightZ[last] = endArm.rightPt.z;
      rightY[last] = groundSurfY(rightX[last], rightZ[last]);
      if (sidewalkW > 0) {
        const cL = clampSidewalkOuterPoint(leftX[last], leftZ[last], endArm.swLeftPt.x, endArm.swLeftPt.z, footprints, roadId, roadClearanceSegs);
        const cR = clampSidewalkOuterPoint(rightX[last], rightZ[last], endArm.swRightPt.x, endArm.swRightPt.z, footprints, roadId, roadClearanceSegs);
        swLeftOutX[last] = cL.x; swLeftOutZ[last] = cL.z;
        swRightOutX[last] = cR.x; swRightOutZ[last] = cR.z;
      }
    }

    let distSinceLamp = 14;
    let distSincePalm = 26;
    let distSinceShed = 55;
    let distSinceBillboard = 110;
    let distSinceGantry = 140;
    let distSinceBush = 18;
    let distSinceArrow = 16;
    let distSinceManhole = 16;
    let distSinceDrain = 10;
    let distSinceCatEye = 6;
    let distSinceBollard = 4;
    let distSinceSign = 35;

    const gPaintY = (vx: number, vz: number, extra = 0.026) => groundSurfY(vx, vz) + extra;

    const hasStartCross = hasCrosswalk && !isRamp && edge.startIsJunction && edge.trimmedLen > 14;
    const hasEndCross = hasCrosswalk && !isRamp && edge.endIsJunction && edge.trimmedLen > 14;

    // 4. Zebra Crosswalks + Stop Lines + 3D Traffic Signals (STRICTLY on real non-acute crossing entrances!)
    const emitCrosswalkAt = (isStart: boolean) => {
      // Sample along the whole edge: the first segment may be only a few centimeters long
      const { x: cx, z: cz, dirX: ux, dirZ: uz } = samplePointAtDist(pts, isStart ? 2.2 : edge.trimmedLen - 2.2);
      if (!tileOwnsPoint(cx, cz, tileFrac)) return;
      const perpX = -uz;
      const perpZ = ux;
      const cy = gPaintY(cx, cz, 0.032);
      const stripeSpan = Math.max(2.4, width - 1.6);
      const stripeCount = Math.max(3, Math.floor(stripeSpan / 1.3));
      const barLen = 1.85;
      for (let s = 0; s < stripeCount; s++) {
        const frac = stripeCount === 1 ? 0 : (s / (stripeCount - 1) - 0.5) * stripeSpan;
        const bx = cx + perpX * frac, bz = cz + perpZ * frac;
        pushStripeQuad(dashPositions, dashColors, bx - ux * (barLen * 0.5), cy, bz - uz * (barLen * 0.5), bx + ux * (barLen * 0.5), cy, bz + uz * (barLen * 0.5), perpX * 0.21, perpZ * 0.21, whiteLine, (vx, vz) => gPaintY(vx, vz, 0.032));
      }
      const stopDir = isStart ? 1 : -1;
      const stx = cx + ux * (barLen * 0.5 + 1.15) * stopDir;
      const stz = cz + uz * (barLen * 0.5 + 1.15) * stopDir;
      pushStripeQuad(dashPositions, dashColors, stx - perpX * (halfW - 0.45), cy, stz - perpZ * (halfW - 0.45), stx + perpX * (halfW - 0.45), cy, stz + perpZ * (halfW - 0.45), ux * 0.22, uz * 0.22, whiteLine, (vx, vz) => gPaintY(vx, vz, 0.032));

      if (hasTrafficLight && trafficLights.length < maxTrafficLightsPerTile) {
        const side = isStart ? 1 : -1;
        const tlx = stx + perpX * (halfW + 0.85) * side;
        const tlz = stz + perpZ * (halfW + 0.85) * side;
        if (!isInsideAnyBuilding(tlx, tlz, footprints, 0.5) && !isPointOnOtherRoad(tlx, tlz, roadId, 0, roadClearanceSegs, 0.5)) {
          trafficLights.push({ x: tlx, y: getY(tlx, tlz), z: tlz, rot: Math.atan2(-ux * side, -uz * side) - Math.PI / 2 });
        }
      }
    };
    if (hasStartCross) emitCrosswalkAt(true);
    if (hasEndCross) emitCrosswalkAt(false);

    for (let i = 0; i < n - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      if (!tileOwnsPoint((a.x + b.x) * 0.5, (a.z + b.z) * 0.5, tileFrac)) continue;

      const ya = centerY[i];
      const yb = centerY[i + 1];
      const lYa = leftY[i];
      const lYb = leftY[i + 1];
      const rYa = rightY[i];
      const rYb = rightY[i + 1];
      const v0 = edge.trimmedCumDist[i] / SURFACE_LENGTH_M[surface];
      const v1 = edge.trimmedCumDist[i + 1] / SURFACE_LENGTH_M[surface];

      // 1. Non-Overlapping Dual-Half Terrain-Conforming Asphalt Ribbon
      positions.push(
        leftX[i], lYa, leftZ[i],
        leftX[i + 1], lYb, leftZ[i + 1],
        a.x, ya, a.z,
        a.x, ya, a.z,
        leftX[i + 1], lYb, leftZ[i + 1],
        b.x, yb, b.z,
        a.x, ya, a.z,
        b.x, yb, b.z,
        rightX[i], rYa, rightZ[i],
        rightX[i], rYa, rightZ[i],
        b.x, yb, b.z,
        rightX[i + 1], rYb, rightZ[i + 1]
      );
      uvs.push(
        0, v0, 0, v1, 0.5, v0, 0.5, v0, 0, v1, 0.5, v1,
        0.5, v0, 0.5, v1, 1, v0, 1, v0, 0.5, v1, 1, v1
      );
      for (let v = 0; v < 12; v++) {
        normals.push(0, 1, 0);
        colors.push(c.r, c.g, c.b);
      }

      const ux = dx / len;
      const uz = dz / len;
      const perpX = -uz;
      const perpZ = ux;

      // 2. Sidewalks + DPWH Painted Curbs (join flush to curved corner sidewalk fillets at both ends!)
      if (sidewalkW > 0) {
        const usePaintedCurb = cls === 'trunk' || cls === 'primary' || cls === 'secondary' || isOneWay;
        const subCount = Math.max(1, Math.ceil(len / (usePaintedCurb ? 2.1 : 4.2)));
        const lerp = (vA: number, vB: number, t: number) => vA + (vB - vA) * t;

        for (let sub = 0; sub < subCount; sub++) {
          const t0 = sub / subCount;
          const t1 = (sub + 1) / subCount;
          const subStart = edge.trimmedCumDist[i] + len * t0;
          const subEnd = edge.trimmedCumDist[i] + len * t1;
          const nearJunc =
            (edge.startIsJunction && subStart < 14) ||
            (edge.endIsJunction && edge.trimmedLen - subEnd < 14);
          const innerCurbCol =
            usePaintedCurb && (nearJunc || isOneWay || cls === 'trunk' || cls === 'primary')
              ? Math.floor(subStart / 2.0) % 2 === 0
                ? curbYellow
                : curbBlack
              : curbConcrete;

          const lIn0x = lerp(leftX[i], leftX[i + 1], t0), lIn0z = lerp(leftZ[i], leftZ[i + 1], t0);
          const lIn1x = lerp(leftX[i], leftX[i + 1], t1), lIn1z = lerp(leftZ[i], leftZ[i + 1], t1);
          const lOut0x = lerp(swLeftOutX[i], swLeftOutX[i + 1], t0), lOut0z = lerp(swLeftOutZ[i], swLeftOutZ[i + 1], t0);
          const lOut1x = lerp(swLeftOutX[i], swLeftOutX[i + 1], t1), lOut1z = lerp(swLeftOutZ[i], swLeftOutZ[i + 1], t1);

          const rIn0x = lerp(rightX[i], rightX[i + 1], t0), rIn0z = lerp(rightZ[i], rightZ[i + 1], t0);
          const rIn1x = lerp(rightX[i], rightX[i + 1], t1), rIn1z = lerp(rightZ[i], rightZ[i + 1], t1);
          const rOut0x = lerp(swRightOutX[i], swRightOutX[i + 1], t0), rOut0z = lerp(swRightOutZ[i], swRightOutZ[i + 1], t0);
          const rOut1x = lerp(swRightOutX[i], swRightOutX[i + 1], t1), rOut1z = lerp(swRightOutZ[i], swRightOutZ[i + 1], t1);

          const sv0 = subStart / 2.6;
          const sv1 = subEnd / 2.6;

          if (Math.hypot(lOut0x - lIn0x, lOut0z - lIn0z) > 0.22 || Math.hypot(lOut1x - lIn1x, lOut1z - lIn1z) > 0.22) {
            const lInY0 = groundSurfY(lIn0x, lIn0z);
            const lInY1 = groundSurfY(lIn1x, lIn1z);
            const lSy0 = lInY0 + curbHeight;
            const lSy1 = lInY1 + curbHeight;
            const lOutY0 = groundSurfY(lOut0x, lOut0z) + curbHeight;
            const lOutY1 = groundSurfY(lOut1x, lOut1z) + curbHeight;

            swPositions.push(
              lOut0x, lOutY0, lOut0z, lOut1x, lOutY1, lOut1z, lIn0x, lSy0, lIn0z,
              lIn0x, lSy0, lIn0z, lOut1x, lOutY1, lOut1z, lIn1x, lSy1, lIn1z
            );
            swUvs.push(1, sv0, 1, sv1, 0, sv0, 0, sv0, 1, sv1, 0, sv1);
            for (let v = 0; v < 6; v++) swNormals.push(0, 1, 0);

            curbPositions.push(
              lIn0x, lInY0 - 0.02, lIn0z, lIn1x, lInY1 - 0.02, lIn1z, lIn1x, lSy1, lIn1z,
              lIn0x, lInY0 - 0.02, lIn0z, lIn1x, lSy1, lIn1z, lIn0x, lSy0, lIn0z,
              lOut0x + perpX * 0.22, lOutY0 - 0.45, lOut0z + perpZ * 0.22,
              lOut1x + perpX * 0.22, lOutY1 - 0.45, lOut1z + perpZ * 0.22,
              lOut1x, lOutY1, lOut1z,
              lOut0x + perpX * 0.22, lOutY0 - 0.45, lOut0z + perpZ * 0.22,
              lOut1x, lOutY1, lOut1z,
              lOut0x, lOutY0, lOut0z
            );
            for (let v = 0; v < 6; v++) curbNormals.push(-perpX, 0, -perpZ);
            for (let v = 0; v < 6; v++) curbNormals.push(perpX, 0.3, perpZ);
            pushCurbColor(6, innerCurbCol);
            pushCurbColor(6, curbConcrete);
          }

          if (Math.hypot(rOut0x - rIn0x, rOut0z - rIn0z) > 0.22 || Math.hypot(rOut1x - rIn1x, rOut1z - rIn1z) > 0.22) {
            const rInY0 = groundSurfY(rIn0x, rIn0z);
            const rInY1 = groundSurfY(rIn1x, rIn1z);
            const rSy0 = rInY0 + curbHeight;
            const rSy1 = rInY1 + curbHeight;
            const rOutY0 = groundSurfY(rOut0x, rOut0z) + curbHeight;
            const rOutY1 = groundSurfY(rOut1x, rOut1z) + curbHeight;

            swPositions.push(
              rIn0x, rSy0, rIn0z, rIn1x, rSy1, rIn1z, rOut0x, rOutY0, rOut0z,
              rOut0x, rOutY0, rOut0z, rIn1x, rSy1, rIn1z, rOut1x, rOutY1, rOut1z
            );
            swUvs.push(0, sv0, 0, sv1, 1, sv0, 1, sv0, 0, sv1, 1, sv1);
            for (let v = 0; v < 6; v++) swNormals.push(0, 1, 0);

            curbPositions.push(
              rIn1x, rInY1 - 0.02, rIn1z, rIn0x, rInY0 - 0.02, rIn0z, rIn0x, rSy0, rIn0z,
              rIn1x, rInY1 - 0.02, rIn1z, rIn0x, rSy0, rIn0z, rIn1x, rSy1, rIn1z,
              rOut1x - perpX * 0.22, rOutY1 - 0.45, rOut1z - perpZ * 0.22,
              rOut0x - perpX * 0.22, rOutY0 - 0.45, rOut0z - perpZ * 0.22,
              rOut0x, rOutY0, rOut0z,
              rOut1x - perpX * 0.22, rOutY1 - 0.45, rOut1z - perpZ * 0.22,
              rOut0x, rOutY0, rOut0z,
              rOut1x, rOutY1, rOut1z
            );
            for (let v = 0; v < 6; v++) curbNormals.push(perpX, 0, perpZ);
            for (let v = 0; v < 6; v++) curbNormals.push(-perpX, 0.3, -perpZ);
            pushCurbColor(6, innerCurbCol);
            pushCurbColor(6, curbConcrete);
          }
        }
      } else {
        // Subtle 0.45m beveled asphalt edge toe for non-sidewalk ground roads (motorway/ramps)
        for (const sign of [1, -1]) {
          const eX0 = sign > 0 ? leftX[i] : rightX[i];
          const eZ0 = sign > 0 ? leftZ[i] : rightZ[i];
          const eX1 = sign > 0 ? leftX[i + 1] : rightX[i + 1];
          const eZ1 = sign > 0 ? leftZ[i + 1] : rightZ[i + 1];
          const eYa = sign > 0 ? lYa : rYa;
          const eYb = sign > 0 ? lYb : rYb;
          const bX0 = eX0 + perpX * 0.25 * sign, bZ0 = eZ0 + perpZ * 0.25 * sign;
          const bX1 = eX1 + perpX * 0.25 * sign, bZ1 = eZ1 + perpZ * 0.25 * sign;
          if (sign > 0) {
            curbPositions.push(bX0, eYa - 0.45, bZ0, bX1, eYb - 0.45, bZ1, eX1, eYb, eZ1, bX0, eYa - 0.45, bZ0, eX1, eYb, eZ1, eX0, eYa, eZ0);
          } else {
            curbPositions.push(bX1, eYb - 0.45, bZ1, bX0, eYa - 0.45, bZ0, eX0, eYa, eZ0, bX1, eYb - 0.45, bZ1, eX0, eYa, eZ0, eX1, eYb, eZ1);
          }
          for (let v = 0; v < 6; v++) curbNormals.push(perpX * sign, 0.35, perpZ * sign);
          pushCurbColor(6, toeColor(surface));
          const out = { x: perpX * sign, z: perpZ * sign };
          const v = edge.trimmedCumDist[i] / 8;
          if (!isRamp) pushShoulder({ x: eX0, z: eZ0 }, { x: eX1, z: eZ1 }, out, out, v, v + len / 8);
        }
      }

      // Cracks, repairs, oil and dust, scattered by position so they stay put when the tile is rebuilt
      const dice = (n: number) => Math.abs(Math.sin(a.x * 12.9898 + a.z * 78.233 + n * 37.719) * 43758.5453) % 1;
      if (surface !== 'unpaved' && !isRamp && len > 3 && dice(1) < 0.75) {
        const kind = Math.floor(dice(2) * WEAR.length);
        const { size, asphaltOnly, turn } = WEAR[kind];
        const scale = 0.75 + dice(3) * 0.6;
        const [halfAcross, halfAlong] = [(size[0] * scale) / 2, (size[1] * scale) / 2];
        const reach = Math.hypot(halfAcross, halfAlong);
        const room = halfW - (turn ? reach : halfAcross) - 0.15;
        if (room > 0 && !(asphaltOnly && surface === 'concrete')) {
          const angle = turn ? dice(4) * 6.283 : 0;
          const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
          const side = (dice(5) * 2 - 1) * room;
          const [mx, mz] = [a.x + dx * 0.5 + perpX * side, a.z + dz * 0.5 + perpZ * side];
          const [col, row] = [kind % 4, Math.floor(kind / 4)];
          wearMarks.add(([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]) => {
            const [across, along] = [u * halfAcross * cos - v * halfAlong * sin, u * halfAcross * sin + v * halfAlong * cos];
            const [x, z] = [mx + perpX * across + ux * along, mz + perpZ * across + uz * along];
            return [x, groundSurfY(x, z) + 0.012, z, (col + 0.5 + u * 0.48) / 4, 1 - (row + 0.5 - v * 0.48) / 2];
          }));
        }
      }

      // 3. Clean Shoulder Edge Stripes + Stop-Line-Trimmed Centerlines & Lane Dashes!
      const markStartMin = hasStartCross ? 4.4 : 0;
      const markEndMax = hasEndCross ? edge.trimmedLen - 4.4 : edge.trimmedLen;
      const segStartDist = edge.trimmedCumDist[i];
      const segEndDist = edge.trimmedCumDist[i + 1];
      const m0 = Math.max(segStartDist, markStartMin);
      const m1 = Math.min(segEndDist, markEndMax);

      // Links of a few meters inside a junction cluster are bare asphalt: line fragments there are only clutter
      const isClusterLink = edge.trimmedLen < 9 && startNode.arms.length >= 3 && endNode.arms.length >= 3;

      // Shoulder edge lines stop right at crosswalk approaches so they never cut through zebra bars
      const edgeInset = Math.max(0.28, halfW - 0.34);
      if (isPainted && m1 - m0 > 0.25 && !isClusterLink) {
        const et0 = (m0 - segStartDist) / len;
        const et1 = (m1 - segStartDist) / len;
        const maX = a.x + dx * et0, maZ = a.z + dz * et0;
        const mbX = a.x + dx * et1, mbZ = a.z + dz * et1;
        for (const sign of [-1, 1]) {
          const ex0 = maX + perpX * edgeInset * sign, ez0 = maZ + perpZ * edgeInset * sign;
          const ex1 = mbX + perpX * edgeInset * sign, ez1 = mbZ + perpZ * edgeInset * sign;
          pushStripeQuad(dashPositions, dashColors, ex0, ya, ez0, ex1, yb, ez1, perpX * 0.08, perpZ * 0.08, edgeLine, (vx, vz) => gPaintY(vx, vz, 0.024));
        }
      }

      const emitEdgeDashes = (latOffset: number, lineHalfW: number, col: THREE.Color) => {
        if (m1 - m0 < 0.35) return;
        const period = 7.4;
        const dashLen = 3.0;
        const ox = perpX * latOffset, oz = perpZ * latOffset;
        const firstPeriod = Math.floor(m0 / period) * period;
        for (let pStart = firstPeriod; pStart < m1; pStart += period) {
          const d0 = Math.max(m0, pStart);
          const d1 = Math.min(m1, pStart + dashLen);
          if (d1 - d0 < 0.35) continue;
          const t0 = (d0 - segStartDist) / len;
          const t1 = (d1 - segStartDist) / len;
          pushStripeQuad(
            dashPositions, dashColors,
            a.x + dx * t0 + ox, ya, a.z + dz * t0 + oz,
            a.x + dx * t1 + ox, yb, a.z + dz * t1 + oz,
            perpX * lineHalfW, perpZ * lineHalfW, col,
            (vx, vz) => gPaintY(vx, vz, 0.028)
          );
        }
      };

      if (isPainted && !isRamp && m1 - m0 > 0.25 && !isClusterLink) {
        const et0 = (m0 - segStartDist) / len;
        const et1 = (m1 - segStartDist) / len;
        const maX = a.x + dx * et0, maZ = a.z + dz * et0;
        const mbX = a.x + dx * et1, mbZ = a.z + dz * et1;
        if (!isOneWay && centerStyle === 'double_yellow') {
          for (const sign of [-1, 1]) {
            const ox = perpX * 0.2 * sign, oz = perpZ * 0.2 * sign;
            pushStripeQuad(dashPositions, dashColors, maX + ox, ya, maZ + oz, mbX + ox, yb, mbZ + oz, perpX * 0.085, perpZ * 0.085, yellowLine, (vx, vz) => gPaintY(vx, vz, 0.028));
          }
          if (multiLane && halfW >= 4.6) {
            emitEdgeDashes(halfW * 0.5, 0.085, whiteLine);
            emitEdgeDashes(-halfW * 0.5, 0.085, whiteLine);
          }
        } else if (isOneWay) {
          if (halfW >= 4.4) {
            emitEdgeDashes(halfW * 0.34, 0.09, whiteLine);
            emitEdgeDashes(-halfW * 0.34, 0.09, whiteLine);
          } else if (halfW >= 3.1) {
            emitEdgeDashes(0, 0.095, whiteLine);
          }
        } else if (centerStyle === 'dashed_white') {
          emitEdgeDashes(0, 0.1, whiteLine);
        }
      }

      const segMidX = (a.x + b.x) * 0.5;
      const segMidZ = (a.z + b.z) * 0.5;

      // 5. Street-View Pavement Details: RHD Lane Arrows, Manholes & Gutter Storm Drains (strictly clear of crosswalks!)
      const segMidDist = (segStartDist + segEndDist) * 0.5;
      const clearOfCrosswalk = segMidDist > markStartMin + 2.5 && segMidDist < markEndMax - 2.5;
      if (len > 4.0 && clearOfCrosswalk && surface !== 'unpaved') {
        const arrowSampleY = (vx: number, vz: number) => gPaintY(vx, vz, 0.028);
        const ironSampleY = (vx: number, vz: number) => gPaintY(vx, vz, 0.017);
        const slotSampleY = (vx: number, vz: number) => gPaintY(vx, vz, 0.021);
        const midY = gPaintY(segMidX, segMidZ, 0.028);

        distSinceArrow += len;
        if (isPainted && !isRamp && distSinceArrow >= 46) {
          distSinceArrow = 0;
          if (isOneWay) {
            if (halfW >= 3.2) {
              pushLaneArrow(segMidX + perpX * (halfW * 0.48), midY, segMidZ + perpZ * (halfW * 0.48), ux, uz, perpX, perpZ, arrowSampleY);
              pushLaneArrow(segMidX - perpX * (halfW * 0.48), midY, segMidZ - perpZ * (halfW * 0.48), ux, uz, perpX, perpZ, arrowSampleY);
            } else {
              pushLaneArrow(segMidX, midY, segMidZ, ux, uz, perpX, perpZ, arrowSampleY);
            }
          } else if (halfW >= 3.4) {
            pushLaneArrow(segMidX + perpX * (halfW * 0.5), midY, segMidZ + perpZ * (halfW * 0.5), ux, uz, perpX, perpZ, arrowSampleY);
            pushLaneArrow(segMidX - perpX * (halfW * 0.5), midY, segMidZ - perpZ * (halfW * 0.5), -ux, -uz, -perpX, -perpZ, arrowSampleY);
          }
        }

        distSinceManhole += len;
        if (distSinceManhole >= 46) {
          distSinceManhole = 0;
          const mSide = (roadId + i) % 2 === 0 ? 1 : -1;
          pushManhole(segMidX + perpX * (halfW * 0.42 * mSide), midY, segMidZ + perpZ * (halfW * 0.42 * mSide), ironSampleY);
        }

        distSinceDrain += len;
        if (distSinceDrain >= 26) {
          distSinceDrain = 0;
          for (const side of [-1, 1]) {
            const gx = segMidX + perpX * (halfW - 0.34) * side;
            const gz = segMidZ + perpZ * (halfW - 0.34) * side;
            pushStripeQuad(dashPositions, dashColors, gx - ux * 0.42, midY, gz - uz * 0.42, gx + ux * 0.42, midY, gz + uz * 0.42, perpX * 0.21, perpZ * 0.21, manholeRim, ironSampleY);
            for (const bar of [-0.24, 0, 0.24]) {
              pushStripeQuad(dashPositions, dashColors, gx + ux * (bar - 0.055), midY, gz + uz * (bar - 0.055), gx + ux * (bar + 0.055), midY, gz + uz * (bar + 0.055), perpX * 0.16, perpZ * 0.16, manholeIron, slotSampleY);
            }
          }
        }
      }

      // 6. Streetlights, Palms, Waiting Sheds, Billboards, Gantries, Bollards, Cat's Eyes, DPWH Signs & Bushes
      if (hasLamps && lamps.length < maxLampsPerTile) {
        distSinceLamp += len;
        if (distSinceLamp >= 34) {
          distSinceLamp = 0;
          const side = lamps.length % 2 === 0 ? 1 : -1;
          const lx = segMidX + perpX * (halfW + Math.max(1.05, sidewalkW * 0.72)) * side;
          const lz = segMidZ + perpZ * (halfW + Math.max(1.05, sidewalkW * 0.72)) * side;
          if (!isPointOnDrivableRoad(lx, lz, roadClearanceSegs, 0.55) && !isInsideAnyBuilding(lx, lz, footprints, 0.65)) {
            lamps.push({ x: lx, y: getY(lx, lz), z: lz, rot: Math.atan2(-ux * side, -uz * side) - Math.PI / 2 });
          }
        }
      }

      if ((cls === 'trunk' || cls === 'primary' || cls === 'secondary') && !isRamp && boulevardPalms.length < maxPalmsPerTile) {
        distSincePalm += len;
        if (distSincePalm >= 46) {
          distSincePalm = 0;
          const side = boulevardPalms.length % 2 === 0 ? -1 : 1;
          const px = segMidX + perpX * (halfW + 2.1) * side;
          const pz = segMidZ + perpZ * (halfW + 2.1) * side;
          if (!isInsideAnyBuilding(px, pz, footprints, 1.0) && !isPointOnDrivableRoad(px, pz, roadClearanceSegs, 0.6)) {
            boulevardPalms.push({ x: px, y: getY(px, pz), z: pz, scale: 0.85 + (boulevardPalms.length % 4) * 0.1, rot: (boulevardPalms.length * 1.7) % (Math.PI * 2) });
          }
        }
      }

      if ((cls === 'primary' || cls === 'secondary' || cls === 'trunk') && !isRamp && waitingSheds.length < maxShedsPerTile) {
        distSinceShed += len;
        if (distSinceShed >= 125) {
          distSinceShed = 0;
          const side = waitingSheds.length % 2 === 0 ? 1 : -1;
          const sx = segMidX + perpX * (halfW + 1.55) * side;
          const sz = segMidZ + perpZ * (halfW + 1.55) * side;
          if (!isInsideAnyBuilding(sx, sz, footprints, 1.8) && !isPointOnDrivableRoad(sx, sz, roadClearanceSegs, 0.5)) {
            waitingSheds.push({ x: sx, y: getY(sx, sz) + 0.35, z: sz, rot: Math.atan2(-perpX * side, -perpZ * side) });
          }
        }
      }

      if ((cls === 'motorway' || cls === 'trunk' || cls === 'primary') && !isRamp && billboards.length < maxBillboardsPerTile) {
        distSinceBillboard += len;
        if (distSinceBillboard >= 210) {
          distSinceBillboard = 0;
          const side = billboards.length % 2 === 0 ? -1 : 1;
          const bx = segMidX + perpX * (halfW + 3.2) * side;
          const bz = segMidZ + perpZ * (halfW + 3.2) * side;
          if (!isInsideAnyBuilding(bx, bz, footprints, 1.6) && !isPointOnDrivableRoad(bx, bz, roadClearanceSegs, 1.0)) {
            billboards.push({ x: bx, y: getY(bx, bz), z: bz, rot: Math.atan2(ux, uz) + (side > 0 ? 0.35 : -0.35) });
          }
        }
      }

      if ((cls === 'motorway' || cls === 'trunk') && !isRamp && halfW >= 4.2 && gantries.length < maxGantriesPerTile && len > 8) {
        distSinceGantry += len;
        if (distSinceGantry >= 240) {
          distSinceGantry = 0;
          gantries.push({ x: segMidX, y: getY(segMidX, segMidZ) + 0.25, z: segMidZ, rot: Math.atan2(ux, uz) });
        }
      }

      if (sidewalkW > 0 && bushes.length < maxBushesPerTile) {
        distSinceBush += len;
        if (distSinceBush >= 28) {
          distSinceBush = 0;
          const side = bushes.length % 2 === 0 ? 1 : -1;
          const bx = segMidX + perpX * (halfW + sidewalkW + 0.7) * side;
          const bz = segMidZ + perpZ * (halfW + sidewalkW + 0.7) * side;
          if (!isInsideAnyBuilding(bx, bz, footprints, 0.85) && !isPointOnDrivableRoad(bx, bz, roadClearanceSegs, 0.7)) {
            bushes.push({ x: bx, y: getY(bx, bz) + 0.15, z: bz, scale: 0.75 + (bushes.length % 4) * 0.16, rot: Math.atan2(ux, uz) });
          }
        }
      }

      if ((cls === 'motorway' || cls === 'trunk' || cls === 'primary') && catEyes.length < maxCatEyesPerTile) {
        distSinceCatEye += len;
        if (distSinceCatEye >= 12) {
          distSinceCatEye = 0;
          const rot = Math.atan2(ux, uz);
          if (!isOneWay) {
            catEyes.push({ x: segMidX, y: groundSurfY(segMidX, segMidZ) + 0.015, z: segMidZ, rot });
          } else {
            const cx = segMidX + perpX * (halfW - 0.34), cz = segMidZ + perpZ * (halfW - 0.34);
            catEyes.push({ x: cx, y: groundSurfY(cx, cz) + 0.015, z: cz, rot });
          }
        }
      }

      if (sidewalkW > 0 && (cls === 'trunk' || cls === 'primary' || cls === 'secondary') && bollards.length < maxBollardsPerTile) {
        distSinceBollard += len;
        if (distSinceBollard >= 8.5) {
          distSinceBollard = 0;
          const side = bollards.length % 2 === 0 ? 1 : -1;
          const bx = segMidX + perpX * (halfW + 0.32) * side;
          const bz = segMidZ + perpZ * (halfW + 0.32) * side;
          if (!isInsideAnyBuilding(bx, bz, footprints, 0.45) && !isPointOnDrivableRoad(bx, bz, roadClearanceSegs, 0.1)) {
            bollards.push({ x: bx, y: groundSurfY(bx, bz) + curbHeight, z: bz });
          }
        }
      }

      if (sidewalkW > 0 && !isRamp && roadSigns.length < maxSignsPerTile) {
        distSinceSign += len;
        if (distSinceSign >= 62) {
          distSinceSign = 0;
          const side = roadSigns.length % 2 === 0 ? -1 : 1;
          const sx = segMidX + perpX * (halfW + Math.max(0.95, sidewalkW * 0.65)) * side;
          const sz = segMidZ + perpZ * (halfW + Math.max(0.95, sidewalkW * 0.65)) * side;
          if (!isInsideAnyBuilding(sx, sz, footprints, 0.55) && !isPointOnDrivableRoad(sx, sz, roadClearanceSegs, 0.45)) {
            roadSigns.push({ x: sx, y: groundSurfY(sx, sz) + curbHeight, z: sz, rot: Math.atan2(ux, uz) + (side < 0 ? Math.PI : 0), kind: roadSigns.length % 2 === 0 ? 'warning' : 'regulatory' });
          }
        }
      }
    }
  }

  // C. Full 3D Elevated Skyways & River Bridges (Box-Girders, Auto-Connected Ramps, Jersey Guardrails & Piers!)
  for (let rIdx = 0; rIdx < elevatedRoads.length; rIdx++) {
    const road = elevatedRoads[rIdx];
    const {
      roadId,
      cls,
      style,
      isOneWay,
      isRamp,
      isSkyway,
      isBridge,
      baseLift: deckLift,
      halfW,
      sidewalkW,
      pts,
      ptY,
      cumDist,
      totalLen,
    } = road;
    const swOuterW = halfW + sidewalkW;
    const { positions, normals, uvs, colors } = surfaces[road.surface];
    surfaceTint(road.surface, style.tint, roadId, c);

    const leftX = new Float64Array(pts.length);
    const leftZ = new Float64Array(pts.length);
    const leftY = new Float64Array(pts.length);
    const rightX = new Float64Array(pts.length);
    const rightZ = new Float64Array(pts.length);
    const rightY = new Float64Array(pts.length);
    const swLeftOutX = new Float64Array(pts.length);
    const swLeftOutZ = new Float64Array(pts.length);
    const swRightOutX = new Float64Array(pts.length);
    const swRightOutZ = new Float64Array(pts.length);

    const microOffset = (roadId % 7) * 0.0012;
    // Exact terrain-conforming surface height on ground roads; flat engineered deck on elevated Skyways/bridges!
    const sampleDeckY = (vx: number, vz: number, lift: number, flatY: number): number => {
      if (lift <= 0.05) {
        return getY(vx, vz) + style.y + microOffset;
      }
      if (lift >= 1.2) {
        return flatY;
      }
      const blend = (lift - 0.05) / 1.15;
      const groundY = getY(vx, vz) + style.y + microOffset + lift;
      return groundY + (flatY - groundY) * blend;
    };

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      let nx = 0;
      let nz = 0;
      let miterScale = 1.0;

      if (i === 0) {
        const dx = pts[1].x - p.x;
        const dz = pts[1].z - p.z;
        const l = Math.hypot(dx, dz) || 1;
        nx = -dz / l;
        nz = dx / l;
      } else if (i === pts.length - 1) {
        const dx = p.x - pts[i - 1].x;
        const dz = p.z - pts[i - 1].z;
        const l = Math.hypot(dx, dz) || 1;
        nx = -dz / l;
        nz = dx / l;
      } else {
        const dx1 = p.x - pts[i - 1].x;
        const dz1 = p.z - pts[i - 1].z;
        const l1 = Math.hypot(dx1, dz1) || 1;
        const n1x = -dz1 / l1, n1z = dx1 / l1;

        const dx2 = pts[i + 1].x - p.x;
        const dz2 = pts[i + 1].z - p.z;
        const l2 = Math.hypot(dx2, dz2) || 1;
        const n2x = -dz2 / l2, n2z = dx2 / l2;

        let mx = n1x + n2x;
        let mz = n1z + n2z;
        const mLen = Math.hypot(mx, mz);
        if (mLen < 0.05) {
          nx = n1x;
          nz = n1z;
          miterScale = 1.0;
        } else {
          mx /= mLen;
          mz /= mLen;
          const dot = mx * n1x + mz * n1z;
          miterScale = Math.min(1.28, 1 / Math.max(0.6, dot));
          nx = mx;
          nz = mz;
        }
      }

      leftX[i] = p.x + nx * halfW * miterScale;
      leftZ[i] = p.z + nz * halfW * miterScale;
      rightX[i] = p.x - nx * halfW * miterScale;
      rightZ[i] = p.z - nz * halfW * miterScale;
      leftY[i] = sampleDeckY(leftX[i], leftZ[i], road.lifts[i], ptY[i]);
      rightY[i] = sampleDeckY(rightX[i], rightZ[i], road.lifts[i], ptY[i]);

      if (sidewalkW > 0) {
        const rawLOutX = p.x + nx * swOuterW * miterScale;
        const rawLOutZ = p.z + nz * swOuterW * miterScale;
        const rawROutX = p.x - nx * swOuterW * miterScale;
        const rawROutZ = p.z - nz * swOuterW * miterScale;
        const clampedL = clampSidewalkOuterPoint(leftX[i], leftZ[i], rawLOutX, rawLOutZ, footprints, roadId, roadClearanceSegs);
        const clampedR = clampSidewalkOuterPoint(rightX[i], rightZ[i], rawROutX, rawROutZ, footprints, roadId, roadClearanceSegs);
        swLeftOutX[i] = clampedL.x;
        swLeftOutZ[i] = clampedL.z;
        swRightOutX[i] = clampedR.x;
        swRightOutZ[i] = clampedR.z;
      } else {
        swLeftOutX[i] = leftX[i];
        swLeftOutZ[i] = leftZ[i];
        swRightOutX[i] = rightX[i];
        swRightOutZ[i] = rightZ[i];
      }

      if (i > 0 && i < pts.length - 1) {
        const dx1 = p.x - pts[i - 1].x, dz1 = p.z - pts[i - 1].z;
        const dx2 = pts[i + 1].x - p.x, dz2 = pts[i + 1].z - p.z;
        const l1 = Math.hypot(dx1, dz1) || 1;
        const l2 = Math.hypot(dx2, dz2) || 1;
        if ((dx1 / l1) * (dx2 / l2) + (dz1 / l1) * (dz2 / l2) < 0.78) {
          if (!tileOwnsPoint(p.x, p.z, tileFrac)) continue;
          const capLift = road.lifts[i];
          const capCenterY = ptY[i];
          pushRoadCap(positions, normals, uvs, colors, p.x, capCenterY, p.z, halfW, c, (vx, vz) =>
            sampleDeckY(vx, vz, capLift, capCenterY)
          );
        }
      }
    }

    // Round end caps only fill bends. Where the road runs straight on, a cap would bulge past the narrower side.
    const lastIdx = pts.length - 1;
    for (const [endIdx, innerIdx] of [[0, 1], [lastIdx, lastIdx - 1]]) {
      const end = pts[endIdx];
      if (!tileOwnsPoint(end.x, end.z, tileFrac)) continue;
      // Bridge landings already meet a solved junction polygon edge to edge
      if (endIdx === 0 ? road.deckStart > 0 : road.deckEnd < totalLen) continue;
      if (continuesStraight(preparedRoads, road, end, pts[innerIdx])) continue;
      pushRoadCap(positions, normals, uvs, colors, end.x, ptY[endIdx], end.z, halfW, c, (vx, vz) =>
        sampleDeckY(vx, vz, road.lifts[endIdx], ptY[endIdx])
      );
    }

    const curbHeight = 0.13;
    const swTrim = halfW + 1.8;

    // Detect real crossing intersections at start/end so zebra crosswalks NEVER spawn on tile borders or mid-block curves!
    const startDx = pts[1].x - pts[0].x;
    const startDz = pts[1].z - pts[0].z;
    const startL = Math.hypot(startDx, startDz) || 1;
    const hasCrossStart = hasCrossingRoadAt(
      pts[0].x,
      pts[0].z,
      startDx / startL,
      startDz / startL,
      roadId,
      road.lifts[0],
      roadClearanceSegs,
      halfW + 7
    );

    const endDx = pts[pts.length - 1].x - pts[pts.length - 2].x;
    const endDz = pts[pts.length - 1].z - pts[pts.length - 2].z;
    const endL = Math.hypot(endDx, endDz) || 1;
    const hasCrossEnd = hasCrossingRoadAt(
      pts[pts.length - 1].x,
      pts[pts.length - 1].z,
      endDx / endL,
      endDz / endL,
      roadId,
      road.lifts[pts.length - 1],
      roadClearanceSegs,
      halfW + 7
    );

    let distSinceLamp = 14;
    let distSincePalm = 26;
    let distSinceShed = 55;
    let distSinceBillboard = 110;
    let distSinceGantry = 140;
    let distSinceBush = 18;
    let distSincePillar = 18;
    let distSinceArrow = 20;
    let distSinceManhole = 16;
    let distSinceDrain = 10;
    let distSinceCatEye = 6;
    let distSinceBollard = 4;
    let distSinceSign = 35;

    // Emit DPWH Yellow Box Junction inside major real intersections (terrain-conforming & cleanly above all ground road classes!)
    if ((cls === 'trunk' || cls === 'primary' || cls === 'secondary') && !isBridge && !isSkyway && !isRamp) {
      if (hasCrossStart) {
        const boxY = Math.max(ptY[0] + 0.04, getY(pts[0].x, pts[0].z) + 0.345);
        pushYellowBox(
          pts[0].x,
          boxY,
          pts[0].z,
          startDx / startL,
          startDz / startL,
          -startDz / startL,
          startDx / startL,
          halfW * 0.85,
          (vx, vz) => getY(vx, vz) + 0.345
        );
      }
      if (hasCrossEnd) {
        const last = pts.length - 1;
        const boxY = Math.max(ptY[last] + 0.04, getY(pts[last].x, pts[last].z) + 0.345);
        pushYellowBox(
          pts[last].x,
          boxY,
          pts[last].z,
          endDx / endL,
          endDz / endL,
          -endDz / endL,
          endDx / endL,
          halfW * 0.85,
          (vx, vz) => getY(vx, vz) + 0.345
        );
      }
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      if (!tileOwnsPoint((a.x + b.x) * 0.5, (a.z + b.z) * 0.5, tileFrac)) continue;
      const midDist = (cumDist[i] + cumDist[i + 1]) * 0.5;
      if (midDist < road.deckStart || midDist > road.deckEnd) continue;

      const ya = ptY[i];
      const yb = ptY[i + 1];
      const segLift = (road.lifts[i] + road.lifts[i + 1]) * 0.5;
      const v0 = cumDist[i] / SURFACE_LENGTH_M[road.surface];
      const v1 = cumDist[i + 1] / SURFACE_LENGTH_M[road.surface];

      // 1. Terrain-Conforming Dual-Half Mitered Asphalt Ribbon (left -> center -> right conforms flush across slopes & intersections!)
      const lYa = leftY[i];
      const lYb = leftY[i + 1];
      const rYa = rightY[i];
      const rYb = rightY[i + 1];

      positions.push(
        // Left carriageway half (u: 0 -> 0.5)
        leftX[i], lYa, leftZ[i],
        leftX[i + 1], lYb, leftZ[i + 1],
        a.x, ya, a.z,
        a.x, ya, a.z,
        leftX[i + 1], lYb, leftZ[i + 1],
        b.x, yb, b.z,
        // Right carriageway half (u: 0.5 -> 1.0)
        a.x, ya, a.z,
        b.x, yb, b.z,
        rightX[i], rYa, rightZ[i],
        rightX[i], rYa, rightZ[i],
        b.x, yb, b.z,
        rightX[i + 1], rYb, rightZ[i + 1]
      );
      uvs.push(
        0, v0, 0, v1, 0.5, v0, 0.5, v0, 0, v1, 0.5, v1,
        0.5, v0, 0.5, v1, 1, v0, 1, v0, 0.5, v1, 1, v1
      );
      for (let v = 0; v < 12; v++) {
        normals.push(0, 1, 0);
        colors.push(c.r, c.g, c.b);
      }

      // Height of the ribbon itself at (vx, vz), so paint neither sinks nor floats on sloped decks
      const paintY = (vx: number, vz: number, extra = 0.026) => {
        const t = Math.max(0, Math.min(1, ((vx - a.x) * dx + (vz - a.z) * dz) / (len * len)));
        const side = ((vz - a.z) * dx - (vx - a.x) * dz) / (len * halfW);
        const mid = ya + (yb - ya) * t;
        const edge = side > 0 ? lYa + (lYb - lYa) * t : rYa + (rYb - rYa) * t;
        return mid + (edge - mid) * Math.min(1, Math.abs(side)) + extra;
      };

      const ux = dx / len;
      const uz = dz / len;
      const perpX = -uz;
      const perpZ = ux;

      // 2a. Elevated Skyway / Bridge Box-Girder Underdeck, Guardrails & Ground-Clear Support Piers
      if (isBridge || isSkyway || segLift >= 1.2) {
        const railH = isSkyway ? 1.08 : 0.9;
        const railW = isSkyway ? 0.4 : 0.3;
        const deckDepth = isSkyway ? 1.45 : 0.85;

        const bYa = ya - deckDepth;
        const bYb = yb - deckDepth;
        viaductPositions.push(
          rightX[i], bYa, rightZ[i],
          leftX[i + 1], bYb, leftZ[i + 1],
          leftX[i], bYa, leftZ[i],
          rightX[i], bYa, rightZ[i],
          rightX[i + 1], bYb, rightZ[i + 1],
          leftX[i + 1], bYb, leftZ[i + 1],
          leftX[i], bYa, leftZ[i],
          leftX[i + 1], bYb, leftZ[i + 1],
          leftX[i + 1], yb, leftZ[i + 1],
          leftX[i], bYa, leftZ[i],
          leftX[i + 1], yb, leftZ[i + 1],
          leftX[i], ya, leftZ[i],
          rightX[i + 1], bYb, rightZ[i + 1],
          rightX[i], bYa, rightZ[i],
          rightX[i], ya, rightZ[i],
          rightX[i + 1], bYb, rightZ[i + 1],
          rightX[i], ya, rightZ[i],
          rightX[i + 1], yb, rightZ[i + 1]
        );
        for (let v = 0; v < 6; v++) viaductNormals.push(0, -1, 0);
        for (let v = 0; v < 6; v++) viaductNormals.push(perpX, 0, perpZ);
        for (let v = 0; v < 6; v++) viaductNormals.push(-perpX, 0, -perpZ);

        // Skyway Support Pillars every ~24m — verified clear of ground road lanes underneath!
        if ((isSkyway || segLift >= 3.5) && skywayPillars.length < maxPillarsPerTile) {
          distSincePillar += len;
          if (distSincePillar >= 24) {
            distSincePillar = 0;
            const px = (a.x + b.x) * 0.5;
            const pz = (a.z + b.z) * 0.5;
            const deckMidY = (ya + yb) * 0.5 - deckDepth + 0.1;
            const groundBelow = getY(px, pz) - 3.5;
            const pHeight = deckMidY - groundBelow;
            if (pHeight > 3.2 && !isPointOnLowerRoad(px, pz, segLift, roadClearanceSegs, 1.6)) {
              skywayPillars.push({
                x: px,
                topY: deckMidY,
                z: pz,
                height: pHeight,
                rot: Math.atan2(ux, uz),
              });
            }
          }
        }

        // Concrete Jersey Guardrails (clipped cleanly at diverging ramps & same-level merges)
        for (const sign of [1, -1]) {
          const inX0 = sign > 0 ? leftX[i] : rightX[i];
          const inZ0 = sign > 0 ? leftZ[i] : rightZ[i];
          const inX1 = sign > 0 ? leftX[i + 1] : rightX[i + 1];
          const inZ1 = sign > 0 ? leftZ[i + 1] : rightZ[i + 1];
          const rMidX = (inX0 + inX1) * 0.5;
          const rMidZ = (inZ0 + inZ1) * 0.5;
          if (
            isPointOnOtherRoad(rMidX, rMidZ, roadId, segLift, roadClearanceSegs, 0.9) ||
            isPointOnOtherRoad(inX0, inZ0, roadId, segLift, roadClearanceSegs, 0.5) ||
            isPointOnOtherRoad(inX1, inZ1, roadId, segLift, roadClearanceSegs, 0.5)
          ) {
            continue;
          }
          const outX0 = inX0 + perpX * railW * sign;
          const outZ0 = inZ0 + perpZ * railW * sign;
          const outX1 = inX1 + perpX * railW * sign;
          const outZ1 = inZ1 + perpZ * railW * sign;
          const topA = ya + railH;
          const topB = yb + railH;

          curbPositions.push(
            inX0, ya, inZ0, inX1, yb, inZ1, inX1, topB, inZ1,
            inX0, ya, inZ0, inX1, topB, inZ1, inX0, topA, inZ0,
            outX1, yb, outZ1, outX0, ya, outZ0, outX0, topA, outZ0,
            outX1, yb, outZ1, outX0, topA, outZ0, outX1, topB, outZ1,
            inX0, topA, inZ0, inX1, topB, inZ1, outX1, topB, outZ1,
            inX0, topA, inZ0, outX1, topB, outZ1, outX0, topA, outZ0
          );
          for (let v = 0; v < 6; v++) curbNormals.push(-perpX * sign, 0, -perpZ * sign);
          for (let v = 0; v < 6; v++) curbNormals.push(perpX * sign, 0, perpZ * sign);
          for (let v = 0; v < 6; v++) curbNormals.push(0, 1, 0);
          pushCurbColor(18, curbConcrete);
        }
      } else {
        // Subtle 0.45m terrain-sealing asphalt toe (terrain-conforming edges sit flush with zero giant hanging curtains!)
        const skirtDrop = 0.45;
        const skirtOut = 0.25;
        for (const sign of [1, -1]) {
          const eX0 = sign > 0 ? leftX[i] : rightX[i];
          const eZ0 = sign > 0 ? leftZ[i] : rightZ[i];
          const eX1 = sign > 0 ? leftX[i + 1] : rightX[i + 1];
          const eZ1 = sign > 0 ? leftZ[i + 1] : rightZ[i + 1];
          const eYa = sign > 0 ? lYa : rYa;
          const eYb = sign > 0 ? lYb : rYb;
          const midX = (eX0 + eX1) * 0.5;
          const midZ = (eZ0 + eZ1) * 0.5;
          if (isPointOnOtherRoad(midX, midZ, roadId, segLift, roadClearanceSegs, 0.8)) continue;

          const bX0 = eX0 + perpX * skirtOut * sign;
          const bZ0 = eZ0 + perpZ * skirtOut * sign;
          const bX1 = eX1 + perpX * skirtOut * sign;
          const bZ1 = eZ1 + perpZ * skirtOut * sign;

          if (sign > 0) {
            curbPositions.push(
              bX0, eYa - skirtDrop, bZ0, bX1, eYb - skirtDrop, bZ1, eX1, eYb, eZ1,
              bX0, eYa - skirtDrop, bZ0, eX1, eYb, eZ1, eX0, eYa, eZ0
            );
          } else {
            curbPositions.push(
              bX1, eYb - skirtDrop, bZ1, bX0, eYa - skirtDrop, bZ0, eX0, eYa, eZ0,
              bX1, eYb - skirtDrop, bZ1, eX0, eYa, eZ0, eX1, eYb, eZ1
            );
          }
          for (let v = 0; v < 6; v++) curbNormals.push(perpX * sign, 0.35, perpZ * sign);
          pushCurbColor(6, curbConcrete);
        }
      }

      // 2b. Raised 3D Sidewalks + Inner Curb + Outer Terrain-Hugging Concrete Skirt (4.5m fine intersection clipping!)
      if (sidewalkW > 0 && totalLen > swTrim * 2 + 3) {
        const segStartDist = cumDist[i];
        const segEndDist = cumDist[i + 1];
        const clipStart = Math.max(segStartDist, hasCrossStart ? swTrim : 0);
        const clipEnd = Math.min(segEndDist, hasCrossEnd ? totalLen - swTrim : totalLen);

        if (clipEnd > clipStart + 0.4) {
          const spanLen = clipEnd - clipStart;
          // 1.8m sub-segments allow authentic alternating DPWH yellow/black curb paint + crisp corner clipping!
          const usePaintedCurb = cls === 'trunk' || cls === 'primary' || cls === 'secondary' || isOneWay;
          const subCount = Math.max(1, Math.ceil(spanLen / (usePaintedCurb ? 2.1 : 4.2)));
          const lerp = (vA: number, vB: number, t: number) => vA + (vB - vA) * t;

          for (let sub = 0; sub < subCount; sub++) {
            const subStart = clipStart + (spanLen * sub) / subCount;
            const subEnd = clipStart + (spanLen * (sub + 1)) / subCount;
            const t0 = (subStart - segStartDist) / len;
            const t1 = (subEnd - segStartDist) / len;
            const nearEndJunction =
              (hasCrossStart && subStart < swTrim + 16) ||
              (hasCrossEnd && totalLen - subEnd < swTrim + 16);
            const innerCurbCol =
              usePaintedCurb && (nearEndJunction || isOneWay || cls === 'trunk' || cls === 'primary')
                ? Math.floor(subStart / 2.0) % 2 === 0
                  ? curbYellow
                  : curbBlack
                : curbConcrete;

            const lIn0x = lerp(leftX[i], leftX[i + 1], t0), lIn0z = lerp(leftZ[i], leftZ[i + 1], t0);
            const lIn1x = lerp(leftX[i], leftX[i + 1], t1), lIn1z = lerp(leftZ[i], leftZ[i + 1], t1);
            const lOut0x = lerp(swLeftOutX[i], swLeftOutX[i + 1], t0), lOut0z = lerp(swLeftOutZ[i], swLeftOutZ[i + 1], t0);
            const lOut1x = lerp(swLeftOutX[i], swLeftOutX[i + 1], t1), lOut1z = lerp(swLeftOutZ[i], swLeftOutZ[i + 1], t1);

            const rIn0x = lerp(rightX[i], rightX[i + 1], t0), rIn0z = lerp(rightZ[i], rightZ[i + 1], t0);
            const rIn1x = lerp(rightX[i], rightX[i + 1], t1), rIn1z = lerp(rightZ[i], rightZ[i + 1], t1);
            const rOut0x = lerp(swRightOutX[i], swRightOutX[i + 1], t0), rOut0z = lerp(swRightOutZ[i], swRightOutZ[i + 1], t0);
            const rOut1x = lerp(swRightOutX[i], swRightOutX[i + 1], t1), rOut1z = lerp(swRightOutZ[i], swRightOutZ[i + 1], t1);

            const ry0 = lerp(ya, yb, t0);
            const ry1 = lerp(ya, yb, t1);
            const lInY0 = sampleDeckY(lIn0x, lIn0z, segLift, ry0);
            const lInY1 = sampleDeckY(lIn1x, lIn1z, segLift, ry1);
            const lOutY0 = sampleDeckY(lOut0x, lOut0z, segLift, ry0) + curbHeight;
            const lOutY1 = sampleDeckY(lOut1x, lOut1z, segLift, ry1) + curbHeight;
            const lSy0 = lInY0 + curbHeight;
            const lSy1 = lInY1 + curbHeight;

            const rInY0 = sampleDeckY(rIn0x, rIn0z, segLift, ry0);
            const rInY1 = sampleDeckY(rIn1x, rIn1z, segLift, ry1);
            const rOutY0 = sampleDeckY(rOut0x, rOut0z, segLift, ry0) + curbHeight;
            const rOutY1 = sampleDeckY(rOut1x, rOut1z, segLift, ry1) + curbHeight;
            const rSy0 = rInY0 + curbHeight;
            const rSy1 = rInY1 + curbHeight;

            const sv0 = subStart / 2.6;
            const sv1 = subEnd / 2.6;

            const lMidX = (lIn0x + lIn1x + lOut0x + lOut1x) * 0.25;
            const lMidZ = (lIn0z + lIn1z + lOut0z + lOut1z) * 0.25;
            const leftCrossesRoad =
              isPointOnOtherRoad(lMidX, lMidZ, roadId, segLift, roadClearanceSegs, 0.85) ||
              isPointOnOtherRoad(lIn0x, lIn0z, roadId, segLift, roadClearanceSegs, 0.5) ||
              isPointOnOtherRoad(lIn1x, lIn1z, roadId, segLift, roadClearanceSegs, 0.5) ||
              isPointOnOtherRoad(lOut0x, lOut0z, roadId, segLift, roadClearanceSegs, 0.55) ||
              isPointOnOtherRoad(lOut1x, lOut1z, roadId, segLift, roadClearanceSegs, 0.55);

            if (
              !leftCrossesRoad &&
              (Math.hypot(lOut0x - lIn0x, lOut0z - lIn0z) > 0.25 ||
                Math.hypot(lOut1x - lIn1x, lOut1z - lIn1z) > 0.25)
            ) {
              swPositions.push(
                lOut0x, lOutY0, lOut0z,
                lOut1x, lOutY1, lOut1z,
                lIn0x, lSy0, lIn0z,
                lIn0x, lSy0, lIn0z,
                lOut1x, lOutY1, lOut1z,
                lIn1x, lSy1, lIn1z
              );
              swUvs.push(1, sv0, 1, sv1, 0, sv0, 0, sv0, 1, sv1, 0, sv1);
              for (let v = 0; v < 6; v++) swNormals.push(0, 1, 0);

              // Inner curb wall + crisp low 0.45m ground-sealing sidewalk toe (zero dangling curtains!)
              curbPositions.push(
                lIn0x, lInY0 - 0.02, lIn0z, lIn1x, lInY1 - 0.02, lIn1z, lIn1x, lSy1, lIn1z,
                lIn0x, lInY0 - 0.02, lIn0z, lIn1x, lSy1, lIn1z, lIn0x, lSy0, lIn0z,
                lOut0x + perpX * 0.22, lOutY0 - 0.45, lOut0z + perpZ * 0.22,
                lOut1x + perpX * 0.22, lOutY1 - 0.45, lOut1z + perpZ * 0.22,
                lOut1x, lOutY1, lOut1z,
                lOut0x + perpX * 0.22, lOutY0 - 0.45, lOut0z + perpZ * 0.22,
                lOut1x, lOutY1, lOut1z,
                lOut0x, lOutY0, lOut0z
              );
              for (let v = 0; v < 6; v++) curbNormals.push(-perpX, 0, -perpZ);
              for (let v = 0; v < 6; v++) curbNormals.push(perpX, 0.3, perpZ);
              pushCurbColor(6, innerCurbCol);
              pushCurbColor(6, curbConcrete);
            }

            const rMidX = (rIn0x + rIn1x + rOut0x + rOut1x) * 0.25;
            const rMidZ = (rIn0z + rIn1z + rOut0z + rOut1z) * 0.25;
            const rightCrossesRoad =
              isPointOnOtherRoad(rMidX, rMidZ, roadId, segLift, roadClearanceSegs, 0.85) ||
              isPointOnOtherRoad(rIn0x, rIn0z, roadId, segLift, roadClearanceSegs, 0.5) ||
              isPointOnOtherRoad(rIn1x, rIn1z, roadId, segLift, roadClearanceSegs, 0.5) ||
              isPointOnOtherRoad(rOut0x, rOut0z, roadId, segLift, roadClearanceSegs, 0.55) ||
              isPointOnOtherRoad(rOut1x, rOut1z, roadId, segLift, roadClearanceSegs, 0.55);

            if (
              !rightCrossesRoad &&
              (Math.hypot(rOut0x - rIn0x, rOut0z - rIn0z) > 0.25 ||
                Math.hypot(rOut1x - rIn1x, rOut1z - rIn1z) > 0.25)
            ) {
              swPositions.push(
                rIn0x, rSy0, rIn0z,
                rIn1x, rSy1, rIn1z,
                rOut0x, rOutY0, rOut0z,
                rOut0x, rOutY0, rOut0z,
                rIn1x, rSy1, rIn1z,
                rOut1x, rOutY1, rOut1z
              );
              swUvs.push(0, sv0, 0, sv1, 1, sv0, 1, sv0, 0, sv1, 1, sv1);
              for (let v = 0; v < 6; v++) swNormals.push(0, 1, 0);

              // Inner curb wall + crisp low 0.45m ground-sealing sidewalk toe (zero dangling curtains!)
              curbPositions.push(
                rIn1x, rInY1 - 0.02, rIn1z, rIn0x, rInY0 - 0.02, rIn0z, rIn0x, rSy0, rIn0z,
                rIn1x, rInY1 - 0.02, rIn1z, rIn0x, rSy0, rIn0z, rIn1x, rSy1, rIn1z,
                rOut1x - perpX * 0.22, rOutY1 - 0.45, rOut1z - perpZ * 0.22,
                rOut0x - perpX * 0.22, rOutY0 - 0.45, rOut0z - perpZ * 0.22,
                rOut0x, rOutY0, rOut0z,
                rOut1x - perpX * 0.22, rOutY1 - 0.45, rOut1z - perpZ * 0.22,
                rOut0x, rOutY0, rOut0z,
                rOut1x, rOutY1, rOut1z
              );
              for (let v = 0; v < 6; v++) curbNormals.push(perpX, 0, perpZ);
              for (let v = 0; v < 6; v++) curbNormals.push(-perpX, 0.3, -perpZ);
              pushCurbColor(6, innerCurbCol);
              pushCurbColor(6, curbConcrete);
            }
          }
        }
      }

      // 3. 1:1 Real-World Lane Markings (Intersection-Clipped Edge Stripes + Continuous cumDist-Phased Dashes!)
      const segMidX = (a.x + b.x) * 0.5;
      const segMidZ = (a.z + b.z) * 0.5;
      const segInIntersection = isPointOnOtherRoad(segMidX, segMidZ, roadId, segLift, roadClearanceSegs, 1.3);

      // 3a. Crisp solid shoulder edge lines (ONLY outside crossing intersections!)
      const edgeInset = Math.max(0.28, halfW - 0.34);
      for (const sign of [-1, 1]) {
        const ex0 = a.x + perpX * edgeInset * sign;
        const ez0 = a.z + perpZ * edgeInset * sign;
        const ex1 = b.x + perpX * edgeInset * sign;
        const ez1 = b.z + perpZ * edgeInset * sign;
        const emx = (ex0 + ex1) * 0.5;
        const emz = (ez0 + ez1) * 0.5;
        if (
          isPointOnOtherRoad(emx, emz, roadId, segLift, roadClearanceSegs, 0.9) ||
          isPointOnOtherRoad(ex0, ez0, roadId, segLift, roadClearanceSegs, 0.4) ||
          isPointOnOtherRoad(ex1, ez1, roadId, segLift, roadClearanceSegs, 0.4)
        ) {
          continue;
        }
        const stripeCol = isSkyway && sign > 0 ? yellowLine : edgeLine;
        pushStripeQuad(
          dashPositions,
          dashColors,
          ex0, ya + 0.024, ez0,
          ex1, yb + 0.024, ez1,
          perpX * 0.08, perpZ * 0.08,
          stripeCol,
          (vx, vz) => paintY(vx, vz, 0.024)
        );
      }

      // Helper for seamless continuous cumDist-phased lane dashes (conforms flush to sloped asphalt!)
      const emitContinuousDashes = (latOffset: number, lineHalfW: number, col: THREE.Color) => {
        const period = 7.4;
        const dashLen = 3.0;
        const ox = perpX * latOffset;
        const oz = perpZ * latOffset;
        const segStart = cumDist[i];
        const segEnd = cumDist[i + 1];
        const firstPeriod = Math.floor(segStart / period) * period;

        for (let pStart = firstPeriod; pStart < segEnd; pStart += period) {
          const d0 = Math.max(segStart, pStart);
          const d1 = Math.min(segEnd, pStart + dashLen);
          if (d1 - d0 < 0.35) continue;
          const t0 = (d0 - segStart) / len;
          const t1 = (d1 - segStart) / len;
          const tm = (t0 + t1) * 0.5;
          const mx = a.x + dx * tm + ox;
          const mz = a.z + dz * tm + oz;
          if (isPointOnOtherRoad(mx, mz, roadId, segLift, roadClearanceSegs, 1.3)) continue;
          pushStripeQuad(
            dashPositions,
            dashColors,
            a.x + dx * t0 + ox, ya + (yb - ya) * t0 + 0.028, a.z + dz * t0 + oz,
            a.x + dx * t1 + ox, ya + (yb - ya) * t1 + 0.028, a.z + dz * t1 + oz,
            perpX * lineHalfW, perpZ * lineHalfW,
            col,
            (vx, vz) => paintY(vx, vz, 0.028)
          );
        }
      };

      if (!isRamp) {
        if (!isOneWay && style.centerStyle === 'double_yellow') {
          if (!segInIntersection && len > 1.2) {
            const offset = 0.2;
            for (const sign of [-1, 1]) {
              const ox = perpX * offset * sign;
              const oz = perpZ * offset * sign;
              pushStripeQuad(
                dashPositions,
                dashColors,
                a.x + ox, ya + 0.028, a.z + oz,
                b.x + ox, yb + 0.028, b.z + oz,
                perpX * 0.085, perpZ * 0.085,
                yellowLine,
                (vx, vz) => paintY(vx, vz, 0.028)
              );
            }
          }
          if (style.multiLane && halfW >= 4.6) {
            emitContinuousDashes(halfW * 0.5, 0.085, whiteLine);
            emitContinuousDashes(-halfW * 0.5, 0.085, whiteLine);
          }
        } else if (isOneWay) {
          // True 1:1 One-Way Carriageway: crisp white dashed lane dividers (NEVER double-yellow!)
          if (halfW >= 4.4) {
            // 3-lane one-way boulevard / Skyway
            emitContinuousDashes(halfW * 0.34, 0.09, whiteLine);
            emitContinuousDashes(-halfW * 0.34, 0.09, whiteLine);
          } else if (halfW >= 3.1) {
            // 2-lane one-way avenue / roundabout
            emitContinuousDashes(0, 0.095, whiteLine);
          }
        } else if (style.centerStyle === 'dashed_white') {
          emitContinuousDashes(0, 0.1, whiteLine);
        }
      }

      // 4. Zebra Crosswalks + Solid White Stop Lines + 3D Traffic Signals (ONLY at true intersections!)
      const isStartCross = i === 0 && hasCrossStart;
      const isEndCross = i === pts.length - 2 && hasCrossEnd;
      if (
        style.hasCrosswalk &&
        !isBridge &&
        !isSkyway &&
        !isRamp &&
        totalLen > 24 &&
        (isStartCross || isEndCross) &&
        len > 6.5
      ) {
        const isStart = isStartCross;
        const offsetDist = isStart ? Math.min(len * 0.45, halfW + 1.6) : Math.max(len * 0.55, len - (halfW + 1.6));
        const t = Math.max(0.16, Math.min(0.84, offsetDist / len));
        const cx = a.x + dx * t;
        const cz = a.z + dz * t;
        if (!isPointOnOtherRoad(cx, cz, roadId, segLift, roadClearanceSegs, 0.8)) {
          const cy = ya + (yb - ya) * t + 0.032;
          const stripeSpan = Math.max(2.4, road.width - 1.6);
          const stripeCount = Math.max(3, Math.floor(stripeSpan / 1.3));
          const barLen = 1.85;
          const barHalfW = 0.21;

          for (let s = 0; s < stripeCount; s++) {
            const frac = stripeCount === 1 ? 0 : (s / (stripeCount - 1) - 0.5) * stripeSpan;
            const bx = cx + perpX * frac;
            const bz = cz + perpZ * frac;
            pushStripeQuad(
              dashPositions,
              dashColors,
              bx - ux * (barLen * 0.5), cy, bz - uz * (barLen * 0.5),
              bx + ux * (barLen * 0.5), cy, bz + uz * (barLen * 0.5),
              perpX * barHalfW, perpZ * barHalfW,
              whiteLine,
              (vx, vz) => paintY(vx, vz, 0.032)
            );
          }

          const stopDir = isStart ? 1 : -1;
          const stx = cx + ux * (barLen * 0.5 + 1.15) * stopDir;
          const stz = cz + uz * (barLen * 0.5 + 1.15) * stopDir;
          pushStripeQuad(
            dashPositions,
            dashColors,
            stx - perpX * (halfW - 0.5), cy, stz - perpZ * (halfW - 0.5),
            stx + perpX * (halfW - 0.5), cy, stz + perpZ * (halfW - 0.5),
            ux * 0.22, uz * 0.22,
            whiteLine,
            (vx, vz) => paintY(vx, vz, 0.032)
          );

          if (style.hasTrafficLight && trafficLights.length < maxTrafficLightsPerTile) {
            const side = isStart ? 1 : -1;
            const tlx = stx + perpX * (halfW + 0.8) * side;
            const tlz = stz + perpZ * (halfW + 0.8) * side;
            if (
              !isInsideAnyBuilding(tlx, tlz, footprints, 0.5) &&
              !isPointOnOtherRoad(tlx, tlz, roadId, segLift, roadClearanceSegs, 0.5)
            ) {
              const tly = getY(tlx, tlz);
              const rot = Math.atan2(-ux * side, -uz * side) - Math.PI / 2;
              trafficLights.push({ x: tlx, y: tly, z: tlz, rot });
            }
          }
        }
      }

      // 5. Streetlights (set neatly back on sidewalk, verified clear of buildings AND all drivable road lanes!)
      if (style.hasLamps && lamps.length < maxLampsPerTile) {
        distSinceLamp += len;
        if (distSinceLamp >= (isSkyway ? 42 : 34)) {
          distSinceLamp = 0;
          const side = lamps.length % 2 === 0 ? 1 : -1;
          const offset = halfW + (isSkyway ? 0.35 : Math.max(1.05, sidewalkW * 0.72));
          const lx = (a.x + b.x) * 0.5 + perpX * offset * side;
          const lz = (a.z + b.z) * 0.5 + perpZ * offset * side;
          if (
            !isPointOnOtherRoad(lx, lz, roadId, segLift, roadClearanceSegs, 0.9) &&
            (isSkyway ||
              (!isInsideAnyBuilding(lx, lz, footprints, 0.65) &&
                !isPointOnDrivableRoad(lx, lz, roadClearanceSegs, 0.55)))
          ) {
            const ly = isSkyway ? (ya + yb) * 0.5 : getY(lx, lz);
            const rot = Math.atan2(-ux * side, -uz * side) - Math.PI / 2;
            lamps.push({ x: lx, y: ly, z: lz, rot });
          }
        }
      }

      // 6. Boulevard Palm Trees (verified outside buildings AND cross-streets!)
      if (
        (cls === 'trunk' || cls === 'primary' || cls === 'secondary') &&
        !isBridge &&
        !isSkyway &&
        !isRamp &&
        boulevardPalms.length < maxPalmsPerTile
      ) {
        distSincePalm += len;
        if (distSincePalm >= 46) {
          distSincePalm = 0;
          const side = boulevardPalms.length % 2 === 0 ? -1 : 1;
          const offset = halfW + 2.1;
          const px = (a.x + b.x) * 0.5 + perpX * offset * side;
          const pz = (a.z + b.z) * 0.5 + perpZ * offset * side;
          if (
            !isInsideAnyBuilding(px, pz, footprints, 1.0) &&
            !isPointOnDrivableRoad(px, pz, roadClearanceSegs, 0.6)
          ) {
            boulevardPalms.push({
              x: px,
              y: getY(px, pz),
              z: pz,
              scale: 0.85 + (boulevardPalms.length % 4) * 0.1,
              rot: (boulevardPalms.length * 1.7) % (Math.PI * 2),
            });
          }
        }
      }

      // 7. Philippine Jeepney Waiting Sheds along primary/secondary sidewalks
      if ((cls === 'primary' || cls === 'secondary' || cls === 'trunk') && !isBridge && !isSkyway && !isRamp && waitingSheds.length < maxShedsPerTile) {
        distSinceShed += len;
        if (distSinceShed >= 125) {
          distSinceShed = 0;
          const side = waitingSheds.length % 2 === 0 ? 1 : -1;
          const offset = halfW + 1.55;
          const sx = (a.x + b.x) * 0.5 + perpX * offset * side;
          const sz = (a.z + b.z) * 0.5 + perpZ * offset * side;
          if (
            !isInsideAnyBuilding(sx, sz, footprints, 1.8) &&
            !isPointOnDrivableRoad(sx, sz, roadClearanceSegs, 0.5)
          ) {
            const rot = Math.atan2(-perpX * side, -perpZ * side);
            waitingSheds.push({ x: sx, y: getY(sx, sz) + 0.35, z: sz, rot });
          }
        }
      }

      // 8. Roadside Illuminated Billboards along major arteries
      if ((cls === 'motorway' || cls === 'trunk' || cls === 'primary') && !isBridge && !isSkyway && !isRamp && billboards.length < maxBillboardsPerTile) {
        distSinceBillboard += len;
        if (distSinceBillboard >= 210) {
          distSinceBillboard = 0;
          const side = billboards.length % 2 === 0 ? -1 : 1;
          const offset = halfW + 3.2;
          const bx = (a.x + b.x) * 0.5 + perpX * offset * side;
          const bz = (a.z + b.z) * 0.5 + perpZ * offset * side;
          if (
            !isInsideAnyBuilding(bx, bz, footprints, 1.6) &&
            !isPointOnDrivableRoad(bx, bz, roadClearanceSegs, 1.0)
          ) {
            const rot = Math.atan2(ux, uz) + (side > 0 ? 0.35 : -0.35);
            billboards.push({ x: bx, y: getY(bx, bz), z: bz, rot });
          }
        }
      }

      // 9. Overhead Green Philippine Highway Sign Gantries (wide mainlines only, never narrow ramps or intersections!)
      if (
        (cls === 'motorway' || cls === 'trunk') &&
        !isRamp &&
        halfW >= 4.2 &&
        !segInIntersection &&
        gantries.length < maxGantriesPerTile &&
        len > 8
      ) {
        distSinceGantry += len;
        if (distSinceGantry >= 240) {
          distSinceGantry = 0;
          const gx = (a.x + b.x) * 0.5;
          const gz = (a.z + b.z) * 0.5;
          const rot = Math.atan2(ux, uz);
          const gy = isSkyway ? (ya + yb) * 0.5 : getY(gx, gz) + 0.25;
          gantries.push({ x: gx, y: gy, z: gz, rot });
        }
      }

      // 10. Sidewalk Planter Shrubs & Greenery
      if (sidewalkW > 0 && bushes.length < maxBushesPerTile) {
        distSinceBush += len;
        if (distSinceBush >= 28) {
          distSinceBush = 0;
          const side = bushes.length % 2 === 0 ? 1 : -1;
          const offset = halfW + sidewalkW + 0.7;
          const bx = (a.x + b.x) * 0.5 + perpX * offset * side;
          const bz = (a.z + b.z) * 0.5 + perpZ * offset * side;
          if (
            !isInsideAnyBuilding(bx, bz, footprints, 0.85) &&
            !isPointOnDrivableRoad(bx, bz, roadClearanceSegs, 0.7)
          ) {
            bushes.push({
              x: bx,
              y: getY(bx, bz) + 0.15,
              z: bz,
              scale: 0.75 + (bushes.length % 4) * 0.16,
              rot: Math.atan2(ux, uz),
            });
          }
        }
      }

      // 11. Street-View Pavement Details: Directional Lane Arrows, Cast-Iron Manholes & Storm Drain Grates
      if (!segInIntersection && len > 4.2) {
        const midY = (ya + yb) * 0.5 + 0.025;
        const arrowSampleY = (vx: number, vz: number) => paintY(vx, vz, 0.028);
        const ironSampleY = (vx: number, vz: number) => paintY(vx, vz, 0.017);
        const slotSampleY = (vx: number, vz: number) => paintY(vx, vz, 0.021);

        // 11a. Painted White Thermoplastic Directional Lane Arrows
        distSinceArrow += len;
        if (!isRamp && distSinceArrow >= 48) {
          distSinceArrow = 0;
          if (isOneWay) {
            if (halfW >= 3.2) {
              pushLaneArrow(segMidX + perpX * (halfW * 0.48), midY, segMidZ + perpZ * (halfW * 0.48), ux, uz, perpX, perpZ, arrowSampleY);
              pushLaneArrow(segMidX - perpX * (halfW * 0.48), midY, segMidZ - perpZ * (halfW * 0.48), ux, uz, perpX, perpZ, arrowSampleY);
            } else {
              pushLaneArrow(segMidX, midY, segMidZ, ux, uz, perpX, perpZ, arrowSampleY);
            }
          } else if (halfW >= 3.4) {
            // Philippines is Right-Hand Drive (+perp is RIGHT of (ux, uz)): right lane points forward, left lane points opposite!
            pushLaneArrow(segMidX + perpX * (halfW * 0.5), midY, segMidZ + perpZ * (halfW * 0.5), ux, uz, perpX, perpZ, arrowSampleY);
            pushLaneArrow(segMidX - perpX * (halfW * 0.5), midY, segMidZ - perpZ * (halfW * 0.5), -ux, -uz, -perpX, -perpZ, arrowSampleY);
          }
        }

        // 11b. Embedded Cast-Iron Manhole Covers (ground streets)
        if (!isBridge && !isSkyway) {
          distSinceManhole += len;
          if (distSinceManhole >= 46) {
            distSinceManhole = 0;
            const mSide = (roadId + i) % 2 === 0 ? 1 : -1;
            const mOff = halfW * 0.42 * mSide;
            pushManhole(segMidX + perpX * mOff, midY - 0.008, segMidZ + perpZ * mOff, ironSampleY);
          }

          // 11c. Slotted Storm-Gutter Drain Grates right along asphalt curb edge
          distSinceDrain += len;
          if (distSinceDrain >= 26) {
            distSinceDrain = 0;
            for (const side of [-1, 1]) {
              const gx = segMidX + perpX * (halfW - 0.34) * side;
              const gz = segMidZ + perpZ * (halfW - 0.34) * side;
              if (isPointOnOtherRoad(gx, gz, roadId, segLift, roadClearanceSegs, 0.8)) continue;
              pushStripeQuad(
                dashPositions,
                dashColors,
                gx - ux * 0.42, midY - 0.007, gz - uz * 0.42,
                gx + ux * 0.42, midY - 0.007, gz + uz * 0.42,
                perpX * 0.21, perpZ * 0.21,
                manholeRim,
                ironSampleY
              );
              for (const bar of [-0.24, 0, 0.24]) {
                pushStripeQuad(
                  dashPositions,
                  dashColors,
                  gx + ux * (bar - 0.055), midY - 0.004, gz + uz * (bar - 0.055),
                  gx + ux * (bar + 0.055), midY - 0.004, gz + uz * (bar + 0.055),
                  perpX * 0.16, perpZ * 0.16,
                  manholeIron,
                  slotSampleY
                );
              }
            }
          }
        }
      }

      // 12. Retroreflective Cat's-Eye Road Studs along Skyways, highways & major boulevards
      if ((isSkyway || cls === 'motorway' || cls === 'trunk' || cls === 'primary') && !segInIntersection && catEyes.length < maxCatEyesPerTile) {
        distSinceCatEye += len;
        if (distSinceCatEye >= 12) {
          distSinceCatEye = 0;
          const cy = (ya + yb) * 0.5 + 0.015;
          const rot = Math.atan2(ux, uz);
          if (isSkyway || !isOneWay) {
            catEyes.push({ x: segMidX, y: cy, z: segMidZ, rot });
          } else {
            catEyes.push({ x: segMidX + perpX * (halfW - 0.34), y: cy, z: segMidZ + perpZ * (halfW - 0.34), rot });
          }
        }
      }

      // 13. Sidewalk Pedestrian Safety Bollards (corners & boulevards)
      if (
        sidewalkW > 0 &&
        (cls === 'trunk' || cls === 'primary' || cls === 'secondary') &&
        bollards.length < maxBollardsPerTile
      ) {
        distSinceBollard += len;
        if (distSinceBollard >= 8.5) {
          distSinceBollard = 0;
          const side = bollards.length % 2 === 0 ? 1 : -1;
          const bx = segMidX + perpX * (halfW + 0.32) * side;
          const bz = segMidZ + perpZ * (halfW + 0.32) * side;
          if (
            !isPointOnOtherRoad(bx, bz, roadId, segLift, roadClearanceSegs, 0.9) &&
            !isInsideAnyBuilding(bx, bz, footprints, 0.45)
          ) {
            bollards.push({ x: bx, y: sampleDeckY(bx, bz, segLift, (ya + yb) * 0.5) + curbHeight, z: bz });
          }
        }
      }

      // 14. DPWH Roadside Warning & Regulatory Signs on Galvanized Steel Posts
      if (sidewalkW > 0 && !isRamp && roadSigns.length < maxSignsPerTile) {
        distSinceSign += len;
        if (distSinceSign >= 62) {
          distSinceSign = 0;
          const side = roadSigns.length % 2 === 0 ? -1 : 1;
          const sx = segMidX + perpX * (halfW + Math.max(0.95, sidewalkW * 0.65)) * side;
          const sz = segMidZ + perpZ * (halfW + Math.max(0.95, sidewalkW * 0.65)) * side;
          if (
            !isPointOnOtherRoad(sx, sz, roadId, segLift, roadClearanceSegs, 0.95) &&
            !isInsideAnyBuilding(sx, sz, footprints, 0.55) &&
            !isPointOnDrivableRoad(sx, sz, roadClearanceSegs, 0.45)
          ) {
            roadSigns.push({
              x: sx,
              y: sampleDeckY(sx, sz, segLift, (ya + yb) * 0.5) + curbHeight,
              z: sz,
              rot: Math.atan2(ux, uz) + (side < 0 ? Math.PI : 0),
              kind: roadSigns.length % 2 === 0 ? 'warning' : 'regulatory',
            });
          }
        }
      }
    }
  }

  const roadGeos = {} as Record<RoadSurface, THREE.BufferGeometry | null>;
  for (const s of ROAD_SURFACES) roadGeos[s] = finalizeWallBucket(surfaces[s]);

  let sidewalkGeo: THREE.BufferGeometry | null = null;
  if (swPositions.length > 0) {
    sidewalkGeo = new THREE.BufferGeometry();
    sidewalkGeo.setAttribute('position', new THREE.Float32BufferAttribute(swPositions, 3));
    sidewalkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(swNormals, 3));
    sidewalkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(swUvs, 2));
  }

  let curbGeo: THREE.BufferGeometry | null = null;
  if (curbPositions.length > 0) {
    curbGeo = new THREE.BufferGeometry();
    curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
    curbGeo.setAttribute('normal', new THREE.Float32BufferAttribute(curbNormals, 3));
    curbGeo.setAttribute('color', new THREE.Float32BufferAttribute(curbColors, 3));
  }

  let viaductGeo: THREE.BufferGeometry | null = null;
  if (viaductPositions.length > 0) {
    viaductGeo = new THREE.BufferGeometry();
    viaductGeo.setAttribute('position', new THREE.Float32BufferAttribute(viaductPositions, 3));
    viaductGeo.setAttribute('normal', new THREE.Float32BufferAttribute(viaductNormals, 3));
  }

  const dashGeo = dashPositions.length > 0 ? paintGeometry(dashPositions, dashColors) : null;

  return {
    roadGeos,
    shoulderGeo: shoulders.geometry(),
    wearGeo: wearMarks.geometry(),
    sidewalkGeo,
    curbGeo,
    viaductGeo,
    dashGeo,
    lamps,
    trafficLights,
    boulevardPalms,
    waitingSheds,
    billboards,
    gantries,
    bushes,
    skywayPillars,
    bollards,
    catEyes,
    roadSigns,
  };
}

function buildWaterwayRibbons(
  waterways: ParsedLine[],
  getY: (x: number, z: number) => number
): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (const w of waterways) {
    const cls = String(w.props['class'] ?? 'stream');
    const halfW = cls === 'river' ? 8.5 : cls === 'canal' ? 4.5 : 2.2;
    const pts = prepareRoadPolyline(w.points, 22);

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const nx = (-dz / len) * halfW;
      const nz = (dx / len) * halfW;
      const ya = getY(a.x, a.z) + 0.085;
      const yb = getY(b.x, b.z) + 0.085;

      positions.push(
        a.x + nx, ya, a.z + nz,
        b.x + nx, yb, b.z + nz,
        a.x - nx, ya, a.z - nz,
        a.x - nx, ya, a.z - nz,
        b.x + nx, yb, b.z + nz,
        b.x - nx, yb, b.z - nz
      );
      uvs.push(0, 0, 0, len * 0.08, 1, 0, 1, 0, 0, len * 0.08, 1, len * 0.08);
      for (let v = 0; v < 6; v++) normals.push(0, 1, 0);
    }
  }

  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

function pointInRing(x: number, z: number, ring: Array<{ x: number; z: number }>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, zi = ring[i].z;
    const xj = ring[j].x, zj = ring[j].z;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function sampleParkTrees(
  parks: ParsedPolygon[],
  footprints: BuildingFootprint[],
  roadSegs: RoadClearanceSeg[],
  getY: (x: number, z: number) => number
): Array<{ x: number; y: number; z: number; scale: number; rot: number; isPalm: boolean }> {
  const result: Array<{
    x: number;
    y: number;
    z: number;
    scale: number;
    rot: number;
    isPalm: boolean;
  }> = [];
  const maxTreesPerTile = 180;

  for (const park of parks) {
    if (result.length >= maxTreesPerTile) break;
    const outer = park.rings[0];
    if (!outer || outer.length < 3) continue;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of outer) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }

    const w = maxX - minX;
    const h = maxZ - minZ;
    if (w < 12 || h < 12) continue;

    const cls = String(park.props['class'] ?? '');
    const isForest = cls === 'wood' || cls === 'forest';
    const step = isForest
      ? Math.max(10.5, Math.sqrt((w * h) / 65))
      : Math.max(17, Math.sqrt((w * h) / 30));
    for (let x = minX + step * 0.5; x < maxX; x += step) {
      for (let z = minZ + step * 0.5; z < maxZ; z += step) {
        if (result.length >= maxTreesPerTile) break;
        const jx = x + Math.sin(x * 0.71 + z * 0.37) * step * 0.32;
        const jz = z + Math.cos(x * 0.43 - z * 0.61) * step * 0.32;
        if (
          pointInRing(jx, jz, outer) &&
          !isInsideAnyBuilding(jx, jz, footprints, 1.5) &&
          !isPointOnDrivableRoad(jx, jz, roadSegs, 1.2)
        ) {
          const hash = Math.abs(Math.sin(jx * 12.9898 + jz * 78.233) * 43758.5453) % 1;
          result.push({
            x: jx,
            y: getY(jx, jz),
            z: jz,
            scale: 0.78 + hash * 0.55,
            rot: hash * Math.PI * 2,
            isPalm: hash > 0.64,
          });
        }
      }
    }
  }
  return result;
}

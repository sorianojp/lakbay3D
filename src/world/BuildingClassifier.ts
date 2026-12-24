import { EXPLORER_CONFIG } from '../config';
import { OverpassBuildingTag, normalizeRoofShape } from './OverpassEnricher';
import { ParsedLanduseZone, ParsedPOI } from './TileFetcher';

export type BuildingKind =
  | 'skyscraper'
  | 'condo'
  | 'commercial'
  | 'mall'
  | 'house'
  | 'church'
  | 'school'
  | 'hospital'
  | 'industrial'
  | 'heritage';

export interface BuildingProfile {
  kind: BuildingKind;
  height: number; // Realistic height in meters
  minHeight: number; // Base elevation offset in meters (OSM min_height)
  roofStyle: 'flat' | 'gable' | 'hip' | 'pyramidal' | 'church' | 'hospital' | 'mall';
  roofHeight?: number;
  wallTint: number;
  roofColor: number;
  uRepeatMeters: number;
  vRepeatMeters: number;
}

/** Corrugated metal: mostly bare or rusting, with some painted red, green and blue */
const METAL_ROOFS = [
  0xa3a7a8, 0x92979a, 0xb2b3af, 0x8a8782, 0x9a7a62, 0x86604a, 0x76503f, 0x8f3b30, 0xa14a38, 0x3f6b55, 0x44627f, 0xb9b4a8,
];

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

export function parseHexColor(val: unknown): number | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return parseInt(trimmed.slice(1), 16);
  }
  return null;
}

/**
 * Classifies each OpenStreetMap building into a realistic architectural type & height
 * using: real OSM `render_height`, footprint area & shape, nearby/contained POIs
 * (churches, malls, hospitals, schools, museums, hotels), and containing `landuse` zones.
 */
export function classifyBuilding(
  cx: number,
  cz: number,
  bw: number,
  bd: number,
  footprintArea: number,
  props: Record<string, unknown>,
  pois: ParsedPOI[],
  zones: ParsedLanduseZone[],
  hash: number,
  overpassTag?: OverpassBuildingTag
): BuildingProfile {
  const rawHeight = Number(props['render_height'] ?? 0);
  const minHeight = overpassTag?.minHeight ?? Number(props['render_min_height'] ?? 0);
  const explicitColor = parseHexColor(overpassTag?.colour ?? props['colour']);
  // Baked city buildings carry their own class and a real or satellite-derived height
  const isBaked = props['baked'] === true;
  const osmBldg = String(overpassTag?.buildingTag ?? (isBaked ? props['class'] : undefined) ?? '').toLowerCase();

  // 1. Check nearby / interior POI to know EXACTLY what this building is!
  let matchedPoi: ParsedPOI | null = null;
  const searchRadius = Math.max(18, Math.min(48, Math.max(bw, bd) * 0.55));
  let bestDistSq = searchRadius * searchRadius;

  for (let i = 0; i < pois.length; i++) {
    const p = pois[i];
    const dx = p.x - cx;
    const dz = p.z - cz;
    const d2 = dx * dx + dz * dz;
    // With every house mapped, a place marks only the building it stands in, not the whole block
    if (isBaked && (footprintArea < 80 || Math.abs(dx) > bw * 0.5 + 2 || Math.abs(dz) > bd * 0.5 + 2)) continue;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      matchedPoi = p;
    }
  }

  // A type confirmed for this building beats anything guessed from its surroundings
  const isConfirmed = props['confirmed'] === true;
  if (isConfirmed) matchedPoi = null;

  // 2. Check containing landuse zone
  let zoneClass = '';
  for (let i = 0; !isConfirmed && i < zones.length; i++) {
    const z = zones[i];
    if (cx < z.minX || cx > z.maxX || cz < z.minZ || cz > z.maxZ) continue;
    if (pointInRing(cx, cz, z.ring)) {
      zoneClass = z.zoneClass;
      break;
    }
  }

  // 3. Determine Building Kind from POI + Landuse + OSM height + Footprint size
  const poiStr = matchedPoi
    ? `${matchedPoi.poiClass} ${matchedPoi.subclass} ${matchedPoi.name}`.toLowerCase()
    : '';

  // Note: OpenMapTiles sets untagged buildings to a flat default render_height of ~5m.
  // Heights > 8.5m are almost always genuine mapped OSM heights/levels!
  const hasRealMappedHeight = rawHeight > 8.5;

  let kind: BuildingKind = 'house';

  if (
    osmBldg === 'church' ||
    osmBldg === 'cathedral' ||
    osmBldg === 'chapel' ||
    osmBldg === 'basilica' ||
    poiStr.includes('place_of_worship') ||
    poiStr.includes('church') ||
    poiStr.includes('cathedral') ||
    poiStr.includes('basilica') ||
    poiStr.includes('chapel') ||
    poiStr.includes('parish') ||
    poiStr.includes('mosque')
  ) {
    kind = 'church';
  } else if (
    osmBldg === 'hospital' ||
    poiStr.includes('hospital') ||
    poiStr.includes('medical') ||
    poiStr.includes('clinic') ||
    zoneClass === 'hospital'
  ) {
    kind = 'hospital';
  } else if (
    osmBldg === 'school' ||
    osmBldg === 'university' ||
    osmBldg === 'college' ||
    poiStr.includes('school') ||
    poiStr.includes('college') ||
    poiStr.includes('university') ||
    poiStr.includes('academy') ||
    zoneClass === 'school' ||
    zoneClass === 'university' ||
    zoneClass === 'college'
  ) {
    kind = 'school';
  } else if (
    osmBldg === 'retail' ||
    osmBldg === 'supermarket' ||
    poiStr.includes('mall') ||
    poiStr.includes('department_store') ||
    poiStr.includes('supermarket') ||
    poiStr.includes('hypermarket') ||
    poiStr.includes('robinsons') ||
    poiStr.includes('sm ') ||
    poiStr.includes('ayala malls') ||
    (footprintArea > 2600 && rawHeight > 0 && rawHeight < 34 && zoneClass !== 'industrial')
  ) {
    kind = 'mall';
  } else if (
    poiStr.includes('castle') ||
    poiStr.includes('fort') ||
    poiStr.includes('museum') ||
    poiStr.includes('monument') ||
    poiStr.includes('historic') ||
    poiStr.includes('plaza') ||
    poiStr.includes('palacio')
  ) {
    kind = 'heritage';
  } else if (
    osmBldg === 'industrial' ||
    osmBldg === 'warehouse' ||
    zoneClass === 'industrial' ||
    (footprintArea > 900 && rawHeight <= 10 && zoneClass !== 'commercial' && zoneClass !== 'retail')
  ) {
    kind = 'industrial';
  } else if (rawHeight >= 36 || (overpassTag?.height ?? 0) >= 36) {
    kind = 'skyscraper';
  } else if (
    osmBldg === 'apartments' ||
    osmBldg === 'hotel' ||
    rawHeight >= 18 ||
    (overpassTag?.height ?? 0) >= 18
  ) {
    kind = 'condo';
  } else if (
    osmBldg === 'commercial' ||
    osmBldg === 'office' ||
    zoneClass === 'commercial' ||
    zoneClass === 'retail' ||
    poiStr.includes('shop') ||
    poiStr.includes('restaurant') ||
    poiStr.includes('bank') ||
    poiStr.includes('hotel') ||
    poiStr.includes('cafe') ||
    poiStr.includes('office')
  ) {
    kind = footprintArea > 650 ? 'condo' : 'commercial';
  } else if (osmBldg === 'house' || osmBldg === 'residential' || osmBldg === 'detached' || footprintArea < 175) {
    // Typical Philippine house / townhouse footprint!
    kind = 'house';
  } else if (isBaked && footprintArea < 460) {
    kind = rawHeight >= 6.5 ? 'commercial' : 'house';
  } else if (isBaked) {
    kind = rawHeight >= 11 ? 'condo' : 'commercial';
  } else if (footprintArea < 460) {
    kind = hash > 0.45 ? 'commercial' : 'heritage';
  } else {
    kind = 'condo';
  }

  // 4. Compute 1:1 REAL-WORLD height:
  //    (1) Exact OSM `height` tag -> (2) `building:levels * 3.2m` (+ roof height) -> (3) MVT `render_height` -> (4) realistic fallback
  let height: number;
  if (isBaked) {
    height = rawHeight;
  } else if (overpassTag?.height && overpassTag.height > 2) {
    height = Math.min(overpassTag.height, 320);
  } else if (overpassTag?.levels && overpassTag.levels > 0) {
    height = Math.min(
      overpassTag.levels * EXPLORER_CONFIG.scale.floorHeightM + (overpassTag.roofHeight ?? 0),
      320
    );
  } else if (hasRealMappedHeight) {
    height = Math.min(rawHeight, 280);
  } else {
    switch (kind) {
      case 'house':
        // Realistic 1-story (3.6m) or 2-story (6.4m) Filipino home!
        height = hash < 0.52 ? 3.6 + hash * 1.6 : 6.0 + (hash - 0.52) * 3.0;
        break;
      case 'church':
        height = 14 + hash * 9;
        break;
      case 'hospital':
        height = 15 + hash * 14;
        break;
      case 'school':
        height = 8.5 + Math.floor(hash * 3) * EXPLORER_CONFIG.scale.floorHeightM; // 2 to 4 floors
        break;
      case 'mall':
        height = 13 + hash * 9; // 3 to 5 tall retail levels
        break;
      case 'industrial':
        height = 6.5 + hash * 4.5;
        break;
      case 'heritage':
        height = 7.5 + hash * 5.0; // 2 to 3 historic floors
        break;
      case 'commercial':
        height = 8.0 + Math.floor(hash * 4) * EXPLORER_CONFIG.scale.floorHeightM; // 2 to 5 story commercial
        break;
      case 'condo':
        height = 14 + Math.floor(hash * 6) * EXPLORER_CONFIG.scale.floorHeightM; // 4 to 9 story mid-rise
        break;
      case 'skyscraper':
        height = 42 + hash * 65;
        break;
    }
  }

  // Optional explicit OSM `roof:shape` override (flat, gabled, hipped, pyramidal)
  const roofShape = overpassTag?.roofShape ?? normalizeRoofShape(isBaked ? (props['roof'] as string | undefined) : undefined);
  const roofOverride: BuildingProfile['roofStyle'] | null =
    roofShape === 'flat'
      ? 'flat'
      : roofShape === 'gabled'
        ? 'gable'
        : roofShape === 'hipped'
          ? 'hip'
          : roofShape === 'pyramidal'
            ? 'pyramidal'
            : null;
  const roofHeight = overpassTag?.roofHeight;

  const finalize = (base: Omit<BuildingProfile, 'minHeight' | 'roofHeight'>): BuildingProfile => ({
    ...base,
    minHeight,
    roofHeight,
    roofStyle: roofOverride ?? base.roofStyle,
  });

  // 5. Assign distinct realistic architectural styling per building kind
  switch (kind) {
    case 'skyscraper': {
      const tints = [0xdbeafe, 0xcffafe, 0xcbd5e1, 0xbfdbfe, 0xe2e8f0, 0xd4e4f4];
      return finalize({
        kind,
        height,
        roofStyle: 'flat',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: 0x5c6878,
        uRepeatMeters: 24,
        vRepeatMeters: 28,
      });
    }
    case 'condo': {
      const tints = [0xf8fafc, 0xf1ece2, 0xe8eef5, 0xf4ece4, 0xe5eaf0];
      return finalize({
        kind,
        height,
        roofStyle: 'flat',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: 0x737d8c,
        uRepeatMeters: 20,
        vRepeatMeters: 21,
      });
    }
    case 'mall': {
      const tints = [0xf8fafc, 0xfef3c7, 0xe0f2fe, 0xf5f0e8];
      return finalize({
        kind,
        height,
        roofStyle: 'mall',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: 0x8b95a5,
        uRepeatMeters: 28,
        vRepeatMeters: 16,
      });
    }
    case 'commercial': {
      const tints = [0xf6efdf, 0xe9e4d8, 0xd9dcdc, 0xf0dcc4, 0xd5e2d3, 0xefe0a8, 0xcfdbe6, 0xe8c9bb, 0xc9c6be];
      return finalize({
        kind,
        height,
        // Low shops usually have metal roofs; taller ones have concrete decks
        roofStyle: isBaked && height < 9 ? 'hip' : 'flat',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: isBaked && height < 9 ? METAL_ROOFS[Math.floor(((hash * 13.7) % 1) * METAL_ROOFS.length)] : 0x8d8c87,
        uRepeatMeters: 16,
        vRepeatMeters: 14,
      });
    }
    case 'church': {
      const tints = [0xf3ead8, 0xeae0cc, 0xf5efe0];
      return finalize({
        kind,
        height,
        roofStyle: 'church',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: 0x9a4a35, // Terracotta cathedral tile
        uRepeatMeters: 18,
        vRepeatMeters: 15,
      });
    }
    case 'hospital': {
      return finalize({
        kind,
        height,
        roofStyle: 'hospital',
        wallTint: explicitColor ?? 0xf8fafc,
        roofColor: 0x8c97a8,
        uRepeatMeters: 22,
        vRepeatMeters: 18,
      });
    }
    case 'school': {
      const tints = [0xfdf2dc, 0xf8e7cc, 0xf4ece0];
      return finalize({
        kind,
        height,
        roofStyle: height < 18 ? 'hip' : 'flat',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: 0x8f3f32, // Classic PH school maroon/terracotta roof
        uRepeatMeters: 20,
        vRepeatMeters: 14,
      });
    }
    case 'industrial': {
      const tints = [0xd4d9e0, 0xc9d1db, 0xd8d5ce];
      return finalize({
        kind,
        height,
        roofStyle: 'gable',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: 0x5c6d7e, // Corrugated steel roof
        uRepeatMeters: 20,
        vRepeatMeters: 10,
      });
    }
    case 'heritage': {
      const tints = [0xf4e8d2, 0xead8be, 0xf7ecd8, 0xe5d4ba];
      return finalize({
        kind,
        height,
        roofStyle: height < 15 ? 'hip' : 'flat',
        wallTint: explicitColor ?? tints[Math.floor(hash * tints.length)],
        roofColor: 0xa44a32, // Spanish terracotta clay tile
        uRepeatMeters: 16,
        vRepeatMeters: 12,
      });
    }
    case 'house':
    default: {
      // Colorful realistic Filipino residential houses & galvanized Yero roofs!
      const wallTints = [0xf5ecda, 0xeadcc4, 0xd3e0e6, 0xeed3c8, 0xd6e4cf, 0xf0e3b0, 0xc4c0b6, 0xb3afa6, 0xe6e6e2];
      return finalize({
        kind: 'house',
        height,
        roofStyle: 'hip',
        wallTint: explicitColor ?? wallTints[Math.floor(hash * wallTints.length)],
        roofColor: METAL_ROOFS[Math.floor(((hash * 13.7) % 1) * METAL_ROOFS.length)],
        uRepeatMeters: 12,
        vRepeatMeters: 7.2,
      });
    }
  }
}

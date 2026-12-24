import * as THREE from 'three';
import { EXPLORER_CONFIG } from '../config';
import { LocalProjection, latLngToTile } from '../geo/projection';
import { OverpassEnricher, ProjectedOverpassData } from './OverpassEnricher';
import { FacadeMaterialSet, createWorldMaterials } from './ProceduralTextures';
import { TerrainElevation } from './TerrainElevation';
import { ParsedPOI, TileFetcher } from './TileFetcher';
import {
  BuildingCollider,
  BuiltTile,
  MAIN_ROAD_CLASSES,
  buildTileMesh,
  lampBulbMaterial,
  setPoiPinDiscovered,
} from './TileBuilder';

const TILE_ZOOM = EXPLORER_CONFIG.streaming.vectorZoom;
const LOAD_RADIUS = EXPLORER_CONFIG.streaming.loadRadius; // 3x3 grid of z14 tiles (~7km x 7km)
const KEEP_RADIUS = EXPLORER_CONFIG.streaming.keepRadius;

const DISCOVERIES_STORAGE_KEY = 'lakbay3d_discoveries';

export class WorldManager {
  public readonly worldGroup = new THREE.Group();
  public readonly projection: LocalProjection;
  public readonly terrain = new TerrainElevation();
  public readonly overpass = new OverpassEnricher();
  public readonly materials: FacadeMaterialSet;

  private readonly fetcher = new TileFetcher();
  private readonly tiles = new Map<string, BuiltTile>();
  private readonly loadingKeys = new Set<string>();
  private projectedOverpass: ProjectedOverpassData | null = null;
  private lastCenterKey = '';
  private generationId = 0;
  private rebasing = false;
  private pendingResets = 0;

  public readonly discoveredNames = new Set<string>();
  public readonly discoveredList: Array<{ name: string; category: string }> = [];
  public onStatusChange?: (loadingCount: number, loadedCount: number) => void;
  public onPoiDiscovered?: (poi: ParsedPOI) => void;

  constructor(initialLat: number, initialLng: number) {
    this.projection = new LocalProjection(initialLat, initialLng);
    this.materials = createWorldMaterials();
    this.loadSavedDiscoveries();
  }

  private loadSavedDiscoveries(): void {
    try {
      const raw = localStorage.getItem(DISCOVERIES_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const entry of parsed) {
        if (
          entry &&
          typeof entry.name === 'string' &&
          entry.name.trim().length > 0 &&
          !this.discoveredNames.has(entry.name)
        ) {
          const name = entry.name.slice(0, 80);
          const category = typeof entry.category === 'string' ? entry.category.slice(0, 40) : 'Landmark';
          this.discoveredNames.add(name);
          this.discoveredList.push({ name, category });
        }
      }
    } catch {
      // Ignore corrupted localStorage gracefully
    }
  }

  private saveDiscoveries(): void {
    try {
      localStorage.setItem(DISCOVERIES_STORAGE_KEY, JSON.stringify(this.discoveredList.slice(0, 200)));
    } catch {
      // Ignore storage quota/privacy errors
    }
  }

  public setNightFactor(factor: number): void {
    this.materials.setNightFactor(factor);
    lampBulbMaterial.emissiveIntensity = 0.2 + factor * 2.4;
  }

  private beaconTimer = 0;

  public animateEnvironment(dt: number): void {
    // Smoothly scroll water normal map for shimmering water
    this.materials.waterNormal.offset.x += dt * 0.035;
    this.materials.waterNormal.offset.y += dt * 0.022;

    // Blink tall skyscraper aviation warning beacons realistically
    this.beaconTimer += dt;
    const pulse = 0.5 + 0.5 * Math.sin(this.beaconTimer * 3.4);
    this.materials.beaconMat.color.setRGB(0.45 + pulse * 0.55, 0.06, 0.06);
  }

  public getGroundY(x: number, z: number): number {
    return this.terrain.getLocalY(x, z, this.projection);
  }

  public getSlopeAt(x: number, z: number, heading: number) {
    return this.terrain.getSlopeAt(x, z, heading, this.projection);
  }

  /** True while the origin has moved but the player's position has not caught up, so the two must not be compared */
  public get isRelocating(): boolean {
    return this.rebasing || this.pendingResets > 0;
  }

  public async resetToLocation(lat: number, lng: number): Promise<void> {
    this.pendingResets++;
    try {
      await this.loadAroundNewOrigin(lat, lng);
    } finally {
      this.pendingResets--;
    }
  }

  private async loadAroundNewOrigin(lat: number, lng: number): Promise<void> {
    this.generationId++;
    this.clearAllTiles();
    this.projection.setOrigin(lat, lng);
    this.projectedOverpass = null;
    this.lastCenterKey = '';

    const gen = this.generationId;
    const center = latLngToTile(lat, lng, TILE_ZOOM);

    // Kick off non-blocking live Overpass API tag enrichment in parallel with DEM + MVT!
    void this.overpass.prefetchAround(lat, lng).then((enriched) => {
      if (!enriched || gen !== this.generationId) return;
      const hasTags =
        enriched.buildings.length > 0 || enriched.roads.length > 0 || enriched.trees.length > 0;
      if (!hasTags) return;
      this.projectedOverpass = this.overpass.projectForTile(this.projection);
      // Quietly refresh center tile with exact OSM heights, roof shapes, lanes & natural=tree nodes
      const centerKey = `${center.z}/${center.x}/${center.y}`;
      const existing = this.tiles.get(centerKey);
      if (existing) {
        this.worldGroup.remove(existing.group);
        existing.dispose();
        this.tiles.delete(centerKey);
        void this.loadSingleTile(center.z, center.x, center.y, gen);
      }
    });

    // Fetch real DEM elevation tile for this location first (fast ~100ms, safe fallback)
    await this.terrain.prefetchForOrigin(lat, lng);
    if (gen !== this.generationId) return;

    // Load center vector tile first for instant playability
    await this.loadSingleTile(center.z, center.x, center.y, gen);

    // Stream surrounding ring in parallel
    this.updateAroundPlayer(0, 0);
  }

  /**
   * Automatic Floating-Origin Rebasing:
   * Whenever the explorer travels beyond `EXPLORER_CONFIG.scale.rebaseDistanceM` from the
   * local ENU origin, seamlessly re-center the WGS84 tangent plane at the player's current
   * lat/lng so 32-bit WebGL coordinates never suffer floating-point jitter!
   */
  public async rebaseIfNeeded(
    playerX: number,
    playerZ: number,
    onOriginShifted: (dx: number, dz: number, newLat: number, newLng: number) => void
  ): Promise<boolean> {
    if (this.rebasing) return false;
    if (Math.hypot(playerX, playerZ) < EXPLORER_CONFIG.scale.rebaseDistanceM) return false;

    this.rebasing = true;
    try {
      const { lat, lng } = this.projection.localToLatLng(playerX, playerZ);
      await this.resetToLocation(lat, lng);
      onOriginShifted(-playerX, -playerZ, lat, lng);
      return true;
    } finally {
      this.rebasing = false;
    }
  }

  public clearAllTiles(): void {
    for (const tile of this.tiles.values()) {
      this.worldGroup.remove(tile.group);
      tile.dispose();
    }
    this.tiles.clear();
    this.loadingKeys.clear();
  }

  /** Build solid facade parts near the player, a few milliseconds per frame */
  public updateDetails(playerX: number, playerZ: number): void {
    if (this.isRelocating) return;
    let budget: number | undefined;
    for (const tile of this.tiles.values()) budget = tile.details.update(playerX, playerZ, budget);
  }

  public updateAroundPlayer(playerX: number, playerZ: number): void {
    const { lat, lng } = this.projection.localToLatLng(playerX, playerZ);
    const center = latLngToTile(lat, lng, TILE_ZOOM);
    const centerKey = `${center.z}/${center.x}/${center.y}`;
    if (centerKey === this.lastCenterKey) return;
    this.lastCenterKey = centerKey;

    this.terrain.ensureAround(lat, lng);
    const gen = this.generationId;

    // Unload distant tiles
    for (const [key, tile] of this.tiles.entries()) {
      if (
        Math.abs(tile.x - center.x) > KEEP_RADIUS ||
        Math.abs(tile.y - center.y) > KEEP_RADIUS
      ) {
        this.worldGroup.remove(tile.group);
        tile.dispose();
        this.tiles.delete(key);
      }
    }

    // Queue missing tiles sorted by distance from center
    const coords: Array<{ dx: number; dy: number; dist: number }> = [];
    for (let dx = -LOAD_RADIUS; dx <= LOAD_RADIUS; dx++) {
      for (let dy = -LOAD_RADIUS; dy <= LOAD_RADIUS; dy++) {
        coords.push({ dx, dy, dist: dx * dx + dy * dy });
      }
    }
    coords.sort((a, b) => a.dist - b.dist);

    for (const { dx, dy } of coords) {
      this.loadSingleTile(TILE_ZOOM, center.x + dx, center.y + dy, gen);
    }
  }

  private async loadSingleTile(
    z: number,
    x: number,
    y: number,
    gen: number
  ): Promise<void> {
    const key = `${z}/${x}/${y}`;
    if (this.tiles.has(key) || this.loadingKeys.has(key)) return;
    this.loadingKeys.add(key);
    this.notifyStatus();

    try {
      const parsed = await this.fetcher.fetchTile(z, x, y, this.projection);
      if (gen !== this.generationId) return;
      if (parsed) {
        const built = buildTileMesh(
          parsed,
          this.discoveredNames,
          this.materials,
          this.terrain,
          this.projection,
          this.projectedOverpass
        );
        this.tiles.set(key, built);
        this.worldGroup.add(built.group);
      }
    } finally {
      this.loadingKeys.delete(key);
      this.notifyStatus();
    }
  }

  private notifyStatus(): void {
    this.onStatusChange?.(this.loadingKeys.size, this.tiles.size);
  }

  public getLoadedTiles(): IterableIterator<BuiltTile> {
    return this.tiles.values();
  }

  /** Animate floating POI pins and check proximity for discoveries */
  public updatePois(elapsed: number, playerX: number, playerZ: number): void {
    const bob = Math.sin(elapsed * 2.6) * 1.1;
    for (const tile of this.tiles.values()) {
      for (const item of tile.poiMeshes) {
        item.mesh.position.y = item.baseY + bob;
        item.mesh.rotation.y = elapsed * 1.4;

        if (!this.discoveredNames.has(item.poi.name)) {
          const dx = item.poi.x - playerX;
          const dz = item.poi.z - playerZ;
          if (dx * dx + dz * dz < 48 * 48) {
            this.discoveredNames.add(item.poi.name);
            this.discoveredList.unshift({
              name: item.poi.name,
              category: item.poi.category,
            });
            this.saveDiscoveries();
            setPoiPinDiscovered(item.mesh);
            this.onPoiDiscovered?.(item.poi);
          }
        }
      }
    }
  }

  /** Find nearest named MAIN road to the player */
  public findNearestStreet(playerX: number, playerZ: number): string | null {
    let bestName: string | null = null;
    let bestDistSq = 160 * 160;

    for (const tile of this.tiles.values()) {
      for (const rn of tile.data.roadNames) {
        if (!MAIN_ROAD_CLASSES.has(rn.roadClass)) continue;
        for (let i = 0; i < rn.points.length; i++) {
          const pt = rn.points[i];
          const dx = pt.x - playerX;
          const dz = pt.z - playerZ;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestName = rn.ref && !rn.name.includes(rn.ref) ? `${rn.name} (${rn.ref})` : rn.name;
          }
        }
      }
    }
    return bestName;
  }

  /** Find nearest district/neighborhood label for live location HUD */
  public findNearestDistrict(playerX: number, playerZ: number): string | null {
    let bestName: string | null = null;
    let bestDistSq = 950 * 950;

    for (const tile of this.tiles.values()) {
      for (const pl of tile.data.places) {
        if (pl.kind !== 'district') continue;
        const dx = pl.x - playerX;
        const dz = pl.z - playerZ;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestName = pl.name;
        }
      }
    }
    return bestName;
  }

  /** Exact point-in-polygon helper for building collision */
  private pointInRing(x: number, z: number, ring: Array<{ x: number; z: number }>): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i].x, zi = ring[i].z;
      const xj = ring[j].x, zj = ring[j].z;
      const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /** Closest point on polygon boundary ring to (px, pz) */
  private closestPointOnRing(
    px: number,
    pz: number,
    ring: Array<{ x: number; z: number }>
  ): { cx: number; cz: number; distSq: number } {
    let bestX = px;
    let bestZ = pz;
    let bestDistSq = Infinity;

    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      let t = 0;
      if (lenSq > 1e-6) {
        t = Math.max(0, Math.min(1, ((px - a.x) * abx + (pz - a.z) * abz) / lenSq));
      }
      const cx = a.x + abx * t;
      const cz = a.z + abz * t;
      const dx = px - cx;
      const dz = pz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestX = cx;
        bestZ = cz;
      }
    }
    return { cx: bestX, cz: bestZ, distSq: bestDistSq };
  }

  /** Check if a point is clear of all building polygons by at least `margin` meters */
  public isClearOfBuildings(x: number, z: number, margin: number): boolean {
    for (const tile of this.tiles.values()) {
      for (let i = 0; i < tile.colliders.length; i++) {
        const b = tile.colliders[i];
        if (
          x + margin < b.minX ||
          x - margin > b.maxX ||
          z + margin < b.minZ ||
          z - margin > b.maxZ
        ) {
          continue;
        }
        if (this.pointInRing(x, z, b.ring)) return false;
        const { distSq } = this.closestPointOnRing(x, z, b.ring);
        if (distSq < margin * margin) return false;
      }
    }
    return true;
  }

  /** Snap a spawn point strictly onto the nearest Main Road (or elevated Skyway when requested!) */
  public findNearestRoadPoint(
    targetX: number,
    targetZ: number,
    preferSkyway = false
  ): { x: number; z: number; y: number; heading: number; isSkyway: boolean } | null {
    let bestX = targetX;
    let bestZ = targetZ;
    let bestY = this.getGroundY(targetX, targetZ) + 0.35;
    let bestHeading = 0;
    let bestIsSkyway = false;
    let bestScore = Infinity;
    let found = false;

    for (const tile of this.tiles.values()) {
      for (const s of tile.mainRoadSegs) {
        const mx = (s.ax + s.bx) * 0.5;
        const mz = (s.az + s.bz) * 0.5;
        const distSq = (mx - targetX) * (mx - targetX) + (mz - targetZ) * (mz - targetZ);
        if (distSq > 750 * 750) continue;

        if (!s.isSkyway && !this.isClearOfBuildings(mx, mz, 2.8)) continue;

        const heading = Math.atan2(s.bx - s.ax, s.bz - s.az);
        const camX = mx - Math.sin(heading) * 11;
        const camZ = mz - Math.cos(heading) * 11;
        const camClear = s.isSkyway || this.isClearOfBuildings(camX, camZ, 2.0);

        let score = Math.sqrt(distSq) + (camClear ? 0 : 80);
        if (preferSkyway) {
          // Strongly prioritize elevated Skyway segments when teleporting to Skyway preset!
          score += s.isSkyway ? -300 : 250;
        } else if (s.isSkyway) {
          score += 120;
        }

        if (score < bestScore) {
          bestScore = score;
          bestX = mx;
          bestZ = mz;
          bestY = (s.deckYa + s.deckYb) * 0.5;
          bestHeading = heading;
          bestIsSkyway = s.isSkyway;
          found = true;
        }
      }
    }
    return found
      ? { x: bestX, z: bestZ, y: bestY, heading: bestHeading, isSkyway: bestIsSkyway }
      : null;
  }

  /**
   * Multi-Level Main-Road Constraint Solver (Ground Roads + Bridges + Elevated Skyways!):
   * Matches the road level closest to the player's current elevation `curY` so you can drive
   * cleanly underneath a Skyway OR up on top of the elevated Skyway deck above the city!
   */
  public constrainToMainRoads(
    x: number,
    z: number,
    curY: number,
    bodyRadius: number,
    allowSidewalk = false
  ): {
    x: number;
    z: number;
    deckY: number;
    onSkyway: boolean;
    hitBoundary: boolean;
    normalX: number;
    normalZ: number;
  } {
    // 1. Check all segments containing (x, z) horizontally; pick the one closest vertically to curY!
    let insideDeckY = curY;
    let insideVertDiff = Infinity;
    let insideOnSkyway = false;
    let foundInside = false;

    // Track closest boundary fallback in case player stepped outside road edges
    let bestBoundaryScore = Infinity;
    let bestCx = x;
    let bestCz = z;
    let bestAllowed = 0;
    let bestDeckY = curY;
    let bestOnSkyway = false;

    for (const tile of this.tiles.values()) {
      const segs = tile.mainRoadSegs;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (x < s.minX - 60 || x > s.maxX + 60 || z < s.minZ - 60 || z > s.maxZ + 60) {
          continue;
        }
        const abx = s.bx - s.ax;
        const abz = s.bz - s.az;
        const lenSq = abx * abx + abz * abz;
        let t = 0;
        if (lenSq > 1e-6) {
          t = Math.max(0, Math.min(1, ((x - s.ax) * abx + (z - s.az) * abz) / lenSq));
        }
        const cx = s.ax + abx * t;
        const cz = s.az + abz * t;
        const dx = x - cx;
        const dz = z - cz;
        const d2 = dx * dx + dz * dz;
        const segDeckY = s.deckYa + (s.deckYb - s.deckYa) * t;
        const vertDiff = Math.abs(segDeckY - curY);

        const allowed = allowSidewalk
          ? s.halfW + Math.max(0.8, s.sidewalkW) - 0.35
          : Math.max(1.8, s.halfW - bodyRadius * 0.55);

        if (d2 <= allowed * allowed) {
          // Only snap onto segments within a reasonable vertical step (allows smooth ramps, prevents jumping up to Skyway from ground below!)
          if (vertDiff < 4.8 && vertDiff < insideVertDiff) {
            insideVertDiff = vertDiff;
            insideDeckY = segDeckY;
            insideOnSkyway = s.isSkyway;
            foundInside = true;
          }
          continue;
        }

        if (vertDiff < 5.5) {
          const excess = Math.sqrt(d2) - allowed;
          const score = excess + vertDiff * 1.2;
          if (score < bestBoundaryScore) {
            bestBoundaryScore = score;
            bestCx = cx;
            bestCz = cz;
            bestAllowed = allowed;
            bestDeckY = segDeckY;
            bestOnSkyway = s.isSkyway;
          }
        }
      }
    }

    if (foundInside) {
      return {
        x,
        z,
        deckY: insideDeckY,
        onSkyway: insideOnSkyway,
        hitBoundary: false,
        normalX: 0,
        normalZ: 0,
      };
    }

    if (bestBoundaryScore === Infinity) {
      return {
        x,
        z,
        deckY: this.getGroundY(x, z) + 0.35,
        onSkyway: false,
        hitBoundary: false,
        normalX: 0,
        normalZ: 0,
      };
    }

    const dx = x - bestCx;
    const dz = z - bestCz;
    const dist = Math.hypot(dx, dz) || 1;
    return {
      x: bestCx + (dx / dist) * bestAllowed,
      z: bestCz + (dz / dist) * bestAllowed,
      deckY: bestDeckY,
      onSkyway: bestOnSkyway,
      hitBoundary: true,
      normalX: -dx / dist,
      normalZ: -dz / dist,
    };
  }

  /** Lookup highest matching main road deck Y near (x, z) so Skyway street signs float above the viaduct */
  public getRoadDeckY(x: number, z: number, preferSkyway = false): number {
    let bestY = this.getGroundY(x, z);
    let bestDistSq = 28 * 28;
    let foundSkyway = false;

    for (const tile of this.tiles.values()) {
      const segs = tile.mainRoadSegs;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (x < s.minX - 28 || x > s.maxX + 28 || z < s.minZ - 28 || z > s.maxZ + 28) continue;
        const abx = s.bx - s.ax;
        const abz = s.bz - s.az;
        const lenSq = abx * abx + abz * abz;
        const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - s.ax) * abx + (z - s.az) * abz) / lenSq)) : 0;
        const cx = s.ax + abx * t;
        const cz = s.az + abz * t;
        const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
        const segY = s.deckYa + (s.deckYb - s.deckYa) * t;
        if (preferSkyway && s.isSkyway && d2 < 32 * 32) {
          if (!foundSkyway || segY > bestY) {
            foundSkyway = true;
            bestY = segY;
            bestDistSq = d2;
          }
        } else if (!foundSkyway && d2 < bestDistSq) {
          bestDistSq = d2;
          bestY = segY;
        }
      }
    }
    return bestY;
  }

  /**
   * Airtight Iterative 2D Circle-vs-Exact-Polygon Building Collision Solver:
   * Resolves exact polygon edges AND interior containment across 3 passes so
   * players and vehicles can NEVER penetrate, clip corners, or get stuck inside buildings.
   */
  public resolveBuildingCollision(
    x: number,
    z: number,
    radius: number
  ): { x: number; z: number; hit: boolean; normalX: number; normalZ: number } {
    let rx = x;
    let rz = z;
    let hit = false;
    let totalPushX = 0;
    let totalPushZ = 0;

    for (let pass = 0; pass < 3; pass++) {
      let passHit = false;
      for (const tile of this.tiles.values()) {
        for (let i = 0; i < tile.colliders.length; i++) {
          const b: BuildingCollider = tile.colliders[i];
          if (
            rx + radius < b.minX ||
            rx - radius > b.maxX ||
            rz + radius < b.minZ ||
            rz - radius > b.maxZ
          ) {
            continue;
          }

          const inside = this.pointInRing(rx, rz, b.ring);
          const { cx, cz, distSq } = this.closestPointOnRing(rx, rz, b.ring);

          if (inside) {
            // Point somehow entered polygon: eject cleanly outward past nearest edge!
            hit = true;
            passHit = true;
            const dist = Math.sqrt(distSq);
            let nx: number;
            let nz: number;
            if (dist > 1e-4) {
              nx = (cx - rx) / dist;
              nz = (cz - rz) / dist;
            } else {
              // On exact boundary: push away from AABB center
              const bCx = (b.minX + b.maxX) * 0.5;
              const bCz = (b.minZ + b.maxZ) * 0.5;
              const l = Math.hypot(rx - bCx, rz - bCz) || 1;
              nx = (rx - bCx) / l;
              nz = (rz - bCz) / l;
            }
            const push = dist + radius + 0.06;
            rx += nx * push;
            rz += nz * push;
            totalPushX += nx * push;
            totalPushZ += nz * push;
          } else if (distSq < radius * radius) {
            hit = true;
            passHit = true;
            const dist = Math.sqrt(distSq);
            let nx: number;
            let nz: number;
            if (dist > 1e-4) {
              nx = (rx - cx) / dist;
              nz = (rz - cz) / dist;
            } else {
              const bCx = (b.minX + b.maxX) * 0.5;
              const bCz = (b.minZ + b.maxZ) * 0.5;
              const l = Math.hypot(rx - bCx, rz - bCz) || 1;
              nx = (rx - bCx) / l;
              nz = (rz - bCz) / l;
            }
            const push = radius - dist + 0.01;
            rx += nx * push;
            rz += nz * push;
            totalPushX += nx * push;
            totalPushZ += nz * push;
          }
        }
      }
      if (!passHit) break;
    }

    const pushLen = Math.hypot(totalPushX, totalPushZ);
    return {
      x: rx,
      z: rz,
      hit,
      normalX: pushLen > 1e-5 ? totalPushX / pushLen : 0,
      normalZ: pushLen > 1e-5 ? totalPushZ / pushLen : 0,
    };
  }

  /**
   * Multi-Sphere Vehicle Capsule Collision (front bumper + center + rear bumper):
   * Ensures the full length of a Jeepney/Car NEVER clips into a building wall!
   */
  public resolveVehicleCollision(
    x: number,
    z: number,
    heading: number,
    halfWidth: number,
    frontOffset: number,
    rearOffset: number
  ): { x: number; z: number; hit: boolean; normalX: number; normalZ: number } {
    let rx = x;
    let rz = z;
    let anyHit = false;
    let sumNx = 0;
    let sumNz = 0;

    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const offsets = [0, frontOffset, rearOffset];

    for (let iter = 0; iter < 2; iter++) {
      let iterHit = false;
      for (let o = 0; o < offsets.length; o++) {
        const off = offsets[o];
        const sx = rx + sinH * off;
        const sz = rz + cosH * off;
        const res = this.resolveBuildingCollision(sx, sz, halfWidth);
        if (res.hit) {
          anyHit = true;
          iterHit = true;
          rx += res.x - sx;
          rz += res.z - sz;
          sumNx += res.normalX;
          sumNz += res.normalZ;
        }
      }
      if (!iterHit) break;
    }

    const nLen = Math.hypot(sumNx, sumNz);
    return {
      x: rx,
      z: rz,
      hit: anyHit,
      normalX: nLen > 1e-5 ? sumNx / nLen : 0,
      normalZ: nLen > 1e-5 ? sumNz / nLen : 0,
    };
  }

  /** Pull camera forward/down if a building or overhead Skyway deck sits between player and camera */
  public clampCameraToBuildings(
    targetX: number,
    targetZ: number,
    targetY: number,
    camX: number,
    camZ: number,
    camY: number,
    onSkyway = false
  ): { x: number; y: number; z: number; overheadClamped: boolean } {
    let outX = camX;
    let outY = camY;
    let outZ = camZ;
    let overheadClamped = false;

    // 1. ALWAYS prevent chase camera from slicing into ANY overhead Skyway deck (including upper ramps above lower Skyways!)
    let lowestOverheadDeck = Infinity;
    const skySteps = 12;
    for (const tile of this.tiles.values()) {
      const segs = tile.mainRoadSegs;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (!s.isSkyway) continue;
        const pad = s.halfW + 7.5;
        const rayMinX = Math.min(targetX, camX) - pad;
        const rayMaxX = Math.max(targetX, camX) + pad;
        const rayMinZ = Math.min(targetZ, camZ) - pad;
        const rayMaxZ = Math.max(targetZ, camZ) + pad;
        if (s.maxX < rayMinX || s.minX > rayMaxX || s.maxZ < rayMinZ || s.minZ > rayMaxZ) {
          continue;
        }
        const abx = s.bx - s.ax;
        const abz = s.bz - s.az;
        const lenSq = abx * abx + abz * abz;
        for (let k = 0; k <= skySteps; k++) {
          const f = k / skySteps;
          const px = targetX + (camX - targetX) * f;
          const pz = targetZ + (camZ - targetZ) * f;
          const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - s.ax) * abx + (pz - s.az) * abz) / lenSq)) : 0;
          const cx = s.ax + abx * t;
          const cz = s.az + abz * t;
          const distSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
          if (distSq <= (s.halfW + 6.0) * (s.halfW + 6.0)) {
            const deckY = s.deckYa + (s.deckYb - s.deckYa) * t;
            if (deckY > targetY + 2.0 && deckY < lowestOverheadDeck) {
              lowestOverheadDeck = deckY;
            }
          }
        }
      }
    }

    if (lowestOverheadDeck !== Infinity && outY > lowestOverheadDeck - 2.9) {
      outY = Math.max(targetY + 1.85, lowestOverheadDeck - 2.9);
      overheadClamped = true;
      // Also tuck camera slightly closer behind vehicle when clearance is tight so upper girder never blocks view
      const clearance = lowestOverheadDeck - targetY;
      if (clearance < 9.0) {
        const tuck = Math.max(0.52, clearance / 9.5);
        outX = targetX + (camX - targetX) * tuck;
        outZ = targetZ + (camZ - targetZ) * tuck;
      }
    }

    // 2. Building occlusion clamp using height ABOVE LOCAL TERRAIN (works properly on hills)
    const heightAboveTerrain = outY - this.getGroundY(outX, outZ);
    if (onSkyway || heightAboveTerrain > 28) {
      return { x: outX, y: outY, z: outZ, overheadClamped };
    }

    const steps = 10;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const px = targetX + (outX - targetX) * t;
      const pz = targetZ + (outZ - targetZ) * t;
      if (!this.isClearOfBuildings(px, pz, 0.85)) {
        const safeT = Math.max(0.22, (s - 1) / steps);
        return {
          x: targetX + (outX - targetX) * safeT,
          y: outY,
          z: targetZ + (outZ - targetZ) * safeT,
          overheadClamped,
        };
      }
    }
    return { x: outX, y: outY, z: outZ, overheadClamped };
  }
}

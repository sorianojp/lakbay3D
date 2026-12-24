import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { EXPLORER_CONFIG } from '../config';
import { LocalProjection } from '../geo/projection';
import { clipTileToProvince, provinceCoverage } from '../regions/pangasinan/clip';
import { BAKED_CITIES } from '../regions/pangasinan/registry';
import { BakedCityTiles, applyBakedTile } from './BakedCityTiles';
import type { PoleWire, StreetPole } from './StreetPoles';

export interface ParsedPolygon {
  rings: Array<Array<{ x: number; z: number }>>;
  props: Record<string, unknown>;
}

export interface ParsedLine {
  points: Array<{ x: number; z: number }>;
  props: Record<string, unknown>;
}

export interface ParsedPOI {
  id: string;
  name: string;
  category: string;
  poiClass: string;
  subclass: string;
  x: number;
  z: number;
  rank: number;
}

export interface ParsedRoadName {
  name: string;
  ref: string;
  roadClass: string;
  points: Array<{ x: number; z: number }>;
  x: number;
  z: number;
}

export interface ParsedPlaceLabel {
  name: string;
  kind: 'district' | 'water' | 'park';
  x: number;
  z: number;
  rank: number;
}

export interface ParsedLanduseZone {
  zoneClass: string;
  ring: Array<{ x: number; z: number }>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ParsedTileData {
  key: string;
  z: number;
  x: number;
  y: number;
  buildings: ParsedPolygon[];
  roads: ParsedLine[];
  roadNames: ParsedRoadName[];
  water: ParsedPolygon[];
  waterways: ParsedLine[];
  parks: ParsedPolygon[];
  landuseZones: ParsedLanduseZone[];
  pois: ParsedPOI[];
  places: ParsedPlaceLabel[];
  /** Power and telecom poles, only where a baked city has them */
  poles?: StreetPole[];
  poleWires?: PoleWire[];
  /** Set only on tiles the province line crosses: the polygons that lie inside it */
  provinceLand?: Array<Array<Array<{ x: number; z: number }>>>;
}

const OPENFREEMAP_TILEJSON = EXPLORER_CONFIG.endpoints.openFreeMapTileJson;

function emptyTile(z: number, x: number, y: number): ParsedTileData {
  return {
    key: `${z}/${x}/${y}`,
    z,
    x,
    y,
    buildings: [],
    roads: [],
    roadNames: [],
    water: [],
    waterways: [],
    parks: [],
    landuseZones: [],
    pois: [],
    places: [],
  };
}

export class TileFetcher {
  private tileUrlTemplate: string | null = null;
  private initPromise: Promise<void> | null = null;
  private rawCache = new Map<string, ArrayBuffer>();
  private inFlight = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly baked = new BakedCityTiles(BAKED_CITIES);

  public async ensureInitialized(): Promise<void> {
    if (this.tileUrlTemplate) return;
    if (!this.initPromise) {
      this.initPromise = this.fetchTileJson();
    }
    return this.initPromise;
  }

  private async fetchTileJson(): Promise<void> {
    try {
      const res = await fetch(OPENFREEMAP_TILEJSON);
      if (!res.ok) throw new Error(`TileJSON HTTP ${res.status}`);
      const json = (await res.json()) as { tiles?: string[] };
      if (json.tiles && json.tiles.length > 0) {
        this.tileUrlTemplate = json.tiles[0];
        return;
      }
    } catch (err) {
      console.warn('[TileFetcher] OpenFreeMap TileJSON lookup failed:', err);
    }
    this.tileUrlTemplate = EXPLORER_CONFIG.endpoints.openFreeMapFallbackTemplate;
  }

  public async fetchTile(
    z: number,
    x: number,
    y: number,
    projection: LocalProjection
  ): Promise<ParsedTileData | null> {
    const key = `${z}/${x}/${y}`;
    if (provinceCoverage(z, x, y) === 'outside') return null;
    const bakedPromise = this.baked.get(key);
    await this.ensureInitialized();

    let buf = this.rawCache.get(key) ?? null;
    if (!buf) {
      let promise = this.inFlight.get(key);
      if (!promise) {
        promise = this.downloadTile(z, x, y);
        this.inFlight.set(key, promise);
      }
      buf = await promise;
      this.inFlight.delete(key);
      if (buf) {
        if (this.rawCache.size > 120) {
          const firstKey = this.rawCache.keys().next().value;
          if (firstKey) this.rawCache.delete(firstKey);
        }
        this.rawCache.set(key, buf);
      }
    }

    const baked = await bakedPromise;
    const hasLive = buf !== null && buf.byteLength > 0;
    if (!hasLive && !baked) return null;
    const data = hasLive ? this.parseMvt(buf!, z, x, y, projection) : emptyTile(z, x, y);
    if (baked) applyBakedTile(data, baked, projection);
    clipTileToProvince(data, projection);
    return data;
  }

  private async downloadTile(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
    if (!this.tileUrlTemplate) return null;
    const url = this.tileUrlTemplate
      .replace('{z}', String(z))
      .replace('{x}', String(x))
      .replace('{y}', String(y));
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      return await res.arrayBuffer();
    } catch {
      return null;
    }
  }

  private parseMvt(
    buffer: ArrayBuffer,
    z: number,
    x: number,
    y: number,
    projection: LocalProjection
  ): ParsedTileData {
    const tile = new VectorTile(new Pbf(new Uint8Array(buffer)));
    const data = emptyTile(z, x, y);

    const toLocal = (px: number, py: number, extent: number) =>
      projection.tilePointToLocal(x, y, z, px, py, extent);

    // Split Mapbox Vector Tile MultiPolygons into individual [outer, ...holes] polygons!
    // In MVT screen coordinates (X right, Y down), CW exterior rings have positive shoelace area (x1*y2 - x2*y1 > 0),
    // while CCW interior holes have negative area and attach to the preceding exterior ring.
    const splitMvtPolygons = (
      geom: Array<Array<{ x: number; y: number }>>,
      extent: number
    ): Array<Array<Array<{ x: number; z: number }>>> => {
      const polygons: Array<Array<Array<{ x: number; z: number }>>> = [];
      let current: Array<Array<{ x: number; z: number }>> | null = null;

      for (const rawRing of geom) {
        if (rawRing.length < 3) continue;
        let area2 = 0;
        for (let k = 0, j = rawRing.length - 1; k < rawRing.length; j = k++) {
          area2 += rawRing[j].x * rawRing[k].y - rawRing[k].x * rawRing[j].y;
        }
        if (Math.abs(area2) < 0.5) continue;

        const localRing = rawRing.map((pt) => toLocal(pt.x, pt.y, extent));
        if (area2 > 0 || !current) {
          current = [localRing];
          polygons.push(current);
        } else {
          current.push(localRing);
        }
      }
      return polygons;
    };

    // 1. Buildings (split OpenFreeMap height-batched MultiPolygons into true individual buildings!)
    const bLayer = tile.layers['building'];
    if (bLayer) {
      for (let i = 0; i < bLayer.length; i++) {
        const feat = bLayer.feature(i);
        if (feat.type !== 3) continue;
        // Per OpenMapTiles 3D spec, hide_3d:true marks parent outlines superseded by 3D building:part features
        if (feat.properties['hide_3d'] === true || feat.properties['hide_3d'] === 'true') {
          continue;
        }
        const geom = feat.loadGeometry();
        const polys = splitMvtPolygons(geom, feat.extent);
        for (const rings of polys) {
          data.buildings.push({ rings, props: feat.properties });
        }
      }
    }

    // 2. Transportation (Roads)
    const tLayer = tile.layers['transportation'];
    if (tLayer) {
      for (let i = 0; i < tLayer.length; i++) {
        const feat = tLayer.feature(i);
        if (feat.type !== 2) continue;
        const cls = String(feat.properties['class'] ?? '');
        if (cls === 'ferry' || cls === 'aerialway') continue;
        const geom = feat.loadGeometry();
        for (const line of geom) {
          if (line.length < 2) continue;
          const points = line.map((pt) => toLocal(pt.x, pt.y, feat.extent));
          data.roads.push({ points, props: feat.properties });
        }
      }
    }

    // 3. Road & Street Names (keep full line vertices so labels align directly onto the street!)
    const tnLayer = tile.layers['transportation_name'];
    if (tnLayer) {
      for (let i = 0; i < tnLayer.length; i++) {
        const feat = tnLayer.feature(i);
        const name = String(
          feat.properties['name:en'] ?? feat.properties['name'] ?? ''
        ).trim();
        const ref = String(feat.properties['ref'] ?? '').trim();
        if (!name && !ref) continue;
        const displayName = name || ref;
        const geom = feat.loadGeometry();
        for (const line of geom) {
          if (line.length === 0) continue;
          const points = line.map((pt) => toLocal(pt.x, pt.y, feat.extent));
          const mid = points[Math.floor(points.length / 2)];
          data.roadNames.push({
            name: displayName,
            ref,
            roadClass: String(feat.properties['class'] ?? 'minor'),
            points,
            x: mid.x,
            z: mid.z,
          });
        }
      }
    }

    // 4. Water polygons & Water names
    const wLayer = tile.layers['water'];
    if (wLayer) {
      for (let i = 0; i < wLayer.length; i++) {
        const feat = wLayer.feature(i);
        if (feat.type !== 3) continue;
        const geom = feat.loadGeometry();
        const polys = splitMvtPolygons(geom, feat.extent);
        for (const rings of polys) {
          data.water.push({ rings, props: feat.properties });
        }
      }
    }

    const wnLayer = tile.layers['water_name'];
    if (wnLayer) {
      for (let i = 0; i < wnLayer.length; i++) {
        const feat = wnLayer.feature(i);
        const name = String(feat.properties['name:en'] ?? feat.properties['name'] ?? '').trim();
        if (!name) continue;
        const geom = feat.loadGeometry();
        const line = geom[0];
        if (!line || line.length === 0) continue;
        const mid = line[Math.floor(line.length / 2)];
        const p = toLocal(mid.x, mid.y, feat.extent);
        data.places.push({ name, kind: 'water', x: p.x, z: p.z, rank: 10 });
      }
    }

    // 5. Waterways
    const wwLayer = tile.layers['waterway'];
    if (wwLayer) {
      for (let i = 0; i < wwLayer.length; i++) {
        const feat = wwLayer.feature(i);
        if (feat.type !== 2) continue;
        const geom = feat.loadGeometry();
        for (const line of geom) {
          if (line.length < 2) continue;
          data.waterways.push({
            points: line.map((pt) => toLocal(pt.x, pt.y, feat.extent)),
            props: feat.properties,
          });
        }
      }
    }

    // 6. Parks, Landcover & Landuse Zones (for realistic building classification!)
    const addGreenLayer = (layerName: string, allowedClasses?: Set<string>) => {
      const layer = tile.layers[layerName];
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const feat = layer.feature(i);
        if (feat.type !== 3) continue;
        const cls = String(feat.properties['class'] ?? '');
        const geom = feat.loadGeometry();
        const polys = splitMvtPolygons(geom, feat.extent);
        if (polys.length === 0) continue;

        if (layerName === 'landuse') {
          for (const rings of polys) {
            const outer = rings[0];
            let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const p of outer) {
              if (p.x < minX) minX = p.x;
              if (p.x > maxX) maxX = p.x;
              if (p.z < minZ) minZ = p.z;
              if (p.z > maxZ) maxZ = p.z;
            }
            data.landuseZones.push({ zoneClass: cls, ring: outer, minX, maxX, minZ, maxZ });
          }
        }

        if (layerName === 'park') {
          const pName = String(feat.properties['name:en'] ?? feat.properties['name'] ?? '').trim();
          if (pName) {
            const outer = polys[0][0];
            let cx = 0, cz = 0;
            for (const p of outer) { cx += p.x; cz += p.z; }
            data.places.push({
              name: pName,
              kind: 'park',
              x: cx / outer.length,
              z: cz / outer.length,
              rank: 15,
            });
          }
        }

        if (!allowedClasses || allowedClasses.has(cls)) {
          for (const rings of polys) {
            data.parks.push({ rings, props: feat.properties });
          }
        }
      }
    };

    addGreenLayer('park');
    addGreenLayer('landcover', new Set(['grass', 'wood', 'wetland', 'forest']));
    addGreenLayer('landuse', new Set(['park', 'forest', 'cemetery', 'pitch', 'stadium', 'recreation_ground']));

    // 7. Neighborhood / District / Suburb Place Names
    const placeLayer = tile.layers['place'];
    if (placeLayer) {
      for (let i = 0; i < placeLayer.length; i++) {
        const feat = placeLayer.feature(i);
        if (feat.type !== 1) continue;
        const name = String(feat.properties['name:en'] ?? feat.properties['name'] ?? '').trim();
        if (!name) continue;
        const pt = feat.loadGeometry()[0]?.[0];
        if (!pt) continue;
        const local = toLocal(pt.x, pt.y, feat.extent);
        const rank = Number(feat.properties['rank'] ?? 20);
        data.places.push({ name, kind: 'district', x: local.x, z: local.z, rank });
      }
    }

    // 8. POIs (Keep all for accurate building classification, display top landmarks!)
    const seenPoiNames = new Set<string>();
    const poiLayer = tile.layers['poi'];
    if (poiLayer) {
      for (let i = 0; i < poiLayer.length; i++) {
        const feat = poiLayer.feature(i);
        if (feat.type !== 1) continue;
        const name = String(
          feat.properties['name:en'] ?? feat.properties['name'] ?? ''
        ).trim();
        const poiClass = String(feat.properties['class'] ?? '');
        const subclass = String(feat.properties['subclass'] ?? '');
        const geom = feat.loadGeometry();
        const pt = geom[0]?.[0];
        if (!pt) continue;
        const local = toLocal(pt.x, pt.y, feat.extent);

        if (!name || seenPoiNames.has(name)) continue;
        seenPoiNames.add(name);

        const cat = (subclass || poiClass || 'landmark').replace(/_/g, ' ');
        const rank = Number(feat.properties['rank'] ?? 50);
        data.pois.push({
          id: `${data.key}:${name}`,
          name,
          category: cat,
          poiClass,
          subclass,
          x: local.x,
          z: local.z,
          rank,
        });
      }
    }

    data.pois.sort((a, b) => a.rank - b.rank);
    if (data.pois.length > 45) {
      data.pois.length = 45;
    }

    return data;
  }
}

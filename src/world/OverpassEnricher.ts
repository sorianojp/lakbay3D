import { EXPLORER_CONFIG } from '../config';
import { LocalProjection } from '../geo/projection';

export type OsmRoofShape = 'flat' | 'gabled' | 'hipped' | 'pyramidal';

export interface OverpassBuildingTag {
  lat: number;
  lng: number;
  height?: number;
  minHeight?: number;
  levels?: number;
  roofShape?: OsmRoofShape;
  roofHeight?: number;
  buildingTag?: string;
  colour?: string;
}

export interface OverpassRoadTag {
  lat: number;
  lng: number;
  width?: number;
  lanes?: number;
  highway?: string;
  bridge?: boolean;
  tunnel?: boolean;
  layer?: number;
}

export interface OverpassTreePoint {
  lat: number;
  lng: number;
  leafType?: string;
}

export interface OverpassEnrichmentData {
  originLat: number;
  originLng: number;
  buildings: OverpassBuildingTag[];
  roads: OverpassRoadTag[];
  trees: OverpassTreePoint[];
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/** Parse OSM numeric length tags like "14", "14.5 m", "14m", "45 ft" into meters */
export function parseOsmMeters(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  const m = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*(m|meter|meters|ft|feet|')?$/);
  if (!m) return undefined;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  if (m[2] === 'ft' || m[2] === 'feet' || m[2] === "'") {
    return val * 0.3048;
  }
  return val;
}

export function normalizeRoofShape(raw: string | undefined): OsmRoofShape | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (s === 'flat') return 'flat';
  if (s === 'gabled' || s === 'gable' || s === 'skillion' || s === 'saltbox') return 'gabled';
  if (s === 'hipped' || s === 'hip' || s === 'half-hipped' || s === 'mansard') return 'hipped';
  if (s === 'pyramidal' || s === 'pyramid' || s === 'dome' || s === 'onion') return 'pyramidal';
  return undefined;
}

/**
 * Cached, non-blocking Live Overpass API Enricher:
 * Supplements instant OpenFreeMap MVT vector tiles with exact OSM architectural &
 * highway tags (`height`, `min_height`, `building:levels`, `roof:shape`, `width`,
 * `lanes`, and mapped `natural=tree` nodes). Always fails gracefully if offline or rate-limited.
 */
export class OverpassEnricher {
  private cache = new Map<string, OverpassEnrichmentData>();
  private inFlight = new Map<string, Promise<OverpassEnrichmentData | null>>();
  public latest: OverpassEnrichmentData | null = null;

  private cellKey(lat: number, lng: number): string {
    return `${lat.toFixed(3)},${lng.toFixed(3)}`;
  }

  public async prefetchAround(lat: number, lng: number): Promise<OverpassEnrichmentData | null> {
    if (!EXPLORER_CONFIG.streaming.overpassEnabled) return null;
    const key = this.cellKey(lat, lng);
    const cached = this.cache.get(key);
    if (cached) {
      this.latest = cached;
      return cached;
    }

    let pending = this.inFlight.get(key);
    if (!pending) {
      pending = this.queryOverpass(lat, lng);
      this.inFlight.set(key, pending);
    }

    const result = await pending;
    this.inFlight.delete(key);
    if (result) {
      if (this.cache.size > 24) {
        const oldest = this.cache.keys().next().value;
        if (oldest) this.cache.delete(oldest);
      }
      this.cache.set(key, result);
      this.latest = result;
    }
    return result;
  }

  private async queryOverpass(lat: number, lng: number): Promise<OverpassEnrichmentData | null> {
    const r = EXPLORER_CONFIG.streaming.overpassRadiusM;
    const dLat = r / 111320;
    const dLng = r / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    const south = (lat - dLat).toFixed(5);
    const west = (lng - dLng).toFixed(5);
    const north = (lat + dLat).toFixed(5);
    const east = (lng + dLng).toFixed(5);
    const bbox = `${south},${west},${north},${east}`;

    const ql = `[out:json][timeout:6];(
      way["building"]["height"](${bbox});
      way["building"]["building:levels"](${bbox});
      way["building"]["roof:shape"](${bbox});
      way["building"]["min_height"](${bbox});
      way["highway"]["lanes"](${bbox});
      way["highway"]["width"](${bbox});
      node["natural"="tree"](${bbox});
    );out center tags 400;`;

    const controller = new AbortController();
    const timer = window.setTimeout(
      () => controller.abort(),
      EXPLORER_CONFIG.streaming.overpassTimeoutMs
    );

    try {
      const res = await fetch(EXPLORER_CONFIG.endpoints.overpassApiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(ql)}`,
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { elements?: OverpassElement[] };
      const elements = json.elements ?? [];

      const buildings: OverpassBuildingTag[] = [];
      const roads: OverpassRoadTag[] = [];
      const trees: OverpassTreePoint[] = [];

      for (const el of elements) {
        const tags = el.tags;
        if (!tags) continue;

        if (el.type === 'node' && tags['natural'] === 'tree' && el.lat != null && el.lon != null) {
          trees.push({ lat: el.lat, lng: el.lon, leafType: tags['leaf_type'] });
          continue;
        }

        const cLat = el.center?.lat ?? el.lat;
        const cLng = el.center?.lon ?? el.lon;
        if (cLat == null || cLng == null) continue;

        if (tags['building']) {
          const levelsRaw = Number(tags['building:levels']);
          buildings.push({
            lat: cLat,
            lng: cLng,
            height: parseOsmMeters(tags['height']),
            minHeight: parseOsmMeters(tags['min_height']),
            levels: Number.isFinite(levelsRaw) && levelsRaw > 0 && levelsRaw < 160 ? levelsRaw : undefined,
            roofShape: normalizeRoofShape(tags['roof:shape']),
            roofHeight: parseOsmMeters(tags['roof:height']),
            buildingTag: tags['building'],
            colour: tags['building:colour'],
          });
        } else if (tags['highway']) {
          const lanesRaw = Number(tags['lanes']);
          const layerRaw = Number(tags['layer']);
          roads.push({
            lat: cLat,
            lng: cLng,
            width: parseOsmMeters(tags['width']),
            lanes: Number.isFinite(lanesRaw) && lanesRaw > 0 && lanesRaw <= 14 ? lanesRaw : undefined,
            highway: tags['highway'],
            bridge: tags['bridge'] === 'yes' || tags['bridge'] === 'viaduct',
            tunnel: tags['tunnel'] === 'yes',
            layer: Number.isFinite(layerRaw) ? layerRaw : undefined,
          });
        }
      }

      return { originLat: lat, originLng: lng, buildings, roads, trees };
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  }

  /** Project cached Overpass tags into the current local ENU frame for fast O(N) tile matching */
  public projectForTile(projection: LocalProjection): ProjectedOverpassData | null {
    const src = this.latest;
    if (!src) return null;
    const buildings = src.buildings.map((b) => {
      const p = projection.latLngToLocal(b.lat, b.lng);
      return { ...b, x: p.x, z: p.z };
    });
    const roads = src.roads.map((r) => {
      const p = projection.latLngToLocal(r.lat, r.lng);
      return { ...r, x: p.x, z: p.z };
    });
    const trees = src.trees.map((t) => {
      const p = projection.latLngToLocal(t.lat, t.lng);
      return { ...t, x: p.x, z: p.z };
    });
    return { buildings, roads, trees };
  }
}

export interface ProjectedOverpassData {
  buildings: Array<OverpassBuildingTag & { x: number; z: number }>;
  roads: Array<OverpassRoadTag & { x: number; z: number }>;
  trees: Array<OverpassTreePoint & { x: number; z: number }>;
}

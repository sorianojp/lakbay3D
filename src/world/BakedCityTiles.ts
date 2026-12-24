import { orientRings } from '../geo/polygon';
import { LocalProjection } from '../geo/projection';
import { ParsedTileData } from './TileFetcher';

/** Must match FORMAT in pipeline/bake.mjs */
const SUPPORTED_FORMAT = 3;

interface BakedRoad {
  id: number;
  class: string;
  /** Flat [lng, lat, ...] list in millionths of a degree */
  points: number[];
  width: number;
  widthSource: 'surveyed' | 'osm' | 'derived' | 'estimated';
  lanes?: number;
  name?: string;
  ref?: string;
  surface?: string;
  oneway?: true;
  ramp?: true;
  tunnel?: true;
  /** Decided from the whole city network: 'low' has nothing but water or open ground beneath it */
  bridge?: 'low' | 'flyover';
  layer?: number;
}

interface BakedBuilding {
  /** Rings: first point absolute, the rest as steps, in millionths of a degree */
  r: number[][];
  /** Height in meters */
  h: number;
  /** Height source: osm, derived from floors, satellite, estimated, measured on site, or read from a photo */
  s: 'o' | 'd' | 's' | 'e' | 'm' | 'p';
  /** 1 when the class is confirmed, not guessed */
  k?: 1;
  /** Hand-made model to draw instead of the usual walls and roof */
  l?: string;
  /** Confirmed wall color */
  w?: string;
  /** Confirmed look of the upper floors, and of the ground floor when it is not shuttered */
  u?: string;
  g?: string;
  /** Confirmed sign: name, letter color, board color (empty for loose letters), 'roof' or 'band' (whole wall),
   *  then where the photo was taken, in millionths of a degree */
  x?: [string, string, string, string, number?, number?];
  /** Confirmed shutter color */
  t?: string;
  /** Confirmed color of the roof edge and shop awnings */
  a?: string;
  /** Overture building class, name, roof shape and minimum height */
  c?: string;
  n?: string;
  f?: string;
  m?: number;
}

export interface BakedTile {
  buildings: BakedBuilding[];
  roads: BakedRoad[];
  water: Array<{ kind: string; name?: string; level: number; rings: number[][] }>;
  waterways: Array<{ kind: string; name?: string; points: number[] }>;
  /** Longitude and latitude in millionths of a degree, 1 if tall, road direction in degrees (0 = east, 90 = north), then 1 if
   *  it is an estimate rather than a pole seen in photos */
  poles?: Array<[number, number, 0 | 1, number, 1?]>;
  /** Both ends in millionths of a degree, 1 for power lines */
  wires?: Array<[number, number, number, number, 0 | 1]>;
}

export interface CityManifest {
  format: number;
  tiles: string[];
  terrain: {
    zoom: number; minX: number; maxX: number; minY: number; maxY: number;
    cols: number; rows: number; tidalLevelM: number;
  };
}

const manifests = new Map<string, Promise<CityManifest>>();

export function loadCityManifest(id: string): Promise<CityManifest> {
  let manifest = manifests.get(id);
  if (!manifest) {
    manifest = fetchJson<CityManifest>(`/cities/${id}/manifest.json`).then((m) => {
      if (m.format !== SUPPORTED_FORMAT) throw new Error(`unsupported format ${m.format}`);
      return m;
    });
    manifests.set(id, manifest);
  }
  return manifest;
}

/** Loads per-city tiles produced by `npm run city:bake` */
export class BakedCityTiles {
  private index: Promise<Map<string, string>> | null = null;
  private readonly cache = new Map<string, Promise<BakedTile | null>>();

  constructor(private readonly cityIds: readonly string[]) {}

  public async get(key: string): Promise<BakedTile | null> {
    this.index ??= this.loadIndex();
    const url = (await this.index).get(key);
    if (!url) return null;
    let tile = this.cache.get(key);
    if (!tile) {
      tile = fetchJson<BakedTile>(url).catch((err) => {
        console.warn('[BakedCityTiles] Falling back to live tile:', err);
        this.cache.delete(key);
        return null;
      });
      this.cache.set(key, tile);
    }
    return tile;
  }

  private async loadIndex(): Promise<Map<string, string>> {
    const index = new Map<string, string>();
    await Promise.all(
      this.cityIds.map(async (id) => {
        try {
          const manifest = await loadCityManifest(id);
          for (const key of manifest.tiles) index.set(key, `/cities/${id}/tiles/${key.replace(/\//g, '-')}.json`);
        } catch (err) {
          console.warn(`[BakedCityTiles] No baked data for ${id}, using live tiles:`, err);
        }
      })
    );
    return index;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Replace a live tile's buildings, roads, rivers and ponds with the baked city data. The sea still comes from the live tile. */
export function applyBakedTile(data: ParsedTileData, baked: BakedTile, projection: LocalProjection): void {
  const toLocal = (flat: number[]) => {
    const out: Array<{ x: number; z: number }> = [];
    for (let i = 0; i < flat.length; i += 2) out.push(projection.latLngToLocal(flat[i + 1] / 1e6, flat[i] / 1e6));
    return out;
  };

  data.buildings = baked.buildings.map((b) => ({
    rings: orientRings(b.r.map((steps) => {
      const flat = [...steps];
      for (let i = 2; i < flat.length; i++) flat[i] += flat[i - 2];
      return toLocal(flat);
    })),
    props: { baked: true, render_height: b.h, render_min_height: b.m ?? 0, class: b.c, name: b.n, roof: b.f, colour: b.w, accent: b.a, facade: b.u, ground: b.g, shutter: b.t, sign: b.x && { text: b.x[0], ink: b.x[1], board: b.x[2] || null }, signAt: b.x?.[3],
      signFrom: b.x?.[4] && b.x[5] ? projection.latLngToLocal(b.x[5] / 1e6, b.x[4] / 1e6) : undefined, confirmed: b.k === 1, model: b.l, wallsOnly: b.s === 'p' || b.s === 'd' },
  }));
  data.roads = [];
  data.roadNames = [];
  for (const road of baked.roads) {
    const points = toLocal(road.points);
    data.roads.push({
      points,
      props: {
        ...road,
        points: undefined,
        baked: true,
        brunnel: road.tunnel ? 'tunnel' : road.bridge ? 'bridge' : undefined,
      },
    });
    const name = road.name ?? road.ref;
    if (name) {
      const mid = points[Math.floor(points.length / 2)];
      data.roadNames.push({ name, ref: road.ref ?? '', roadClass: road.class, points, x: mid.x, z: mid.z });
    }
  }
  data.water = [
    ...data.water.filter((w) => w.props['class'] === 'ocean'),
    ...baked.water.map((w) => ({ rings: orientRings(w.rings.map(toLocal)), props: { class: w.kind, name: w.name, level: w.level } })),
  ];
  data.waterways = baked.waterways.map((w) => ({ points: toLocal(w.points), props: { class: w.kind, name: w.name } }));
  data.poles = baked.poles?.map(([lng, lat, tall, deg]) => {
    const angle = (deg * Math.PI) / 180;
    return { ...projection.latLngToLocal(lat / 1e6, lng / 1e6), tall: tall === 1, dir: { x: Math.cos(angle), z: -Math.sin(angle) } };
  });
  data.poleWires = baked.wires?.map(([aLng, aLat, bLng, bLat, power]) => ({
    a: projection.latLngToLocal(aLat / 1e6, aLng / 1e6),
    b: projection.latLngToLocal(bLat / 1e6, bLng / 1e6),
    power: power === 1,
  }));
}

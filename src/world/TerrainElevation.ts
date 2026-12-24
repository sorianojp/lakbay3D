import * as THREE from 'three';
import { EXPLORER_CONFIG } from '../config';
import { LocalProjection, latLngToTile } from '../geo/projection';
import { BAKED_CITIES } from '../regions/pangasinan/registry';
import { BakedTerrain } from './BakedTerrain';

const DEM_ZOOM = EXPLORER_CONFIG.streaming.demZoom; // ~9.7km per tile, fast & crisp for urban/mountain terrain
const TILE_SIZE = 256;
const TERRARIUM_URL = EXPLORER_CONFIG.endpoints.terrariumDemUrl;
// Note: ArcGIS World Imagery uses /{z}/{y}/{x} ordering, free & CORS-enabled (no API key)
const SATELLITE_URL = EXPLORER_CONFIG.endpoints.satelliteImageryUrl;

interface DemTile {
  z: number;
  x: number;
  y: number;
  heights: Float32Array; // 256 * 256 meters above sea level
}

interface SatCacheEntry {
  tex: THREE.CanvasTexture;
  disposed: boolean;
  ready: boolean;
  waiters: Array<(tex: THREE.Texture) => void>;
  /** Pixels of the finished photo, kept so roofs can take their real colors from it */
  pixels: ImageData | null;
  pixelWaiters: Array<(pixels: ImageData) => void>;
}

/**
 * Streams REAL global 1:1 elevation data (AWS Terrarium RGB DEM tiles)
 * and REAL aerial satellite imagery (Esri World Imagery) with zero API keys.
 */
export class TerrainElevation {
  private tiles = new Map<string, DemTile>();
  private inFlight = new Map<string, Promise<DemTile | null>>();
  private satTextures = new Map<string, SatCacheEntry>();
  public readonly baked = new BakedTerrain(BAKED_CITIES);
  public originElevation = 0;
  public enabled = true;

  public async prefetchForOrigin(lat: number, lng: number): Promise<void> {
    const n = 1 << DEM_ZOOM;
    const fx = ((lng + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const fy =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

    const tx = Math.floor(fx);
    const ty = Math.floor(fy);

    // Load full 3x3 DEM ring before building meshes so hillside buildings never read missing DEM tiles
    const loads: Array<Promise<DemTile | null>> = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        loads.push(this.loadTile(DEM_ZOOM, tx + dx, ty + dy));
      }
    }
    await Promise.all([...loads, this.baked.load()]);
    this.originElevation = this.sampleRawElevation(lat, lng);
  }

  public ensureAround(lat: number, lng: number): void {
    const center = latLngToTile(lat, lng, DEM_ZOOM);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        this.loadTile(DEM_ZOOM, center.x + dx, center.y + dy);
      }
    }
  }

  /**
   * Stream crisp 1024x1024 real aerial satellite imagery for a z=14 terrain tile:
   * Immediately loads the z=14 base tile (~100ms), then progressively upgrades with
   * a 4x4 mosaic of z=16 Esri World Imagery sub-tiles (16x sharper street-level detail!).
   */
  public loadSatelliteTexture(
    z: number,
    x: number,
    y: number,
    onLoaded: (tex: THREE.Texture) => void,
    onPixels?: (pixels: ImageData) => void
  ): void {
    const key = `${z}/${x}/${y}`;
    const existing = this.satTextures.get(key);
    if (existing && !existing.disposed) {
      // Refresh LRU ordering
      this.satTextures.delete(key);
      this.satTextures.set(key, existing);
      if (onPixels) {
        if (existing.pixels) onPixels(existing.pixels);
        else existing.pixelWaiters.push(onPixels);
      }
      if (existing.ready) {
        onLoaded(existing.tex);
      } else {
        existing.waiters.push(onLoaded);
      }
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;

    const entry: SatCacheEntry = {
      tex,
      disposed: false,
      ready: false,
      waiters: [onLoaded],
      pixels: null,
      pixelWaiters: onPixels ? [onPixels] : [],
    };

    // LRU cap high enough (84) so currently visible tiles are never evicted mid-render
    if (this.satTextures.size >= 84) {
      const oldestKey = this.satTextures.keys().next().value;
      if (oldestKey) {
        const oldest = this.satTextures.get(oldestKey);
        if (oldest) {
          oldest.disposed = true;
          oldest.tex.dispose();
        }
        this.satTextures.delete(oldestKey);
      }
    }
    this.satTextures.set(key, entry);

    const notifyReady = () => {
      if (entry.disposed) return;
      tex.needsUpdate = true;
      if (!entry.ready) {
        entry.ready = true;
        const list = entry.waiters.splice(0, entry.waiters.length);
        for (const cb of list) cb(tex);
      }
    };

    // 1. Instant z=14 preview base
    const baseUrl = SATELLITE_URL.replace('{z}', String(z))
      .replace('{y}', String(y))
      .replace('{x}', String(x));
    const baseImg = new Image();
    baseImg.crossOrigin = 'anonymous';
    baseImg.onload = () => {
      if (entry.disposed) return;
      ctx.drawImage(baseImg, 0, 0, 1024, 1024);
      notifyReady();

      // 2. Upgrade to crisp 4x4 z=16 high-res mosaic (16x sharper aerial detail!)
      const subZ = z + 2;
      const baseX = x * 4;
      const baseY = y * 4;
      let pending = 16;
      const settle = () => {
        if (--pending > 0 || entry.disposed) return;
        entry.pixels = ctx.getImageData(0, 0, 1024, 1024);
        for (const cb of entry.pixelWaiters.splice(0)) cb(entry.pixels);
      };
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const subUrl = SATELLITE_URL.replace('{z}', String(subZ))
            .replace('{y}', String(baseY + dy))
            .replace('{x}', String(baseX + dx));
          const subImg = new Image();
          subImg.crossOrigin = 'anonymous';
          subImg.onload = () => {
            if (entry.disposed) return;
            ctx.drawImage(subImg, dx * 256, dy * 256, 256, 256);
            tex.needsUpdate = true;
            settle();
          };
          subImg.onerror = settle;
          subImg.src = subUrl;
        }
      }
    };
    baseImg.onerror = () => {
      entry.disposed = true;
      entry.waiters.length = 0;
      this.satTextures.delete(key);
      tex.dispose();
    };
    baseImg.src = baseUrl;
  }

  private async loadTile(z: number, x: number, y: number): Promise<DemTile | null> {
    const key = `${z}/${x}/${y}`;
    const cached = this.tiles.get(key);
    if (cached) return cached;

    let promise = this.inFlight.get(key);
    if (!promise) {
      promise = this.fetchDemTile(z, x, y);
      this.inFlight.set(key, promise);
    }
    const result = await promise;
    this.inFlight.delete(key);
    if (result) {
      if (this.tiles.size > 48) {
        const first = this.tiles.keys().next().value;
        if (first) this.tiles.delete(first);
      }
      this.tiles.set(key, result);
    }
    return result;
  }

  private async fetchDemTile(z: number, x: number, y: number): Promise<DemTile | null> {
    const url = TERRARIUM_URL.replace('{z}', String(z))
      .replace('{x}', String(x))
      .replace('{y}', String(y));

    try {
      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) return null;
      const blob = await res.blob();
      const bitmap = await createImageBitmap(blob);

      const canvas = document.createElement('canvas');
      canvas.width = TILE_SIZE;
      canvas.height = TILE_SIZE;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE);
      bitmap.close();

      const img = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
      const rawHeights = new Float32Array(TILE_SIZE * TILE_SIZE);

      for (let i = 0; i < TILE_SIZE * TILE_SIZE; i++) {
        const r = img[i * 4];
        const g = img[i * 4 + 1];
        const b = img[i * 4 + 2];
        const h = r * 256 + g + b / 256 - 32768;
        rawHeights[i] = Math.max(0, h);
      }

      // Crisp 3x3 Gaussian smoothing: preserves real ridges/valleys while removing 1px radar spikes
      const heights = new Float32Array(TILE_SIZE * TILE_SIZE);
      const weights = [1, 2, 1, 2, 4, 2, 1, 2, 1];
      for (let y = 0; y < TILE_SIZE; y++) {
        for (let x = 0; x < TILE_SIZE; x++) {
          let sum = 0;
          let wi = 0;
          for (let oy = -1; oy <= 1; oy++) {
            const ny = Math.max(0, Math.min(TILE_SIZE - 1, y + oy));
            for (let ox = -1; ox <= 1; ox++) {
              const nx = Math.max(0, Math.min(TILE_SIZE - 1, x + ox));
              sum += rawHeights[ny * TILE_SIZE + nx] * weights[wi++];
            }
          }
          heights[y * TILE_SIZE + x] = sum / 16;
        }
      }

      return { z, x, y, heights };
    } catch {
      return null;
    }
  }

  /** Bilinear raw elevation in meters above sea level */
  public sampleRawElevation(lat: number, lng: number): number {
    if (!this.enabled) return 0;
    const n = 1 << DEM_ZOOM;
    const fx = ((lng + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const fy =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

    return this.baked.sample(fx / n, fy / n, () => this.sampleLive(fx, fy)) ?? this.sampleLive(fx, fy);
  }

  /** Bilinear height from the live DEM, at a position in DEM tile units */
  private sampleLive(fx: number, fy: number): number {
    const tx = Math.floor(fx);
    const ty = Math.floor(fy);
    const tile = this.tiles.get(`${DEM_ZOOM}/${tx}/${ty}`);
    if (!tile) return this.originElevation;

    const px = Math.max(0, Math.min(TILE_SIZE - 1.001, (fx - tx) * TILE_SIZE));
    const py = Math.max(0, Math.min(TILE_SIZE - 1.001, (fy - ty) * TILE_SIZE));

    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const x1 = Math.min(TILE_SIZE - 1, x0 + 1);
    const y1 = Math.min(TILE_SIZE - 1, y0 + 1);
    const dx = px - x0;
    const dy = py - y0;

    const h00 = tile.heights[y0 * TILE_SIZE + x0];
    const h10 = tile.heights[y0 * TILE_SIZE + x1];
    const h01 = tile.heights[y1 * TILE_SIZE + x0];
    const h11 = tile.heights[y1 * TILE_SIZE + x1];

    const h0 = h00 + (h10 - h00) * dx;
    const h1 = h01 + (h11 - h01) * dx;
    return h0 + (h1 - h0) * dy;
  }

  /** True 1:1 real-world elevation relative to origin in meters! */
  public getLocalY(x: number, z: number, projection: LocalProjection): number {
    if (!this.enabled) return 0;
    const { lat, lng } = projection.localToLatLng(x, z);
    return this.sampleRawElevation(lat, lng) - this.originElevation;
  }

  /** Estimate real terrain slope pitch/roll along a heading */
  public getSlopeAt(
    x: number,
    z: number,
    heading: number,
    projection: LocalProjection
  ): { y: number; pitch: number; roll: number } {
    const y = this.getLocalY(x, z, projection);
    const step = 3.0;
    const fwdX = Math.sin(heading) * step;
    const fwdZ = Math.cos(heading) * step;
    const rightX = Math.cos(heading) * step;
    const rightZ = -Math.sin(heading) * step;

    const yFwd = this.getLocalY(x + fwdX, z + fwdZ, projection);
    const yBack = this.getLocalY(x - fwdX, z - fwdZ, projection);
    const yRight = this.getLocalY(x + rightX, z + rightZ, projection);
    const yLeft = this.getLocalY(x - rightX, z - rightZ, projection);

    const pitch = Math.atan2(yBack - yFwd, step * 2);
    const roll = Math.atan2(yRight - yLeft, step * 2);
    return { y, pitch, roll };
  }
}

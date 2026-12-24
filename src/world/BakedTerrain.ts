import { loadCityManifest } from './BakedCityTiles';

interface CityGrid {
  zoom: number;
  minX: number;
  minY: number;
  /** Size in tiles */
  width: number;
  height: number;
  cols: number;
  rows: number;
  tidalLevelM: number;
  heights: Int16Array; // centimeters, rows run north to south
}

/** Fade into the live elevation over this many tiles (about 470 m) at the outer edge of a city */
const EDGE_FADE_TILES = 0.2;
/** Must match MIN_BANK_M in pipeline/lib/terrain.mjs */
const MIN_BANK_M = 0.3;

/** Height grids and water levels produced by `npm run city:bake` */
export class BakedTerrain {
  private grids: CityGrid[] = [];
  private loading: Promise<void> | null = null;

  constructor(private readonly cityIds: readonly string[]) {}

  public load(): Promise<void> {
    this.loading ??= Promise.all(this.cityIds.map((id) => this.loadCity(id))).then(() => undefined);
    return this.loading;
  }

  private async loadCity(id: string): Promise<void> {
    try {
      const { terrain: t } = await loadCityManifest(id);
      const res = await fetch(`/cities/${id}/terrain.bin`);
      if (!res.ok) throw new Error(`terrain HTTP ${res.status}`);
      const heights = new Int16Array(await res.arrayBuffer());
      if (heights.length !== t.cols * t.rows) throw new Error('terrain size does not match the manifest');
      this.grids.push({ ...t, width: t.maxX - t.minX + 1, height: t.maxY - t.minY + 1, heights });
    } catch (err) {
      console.warn(`[BakedTerrain] Using live elevation for ${id}:`, err);
    }
  }

  /** Tidal water level for a tile, or null when the tile has no baked terrain */
  public tidalLevelAt(z: number, x: number, y: number): number | null {
    const g = this.grids.find((c) => c.zoom === z && x >= c.minX && x < c.minX + c.width && y >= c.minY && y < c.minY + c.height);
    return g ? g.tidalLevelM : null;
  }

  /** Height at a world position given as 0..1 Web Mercator fractions; `live` supplies the surrounding elevation */
  public sample(worldX: number, worldY: number, live: () => number): number | null {
    for (const g of this.grids) {
      const n = 1 << g.zoom;
      const tx = worldX * n - g.minX;
      const ty = worldY * n - g.minY;
      if (tx < 0 || ty < 0 || tx > g.width || ty > g.height) continue;

      const px = (tx / g.width) * (g.cols - 1);
      const py = (ty / g.height) * (g.rows - 1);
      const x0 = Math.min(g.cols - 2, Math.floor(px));
      const y0 = Math.min(g.rows - 2, Math.floor(py));
      const dx = px - x0;
      const dy = py - y0;
      const i = y0 * g.cols + x0;
      const top = g.heights[i] + (g.heights[i + 1] - g.heights[i]) * dx;
      const bottom = g.heights[i + g.cols] + (g.heights[i + g.cols + 1] - g.heights[i + g.cols]) * dx;
      const h = (top + (bottom - top) * dy) / 100;

      const edge = Math.min(tx, ty, g.width - tx, g.height - ty) / EDGE_FADE_TILES;
      if (edge >= 1) return h;
      const w = edge * edge * (3 - 2 * edge);
      return Math.max(g.tidalLevelM + MIN_BANK_M, live() * (1 - w) + h * w);
    }
    return null;
  }
}

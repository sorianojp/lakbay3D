import { MAIN_ROAD_CLASSES, classifyRoadLevel } from '../world/TileBuilder';
import { WorldManager } from '../world/WorldManager';

export interface MinimapPlayerMarker {
  name: string;
  color: string;
  x: number;
  z: number;
}

export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private size = 200;
  private metersRadius = 320; // world radius shown in minimap

  constructor(private readonly canvas: HTMLCanvasElement) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = this.size * dpr;
    this.canvas.height = this.size * dpr;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D minimap context');
    this.ctx = ctx;
    this.ctx.scale(dpr, dpr);
  }

  public render(
    world: WorldManager,
    playerX: number,
    playerZ: number,
    heading: number,
    remotePlayers: MinimapPlayerMarker[] = []
  ): void {
    const ctx = this.ctx;
    const half = this.size * 0.5;
    const scale = half / this.metersRadius;

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, this.size, this.size);

    // Subtle radar rings
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.45, 0, Math.PI * 2);
    ctx.arc(half, half, half * 0.85, 0, Math.PI * 2);
    ctx.stroke();

    const toScreenX = (wx: number) => half + (wx - playerX) * scale;
    const toScreenY = (wz: number) => half + (wz - playerZ) * scale;

    const bound = this.metersRadius * 1.4;

    // 1. Water & Parks
    for (const tile of world.getLoadedTiles()) {
      ctx.fillStyle = '#1e4e79';
      for (const poly of tile.data.water) {
        this.drawRing(ctx, poly.rings[0], toScreenX, toScreenY);
      }
      ctx.fillStyle = '#1e5631';
      for (const poly of tile.data.parks) {
        this.drawRing(ctx, poly.rings[0], toScreenX, toScreenY);
      }
    }

    // 2. Buildings (light silhouette)
    ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
    for (const tile of world.getLoadedTiles()) {
      for (const b of tile.data.buildings) {
        const p0 = b.rings[0]?.[0];
        if (!p0) continue;
        if (Math.abs(p0.x - playerX) > bound || Math.abs(p0.z - playerZ) > bound) continue;
        this.drawRing(ctx, b.rings[0], toScreenX, toScreenY);
      }
    }

    // 3. Main Roads Only (with Elevated Skyways highlighted in bold amber-orange on top!)
    for (const pass of ['ground', 'skyway'] as const) {
      for (const tile of world.getLoadedTiles()) {
        for (const road of tile.data.roads) {
          const cls = String(road.props['class'] ?? '');
          if (!MAIN_ROAD_CLASSES.has(cls)) continue;
          const { isSkyway } = classifyRoadLevel(cls, road.props);
          if ((pass === 'skyway') !== isSkyway) continue;

          if (isSkyway) {
            ctx.strokeStyle = '#f97316';
            ctx.lineWidth = 3.2;
          } else if (cls === 'motorway' || cls === 'trunk' || cls === 'primary') {
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2.4;
          } else {
            ctx.strokeStyle = '#e2e8f0';
            ctx.lineWidth = 1.7;
          }

          ctx.beginPath();
          const pts = road.points;
          for (let i = 0; i < pts.length; i++) {
            const sx = toScreenX(pts[i].x);
            const sy = toScreenY(pts[i].z);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
        }
      }
    }

    // 4. POIs
    for (const tile of world.getLoadedTiles()) {
      for (const poi of tile.data.pois) {
        const sx = toScreenX(poi.x);
        const sy = toScreenY(poi.z);
        if (sx < 4 || sx > this.size - 4 || sy < 4 || sy > this.size - 4) continue;
        const found = world.discoveredNames.has(poi.name);
        ctx.fillStyle = found ? '#fbbf24' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(sx, sy, found ? 3.2 : 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4b. Crisp Street Names & Live Remote Explorers on Minimap (collision-avoidant labels!)
    const placedLabels: Array<{ x: number; y: number }> = [];

    // Reserve label space for live remote explorers first so street names never overlap player tags!
    for (const rp of remotePlayers) {
      const sx = toScreenX(rp.x);
      const sy = toScreenY(rp.z);
      if (sx < 6 || sx > this.size - 6 || sy < 6 || sy > this.size - 6) continue;
      placedLabels.push({ x: sx, y: sy - 9 });
    }

    const seenStreet = new Set<string>();
    const streetCandidates: Array<{ name: string; sx: number; sy: number; priority: number }> = [];

    for (const tile of world.getLoadedTiles()) {
      for (const rn of tile.data.roadNames) {
        if (!MAIN_ROAD_CLASSES.has(rn.roadClass)) continue;
        if (seenStreet.has(rn.name)) continue;
        // Pick point on this street closest to player within minimap frame
        let bestSx = 0;
        let bestSy = 0;
        let bestDist = Infinity;
        let inside = false;
        for (const pt of rn.points) {
          const sx = toScreenX(pt.x);
          const sy = toScreenY(pt.z);
          if (sx < 22 || sx > this.size - 22 || sy < 20 || sy > this.size - 22) continue;
          const d = Math.hypot(sx - half, sy - half);
          if (d < bestDist) {
            bestDist = d;
            bestSx = sx;
            bestSy = sy;
            inside = true;
          }
        }
        if (!inside) continue;
        seenStreet.add(rn.name);
        const priority =
          rn.roadClass === 'motorway' || rn.roadClass === 'trunk'
            ? 0
            : rn.roadClass === 'primary' || rn.roadClass === 'secondary'
              ? 1
              : 2;
        streetCandidates.push({ name: rn.name, sx: bestSx, sy: bestSy, priority });
      }
    }

    streetCandidates.sort((a, b) => a.priority - b.priority);
    ctx.font = '600 8.5px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let drawn = 0;
    for (const item of streetCandidates) {
      if (drawn >= 6) break;
      const tooClose = placedLabels.some(
        (p) => Math.abs(p.x - item.sx) < 56 && Math.abs(p.y - item.sy) < 18
      );
      if (tooClose) continue;
      placedLabels.push({ x: item.sx, y: item.sy });
      drawn++;

      const label = item.name.length > 18 ? item.name.slice(0, 17) + '…' : item.name;
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.strokeText(label, item.sx, item.sy);
      ctx.fillStyle = item.priority <= 1 ? '#fde68a' : '#e2e8f0';
      ctx.fillText(label, item.sx, item.sy);
    }

    // 4c. Live Remote Explorers on Minimap (glowing player dots + names!)
    for (const rp of remotePlayers) {
      const sx = toScreenX(rp.x);
      const sy = toScreenY(rp.z);
      if (sx < 6 || sx > this.size - 6 || sy < 6 || sy > this.size - 6) continue;

      ctx.fillStyle = rp.color || '#10b981';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 8.5px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.95)';
      ctx.strokeText(rp.name.slice(0, 12), sx, sy - 9);
      ctx.fillStyle = '#a7f3d0';
      ctx.fillText(rp.name.slice(0, 12), sx, sy - 9);
    }

    // 5. Player Directional Arrow at Center
    // heading = 0 means facing +Z (South = down on North-up map)
    // heading = Math.PI/2 means facing +X (East = right)
    const mapAngle = Math.atan2(Math.cos(heading), Math.sin(heading));
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(mapAngle);
    ctx.fillStyle = '#ef4444';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-6, -5.5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawRing(
    ctx: CanvasRenderingContext2D,
    ring: Array<{ x: number; z: number }> | undefined,
    toX: (x: number) => number,
    toY: (z: number) => number
  ): void {
    if (!ring || ring.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(toX(ring[0].x), toY(ring[0].z));
    for (let i = 1; i < ring.length; i++) {
      ctx.lineTo(toX(ring[i].x), toY(ring[i].z));
    }
    ctx.closePath();
    ctx.fill();
  }
}

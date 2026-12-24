import * as THREE from 'three';
import {
  BuiltVehicle,
  VehicleType,
  createJeepney,
  createScooter,
  createSedan,
  createWalkerMesh,
} from '../player/VehicleModels';
import { PlayerMode } from '../player/PlayerController';
import { WorldManager } from '../world/WorldManager';
import { SoundFX } from '../audio/SoundFX';

export interface RemotePlayerState {
  id: string;
  name: string;
  color: string;
  lat: number;
  lng: number;
  heading: number;
  mode: PlayerMode;
  vehicleType: VehicleType;
  speedKmh: number;
  placeName: string;
  streetName: string;
  deckLift?: number;
  onSkyway?: boolean;
}

interface RemotePlayerEntity {
  state: RemotePlayerState;
  root: THREE.Group;
  vehicles: Record<VehicleType, BuiltVehicle>;
  activeVehicle: BuiltVehicle;
  walker: ReturnType<typeof createWalkerMesh>;
  beaconRing: THREE.Mesh;
  curX: number;
  curY: number;
  curZ: number;
  curHeading: number;
  targetX: number;
  targetZ: number;
  targetHeading: number;
  walkAnim: number;
  honkUntil: number;
  lastSeen: number;
}

const EXPLORER_COLORS = ['#10b981', '#38bdf8', '#f59e0b', '#ec4899', '#a78bfa', '#f97316'];
const NAME_STORAGE_KEY = 'lakbay3d_explorer_name';

function loadOrCreateName(): string {
  try {
    const saved = localStorage.getItem(NAME_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().slice(0, 22);
  } catch {
    // Ignore storage errors
  }
  const num = Math.floor(100 + Math.random() * 899);
  return `Lakbay-${num}`;
}

/**
 * Real-time Live Multiplayer Presence Manager:
 * Syncs your live GPS coordinates, vehicle/walk state, heading, and horns over WebSocket (/ws)
 * with BroadcastChannel fallback, rendering every connected explorer smoothly in 3D.
 */
export class MultiplayerManager {
  public readonly group = new THREE.Group();
  public localId = `local-${Math.random().toString(36).slice(2, 7)}`;
  public localName: string;
  public localColor: string;
  public connected = false;

  private ws: WebSocket | null = null;
  private bc: BroadcastChannel | null = null;
  private remotes = new Map<string, RemotePlayerEntity>();
  private sendTimer = 0;
  private reconnectTimer: number | null = null;
  private headlightsIntensity = 0;

  public onRosterChange?: () => void;
  public onPlayerEvent?: (title: string, subtitle: string) => void;

  constructor(private readonly sfx: SoundFX) {
    this.localName = loadOrCreateName();
    this.localColor = EXPLORER_COLORS[Math.floor(Math.random() * EXPLORER_COLORS.length)];
    this.setupBroadcastFallback();
    this.connectWebSocket();
  }

  public setLocalName(name: string): void {
    const cleaned = name.trim().slice(0, 22) || 'Explorer';
    this.localName = cleaned;
    try {
      localStorage.setItem(NAME_STORAGE_KEY, cleaned);
    } catch {
      // Ignore storage errors
    }
    this.onRosterChange?.();
  }

  public setHeadlightsIntensity(intensity: number): void {
    this.headlightsIntensity = intensity;
    for (const r of this.remotes.values()) {
      for (const v of Object.values(r.vehicles)) {
        v.headlightBeam.intensity = intensity;
      }
    }
  }

  public sendHorn(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'horn' }));
    } else if (this.bc) {
      this.bc.postMessage({ type: 'horn', id: this.localId });
    }
  }

  public getRemotePlayers(): Array<{
    state: RemotePlayerState;
    x: number;
    y: number;
    z: number;
    isHonking: boolean;
  }> {
    const now = performance.now();
    const list: Array<{
      state: RemotePlayerState;
      x: number;
      y: number;
      z: number;
      isHonking: boolean;
    }> = [];
    for (const r of this.remotes.values()) {
      list.push({
        state: r.state,
        x: r.curX,
        y: r.curY,
        z: r.curZ,
        isHonking: now < r.honkUntil,
      });
    }
    return list;
  }

  public getOnlineCount(): number {
    return this.remotes.size + 1;
  }

  private setupBroadcastFallback(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.bc = new BroadcastChannel('lakbay-3d-live');
      this.bc.onmessage = (ev) => {
        // Only process BroadcastChannel messages when WebSocket isn't active
        if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
        const msg = ev.data as { type?: string; player?: RemotePlayerState; id?: string };
        if (msg.type === 'update' && msg.player && msg.player.id !== this.localId) {
          this.handleRemoteUpdate(msg.player);
        } else if (msg.type === 'leave' && msg.id) {
          this.removeRemote(msg.id);
        } else if (msg.type === 'horn' && msg.id && msg.id !== this.localId) {
          this.handleRemoteHorn(msg.id);
        }
      };
      window.addEventListener('beforeunload', () => {
        this.bc?.postMessage({ type: 'leave', id: this.localId });
      });
    } catch {
      this.bc = null;
    }
  }

  private connectWebSocket(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.onRosterChange?.();
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            id?: string;
            players?: RemotePlayerState[];
            player?: RemotePlayerState;
          };

          if (msg.type === 'welcome' && msg.id) {
            this.localId = msg.id;
            if (Array.isArray(msg.players)) {
              for (const p of msg.players) {
                if (p.id !== this.localId) this.handleRemoteUpdate(p, true);
              }
            }
            this.onRosterChange?.();
          } else if (msg.type === 'update' && msg.player) {
            if (msg.player.id !== this.localId) {
              this.handleRemoteUpdate(msg.player);
            }
          } else if (msg.type === 'leave' && msg.id) {
            this.removeRemote(msg.id);
          } else if (msg.type === 'horn' && msg.id) {
            this.handleRemoteHorn(msg.id);
          }
        } catch {
          // Ignore invalid JSON
        }
      };

      ws.onclose = () => {
        this.connected = false;
        this.ws = null;
        this.onRosterChange?.();
        if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = window.setTimeout(() => this.connectWebSocket(), 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.connected = false;
    }
  }

  private handleRemoteUpdate(state: RemotePlayerState, silent = false): void {
    let entity = this.remotes.get(state.id);
    if (!entity) {
      entity = this.createRemoteEntity(state);
      this.remotes.set(state.id, entity);
      this.group.add(entity.root);
      this.onRosterChange?.();
      if (!silent) {
        this.onPlayerEvent?.(
          `${state.name} joined!`,
          `Exploring ${state.placeName || 'the Philippines'}`
        );
      }
    } else {
      const changedMeta =
        entity.state.name !== state.name ||
        entity.state.mode !== state.mode ||
        entity.state.vehicleType !== state.vehicleType ||
        entity.state.placeName !== state.placeName;

      entity.state = state;
      entity.lastSeen = performance.now();
      this.syncEntityModel(entity);
      if (changedMeta) {
        this.onRosterChange?.();
      }
    }
  }

  private handleRemoteHorn(id: string): void {
    const entity = this.remotes.get(id);
    if (!entity) return;
    entity.honkUntil = performance.now() + 1400;
    // Play horn sound if remote explorer is visible nearby
    if (entity.root.visible) {
      this.sfx.playHorn(entity.state.vehicleType === 'jeepney');
    }
  }

  private removeRemote(id: string): void {
    const entity = this.remotes.get(id);
    if (!entity) return;
    this.group.remove(entity.root);

    // Free per-player geometries, materials, and CanvasTextures to prevent GPU leaks
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTex = new Set<THREE.Texture>();
    entity.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
          disposedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m || disposedMats.has(m)) continue;
          disposedMats.add(m);
          const std = m as THREE.MeshStandardMaterial;
          if (std.map && !disposedTex.has(std.map)) {
            disposedTex.add(std.map);
            std.map.dispose();
          }
          m.dispose();
        }
      }
    });

    this.remotes.delete(id);
    this.onRosterChange?.();
  }

  private createRemoteEntity(state: RemotePlayerState): RemotePlayerEntity {
    const root = new THREE.Group();
    const vehicles: Record<VehicleType, BuiltVehicle> = {
      jeepney: createJeepney(),
      sedan: createSedan(),
      scooter: createScooter(),
    };
    for (const v of Object.values(vehicles)) {
      v.headlightBeam.intensity = this.headlightsIntensity;
      v.group.visible = false;
      root.add(v.group);
    }

    const walker = createWalkerMesh();
    walker.group.visible = false;
    root.add(walker.group);

    // Glowing emerald/player-color presence ring on the ground beneath each live explorer!
    const ringGeo = new THREE.RingGeometry(1.75, 2.15, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(state.color || '#10b981'),
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beaconRing = new THREE.Mesh(ringGeo, ringMat);
    beaconRing.position.y = 0.08;
    root.add(beaconRing);

    const entity: RemotePlayerEntity = {
      state,
      root,
      vehicles,
      activeVehicle: vehicles[state.vehicleType],
      walker,
      beaconRing,
      curX: 0,
      curY: 0,
      curZ: 0,
      curHeading: state.heading,
      targetX: 0,
      targetZ: 0,
      targetHeading: state.heading,
      walkAnim: 0,
      honkUntil: 0,
      lastSeen: performance.now(),
    };

    this.syncEntityModel(entity);
    return entity;
  }

  private syncEntityModel(entity: RemotePlayerEntity): void {
    const { mode, vehicleType } = entity.state;
    entity.activeVehicle = entity.vehicles[vehicleType];
    for (const [k, v] of Object.entries(entity.vehicles)) {
      v.group.visible = mode === 'drive' && k === vehicleType;
    }
    entity.walker.group.visible = mode === 'walk' || mode === 'drone';
  }

  /** Broadcast local state at ~15Hz and smoothly animate/interpolate all live remote explorers in 3D */
  public update(
    dt: number,
    world: WorldManager,
    localPayload: Omit<RemotePlayerState, 'id' | 'name' | 'color'>
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    const now = performance.now();

    // 1. Broadcast local explorer position (~15Hz)
    this.sendTimer -= clampedDt;
    if (this.sendTimer <= 0) {
      this.sendTimer = 0.066;
      const fullState: RemotePlayerState = {
        id: this.localId,
        name: this.localName,
        color: this.localColor,
        ...localPayload,
      };
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'state', state: fullState }));
      } else if (this.bc) {
        this.bc.postMessage({ type: 'update', player: fullState });
      }
    }

    // 2. Smoothly project & interpolate every remote explorer into YOUR local 3D world space!
    for (const [id, r] of this.remotes.entries()) {
      // Prune stale BroadcastChannel peers after 12s silence
      if (!this.connected && now - r.lastSeen > 12000) {
        this.removeRemote(id);
        continue;
      }

      const localPos = world.projection.latLngToLocal(r.state.lat, r.state.lng);
      r.targetX = localPos.x;
      r.targetZ = localPos.z;
      r.targetHeading = r.state.heading;

      // Only render 3D mesh if within 2.4km of current world origin
      const distFromOrigin = Math.hypot(r.targetX, r.targetZ);
      if (distFromOrigin > 2400) {
        r.root.visible = false;
        continue;
      }

      if (!r.root.visible || Math.hypot(r.targetX - r.curX, r.targetZ - r.curZ) > 90) {
        // Snap immediately on first sight or teleport
        r.curX = r.targetX;
        r.curZ = r.targetZ;
        r.curHeading = r.targetHeading;
      } else {
        const lerp = Math.min(1, clampedDt * 11);
        r.curX += (r.targetX - r.curX) * lerp;
        r.curZ += (r.targetZ - r.curZ) * lerp;

        let diff = r.targetHeading - r.curHeading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        r.curHeading += diff * lerp;
      }

      r.root.visible = true;
      const slope = world.getSlopeAt(r.curX, r.curZ, r.curHeading);
      const lift = Number.isFinite(r.state.deckLift) ? Math.max(0, Math.min(40, r.state.deckLift!)) : 0;
      r.curY = slope.y + 0.35 + lift;

      r.root.position.set(r.curX, r.curY, r.curZ);
      r.root.rotation.order = 'YXZ';
      r.root.rotation.y = r.curHeading;
      r.root.rotation.x = r.state.mode === 'drive' && !r.state.onSkyway ? slope.pitch : 0;
      r.root.rotation.z = r.state.mode === 'drive' && !r.state.onSkyway ? slope.roll : 0;

      // Animate remote wheels or walking limbs
      const speedMs = r.state.speedKmh / 3.6;
      if (r.state.mode === 'drive') {
        const spin = (speedMs * clampedDt) / 0.42;
        for (const w of r.activeVehicle.wheels) {
          w.rotation.x += spin;
        }
      } else if (speedMs > 0.3) {
        r.walkAnim += clampedDt * 10;
        const swing = Math.sin(r.walkAnim) * 0.6;
        r.walker.leftLeg.rotation.x = swing;
        r.walker.rightLeg.rotation.x = -swing;
        r.walker.leftArm.rotation.x = -swing * 0.75;
        r.walker.rightArm.rotation.x = swing * 0.75;
      } else {
        r.walker.leftLeg.rotation.x = 0;
        r.walker.rightLeg.rotation.x = 0;
      }
    }
  }
}

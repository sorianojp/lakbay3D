import * as THREE from 'three';
import { pullIntoPangasinan } from '../regions/pangasinan/boundary';
import { EXPLORER_CONFIG } from '../config';
import { WorldManager } from '../world/WorldManager';
import { SoundFX } from '../audio/SoundFX';
import {
  BuiltVehicle,
  VehicleType,
  createJeepney,
  createScooter,
  createSedan,
  createWalkerMesh,
} from './VehicleModels';

export type PlayerMode = 'drive' | 'walk' | 'drone';
export type CameraView = 'chase' | 'overview' | 'hood';

interface SmokePuff {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

const VEHICLE_STORAGE_KEY = 'lakbay3d_vehicle';
const CAMERA_STORAGE_KEY = 'lakbay3d_camera';
const TRIP_STORAGE_KEY = 'lakbay3d_trip_m';

export class PlayerController {
  public mode: PlayerMode = 'drive';
  public vehicleType: VehicleType = 'jeepney';
  public cameraView: CameraView = 'chase';
  public onSkyway = false;
  public deckLift = 0;

  public readonly rootGroup = new THREE.Group();
  public totalDistanceMeters = 0;
  private lastSavedTripMeters = 0;
  private vehicles: Record<VehicleType, BuiltVehicle>;
  private activeVehicle: BuiltVehicle;
  private walker: ReturnType<typeof createWalkerMesh>;
  private smokePuffs: SmokePuff[] = [];
  private smokeTimer = 0;
  private smokeGeo = new THREE.IcosahedronGeometry(0.45, 0);

  // Vehicle state
  public vehiclePos = new THREE.Vector3(0, 0.22, 0);
  public vehicleHeading = 0; // radians, 0 = +Z
  public vehicleSpeed = 0; // m/s
  private vehiclePitch = 0;
  private vehicleRoll = 0;
  private steerAngle = 0;
  private bodyLean = 0;

  // Walker state (1.70m strict 1:1 first-person street-level explore)
  public walkerPos = new THREE.Vector3(0, 0.22, 0);
  public walkerHeading = 0;
  public walkerVelY = 0;
  public walkerSpeed = 0;
  private fpPitch = -0.04;
  private walkAnimTime = 0;

  // Drone / Orbit Fly-Over state
  public dronePos = new THREE.Vector3(0, 48, 0);
  public droneYaw = 0;
  private dronePitch = 0.52;
  public droneSpeed = 0;

  // Camera orbit state
  private orbitYawOffset = 0;
  private orbitPitch = 0.34;
  private orbitDistance = 14;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private smoothCamPos = new THREE.Vector3(0, 8, -14);
  private smoothLookAt = new THREE.Vector3(0, 2, 0);

  // Keyboard & virtual touch state
  private keys = new Set<string>();
  private virtualKeys = new Set<string>();
  private worldRef: WorldManager | null = null;

  public onModeChange?: () => void;
  public onHorn?: () => void;
  public onProvinceEdge?: () => void;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly sfx: SoundFX) {
    this.loadPreferences();
    this.vehicles = {
      jeepney: createJeepney(),
      sedan: createSedan(),
      scooter: createScooter(),
    };
    this.activeVehicle = this.vehicles[this.vehicleType];
    this.rootGroup.add(this.activeVehicle.group);

    this.walker = createWalkerMesh();
    this.walker.group.visible = false;
    this.rootGroup.add(this.walker.group);

    this.bindInputs();
  }

  private loadPreferences(): void {
    try {
      const v = localStorage.getItem(VEHICLE_STORAGE_KEY);
      if (v === 'jeepney' || v === 'sedan' || v === 'scooter') {
        this.vehicleType = v;
      }
      const c = localStorage.getItem(CAMERA_STORAGE_KEY);
      if (c === 'chase' || c === 'overview' || c === 'hood') {
        this.cameraView = c;
      }
      const trip = Number(localStorage.getItem(TRIP_STORAGE_KEY));
      if (Number.isFinite(trip) && trip > 0 && trip < 1e9) {
        this.totalDistanceMeters = trip;
        this.lastSavedTripMeters = trip;
      }
    } catch {
      // Ignore storage errors
    }
  }

  public clearInputs(): void {
    this.keys.clear();
    this.virtualKeys.clear();
    this.isDragging = false;
  }

  public setVirtualInput(code: string, active: boolean): void {
    this.sfx.unlock();
    if (active) {
      this.virtualKeys.add(code);
    } else {
      this.virtualKeys.delete(code);
    }
  }

  private hasKey(code: string): boolean {
    return this.keys.has(code) || this.virtualKeys.has(code);
  }

  public triggerHorn(): void {
    this.sfx.unlock();
    this.sfx.playHorn(this.vehicleType === 'jeepney');
    this.onHorn?.();
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      this.sfx.unlock();
      const code = e.code;
      this.keys.add(code);

      // Ignore OS key auto-repeat on discrete toggles & horn!
      if (e.repeat) return;

      if (code === 'KeyF') {
        this.toggleMode();
      } else if (code === 'KeyV') {
        this.cycleVehicle();
      } else if (code === 'KeyC') {
        this.cycleCamera();
      } else if (code === 'KeyH') {
        this.triggerHorn();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearInputs();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.clearInputs();
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.mode === 'drone') {
        this.droneYaw -= dx * 0.006;
        this.dronePitch = Math.max(-0.25, Math.min(1.42, this.dronePitch + dy * 0.005));
      } else if (this.mode === 'walk' && this.cameraView === 'hood') {
        this.walkerHeading -= dx * 0.0055;
        this.fpPitch = Math.max(-1.05, Math.min(1.05, this.fpPitch - dy * 0.0045));
      } else {
        this.orbitYawOffset -= dx * 0.006;
        this.orbitPitch = Math.max(0.12, Math.min(1.25, this.orbitPitch + dy * 0.005));
      }
    });

    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.mode === 'drone') {
          this.dronePos.y = Math.max(3, Math.min(900, this.dronePos.y + e.deltaY * 0.06));
        } else {
          this.orbitDistance = Math.max(6, Math.min(54, this.orbitDistance + e.deltaY * 0.015));
        }
      },
      { passive: false }
    );
  }

  public getPosition(): THREE.Vector3 {
    if (this.mode === 'drone') return this.dronePos;
    return this.mode === 'drive' ? this.vehiclePos : this.walkerPos;
  }

  public getHeading(): number {
    if (this.mode === 'drone') return this.droneYaw;
    return this.mode === 'drive' ? this.vehicleHeading : this.walkerHeading;
  }

  public getSpeedKmh(): number {
    const s =
      this.mode === 'drone'
        ? this.droneSpeed
        : this.mode === 'drive'
          ? Math.abs(this.vehicleSpeed)
          : this.walkerSpeed;
    return Math.round(s * 3.6);
  }

  public getAltitudeMeters(): number {
    return this.getPosition().y;
  }

  public applyOriginShift(dx: number, dz: number): void {
    this.vehiclePos.x += dx;
    this.vehiclePos.z += dz;
    this.walkerPos.x += dx;
    this.walkerPos.z += dz;
    this.dronePos.x += dx;
    this.dronePos.z += dz;
    this.smoothCamPos.x += dx;
    this.smoothCamPos.z += dz;
    this.smoothLookAt.x += dx;
    this.smoothLookAt.z += dz;
  }

  public getVehicleInfo(): { label: string; icon: string } {
    return { label: this.activeVehicle.label, icon: this.activeVehicle.icon };
  }

  public setHeadlightsIntensity(intensity: number): void {
    for (const v of Object.values(this.vehicles)) {
      v.headlightBeam.intensity = intensity;
    }
  }

  public teleport(x: number, z: number, heading = 0, deckY = 0.35): void {
    this.vehiclePos.set(x, deckY, z);
    this.vehicleHeading = heading;
    this.vehicleSpeed = 0;
    this.vehiclePitch = 0;
    this.vehicleRoll = 0;

    this.walkerPos.set(x + 2.2, deckY, z);
    this.walkerHeading = heading;
    this.walkerVelY = 0;
    this.walkerSpeed = 0;
    this.fpPitch = -0.04;

    this.dronePos.set(x - Math.sin(heading) * 28, deckY + 46, z - Math.cos(heading) * 28);
    this.droneYaw = heading;
    this.dronePitch = 0.52;
    this.droneSpeed = 0;
    this.orbitYawOffset = 0;

    this.syncMeshes();
    const rawCamX = x - Math.sin(heading) * 15;
    const rawCamZ = z - Math.cos(heading) * 15;
    const rawCamY = deckY + 6.5;
    if (this.worldRef) {
      const clamped = this.worldRef.clampCameraToBuildings(x, z, deckY, rawCamX, rawCamZ, rawCamY, this.onSkyway);
      this.smoothCamPos.set(clamped.x, clamped.y, clamped.z);
    } else {
      this.smoothCamPos.set(rawCamX, rawCamY, rawCamZ);
    }
    this.smoothLookAt.set(x, deckY + 1.8, z);
  }

  public toggleMode(): void {
    const order: PlayerMode[] = ['drive', 'walk', 'drone'];
    const next = order[(order.indexOf(this.mode) + 1) % order.length];
    this.setMode(next);
  }

  public setMode(next: PlayerMode): void {
    if (this.mode === next) return;
    const prevMode = this.mode;
    const prevPos = this.getPosition().clone();
    const prevHeading = this.getHeading();

    if (next === 'walk') {
      this.mode = 'walk';
      this.vehicleSpeed *= 0.2;
      this.cameraView = 'hood'; // Enter true 1.70m first-person street-level explore!
      this.fpPitch = -0.04;
      this.orbitYawOffset = 0;

      let spawnX = prevPos.x;
      let spawnZ = prevPos.z;
      let spawnY = prevMode === 'drive' ? this.vehiclePos.y : (this.worldRef ? this.worldRef.getGroundY(spawnX, spawnZ) + 0.35 : 0.35);

      if (prevMode === 'drive') {
        const sinH = Math.sin(this.vehicleHeading);
        const cosH = Math.cos(this.vehicleHeading);
        const candidates: Array<[number, number]> = [
          [this.vehiclePos.x + cosH * 2.3, this.vehiclePos.z - sinH * 2.3],
          [this.vehiclePos.x - cosH * 2.3, this.vehiclePos.z + sinH * 2.3],
          [this.vehiclePos.x - sinH * 3.4, this.vehiclePos.z - cosH * 3.4],
          [this.vehiclePos.x + sinH * 3.5, this.vehiclePos.z + cosH * 3.5],
        ];
        if (this.worldRef) {
          for (const [cx, cz] of candidates) {
            const check = this.worldRef.constrainToMainRoads(cx, cz, this.vehiclePos.y, 0.78, true);
            if (!check.hitBoundary && (check.onSkyway || this.worldRef.isClearOfBuildings(cx, cz, 0.85))) {
              spawnX = cx;
              spawnZ = cz;
              break;
            }
          }
          const onRoad = this.worldRef.constrainToMainRoads(spawnX, spawnZ, this.vehiclePos.y, 0.78, true);
          const safe = onRoad.onSkyway
            ? { x: onRoad.x, z: onRoad.z }
            : this.worldRef.resolveBuildingCollision(onRoad.x, onRoad.z, 0.78);
          spawnX = safe.x;
          spawnZ = safe.z;
          spawnY = onRoad.deckY;
        } else {
          spawnX = candidates[0][0];
          spawnZ = candidates[0][1];
        }
      } else if (this.worldRef) {
        const snap = this.worldRef.findNearestRoadPoint(prevPos.x, prevPos.z, false);
        if (snap) {
          spawnX = snap.x;
          spawnZ = snap.z;
          spawnY = snap.y;
        }
      }

      this.walkerPos.set(spawnX, spawnY, spawnZ);
      this.walkerHeading = prevHeading;
      this.walker.group.visible = false; // Hidden in 1.7m First-Person view
    } else if (next === 'drone') {
      this.mode = 'drone';
      this.vehicleSpeed *= 0.2;
      this.walkerSpeed = 0;
      const baseAlt = Math.max(prevPos.y + 42, (this.worldRef ? this.worldRef.getGroundY(prevPos.x, prevPos.z) : 0) + 42);
      this.dronePos.set(
        prevPos.x - Math.sin(prevHeading) * 24,
        baseAlt,
        prevPos.z - Math.cos(prevHeading) * 24
      );
      this.droneYaw = prevHeading;
      this.dronePitch = 0.52;
      this.droneSpeed = 0;
      this.walker.group.visible = prevMode === 'walk';
    } else {
      // Return to drive mode
      if (prevMode === 'walk') {
        const dist = this.walkerPos.distanceTo(this.vehiclePos);
        if (dist > 18) {
          this.vehiclePos.set(this.walkerPos.x, this.walkerPos.y, this.walkerPos.z);
          this.vehicleHeading = this.walkerHeading;
        }
      } else if (prevMode === 'drone' && this.worldRef) {
        const snap = this.worldRef.findNearestRoadPoint(this.dronePos.x, this.dronePos.z, false);
        if (snap && Math.hypot(snap.x - this.vehiclePos.x, snap.z - this.vehiclePos.z) > 35) {
          this.vehiclePos.set(snap.x, snap.y, snap.z);
          this.vehicleHeading = snap.heading;
          this.onSkyway = snap.isSkyway;
        }
      }
      this.mode = 'drive';
      if (this.cameraView === 'hood') {
        this.cameraView = 'chase';
      }
      this.walker.group.visible = false;
    }

    this.onModeChange?.();
  }

  public cycleVehicle(): void {
    const order: VehicleType[] = ['jeepney', 'sedan', 'scooter'];
    const next = order[(order.indexOf(this.vehicleType) + 1) % order.length];
    this.rootGroup.remove(this.activeVehicle.group);
    this.vehicleType = next;
    this.activeVehicle = this.vehicles[next];
    this.rootGroup.add(this.activeVehicle.group);
    try {
      localStorage.setItem(VEHICLE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    this.syncMeshes();
    this.onModeChange?.();
  }

  public cycleCamera(): void {
    if (this.mode === 'drone') {
      this.dronePitch = this.dronePitch > 0.75 ? 0.35 : 0.95;
      this.onModeChange?.();
      return;
    }
    const order: CameraView[] = ['chase', 'overview', 'hood'];
    this.cameraView = order[(order.indexOf(this.cameraView) + 1) % order.length];
    this.orbitYawOffset = 0;
    if (this.mode === 'walk') {
      this.walker.group.visible = this.cameraView !== 'hood';
    }
    try {
      localStorage.setItem(CAMERA_STORAGE_KEY, this.cameraView);
    } catch {
      // Ignore storage errors
    }
    this.onModeChange?.();
  }

  public update(dt: number, world: WorldManager, camera: THREE.PerspectiveCamera): void {
    this.worldRef = world;
    // Airtight sticky-key guard: if tab/window loses focus (even without blur/visibilitychange), clear latched keyboard keys!
    if (document.hidden || !document.hasFocus()) {
      this.keys.clear();
      this.isDragging = false;
    }
    const clampedDt = Math.min(dt, 0.05);

    const prevX = this.getPosition().x;
    const prevZ = this.getPosition().z;

    if (this.mode === 'drive') {
      this.updateDriving(clampedDt, world);
    } else if (this.mode === 'walk') {
      this.updateWalking(clampedDt, world);
      this.vehicleSpeed *= Math.max(0, 1 - clampedDt * 5);
    } else {
      this.updateDrone(clampedDt, world);
      this.vehicleSpeed *= Math.max(0, 1 - clampedDt * 5);
    }
    this.stayInProvince(world);

    const cur = this.getPosition();
    const stepDist = Math.hypot(cur.x - prevX, cur.z - prevZ);
    if (stepDist < 15) {
      this.totalDistanceMeters += stepDist;
      if (this.totalDistanceMeters - this.lastSavedTripMeters >= 20) {
        this.lastSavedTripMeters = this.totalDistanceMeters;
        try {
          localStorage.setItem(TRIP_STORAGE_KEY, String(Math.round(this.totalDistanceMeters)));
        } catch {
          // Ignore storage errors
        }
      }
    }
    this.deckLift = Math.max(0, cur.y - world.getGroundY(cur.x, cur.z) - 0.35);

    this.updateSmokePuffs(clampedDt);
    this.sfx.updateEngine(this.getSpeedKmh(), this.mode === 'drive');

    this.syncMeshes();
    this.updateCamera(clampedDt, camera, world);
  }

  /** The map ends at the province line, so nobody can walk, drive or fly past it */
  private stayInProvince(world: WorldManager): void {
    if (world.isRelocating) return;
    const pos = this.mode === 'drive' ? this.vehiclePos : this.mode === 'walk' ? this.walkerPos : this.dronePos;
    const inside = pullIntoPangasinan(pos.x, pos.z, world.projection);
    if (!inside) return;
    pos.x = inside.x;
    pos.z = inside.z;
    this.vehicleSpeed *= 0.15;
    this.onProvinceEdge?.();
  }

  private spawnSmokePuff(x: number, y: number, z: number, warmBoost = false): void {
    if (this.smokePuffs.length >= 28) return;
    const mat = new THREE.MeshBasicMaterial({
      color: warmBoost ? 0xe2e8f0 : 0xd1d5db,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.smokeGeo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(0.55);
    this.rootGroup.add(mesh);
    this.smokePuffs.push({
      mesh,
      mat,
      vx: (Math.random() - 0.5) * 1.4,
      vy: 1.1 + Math.random() * 0.8,
      vz: (Math.random() - 0.5) * 1.4,
      life: 0,
      maxLife: 0.55 + Math.random() * 0.25,
    });
  }

  private updateSmokePuffs(dt: number): void {
    // Emit subtle tire drift smoke / exhaust dust when drifting or boosting fast!
    if (this.mode === 'drive' && Math.abs(this.vehicleSpeed) > 8) {
      const drifting = this.hasKey('Space');
      const boosting = this.hasKey('ShiftLeft') || this.hasKey('ShiftRight');
      if (drifting || boosting) {
        this.smokeTimer -= dt;
        if (this.smokeTimer <= 0) {
          this.smokeTimer = drifting ? 0.045 : 0.085;
          const sinH = Math.sin(this.vehicleHeading);
          const cosH = Math.cos(this.vehicleHeading);
          const rearX = this.vehiclePos.x - sinH * 1.75;
          const rearZ = this.vehiclePos.z - cosH * 1.75;
          if (drifting) {
            this.spawnSmokePuff(rearX + cosH * 0.9, this.vehiclePos.y + 0.2, rearZ - sinH * 0.9, false);
            this.spawnSmokePuff(rearX - cosH * 0.9, this.vehiclePos.y + 0.2, rearZ + sinH * 0.9, false);
          } else {
            this.spawnSmokePuff(rearX, this.vehiclePos.y + 0.25, rearZ, true);
          }
        }
      }
    }

    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const p = this.smokePuffs[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.rootGroup.remove(p.mesh);
        p.mat.dispose();
        this.smokePuffs.splice(i, 1);
        continue;
      }
      const t = p.life / p.maxLife;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(0.55 + t * 1.85);
      p.mat.opacity = 0.42 * (1 - t);
    }
  }

  private updateDriving(dt: number, world: WorldManager): void {
    const forward = this.hasKey('KeyW') || this.hasKey('ArrowUp');
    const backward = this.hasKey('KeyS') || this.hasKey('ArrowDown');
    const left = this.hasKey('KeyA') || this.hasKey('ArrowLeft');
    const right = this.hasKey('KeyD') || this.hasKey('ArrowRight');
    const handbrake = this.hasKey('Space');
    const boost = this.hasKey('ShiftLeft') || this.hasKey('ShiftRight');

    const maxSpd = this.activeVehicle.maxSpeed * (boost ? 1.45 : 1.0);
    const accel = this.activeVehicle.accel * (boost ? 1.5 : 1.0);

    if (forward) {
      this.vehicleSpeed += accel * dt;
    } else if (backward) {
      this.vehicleSpeed -= accel * 1.15 * dt;
    } else {
      const drag = 6.5 * dt;
      if (Math.abs(this.vehicleSpeed) <= drag) {
        this.vehicleSpeed = 0;
      } else {
        this.vehicleSpeed -= Math.sign(this.vehicleSpeed) * drag;
      }
    }

    if (handbrake) {
      this.vehicleSpeed *= Math.max(0, 1 - dt * 3.8);
    }

    this.vehicleSpeed = Math.max(-maxSpd * 0.45, Math.min(maxSpd, this.vehicleSpeed));

    const speedFactor = Math.min(1, Math.abs(this.vehicleSpeed) / 4.5);
    const dirSign = this.vehicleSpeed >= 0 ? 1 : -1;
    const steerMult = handbrake ? 1.45 : 1.0;

    const steerInput = (left ? 1 : 0) - (right ? 1 : 0);
    if (steerInput !== 0) {
      this.vehicleHeading +=
        steerInput * this.activeVehicle.turnSpeed * steerMult * speedFactor * dirSign * dt;
    }

    // Smooth visual wheel steer & dynamic body lean on corners
    const targetSteer = steerInput * 0.42;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 12);
    const targetLean = -steerInput * speedFactor * (this.vehicleType === 'scooter' ? 0.22 : 0.065);
    this.bodyLean += (targetLean - this.bodyLean) * Math.min(1, dt * 9);

    if (!this.isDragging && Math.abs(this.vehicleSpeed) > 1.5) {
      this.orbitYawOffset *= Math.max(0, 1 - dt * 2.2);
    }

    // Sub-stepped Multi-Sphere Vehicle Collision (zero tunneling even at boost speed!)
    const totalMove = this.vehicleSpeed * dt;
    const subSteps = Math.max(1, Math.ceil(Math.abs(totalMove) / 0.4));
    const stepMove = totalMove / subSteps;

    // Exact vehicle bounding capsule dimensions so bumpers & hood never clip walls
    const halfW = this.vehicleType === 'jeepney' ? 1.25 : this.vehicleType === 'sedan' ? 1.12 : 0.65;
    const frontOff = this.vehicleType === 'jeepney' ? 1.65 : this.vehicleType === 'sedan' ? 1.35 : 0.55;
    const rearOff = this.vehicleType === 'jeepney' ? -1.55 : this.vehicleType === 'sedan' ? -1.35 : -0.5;

    let hitWall = false;
    let hitNx = 0;
    let hitNz = 0;
    let targetDeckY = this.vehiclePos.y;
    let onSkyway = false;

    for (let s = 0; s < subSteps; s++) {
      const nextX = this.vehiclePos.x + Math.sin(this.vehicleHeading) * stepMove;
      const nextZ = this.vehiclePos.z + Math.cos(this.vehicleHeading) * stepMove;

      // 1. Keep vehicle strictly on passable Main Roads (multi-level: Ground Roads + Elevated Skyways!)
      const roadCheck = world.constrainToMainRoads(nextX, nextZ, this.vehiclePos.y, halfW, false);
      let rx = roadCheck.x;
      let rz = roadCheck.z;
      targetDeckY = roadCheck.deckY;
      onSkyway = roadCheck.onSkyway;
      if (roadCheck.hitBoundary) {
        hitWall = true;
        hitNx = roadCheck.normalX;
        hitNz = roadCheck.normalZ;
      }

      // 2. Enforce solid building polygon collision when at ground level
      if (!onSkyway) {
        const res = world.resolveVehicleCollision(
          rx,
          rz,
          this.vehicleHeading,
          halfW,
          frontOff,
          rearOff
        );
        rx = res.x;
        rz = res.z;
        if (res.hit) {
          hitWall = true;
          hitNx = res.normalX;
          hitNz = res.normalZ;
        }
      }
      this.vehiclePos.x = rx;
      this.vehiclePos.z = rz;
    }

    if (hitWall) {
      const fwdX = Math.sin(this.vehicleHeading);
      const fwdZ = Math.cos(this.vehicleHeading);
      const intoWall = -(fwdX * hitNx + fwdZ * hitNz) * Math.sign(this.vehicleSpeed || 1);
      if (intoWall > 0.65) {
        this.vehicleSpeed *= 0.15;
      } else {
        this.vehicleSpeed *= 0.88;
      }
    }

    // Follow exact multi-level road deck Y (Ground, Bridge, or +8.5m/+14.5m Skyway!)
    this.onSkyway = onSkyway;
    const prevY = this.vehiclePos.y;
    this.vehiclePos.y += (targetDeckY - this.vehiclePos.y) * Math.min(1, dt * 16);
    if (onSkyway) {
      // Elevated Skyway decks are flat/smoothly ramped — do NOT tilt from ground terrain underneath!
      const dy = this.vehiclePos.y - prevY;
      const horizStep = Math.abs(this.vehicleSpeed * dt);
      const targetPitch = horizStep > 0.05 ? Math.max(-0.18, Math.min(0.18, -Math.atan2(dy, horizStep))) : 0;
      this.vehiclePitch += (targetPitch - this.vehiclePitch) * Math.min(1, dt * 8);
      this.vehicleRoll += (0 - this.vehicleRoll) * Math.min(1, dt * 10);
    } else {
      const slope = world.getSlopeAt(this.vehiclePos.x, this.vehiclePos.z, this.vehicleHeading);
      this.vehiclePitch += (slope.pitch - this.vehiclePitch) * Math.min(1, dt * 10);
      this.vehicleRoll += (slope.roll - this.vehicleRoll) * Math.min(1, dt * 10);
    }

    // Spin wheels & steer front wheels
    const wheelSpin = (this.vehicleSpeed * dt) / 0.42;
    for (const w of this.activeVehicle.wheels) {
      w.rotation.x += wheelSpin;
    }
    for (const p of this.activeVehicle.frontWheelPivots) {
      p.rotation.y = this.steerAngle;
    }
  }

  private updateDrone(dt: number, world: WorldManager): void {
    const forward = this.hasKey('KeyW') || this.hasKey('ArrowUp');
    const backward = this.hasKey('KeyS') || this.hasKey('ArrowDown');
    const left = this.hasKey('KeyA') || this.hasKey('ArrowLeft');
    const right = this.hasKey('KeyD') || this.hasKey('ArrowRight');
    const ascend = this.hasKey('KeyE') || this.hasKey('Space');
    const descend = this.hasKey('KeyQ');
    const fast = this.hasKey('ShiftLeft') || this.hasKey('ShiftRight');

    const moveF = (forward ? 1 : 0) - (backward ? 1 : 0);
    const moveR = (right ? 1 : 0) - (left ? 1 : 0);
    const moveU = (ascend ? 1 : 0) - (descend ? 1 : 0);

    const speed = fast ? 72 : 24;
    const sinY = Math.sin(this.droneYaw);
    const cosY = Math.cos(this.droneYaw);

    let vx = (sinY * moveF - cosY * moveR) * speed;
    let vz = (cosY * moveF + sinY * moveR) * speed;
    let vy = moveU * (fast ? 44 : 18);

    const horizLen = Math.hypot(vx, vz);
    if (horizLen > speed) {
      vx = (vx / horizLen) * speed;
      vz = (vz / horizLen) * speed;
    }

    this.dronePos.x += vx * dt;
    this.dronePos.z += vz * dt;
    this.dronePos.y += vy * dt;

    const groundY = world.getGroundY(this.dronePos.x, this.dronePos.z);
    this.dronePos.y = Math.max(groundY + 3.0, Math.min(groundY + 950, this.dronePos.y));
    this.droneSpeed = Math.hypot(vx, vy, vz);
    this.onSkyway = false;
  }

  private updateWalking(dt: number, world: WorldManager): void {
    const forward = this.hasKey('KeyW') || this.hasKey('ArrowUp');
    const backward = this.hasKey('KeyS') || this.hasKey('ArrowDown');
    const left = this.hasKey('KeyA') || this.hasKey('ArrowLeft');
    const right = this.hasKey('KeyD') || this.hasKey('ArrowRight');
    const sprint = this.hasKey('ShiftLeft') || this.hasKey('ShiftRight');
    const jump = this.hasKey('Space');

    const moveZ = (forward ? 1 : 0) - (backward ? 1 : 0);
    const moveX = (left ? 1 : 0) - (right ? 1 : 0);
    const walkMax = sprint ? 11.5 : 5.8;

    if (moveZ !== 0 || moveX !== 0) {
      const isFp = this.cameraView === 'hood';
      const camYaw = isFp ? this.walkerHeading : this.walkerHeading + this.orbitYawOffset;
      const inputAngle = Math.atan2(moveX, moveZ);
      const targetHeading = camYaw + inputAngle;

      if (!isFp) {
        let diff = targetHeading - this.walkerHeading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.walkerHeading += diff * Math.min(1, dt * 12);
      }

      this.walkerSpeed = walkMax;
      const moveDist = walkMax * dt;
      const subSteps = Math.max(1, Math.ceil(moveDist / 0.3));
      const stepDist = moveDist / subSteps;
      let deckY = this.walkerPos.y;
      let walkerOnSkyway = false;
      for (let s = 0; s < subSteps; s++) {
        const nextX = this.walkerPos.x + Math.sin(targetHeading) * stepDist;
        const nextZ = this.walkerPos.z + Math.cos(targetHeading) * stepDist;
        // Free 1:1 terrain & sidewalk exploration with solid building collision!
        const resolved = world.resolveBuildingCollision(nextX, nextZ, 0.55);
        this.walkerPos.x = resolved.x;
        this.walkerPos.z = resolved.z;
        const roadY = world.getRoadDeckY(resolved.x, resolved.z, this.onSkyway);
        const groundY = world.getGroundY(resolved.x, resolved.z);
        deckY = Math.max(groundY, roadY);
        walkerOnSkyway = deckY - groundY > 3.2;
      }
      this.onSkyway = walkerOnSkyway;

      this.walkAnimTime += dt * (sprint ? 14 : 9);
      const groundY = deckY;
      if (jump && this.walkerPos.y <= groundY + 0.08) {
        this.walkerVelY = 7.4;
      }
      this.walkerVelY -= 20 * dt;
      this.walkerPos.y += this.walkerVelY * dt;
      if (this.walkerPos.y < groundY) {
        this.walkerPos.y = groundY;
        this.walkerVelY = 0;
      }
    } else {
      this.walkerSpeed = 0;
      const resolved = world.resolveBuildingCollision(this.walkerPos.x, this.walkerPos.z, 0.55);
      this.walkerPos.x = resolved.x;
      this.walkerPos.z = resolved.z;
      const roadY = world.getRoadDeckY(resolved.x, resolved.z, this.onSkyway);
      const terrainY = world.getGroundY(resolved.x, resolved.z);
      const groundY = Math.max(terrainY, roadY);
      this.onSkyway = groundY - terrainY > 3.2;
      if (jump && this.walkerPos.y <= groundY + 0.08) {
        this.walkerVelY = 7.4;
      }
      this.walkerVelY -= 20 * dt;
      this.walkerPos.y += this.walkerVelY * dt;
      if (this.walkerPos.y < groundY) {
        this.walkerPos.y = groundY;
        this.walkerVelY = 0;
      }
    }

    const swing = this.walkerSpeed > 0.1 ? Math.sin(this.walkAnimTime) * 0.65 : 0;
    this.walker.leftLeg.rotation.x = swing;
    this.walker.rightLeg.rotation.x = -swing;
    this.walker.leftArm.rotation.x = -swing * 0.8;
    this.walker.rightArm.rotation.x = swing * 0.8;
  }

  private syncMeshes(): void {
    this.activeVehicle.group.position.copy(this.vehiclePos);
    this.activeVehicle.group.rotation.order = 'YXZ';
    this.activeVehicle.group.rotation.y = this.vehicleHeading;
    this.activeVehicle.group.rotation.x = this.vehiclePitch;
    this.activeVehicle.group.rotation.z = this.vehicleRoll;
    this.activeVehicle.bodyGroup.rotation.z = this.bodyLean;

    this.walker.group.position.copy(this.walkerPos);
    this.walker.group.rotation.y = this.walkerHeading;
  }

  private updateCamera(dt: number, camera: THREE.PerspectiveCamera, world: WorldManager): void {
    // 1. Free Orbit / Drone Fly-Over Mode
    if (this.mode === 'drone') {
      const cosP = Math.cos(this.dronePitch);
      const lookDirX = Math.sin(this.droneYaw) * cosP;
      const lookDirY = -Math.sin(this.dronePitch);
      const lookDirZ = Math.cos(this.droneYaw) * cosP;
      const desiredPos = this.dronePos.clone();
      const desiredLook = new THREE.Vector3(
        this.dronePos.x + lookDirX * 80,
        this.dronePos.y + lookDirY * 80,
        this.dronePos.z + lookDirZ * 80
      );
      const lerpRate = Math.min(1, dt * 11);
      this.smoothCamPos.lerp(desiredPos, lerpRate);
      this.smoothLookAt.lerp(desiredLook, lerpRate);
      camera.position.copy(this.smoothCamPos);
      camera.lookAt(this.smoothLookAt);
      return;
    }

    const target = this.getPosition();
    const heading = this.getHeading();
    const yaw = heading + this.orbitYawOffset;

    let desiredPos: THREE.Vector3;
    let desiredLook: THREE.Vector3;

    // 2. Strict 1:1 First-Person Street Explore (exact 1.70m eye height!) or Vehicle Hood View
    if (this.cameraView === 'hood') {
      const eyeY = this.mode === 'drive' ? 2.25 : EXPLORER_CONFIG.scale.eyeHeightM;
      const fwdOffset = this.mode === 'drive' ? 0.6 : 0.0;
      const pitch = this.mode === 'walk' ? this.fpPitch : -0.02;
      const cosP = Math.cos(pitch);
      desiredPos = new THREE.Vector3(
        target.x + Math.sin(heading) * fwdOffset,
        target.y + eyeY,
        target.z + Math.cos(heading) * fwdOffset
      );
      desiredLook = new THREE.Vector3(
        desiredPos.x + Math.sin(heading) * cosP * 30,
        desiredPos.y + Math.sin(pitch) * 30,
        desiredPos.z + Math.cos(heading) * cosP * 30
      );
      camera.position.lerp(desiredPos, Math.min(1, dt * 20));
      camera.lookAt(desiredLook);
      return;
    }

    const baseDist =
      this.cameraView === 'overview'
        ? Math.max(46, this.orbitDistance * 2.8)
        : this.mode === 'drive'
          ? this.orbitDistance
          : Math.max(7, this.orbitDistance * 0.65);

    const pitch = this.cameraView === 'overview' ? 0.92 : this.orbitPitch;
    const horiz = Math.cos(pitch) * baseDist;
    const vert = Math.sin(pitch) * baseDist + 1.8;

    const rawCamX = target.x - Math.sin(yaw) * horiz;
    const rawCamZ = target.z - Math.cos(yaw) * horiz;
    const rawCamY = target.y + vert;
    const clampedCam =
      this.cameraView === 'chase'
        ? world.clampCameraToBuildings(
            target.x,
            target.z,
            target.y,
            rawCamX,
            rawCamZ,
            rawCamY,
            this.onSkyway
          )
        : { x: rawCamX, y: rawCamY, z: rawCamZ, overheadClamped: false };

    desiredPos = new THREE.Vector3(clampedCam.x, clampedCam.y, clampedCam.z);
    desiredLook = new THREE.Vector3(
      target.x + Math.sin(heading) * (this.mode === 'drive' ? 4 : 1.5),
      target.y + 1.8,
      target.z + Math.cos(heading) * (this.mode === 'drive' ? 4 : 1.5)
    );

    const lerpRate = Math.min(1, dt * 8.5);
    this.smoothCamPos.lerp(desiredPos, lerpRate);
    // Hard ceiling clamp when underneath an overhead Skyway deck so high-speed camera lerp NEVER rises into asphalt!
    if (clampedCam.overheadClamped && this.smoothCamPos.y > clampedCam.y) {
      this.smoothCamPos.y = clampedCam.y;
    }
    this.smoothLookAt.lerp(desiredLook, lerpRate);

    camera.position.copy(this.smoothCamPos);
    camera.lookAt(this.smoothLookAt);
  }
}

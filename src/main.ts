import * as THREE from 'three';
import './style.css';
import { EXPLORER_CONFIG } from './config';
import { AVAILABLE_PRESETS } from './geo/presets';
import { isInPangasinan } from './regions/pangasinan/boundary';
import { WorldManager } from './world/WorldManager';
import { SkySystem } from './world/SkySystem';
import { SolarAtmosphere, computeSolarAtmosphere } from './world/SolarPosition';
import { MultiplayerManager } from './multiplayer/MultiplayerManager';
import { PlayerController } from './player/PlayerController';
import { SoundFX } from './audio/SoundFX';
import { Minimap } from './ui/Minimap';
import { HUD } from './ui/HUD';

const SOLAR_HOUR_STORAGE_KEY = 'lakbay3d_solar_hour';
const SOLAR_QUICK_STOPS = [6.25, 11.75, 15.5, 17.75, 21.0];

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // No film curve: painted walls must reach the screen in the colors recorded for them
  renderer.toneMapping = THREE.LinearToneMapping;
  renderer.toneMappingExposure = 1;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / window.innerHeight,
    0.25,
    4800
  );

  const sky = new SkySystem();
  scene.add(sky.group);

  const hemiLight = new THREE.HemisphereLight(0xffe8cc, 0x5c6b73, 0.85);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffd79b, 1.85);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 2048;
  sunLight.shadow.mapSize.height = 2048;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 680;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.normalBias = 0.04;
  // The shadow picture covers less ground on foot than from the air, so nearby shadows come out sharper
  const SHADOW_REACH_M = { walk: 80, drive: 105, drone: 185 } as const;
  let shadowReach = 0;
  const setShadowReach = (reach: number) => {
    if (reach === shadowReach) return;
    shadowReach = reach;
    const cam = sunLight.shadow.camera;
    cam.left = cam.bottom = -reach;
    cam.right = cam.top = reach;
    cam.updateProjectionMatrix();
  };
  const shadowTurn = new THREE.Quaternion();
  const shadowLook = new THREE.Matrix4();
  const shadowCenter = new THREE.Vector3();
  scene.add(sunLight);
  scene.add(sunLight.target);

  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0xa5b4a0,
    roughness: 0.96,
    metalness: 0.0,
  });
  const skirtMesh = new THREE.Mesh(new THREE.PlaneGeometry(7500, 7500), skirtMat);
  skirtMesh.rotation.x = -Math.PI / 2;
  skirtMesh.position.y = -35;
  scene.add(skirtMesh);

  // Core Game Systems — starts in Dagupan City, Pangasinan at strict 1:1 ENU meter scale!
  const startPreset = AVAILABLE_PRESETS[0];
  let currentPlaceName = startPreset.name;
  const world = new WorldManager(startPreset.lat, startPreset.lng);
  scene.add(world.worldGroup);

  const sfx = new SoundFX();
  const multiplayer = new MultiplayerManager(sfx);
  scene.add(multiplayer.group);

  const player = new PlayerController(canvas, sfx);
  scene.add(player.rootGroup);

  const minimap = new Minimap(minimapCanvas);
  const hud = new HUD(player);

  let solarHour: number = EXPLORER_CONFIG.solar.defaultLocalHour;
  try {
    const raw = localStorage.getItem(SOLAR_HOUR_STORAGE_KEY);
    const saved = raw === null ? NaN : Number(raw);
    if (Number.isFinite(saved) && saved >= 0 && saved < 24) {
      solarHour = saved;
    }
  } catch {
    // Ignore storage errors
  }

  let currentSolar: SolarAtmosphere = computeSolarAtmosphere(
    startPreset.lat,
    startPreset.lng,
    solarHour,
    EXPLORER_CONFIG.solar.defaultDayOfYear
  );

  const applySolarAtmosphere = (
    hour: number,
    lat = world.projection.originLat,
    lng = world.projection.originLng,
    save = true
  ) => {
    solarHour = ((hour % 24) + 24) % 24;
    if (save) {
      try {
        localStorage.setItem(SOLAR_HOUR_STORAGE_KEY, String(solarHour));
      } catch {
        // Ignore storage errors
      }
    }

    const s = computeSolarAtmosphere(
      lat,
      lng,
      solarHour,
      EXPLORER_CONFIG.solar.defaultDayOfYear
    );
    currentSolar = s;

    scene.fog = new THREE.FogExp2(s.fogColor, s.fogDensity);
    sunLight.color.setHex(s.sunColor);
    sunLight.intensity = s.sunIntensity;
    hemiLight.color.setHex(s.hemiSky);
    hemiLight.groundColor.setHex(s.hemiGround);
    hemiLight.intensity = s.hemiIntensity;
    skirtMat.color.setHex(s.bottomColor);
    player.setHeadlightsIntensity(s.headlights);
    multiplayer.setHeadlightsIntensity(s.headlights);
    world.setNightFactor(s.nightFactor);

    sky.applyConfig({
      topColor: s.topColor,
      horizonColor: s.horizonColor,
      bottomColor: s.bottomColor,
      sunColor: s.sunColor,
      sunDir: s.sunDir,
      starIntensity: s.starIntensity,
      cloudColor: s.cloudColor,
      cloudOpacity: s.cloudOpacity,
    });

    hud.setSolarState(s);
  };

  const cycleSolarQuickStop = () => {
    const next = SOLAR_QUICK_STOPS.find((h) => h > solarHour + 0.35) ?? SOLAR_QUICK_STOPS[0];
    applySolarAtmosphere(next);
  };

  applySolarAtmosphere(solarHour, startPreset.lat, startPreset.lng, false);
  hud.syncAudioState(sfx.enabled);
  hud.syncDiscoveries(world.discoveredList);

  let isPaused = false;
  const setPaused = (next: boolean) => {
    if (isPaused === next) return;
    isPaused = next;
    if (isPaused) {
      player.clearInputs();
    }
    sfx.setSuspended(isPaused || document.hidden);
    hud.setPausedState(isPaused);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      player.clearInputs();
      sfx.setSuspended(true);
    } else {
      sfx.setSuspended(isPaused);
      clock.getDelta(); // Discard huge background tab delta!
    }
  });

  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    if (e.repeat) return;
    if (e.code === 'KeyT') {
      cycleSolarQuickStop();
    } else if (e.code === 'KeyM') {
      const enabled = sfx.setEnabled(!sfx.enabled);
      hud.syncAudioState(enabled);
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      setPaused(!isPaused);
    }
  });

  // Wire callbacks
  player.onModeChange = () => hud.syncPlayerState();
  player.onHorn = () => multiplayer.sendHorn();
  let lastEdgeToast = -Infinity;
  player.onProvinceEdge = () => {
    if (performance.now() - lastEdgeToast < 10_000) return;
    lastEdgeToast = performance.now();
    hud.showToast('EDGE OF PANGASINAN', 'The map ends here', 'Only Pangasinan can be explored for now.');
  };
  hud.onCycleTime = () => cycleSolarQuickStop();
  hud.onSetSolarHour = (h) => applySolarAtmosphere(h);
  hud.onToggleAudio = () => sfx.setEnabled(!sfx.enabled);
  hud.onTogglePause = () => setPaused(!isPaused);
  hud.onRenamePlayer = (name) => multiplayer.setLocalName(name);

  multiplayer.onRosterChange = () => hud.syncExplorers(multiplayer);
  multiplayer.onPlayerEvent = (title, sub) => hud.showToast('LIVE EXPLORER', title, sub);
  hud.syncExplorers(multiplayer);

  world.onStatusChange = (loading, loaded) => {
    hud.setStreamStatus(loading, loaded);
  };

  world.onPoiDiscovered = (poi) => {
    sfx.playDiscovery();
    hud.showDiscovery(poi, world.discoveredList);
  };

  let teleportSeq = 0;
  const teleportTo = async (lat: number, lng: number, placeName: string) => {
    if (!isInPangasinan(lat, lng)) {
      hud.showToast('OUTSIDE PANGASINAN', placeName, 'Only Pangasinan can be explored for now.');
      return;
    }
    const seq = ++teleportSeq;
    currentPlaceName = placeName;
    hud.setPlaceName(placeName);
    await world.resetToLocation(lat, lng);
    // Abort stale teleport if a newer teleport superseded this one!
    if (seq !== teleportSeq) return;
    applySolarAtmosphere(solarHour, lat, lng, false);

    const snap = world.findNearestRoadPoint(0, 0);
    if (snap) {
      player.teleport(snap.x, snap.z, snap.heading, snap.y);
      player.onSkyway = snap.isSkyway;
    } else {
      player.teleport(0, 0, 0, world.getGroundY(0, 0) + 0.35);
      player.onSkyway = false;
    }
    hud.syncExplorers(multiplayer);
  };

  hud.onTeleport = (lat, lng, placeName) => {
    teleportTo(lat, lng, placeName);
  };

  hud.setLoadingMessage(`Loading 1:1 ENU terrain & OpenStreetMap 3D for ${startPreset.name}...`);
  await teleportTo(startPreset.lat, startPreset.lng, startPreset.name);
  hud.hideLoadingScreen();

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const clock = new THREE.Clock();
  let frameCount = 0;
  let lastStreetCheck = 0;
  let lastRosterRefresh = 0;
  let currentStreet: string | null = null;
  let currentDistrict: string | null = null;

  function animate(): void {
    requestAnimationFrame(animate);
    const dt = clock.getDelta();
    if (isPaused) {
      renderer.render(scene, camera);
      return;
    }
    const elapsed = clock.elapsedTime;
    frameCount++;

    player.update(dt, world, camera);
    const pos = player.getPosition();

    // Automatic Floating-Origin Rebasing (>3.5km from ENU origin) eliminates WebGL float jitter!
    if (frameCount % 60 === 0) {
      void world.rebaseIfNeeded(pos.x, pos.z, (dx, dz, newLat, newLng) => {
        player.applyOriginShift(dx, dz);
        applySolarAtmosphere(solarHour, newLat, newLng, false);
      });
    }

    sky.update(pos.x, pos.y, pos.z, dt);
    world.animateEnvironment(dt);

    skirtMesh.position.x = pos.x;
    skirtMesh.position.z = pos.z;
    // Keep horizon skirt anchored well below terrain even when flying high in Drone Mode!
    skirtMesh.position.y = Math.min(world.getGroundY(pos.x, pos.z) - 42, -35);

    setShadowReach(SHADOW_REACH_M[player.mode]);
    // Move the shadow picture by whole pixels only, or shadow edges shimmer while moving
    const { lightOffset } = currentSolar;
    shadowTurn.setFromRotationMatrix(shadowLook.lookAt(lightOffset, scene.position, sunLight.up));
    const texel = (shadowReach * 2) / sunLight.shadow.mapSize.width;
    shadowCenter.set(pos.x, pos.y, pos.z).applyQuaternion(shadowTurn.clone().invert());
    shadowCenter.x = Math.round(shadowCenter.x / texel) * texel;
    shadowCenter.y = Math.round(shadowCenter.y / texel) * texel;
    shadowCenter.applyQuaternion(shadowTurn);
    sunLight.target.position.copy(shadowCenter);
    sunLight.position.copy(shadowCenter).add(lightOffset);

    world.updateAroundPlayer(pos.x, pos.z);
    world.updateDetails(pos.x, pos.z);
    world.updatePois(elapsed, pos.x, pos.z);

    if (elapsed - lastStreetCheck > 0.5) {
      lastStreetCheck = elapsed;
      currentStreet = world.findNearestStreet(pos.x, pos.z);
      currentDistrict = world.findNearestDistrict(pos.x, pos.z);
    }
    const { lat, lng } = world.projection.localToLatLng(pos.x, pos.z);
    const absElev =
      world.terrain.sampleRawElevation(lat, lng) +
      (player.mode === 'drone' ? Math.max(0, pos.y - world.getGroundY(pos.x, pos.z)) : 0);
    hud.updateTelemetry(lat, lng, currentStreet, currentDistrict, absElev, player.totalDistanceMeters);

    // Real-time Multiplayer Presence Sync (broadcasts your GPS + elevation & renders all online explorers!)
    multiplayer.update(dt, world, {
      lat,
      lng,
      heading: player.getHeading(),
      mode: player.mode,
      vehicleType: player.vehicleType,
      speedKmh: player.getSpeedKmh(),
      placeName: currentPlaceName,
      streetName: currentStreet ?? currentDistrict ?? currentPlaceName,
      deckLift: player.deckLift,
      onSkyway: player.onSkyway,
    });

    if (elapsed - lastRosterRefresh > 1.5) {
      lastRosterRefresh = elapsed;
      hud.syncExplorers(multiplayer);
    }

    const occupiedBoxes = hud.updatePlayerTags(multiplayer, camera, pos.x, pos.z);
    hud.updatePoiLabels(world, camera, pos.x, pos.z, occupiedBoxes);

    if (frameCount % 4 === 0) {
      const markers = multiplayer.getRemotePlayers().map((r) => ({
        name: r.state.name,
        color: r.state.color,
        x: r.x,
        z: r.z,
      }));
      minimap.render(world, pos.x, pos.z, player.getHeading(), markers);
    }

    renderer.render(scene, camera);
  }

  animate();
}

bootstrap();

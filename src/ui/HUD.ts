import * as THREE from 'three';
import { EXPLORER_CONFIG } from '../config';
import { AVAILABLE_PRESETS } from '../geo/presets';
import { PANGASINAN_BOUNDS, isInPangasinan } from '../regions/pangasinan/boundary';
import { formatCoords, parseCoordinateQuery } from '../geo/projection';
import { MultiplayerManager } from '../multiplayer/MultiplayerManager';
import { PlayerController } from '../player/PlayerController';
import { SolarAtmosphere } from '../world/SolarPosition';
import { MAIN_ROAD_CLASSES } from '../world/TileBuilder';
import { ParsedPOI } from '../world/TileFetcher';
import { WorldManager } from '../world/WorldManager';

export interface SearchResult {
  display_name: string;
  lat: string;
  lon: string;
}

export class HUD {
  private streamStatus = document.getElementById('stream-status')!;
  private placeEl = document.getElementById('current-place')!;
  private streetEl = document.getElementById('current-street')!;
  private coordsEl = document.getElementById('current-coords')!;
  private speedEl = document.getElementById('speed-value')!;
  private btnMode = document.getElementById('btn-mode')!;
  private btnModeDrive = document.getElementById('btn-mode-drive')!;
  private btnModeWalk = document.getElementById('btn-mode-walk')!;
  private btnModeDrone = document.getElementById('btn-mode-drone')!;
  private btnVehicle = document.getElementById('btn-vehicle')!;
  private btnTime = document.getElementById('btn-time')!;
  private solarSlider = document.getElementById('solar-slider') as HTMLInputElement;
  private solarReadout = document.getElementById('solar-readout')!;
  private solarTimeVal = document.getElementById('solar-time-val')!;
  private btnCamera = document.getElementById('btn-camera')!;
  private btnAudio = document.getElementById('btn-audio')!;
  private btnPause = document.getElementById('btn-pause')!;
  private pauseOverlay = document.getElementById('pause-overlay')!;
  private btnResume = document.getElementById('btn-resume')!;
  private btnMobilePanel = document.getElementById('btn-mobile-panel')!;
  private locationDrawer = document.getElementById('location-drawer')!;
  private touchControls = document.getElementById('touch-controls')!;
  private touchHorn = document.getElementById('touch-horn')!;
  private btnExplorers = document.getElementById('btn-explorers')!;
  private onlineCount = document.getElementById('online-count')!;
  private explorersDrawer = document.getElementById('explorers-drawer')!;
  private explorersClose = document.getElementById('explorers-close')!;
  private explorersList = document.getElementById('explorers-list')!;
  private playerNameInput = document.getElementById('player-name-input') as HTMLInputElement;
  private btnDiscoveries = document.getElementById('btn-discoveries')!;
  private discoveryCount = document.getElementById('discovery-count')!;
  private discoveryDrawer = document.getElementById('discovery-drawer')!;
  private discoveryList = document.getElementById('discovery-list')!;
  private drawerClose = document.getElementById('drawer-close')!;
  private toastEl = document.getElementById('discovery-toast')!;
  private toastKicker = document.getElementById('toast-kicker')!;
  private toastTitle = document.getElementById('toast-title')!;
  private toastSub = document.getElementById('toast-sub')!;
  private presetContainer = document.getElementById('preset-buttons')!;
  private searchForm = document.getElementById('search-form') as HTMLFormElement;
  private searchInput = document.getElementById('search-input') as HTMLInputElement;
  private searchResults = document.getElementById('search-results')!;
  private poiOverlay = document.getElementById('poi-overlay')!;
  private loadingScreen = document.getElementById('loading-screen')!;
  private loadingMessage = document.getElementById('loading-message')!;

  private toastTimer: number | null = null;
  private activePresetId: string = EXPLORER_CONFIG.startLocation.presetId;
  private presetButtons = new Map<string, HTMLButtonElement>();
  private poiPool: HTMLDivElement[] = [];
  private streetPool: HTMLDivElement[] = [];
  private placePool: HTMLDivElement[] = [];
  private playerTagPool: HTMLDivElement[] = [];
  private lastExplorersSignature = '';

  public onTeleport?: (lat: number, lng: number, placeName: string) => void;
  public onCycleTime?: () => void;
  public onSetSolarHour?: (hour: number) => void;
  public onToggleAudio?: () => boolean;
  public onTogglePause?: () => void;
  public onRenamePlayer?: (name: string) => void;

  constructor(private readonly player: PlayerController) {
    this.buildPresetButtons();
    this.bindEvents();
    this.syncPlayerState();
  }

  private buildPresetButtons(): void {
    for (const preset of AVAILABLE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn' + (preset.id === this.activePresetId ? ' active' : '');
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        this.setActivePreset(preset.id);
        this.locationDrawer.classList.remove('mobile-open');
        this.btnMobilePanel.textContent = 'Places ▾';
        this.onTeleport?.(preset.lat, preset.lng, preset.name);
      });
      this.presetContainer.appendChild(btn);
      this.presetButtons.set(preset.id, btn);
    }
  }

  public setActivePreset(id: string | null): void {
    this.activePresetId = id ?? '';
    for (const [pid, btn] of this.presetButtons.entries()) {
      btn.classList.toggle('active', pid === this.activePresetId);
    }
  }

  private bindEvents(): void {
    this.btnMode.addEventListener('click', () => {
      this.player.toggleMode();
    });

    this.btnModeDrive.addEventListener('click', () => {
      this.player.setMode('drive');
    });

    this.btnModeWalk.addEventListener('click', () => {
      this.player.setMode('walk');
    });

    this.btnModeDrone.addEventListener('click', () => {
      this.player.setMode('drone');
    });

    this.btnVehicle.addEventListener('click', () => {
      this.player.cycleVehicle();
    });

    this.btnCamera.addEventListener('click', () => {
      this.player.cycleCamera();
    });

    this.btnTime.addEventListener('click', () => {
      this.onCycleTime?.();
    });

    this.solarSlider.addEventListener('input', () => {
      const hour = parseFloat(this.solarSlider.value);
      if (Number.isFinite(hour)) {
        this.onSetSolarHour?.(hour);
      }
    });

    this.btnAudio.addEventListener('click', () => {
      const enabled = this.onToggleAudio?.() ?? true;
      this.syncAudioState(enabled);
    });

    this.btnPause.addEventListener('click', () => {
      this.onTogglePause?.();
    });

    this.btnResume.addEventListener('click', () => {
      this.onTogglePause?.();
    });

    this.btnMobilePanel.addEventListener('click', () => {
      const open = this.locationDrawer.classList.toggle('mobile-open');
      this.btnMobilePanel.textContent = open ? 'Close ▴' : 'Places ▾';
    });

    // Multi-touch virtual driving/walking controls for phones & tablets
    const vButtons = this.touchControls.querySelectorAll<HTMLButtonElement>('[data-vkey]');
    vButtons.forEach((btn) => {
      const code = btn.dataset.vkey!;
      const press = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('active');
        this.player.setVirtualInput(code, true);
      };
      const release = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.remove('active');
        this.player.setVirtualInput(code, false);
      };
      btn.addEventListener('pointerdown', press);
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', release);
    });

    this.touchHorn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.touchHorn.classList.add('active');
      this.player.triggerHorn();
    });
    const clearHorn = () => this.touchHorn.classList.remove('active');
    this.touchHorn.addEventListener('pointerup', clearHorn);
    this.touchHorn.addEventListener('pointercancel', clearHorn);

    this.btnExplorers.addEventListener('click', () => {
      this.discoveryDrawer.classList.add('hidden');
      this.explorersDrawer.classList.toggle('hidden');
    });

    this.explorersClose.addEventListener('click', () => {
      this.explorersDrawer.classList.add('hidden');
    });

    this.playerNameInput.addEventListener('change', () => {
      this.onRenamePlayer?.(this.playerNameInput.value);
    });

    const commitAndBlurName = () => {
      this.onRenamePlayer?.(this.playerNameInput.value);
      this.playerNameInput.blur();
      const canvas = document.getElementById('game-canvas') as HTMLElement | null;
      canvas?.focus({ preventScroll: true });
    };

    const nameForm = document.getElementById('player-name-form');
    nameForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      commitAndBlurName();
    });

    // Blur explorer name input cleanly on Enter/Escape so WASD immediately drives again!
    this.playerNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.code === 'Enter' || e.key === 'Escape' || e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        commitAndBlurName();
      }
    });

    this.btnDiscoveries.addEventListener('click', () => {
      this.explorersDrawer.classList.add('hidden');
      this.discoveryDrawer.classList.toggle('hidden');
    });

    this.drawerClose.addEventListener('click', () => {
      this.discoveryDrawer.classList.add('hidden');
    });

    this.searchForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const query = this.searchInput.value.trim();
      if (!query) return;
      await this.runSearch(query);
    });

    // Close search results if clicking outside
    document.addEventListener('click', (e) => {
      if (
        !this.searchResults.contains(e.target as Node) &&
        !this.searchForm.contains(e.target as Node)
      ) {
        this.searchResults.classList.add('hidden');
      }
    });
  }

  private async runSearch(query: string): Promise<void> {
    // 1. Instant direct coordinate teleport (e.g., "16.0315, 120.2317" or "16.0433° N, 120.3333° E")
    const parsedCoords = parseCoordinateQuery(query);
    if (parsedCoords) {
      if (!isInPangasinan(parsedCoords.lat, parsedCoords.lng)) {
        this.searchResults.innerHTML = `<div class="empty-msg" style="padding:6px">Those coordinates are outside Pangasinan.</div>`;
        this.searchResults.classList.remove('hidden');
        return;
      }
      this.searchResults.classList.add('hidden');
      this.searchInput.value = '';
      this.searchInput.blur();
      this.locationDrawer.classList.remove('mobile-open');
      this.btnMobilePanel.textContent = 'Places ▾';
      this.setActivePreset(null);
      const label = `Coords ${formatCoords(parsedCoords.lat, parsedCoords.lng)}`;
      this.onTeleport?.(parsedCoords.lat, parsedCoords.lng, label);
      return;
    }

    this.searchResults.innerHTML = `<div class="empty-msg" style="padding:6px">Searching OpenStreetMap...</div>`;
    this.searchResults.classList.remove('hidden');

    try {
      const { west, south, east, north } = PANGASINAN_BOUNDS;
      const url = `${EXPLORER_CONFIG.endpoints.nominatimSearchUrl}?format=json&limit=15&countrycodes=ph&viewbox=${west},${south},${east},${north}&bounded=1&q=${encodeURIComponent(
        query
      )}`;
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const results = ((await res.json()) as SearchResult[])
        .filter((r) => isInPangasinan(parseFloat(r.lat), parseFloat(r.lon)))
        .slice(0, 5);

      if (results.length === 0) {
        this.searchResults.innerHTML = `<div class="empty-msg" style="padding:6px">No places found in Pangasinan. Try "Tondaligan" or "Bonuan".</div>`;
        return;
      }

      this.searchResults.innerHTML = '';
      for (const item of results) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-result-item';
        btn.textContent = item.display_name;
        btn.addEventListener('click', () => {
          const shortName = item.display_name
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
            .slice(0, 2)
            .join(', ');
          this.searchResults.classList.add('hidden');
          this.searchInput.value = '';
          this.searchInput.blur();
          this.locationDrawer.classList.remove('mobile-open');
          this.btnMobilePanel.textContent = 'Places ▾';
          this.setActivePreset(null);
          this.onTeleport?.(parseFloat(item.lat), parseFloat(item.lon), shortName);
        });
        this.searchResults.appendChild(btn);
      }
    } catch {
      this.searchResults.innerHTML = `<div class="empty-msg" style="padding:6px">Search temporarily unavailable.</div>`;
    }
  }

  public setLoadingMessage(msg: string): void {
    this.loadingMessage.textContent = msg;
  }

  public hideLoadingScreen(): void {
    this.loadingScreen.classList.add('fade-out');
    window.setTimeout(() => {
      this.loadingScreen.style.display = 'none';
    }, 500);
  }

  public setStreamStatus(loadingCount: number, loadedCount: number): void {
    if (loadingCount > 0) {
      this.streamStatus.textContent = `Streaming (${loadedCount} tiles)`;
      this.streamStatus.classList.add('loading');
    } else {
      this.streamStatus.textContent = `Live OSM · ${loadedCount} tiles`;
      this.streamStatus.classList.remove('loading');
    }
  }

  public setPlaceName(name: string): void {
    this.placeEl.textContent = name;
  }

  public setSolarState(solar: SolarAtmosphere): void {
    const icon =
      solar.elevationDeg < -3 ? '🌙' : solar.elevationDeg < 14 ? '🌅' : '☀';
    this.btnTime.textContent = `${icon} ${solar.timeText}`;
    this.solarTimeVal.textContent = solar.timeText;
    this.solarReadout.textContent =
      solar.elevationDeg >= 0
        ? `Sun ${Math.round(solar.elevationDeg)}° ${solar.compassLabel}`
        : `Night (${Math.round(solar.elevationDeg)}°)`;
    if (document.activeElement !== this.solarSlider) {
      this.solarSlider.value = String(Math.round(solar.localHour * 4) / 4);
    }
  }

  public syncAudioState(enabled: boolean): void {
    this.btnAudio.textContent = enabled ? '🔊 Audio' : '🔇 Muted';
  }

  public setPausedState(paused: boolean): void {
    this.pauseOverlay.classList.toggle('hidden', !paused);
    this.btnPause.textContent = paused ? '▶ Resume' : '⏸ Pause';
  }

  public syncPlayerState(): void {
    const vInfo = this.player.getVehicleInfo();
    this.btnModeDrive.classList.toggle('active', this.player.mode === 'drive');
    this.btnModeWalk.classList.toggle('active', this.player.mode === 'walk');
    this.btnModeDrone.classList.toggle('active', this.player.mode === 'drone');

    if (this.player.mode === 'drive') {
      this.btnMode.textContent = `${vInfo.icon} Driving: ${vInfo.label}`;
      this.btnMode.classList.add('primary');
    } else if (this.player.mode === 'walk') {
      this.btnMode.textContent = '🚶 1.7m Street Explore (F)';
      this.btnMode.classList.remove('primary');
    } else {
      this.btnMode.textContent = '🛸 Drone Fly-Over · Q/E Alt';
      this.btnMode.classList.remove('primary');
    }
    this.btnVehicle.textContent = `Switch: ${vInfo.label} (V)`;

    if (this.player.mode === 'drone') {
      this.btnCamera.textContent = '🛸 Free Drone';
    } else {
      const camLabels = {
        chase: '🎥 Chase',
        overview: '🛰 Overview',
        hood: '👀 1.7m Eye',
      };
      this.btnCamera.textContent = camLabels[this.player.cameraView];
    }
  }

  public updateTelemetry(
    lat: number,
    lng: number,
    streetName: string | null,
    districtName: string | null = null,
    elevationM = 0,
    tripMeters = 0
  ): void {
    this.speedEl.textContent = String(this.player.getSpeedKmh());
    const tripKm = (tripMeters / 1000).toFixed(2);
    this.coordsEl.textContent = `${formatCoords(lat, lng)} · Elev ${Math.round(elevationM)}m · ${tripKm} km`;
    if (streetName && districtName) {
      this.streetEl.textContent = `${streetName} · ${districtName}`;
    } else if (streetName) {
      this.streetEl.textContent = streetName;
    } else if (districtName) {
      this.streetEl.textContent = districtName;
    }
  }

  public showToast(kicker: string, title: string, subtitle: string): void {
    this.toastKicker.textContent = kicker;
    this.toastTitle.textContent = title;
    this.toastSub.textContent = subtitle;
    this.toastEl.classList.remove('hidden');

    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, 3400);
  }

  public syncDiscoveries(allDiscovered: Array<{ name: string; category: string }>): void {
    this.discoveryCount.textContent = String(allDiscovered.length);
    if (allDiscovered.length === 0) return;
    this.discoveryList.innerHTML = '';
    for (const item of allDiscovered) {
      const div = document.createElement('div');
      div.className = 'discovery-item';
      div.innerHTML = `<strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.category)}</span>`;
      this.discoveryList.appendChild(div);
    }
  }

  public showDiscovery(poi: ParsedPOI, allDiscovered: Array<{ name: string; category: string }>): void {
    this.showToast('PLACE DISCOVERED', poi.name, poi.category || 'Landmark');
    this.syncDiscoveries(allDiscovered);
  }

  public syncExplorers(mp: MultiplayerManager): void {
    this.onlineCount.textContent = String(mp.getOnlineCount());
    if (document.activeElement !== this.playerNameInput) {
      this.playerNameInput.value = mp.localName;
    }

    const remotes = mp.getRemotePlayers();
    const selfPlace = this.placeEl.textContent || 'Philippines';
    const sig =
      `${mp.localName}|${mp.localColor}|${selfPlace}||` +
      remotes
        .map(
          (r) =>
            `${r.state.id}:${r.state.name}:${r.state.color}:${r.state.mode}:${r.state.vehicleType}:${r.state.streetName}:${r.state.placeName}:${r.state.speedKmh}`
        )
        .join(';');

    // Skip DOM rebuild if nothing changed so list scroll & Join clicks are never interrupted!
    if (sig === this.lastExplorersSignature) return;
    this.lastExplorersSignature = sig;

    const prevScroll = this.explorersList.scrollTop;
    this.explorersList.innerHTML = '';

    // Always list yourself at top
    const selfRow = document.createElement('div');
    selfRow.className = 'explorer-row';
    selfRow.innerHTML = `
      <div class="explorer-meta">
        <div class="explorer-name"><span class="explorer-dot" style="background:${sanitizeColor(mp.localColor)}"></span>${escapeHtml(mp.localName)} (You)</div>
        <div class="explorer-sub">${escapeHtml(selfPlace)}</div>
      </div>
    `;
    this.explorersList.appendChild(selfRow);

    if (remotes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-msg';
      empty.textContent = 'No other explorers online yet — open another tab or share your local URL to cruise together live!';
      this.explorersList.appendChild(empty);
      return;
    }

    const iconFor = (mode: string, vt: string) =>
      mode === 'walk' ? '🚶' : vt === 'sedan' ? '🚗' : vt === 'scooter' ? '🛵' : '🚐';

    for (const r of remotes) {
      const s = r.state;
      const row = document.createElement('div');
      row.className = 'explorer-row';
      row.innerHTML = `
        <div class="explorer-meta">
          <div class="explorer-name">
            <span class="explorer-dot" style="background:${sanitizeColor(s.color)}"></span>
            ${iconFor(s.mode, s.vehicleType)} ${escapeHtml(s.name)}
          </div>
          <div class="explorer-sub">${escapeHtml(s.streetName || s.placeName)} · ${s.speedKmh} km/h</div>
        </div>
        <button type="button" class="join-btn">Join</button>
      `;
      row.querySelector('.join-btn')!.addEventListener('click', () => {
        this.setActivePreset(null);
        this.onTeleport?.(s.lat, s.lng, s.placeName || 'With ' + s.name);
      });
      this.explorersList.appendChild(row);
    }
    this.explorersList.scrollTop = prevScroll;
  }

  /** Project floating 3D Nameplates directly above nearby real online explorers */
  public updatePlayerTags(
    mp: MultiplayerManager,
    camera: THREE.PerspectiveCamera,
    playerX: number,
    playerZ: number
  ): Array<{ x: number; y: number }> {
    const remotes = mp.getRemotePlayers();
    while (this.playerTagPool.length < remotes.length) {
      const el = document.createElement('div');
      el.className = 'player-tag';
      el.style.display = 'none';
      this.poiOverlay.appendChild(el);
      this.playerTagPool.push(el);
    }

    const width = window.innerWidth;
    const height = window.innerHeight;
    const projVec = new THREE.Vector3();
    const occupied: Array<{ x: number; y: number }> = [];
    let used = 0;

    for (let i = 0; i < remotes.length; i++) {
      const r = remotes[i];
      const dist = Math.hypot(r.x - playerX, r.z - playerZ);
      if (dist > 600) continue;

      projVec.set(r.x, r.y + (r.state.mode === 'drive' ? 3.4 : 2.6), r.z);
      projVec.project(camera);
      if (projVec.z > 1 || projVec.x < -0.96 || projVec.x > 0.96 || projVec.y < -0.92 || projVec.y > 0.92) {
        continue;
      }

      const sx = (projVec.x * 0.5 + 0.5) * width;
      const sy = (-projVec.y * 0.5 + 0.5) * height;
      const el = this.playerTagPool[used++];
      const icon =
        r.state.mode === 'walk'
          ? '🚶'
          : r.state.vehicleType === 'sedan'
            ? '🚗'
            : r.state.vehicleType === 'scooter'
              ? '🛵'
              : '🚐';

      const safeColor = sanitizeColor(r.state.color);
      el.style.display = 'flex';
      el.style.left = `${sx}px`;
      el.style.top = `${sy}px`;
      el.style.borderColor = safeColor;
      const html = `<span class="player-tag-dot" style="background:${safeColor}"></span><span>${icon} ${escapeHtml(r.state.name)}</span><span class="player-tag-meta">${Math.round(dist)}m</span>${r.isHonking ? '<span class="honk-badge">📣 Beep!</span>' : ''}`;
      if (el.dataset.html !== html) {
        el.dataset.html = html;
        el.innerHTML = html;
      }
      occupied.push({ x: sx, y: sy });
    }

    for (let i = used; i < this.playerTagPool.length; i++) {
      this.playerTagPool[i].style.display = 'none';
    }
    return occupied;
  }

  /** Project closest 3D POI markers, Road/Street Name Signs, and Park/Water labels onto the 3D view */
  public updatePoiLabels(
    world: WorldManager,
    camera: THREE.PerspectiveCamera,
    playerX: number,
    playerZ: number,
    initialOccupied: Array<{ x: number; y: number }> = []
  ): void {
    const maxPois = 6;
    const maxStreets = 7;
    const maxPlaces = 3;

    while (this.poiPool.length < maxPois) {
      const el = document.createElement('div');
      el.className = 'poi-label';
      el.style.display = 'none';
      this.poiOverlay.appendChild(el);
      this.poiPool.push(el);
    }
    while (this.streetPool.length < maxStreets) {
      const el = document.createElement('div');
      el.className = 'street-sign';
      el.style.display = 'none';
      this.poiOverlay.appendChild(el);
      this.streetPool.push(el);
    }
    while (this.placePool.length < maxPlaces) {
      const el = document.createElement('div');
      el.className = 'place-sign';
      el.style.display = 'none';
      this.poiOverlay.appendChild(el);
      this.placePool.push(el);
    }

    const width = window.innerWidth;
    const height = window.innerHeight;
    const projVec = new THREE.Vector3();
    const occupied: Array<{ x: number; y: number }> = [...initialOccupied];

    const canPlace = (sx: number, sy: number, padX = 115, padY = 28): boolean => {
      // Avoid HUD corners (top-left, top-right, bottom-right)
      if (sx < 360 && sy < 290) return false;
      if (sx > width - 250 && sy < 320) return false;
      if (sx > width - 300 && sy > height - 110) return false;
      if (sy > height - 68 || sy < 36) return false;
      for (let i = 0; i < occupied.length; i++) {
        if (Math.abs(occupied[i].x - sx) < padX && Math.abs(occupied[i].y - sy) < padY) {
          return false;
        }
      }
      occupied.push({ x: sx, y: sy });
      return true;
    };

    // 1. Project 3D Road & Street Name Signs directly onto roads ahead of you!
    const seenStreets = new Set<string>();
    const streetCandidates: Array<{
      name: string;
      ref: string;
      roadClass: string;
      x: number;
      z: number;
      dist: number;
    }> = [];

    for (const tile of world.getLoadedTiles()) {
      for (const rn of tile.data.roadNames) {
        if (!MAIN_ROAD_CLASSES.has(rn.roadClass)) continue;
        if (seenStreets.has(rn.name)) continue;
        // Find the point along this street closest to ~40m from player
        let bestPt: { x: number; z: number } | null = null;
        let bestDist = Infinity;
        for (const pt of rn.points) {
          const d = Math.hypot(pt.x - playerX, pt.z - playerZ);
          if (d >= 12 && d <= 210 && d < bestDist) {
            bestDist = d;
            bestPt = pt;
          }
        }
        if (!bestPt) continue;
        seenStreets.add(rn.name);
        streetCandidates.push({
          name: rn.name,
          ref: rn.ref,
          roadClass: rn.roadClass,
          x: bestPt.x,
          z: bestPt.z,
          dist: bestDist,
        });
      }
    }

    streetCandidates.sort((a, b) => a.dist - b.dist);
    let usedStreets = 0;
    for (let i = 0; i < streetCandidates.length && usedStreets < maxStreets; i++) {
      const st = streetCandidates[i];
      const isHwy = st.roadClass === 'motorway' || st.roadClass === 'trunk';
      const baseY = world.getRoadDeckY(st.x, st.z, isHwy);
      projVec.set(st.x, baseY + 3.8, st.z);
      projVec.project(camera);
      if (projVec.z > 1 || projVec.x < -0.92 || projVec.x > 0.92 || projVec.y < -0.85 || projVec.y > 0.85) {
        continue;
      }
      const sx = (projVec.x * 0.5 + 0.5) * width;
      const sy = (-projVec.y * 0.5 + 0.5) * height;
      if (!canPlace(sx, sy, 120, 26)) continue;

      const el = this.streetPool[usedStreets++];
      const isMajor = st.roadClass === 'primary' || st.roadClass === 'secondary';
      const clsName = 'street-sign' + (isHwy ? ' highway' : isMajor ? ' major' : '');
      if (el.className !== clsName) el.className = clsName;
      el.style.display = 'flex';
      el.style.left = `${sx}px`;
      el.style.top = `${sy}px`;
      const refHtml =
        st.ref && !st.name.includes(st.ref)
          ? `<span class="road-ref">${escapeHtml(st.ref)}</span>`
          : '';
      const html = `${refHtml}${escapeHtml(st.name)}`;
      if (el.dataset.html !== html) {
        el.dataset.html = html;
        el.innerHTML = html;
      }
    }
    for (let i = usedStreets; i < this.streetPool.length; i++) {
      this.streetPool[i].style.display = 'none';
    }

    // 2. Project closest 3D POI Landmark markers
    const candidates: Array<{ poi: ParsedPOI; dist: number }> = [];
    for (const tile of world.getLoadedTiles()) {
      for (const poi of tile.data.pois) {
        const d = Math.hypot(poi.x - playerX, poi.z - playerZ);
        if (d < 240) {
          candidates.push({ poi, dist: d });
        }
      }
    }
    candidates.sort((a, b) => a.dist - b.dist);

    let usedPois = 0;
    for (let i = 0; i < candidates.length && usedPois < maxPois; i++) {
      const { poi, dist } = candidates[i];
      const baseY = world.getGroundY(poi.x, poi.z);
      projVec.set(poi.x, baseY + 19.5, poi.z);
      projVec.project(camera);

      if (projVec.z > 1 || projVec.x < -0.92 || projVec.x > 0.92 || projVec.y < -0.88 || projVec.y > 0.88) {
        continue;
      }

      const sx = (projVec.x * 0.5 + 0.5) * width;
      const sy = (-projVec.y * 0.5 + 0.5) * height;
      if (!canPlace(sx, sy, 125, 28)) continue;

      const el = this.poiPool[usedPois++];
      const found = world.discoveredNames.has(poi.name);

      el.style.display = 'flex';
      el.style.left = `${sx}px`;
      el.style.top = `${sy}px`;
      el.classList.toggle('discovered', found);
      const html = `${found ? '★' : '📍'} ${escapeHtml(poi.name)} <span class="poi-dist">${Math.round(dist)}m</span>`;
      if (el.dataset.html !== html) {
        el.dataset.html = html;
        el.innerHTML = html;
      }
    }
    for (let i = usedPois; i < this.poiPool.length; i++) {
      this.poiPool[i].style.display = 'none';
    }

    // 3. Project nearby Water & Park area names (e.g., Pasig River, Rizal Park, Burnham Park)
    const seenPlaces = new Set<string>();
    const placeCandidates: Array<{ name: string; kind: 'district' | 'water' | 'park'; x: number; z: number; dist: number }> = [];
    for (const tile of world.getLoadedTiles()) {
      for (const pl of tile.data.places) {
        if (pl.kind === 'district' || seenPlaces.has(pl.name)) continue;
        const d = Math.hypot(pl.x - playerX, pl.z - playerZ);
        if (d < 450) {
          seenPlaces.add(pl.name);
          placeCandidates.push({ ...pl, dist: d });
        }
      }
    }
    placeCandidates.sort((a, b) => a.dist - b.dist);

    let usedPlaces = 0;
    for (let i = 0; i < placeCandidates.length && usedPlaces < maxPlaces; i++) {
      const pl = placeCandidates[i];
      const baseY = world.getGroundY(pl.x, pl.z);
      projVec.set(pl.x, baseY + 10, pl.z);
      projVec.project(camera);
      if (projVec.z > 1 || projVec.x < -0.9 || projVec.x > 0.9 || projVec.y < -0.85 || projVec.y > 0.85) {
        continue;
      }
      const sx = (projVec.x * 0.5 + 0.5) * width;
      const sy = (-projVec.y * 0.5 + 0.5) * height;
      if (!canPlace(sx, sy, 115, 26)) continue;

      const el = this.placePool[usedPlaces++];
      el.className = `place-sign ${pl.kind}`;
      el.style.display = 'block';
      el.style.left = `${sx}px`;
      el.style.top = `${sy}px`;
      el.textContent = `${pl.kind === 'water' ? '🌊 ' : '🌳 '}${pl.name}`;
    }
    for (let i = usedPlaces; i < this.placePool.length; i++) {
      this.placePool[i].style.display = 'none';
    }
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeColor(color: string | undefined): string {
  if (color && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim();
  }
  return '#10b981';
}

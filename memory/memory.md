# Lakbay 3D — Project Memory

## Overview
**Lakbay 3D** is a browser-based, strict **1:1 real-world metric (`1 scene unit = 1 meter`) 3D OpenStreetMap explorer** built with **Three.js, TypeScript, and Vite**. It starts in **Pangasinan, Philippines** (`Dagupan City`, `16.0433° N, 120.3333° E`) and is scoped to Pangasinan only: the map is cut at the province line, and search, teleport and movement stop there.

- **Repository:** https://github.com/sorianojp/lakbay3D
- **Dev command:** `npm install && npm run dev` (serves `http://localhost:5173/` + built-in `/ws` multiplayer relay)
- **Build / typecheck:** `npm run build` (`tsc && vite build`)

## Architecture Map
- **City Data Pipeline** (plain Node, no TypeScript)
  - `npm run city:fetch` saves OSM, DeltaDTM, Overture and Google height data to `data/pangasinan/dagupan/raw/` (gitignored). Name parts to refresh only those: `npm run city:fetch -- buildings`. `npm run city:bake` validates it and writes `public/cities/dagupan/` (committed). `npm test` covers the geometry helpers.
  - `data/<province>/<city>/city.json` sets the tile range and required bridges; `overrides/roads.json` holds measured corrections by OSM way ID, and `overrides/buildings.json` holds confirmed height, floors, wall color and name by building ID.
  - Terrain: `pipeline/lib/terrain.mjs` bakes DeltaDTM v1.1 into `terrain.bin`; `src/world/BakedTerrain.ts` serves it through `TerrainElevation`, fading into the live DEM at the city edge. `src/world/LevelWater.ts` draws flat water, bank walls and the mask that cuts water out of the terrain.
  - `src/regions/pangasinan/registry.ts` lists baked cities; `src/world/BakedCityTiles.ts` swaps their buildings, roads, rivers and ponds into the live tile. Sea, parks and POIs still come from the live tile.
  - Buildings: `pipeline/lib/buildings.mjs` reads Overture footprints and samples Google Open Buildings 2.5D heights. Each baked building has a height source: `o` OSM, `d` derived from floors, `s` satellite, `e` estimated.
- **Config & Geo**
  - `src/config.ts` — Central checklist of starting coordinates, 1:1 scale constants (`eyeHeightM = 1.7`, `floorHeightM = 3.2`, `laneWidthM = 3.5`, `footwayWidthM = 2.0`, `rebaseDistanceM = 3500`), free tile/API URLs, and optional API keys.
  - `src/geo/projection.ts` — Exact **WGS84 (`EPSG:4326`) ellipsoidal ECEF ↔ ENU local tangent plane** (`+X = East`, `+Y = Up`, `+Z = South`) + `parseCoordinateQuery()`.
  - `src/geo/presets.ts` — Pangasinan town presets. Only `available: true` towns (currently Dagupan) appear in the UI.
  - `src/regions/pangasinan/boundary.ts` — Exact OSM province outline (`boundary.json`, refreshed with `npm run province:fetch`), `isInPangasinan()`, `pullIntoPangasinan()` and `PANGASINAN_BOUNDS`.
  - `src/regions/pangasinan/clip.ts` — Skips tiles outside the province and cuts border tiles along the outline.
- **Data Streaming & Elevation**
  - `src/world/TerrainElevation.ts` — AWS Terrarium Terrain-RGB DEM (`z=12`, bilinear + Gaussian smoothed) and progressive `z=14 → z=16` Esri World Imagery aerial textures.
  - `src/world/TileFetcher.ts` — OpenFreeMap MVT vector tile loader (`z=14`) with MVT winding-order MultiPolygon splitting and `hide_3d` filtering.
  - `src/world/OverpassEnricher.ts` — Non-blocking, cached live Overpass API tag enricher (`height`, `min_height`, `building:levels`, `roof:shape`, `width`, `lanes`, `bridge`/`layer`/`tunnel`, `natural=tree`).
  - `src/world/WorldManager.ts` — `3×3` tile streaming, GPU resource disposal, Overpass enrichment refresh, building/road collision queries, and automatic floating-origin rebasing (`> 3,500 m`).
- **3D Geometry & Lighting**
  - `src/world/RoadGraph.ts` — Planar crossing & T-junction splitting, canonical `RoadNode`s, acute Y-fork gore clearance, degree-2 bend/width-taper transitions, 6-step Bezier curb fillets, and inscribed junction radius calculation.
  - `src/world/TileBuilder.ts` — Merged-geometry buildings (flat/ridged-hip/gabled/pyramidal roofs, cornices, rooftop tanks/beacons), unified road-graph meshes, multi-level Skyways/bridges with hammerhead piers, instanced trees/streetlights/bollards/signs/cat's-eyes.
  - `src/world/Facades.ts` — Shop and house walls drawn from one image sheet: whole floors and window bays, shopfronts on street sides, plain walls between touching buildings, and canopies.
  - `src/world/BuildingDetails.ts` — Solid window frames, glass, sunshades, grilles, aircon units, balconies, gutters and roof edges on all building types, built in 48 m blocks within 150 m of the player (75 m on touch devices). `bayLayout()` in `Facades.ts` places both these and the painted windows, so change openings only there.
  - `src/world/WallSheets.ts` — The same for condos, towers, malls, schools, hospitals, churches, heritage and industrial buildings: where each opening is on their repeating wall picture. The pictures, walls and 3D parts all read it.
  - `src/world/RoadSurface.ts` — Asphalt, concrete and unpaved roads (from OSM's `surface` tag), earth shoulders, wear marks and lit road paint.
  - `src/world/SurfaceGrain.ts` — Fine grit added in the shader to walls, roads, paint and the aerial photo.
  - `pipeline/mapillary.mjs` — Counts Mapillary street photos downtown. Needs `MAPILLARY_TOKEN` in `.env.local` (gitignored; never give it a `VITE_` prefix).
  - `src/world/StreetPoles.ts` — Power and telecom poles with hanging wires, from the baked tiles.
  - `pipeline/poles.mjs`, `pipeline/lib/poles.mjs` — `npm run city:poles` gets pole positions from Mapillary (needs the token) into `data/<city>/poles.json`; `city:bake` places them.
  - `src/world/BuildingSigns.ts` — Real building names in plain lettering, one shared picture per tile.
  - `src/regions/pangasinan/dagupan/universityOfLuzon.ts` — University of Luzon entrance and brown/yellow panel, added in front of its normal walls.
  - `src/regions/pangasinan/dagupan/cathedral.ts` — Hand-made cathedral model, chosen by `model` in `overrides/buildings.json`.
  - `src/world/RoofColors.ts` — Recolors each roof from the live aerial photo once it loads.
  - `src/world/BuildingClassifier.ts` — Prioritizes OSM `height` → `building:levels * 3.2 m` → MVT `render_height` → realistic PH architectural profiles.
  - `src/world/SolarPosition.ts` & `src/world/SkySystem.ts` — NOAA-derived astronomical solar azimuth/elevation lighting & atmospheric sky dome.
- **Player, Multiplayer & UI**
  - `src/player/PlayerController.ts` — 3 modes: `drive` (Jeepney/Sedan/Scooter on main roads & Skyways), `walk` (`1.70 m` first-person street explore with mouse look & building collision), and `drone` (free 3D fly-over with `Q`/`E` altitude).
  - `src/multiplayer/MultiplayerManager.ts` & `vite.config.ts` — Live `/ws` WebSocket relay (with `BroadcastChannel` fallback) showing real connected explorers.
  - `src/ui/HUD.ts`, `src/ui/Minimap.ts`, `src/audio/SoundFX.ts` — Direct coordinate + Nominatim search, solar time slider, responsive mobile/tablet layout + touch controls, pause/resume, `localStorage` persistence.

## Current State
- Scoped to Pangasinan on 2026-12-24. Dagupan roads (including residential streets), rivers, ponds, bridge types, terrain, water levels and about 73,000 buildings come from baked data (see `memory/logs/2026-12-24-dagupan-pipeline.md`, `2026-12-24-dagupan-terrain.md` and `2026-12-24-dagupan-buildings.md`).
- Self-contained portable project with in-repo `memory/` and `AGENTS.md` / `CLAUDE.md` (see `memory/logs/2026-12-24-initial-setup.md`).
- Production build (`tsc && vite build`) passes cleanly with 0 errors.
- Near-player 3D facade parts, real road surfaces and sharper shadows were added on 2026-12-24 (see `memory/logs/2026-12-24-citywide-detail.md`).
- Road junctions, tile borders and bridge landings were reworked on 2026-12-24 (see `memory/logs/2026-12-24-road-fixes.md`).
- Earlier road-graph fixes (acute Y-fork gore sidewalk clamping, degree-2 bend/taper transitions, stop-line-trimmed lane markings, inscribed Yellow Box Junctions) are committed and ready for visual check across Pangasinan.

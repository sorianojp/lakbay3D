# lakbay3D

A 1:1 real-world metric (`1 unit = 1 meter`) 3D OpenStreetMap explorer built with Three.js, Vite, and TypeScript — covering Pangasinan, Philippines, starting with Dagupan City. Search and teleport are limited to the province.

## Features
- **Strict 1:1 WGS84 ECEF ↔ ENU Projection**: True local tangent-plane meters with automatic floating-origin rebasing beyond 3.5 km.
- **Real Elevation & Imagery**: AWS Terrarium DEM elevation tiles + progressive Esri World Imagery aerial tiles.
- **Live OpenStreetMap 3D Geometry**: OpenFreeMap MVT vector tiles enriched with live Overpass API tags (`height`, `min_height`, `building:levels`, `roof:shape`, `width`, `lanes`, `natural=tree`), unified road-graph intersections, and elevated roads/bridges.
- **3 Exploration Modes**: Drive (`Jeepney`, `City Car`, `Scooter`), `1.7m` First-Person Street Explore, and Free Drone Fly-Over (`Q`/`E` altitude).
- **Astronomical Solar Lighting**: Real-world sun azimuth, elevation, sky gradients, and shadows computed from latitude, longitude, and local solar time.
- **Live Multiplayer**: WebSocket presence sync (`/ws`) showing other online explorers in real time.

## Run Locally
```bash
npm install
npm run dev
```

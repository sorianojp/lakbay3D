# Citywide building and road detail

- Asked for more detail using Google Street View; not used (see "Mapillary, Not Google Street View"). All detail comes from OSM surface tags or is typical of the area.
- New: `BuildingDetails.ts`, `RoadSurface.ts`, `SurfaceGrain.ts`. Changed: `Facades.ts` (shared window layout), `TileBuilder.ts`, `RoadGraph.ts`, `ProceduralTextures.ts`, `WorldManager.ts`, `main.ts` (shadows cover 80 m on foot, 105 m driving, 185 m by drone, and no longer shimmer).
- Made-up street furniture is kept clear of real poles and wires.
- Checks: 19 tests and `npm run build` pass. Seen in Chrome: Perez Boulevard by day and night, concrete and unpaved back streets, drone view, and Lingayen on live tiles; no console errors. Driving: median frame 6.7 ms, worst 23 ms on a Radeon RX 9060 XT. Not tested on a phone or a weaker computer.
- Second pass, same day: 3D parts for condos, towers, malls, schools, hospitals, churches, heritage and industrial buildings (`WallSheets.ts`; changed `ProceduralTextures.ts`, `TileBuilder.ts`, `BuildingDetails.ts`). Seen in Chrome at the university, cathedral, Magic Centerpoint, Medical Centrum, Tapuac and Calasiao; no console errors. Heritage buildings and towers were not looked at up close.
- Memory after the same six jumps: 957 MB against 1,504 MB on commit 50e482f, and it does not grow on return visits. Drone at Tapuac, standing still: median frame 3.4 ms, worst 13 ms.
- Next: match Jose de Venecia Avenue; street-crossing wires and transformers.

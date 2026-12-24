# Pangasinan Scope Cleanup
- **Date:** 2026-12-24
- **Who:** Claude
- **Done:** Deleted `src/world/Landmarks.ts` (Manila, BGC and Cebu landmarks) and the 6 non-Pangasinan presets. Hid the 4 unbuilt towns. Limited search and teleport to the province boundary. Replaced Manila sign, billboard, jeepney and default text.
- **Files:** `src/regions/pangasinan/boundary.ts` (new), `src/geo/presets.ts`, `src/main.ts`, `src/ui/HUD.ts`, `src/world/*`, `src/player/VehicleModels.ts`, `src/config.ts`, `index.html`, `vite.config.ts`, `README.md`
- **Tests / Build:** `npm run build` passes. Headless Chrome: Dagupan loads, Manila and Baguio searches are rejected, Dagupan search and coordinate teleport work, no console errors.
- **OSM findings (Dagupan, approximate):** 2,700 road ways (190 with lanes, 0 with width); 4,599 buildings (0 with height, 30 with levels); 5 signs, 8 trees.
- **Next steps:** proposed city data pipeline (fetch, merge, validate, bake) and splitting `TileBuilder.ts`. Confirm Overture, DeltaDTM and Esri licence terms first.

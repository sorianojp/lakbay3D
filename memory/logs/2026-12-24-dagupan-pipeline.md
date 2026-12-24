# Dagupan Data Pipeline (First Stage)
- **Date:** 2026-12-24
- **Who:** Claude
- **Done:** Added fetch and bake scripts, 30 baked Dagupan tiles (1.9 MB), residential streets, city-wide bridge types, OSM credit in the UI, and a road lookup grid in `TileBuilder.ts`. Fixed the midnight start.
- **Files:** `pipeline/`, `data/pangasinan/dagupan/`, `public/cities/dagupan/`, `src/world/BakedCityTiles.ts`, `src/regions/pangasinan/registry.ts`, `src/world/TileFetcher.ts`, `src/world/TileBuilder.ts`, `src/main.ts`, `index.html`, `src/style.css`
- **Tests / Build:** `npm test` and `npm run build` pass. Headless Chrome: Pantal Bridge height mismatch at a tile border went from 7.05 m to 0. The lookup grid left geometry identical and cut the downtown tile build from about 1.7 s to 0.5 s (live tile: about 0.34 s).
- **Next steps:** terrain and explicit water levels, then more building footprints and heights. Confirm DeltaDTM, Overture and Esri licence terms first.

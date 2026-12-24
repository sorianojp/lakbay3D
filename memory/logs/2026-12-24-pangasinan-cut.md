# Map Cut to Pangasinan
- **Date:** 2026-12-24
- **Who:** Claude
- **Done:** Replaced the simplified outline with the exact one. Tiles outside the province are never downloaded; border tiles have terrain, water, roads, parks and buildings cut at the line, with a solid cut face. Movement stops at the border with a message.
- **Files:** `pipeline/boundary.mjs`, `pipeline/lib/overpass.mjs`, `src/regions/pangasinan/boundary.ts`, `src/regions/pangasinan/boundary.json`, `src/regions/pangasinan/clip.ts`, `src/geo/polygon.ts`, `src/world/TileFetcher.ts`, `src/world/TileBuilder.ts`, `src/world/LevelWater.ts`, `src/world/WorldManager.ts`, `src/player/PlayerController.ts`, `src/main.ts`
- **Tests / Build:** `npm test` (16) and `npm run build` pass. At three border areas nothing was drawn outside. Walking, flying and driving at the border gave 0 frames outside. Downtown Dagupan geometry is unchanged.
- **Next steps:** roofs, walls and shopfronts for downtown Dagupan.

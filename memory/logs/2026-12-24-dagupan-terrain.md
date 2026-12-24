# Dagupan Terrain and Water Levels
- **Date:** 2026-12-24
- **Who:** Claude
- **Done:** Added DeltaDTM fetch and terrain baking, flat water with bank walls, and a land mask. Pinned aerial photos to true tile corners. Added terrain credits.
- **Files:** `pipeline/lib/terrain.mjs`, `pipeline/lib/remote-zip.mjs`, `pipeline/fetch.mjs`, `pipeline/bake.mjs`, `src/world/BakedTerrain.ts`, `src/world/LevelWater.ts`, `src/world/TerrainElevation.ts`, `src/world/TileBuilder.ts`, `src/world/BakedCityTiles.ts`
- **Tests / Build:** `npm test` (12) and `npm run build` pass. Downtown pixel test: land showing inside water went from 102 of 1,056 points to 0. Median road slope went from 1.45% to 0.12%, and road segments steeper than 8% from 9 to 0.
- **Next steps:** building footprints and heights (check Overture and Google Open Buildings terms), then facades and street detail.

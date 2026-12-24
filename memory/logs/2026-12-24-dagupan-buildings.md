# Dagupan Buildings
- **Date:** 2026-12-24
- **Who:** Claude
- **Done:** Baked 73,000 Overture footprints with satellite heights, assigned each to one tile, and drew them in place of live buildings. Fixed upside-down pitched roofs and courtyard direction. Indexed footprints and road segments so dense tiles build faster. Added data credits.
- **Files:** `pipeline/lib/buildings.mjs`, `pipeline/lib/utm.mjs`, `pipeline/lib/geo.mjs`, `pipeline/fetch.mjs`, `pipeline/bake.mjs`, `src/world/BakedCityTiles.ts`, `src/world/BuildingClassifier.ts`, `src/world/TileBuilder.ts`, `src/world/OverpassEnricher.ts`, `index.html`
- **Tests / Build:** `npm test` (16) and `npm run build` pass. Around downtown (9 tiles) 40,602 of 40,795 buildings are drawn; the rest sit on roads. The busiest tile builds in about 0.5 s. Baked city data is 6.9 MB.
- **Next steps:** facades and roofs that look like Dagupan, then signs, sidewalks, streetlights and vegetation.

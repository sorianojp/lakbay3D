# Dagupan Roofs, Walls and Shopfronts
- **Date:** 2026-12-24
- **Who:** Claude
- **Done:** New shop and house walls with street-facing shopfronts, jalousie windows, grilles, aircon units, roll-up shutters and plain party walls. Weathered metal roofs with eaves, metal canopies, joined parapet corners. Fixed wall lighting everywhere.
- **Files:** `src/world/Facades.ts`, `src/world/TileBuilder.ts`, `src/world/BuildingClassifier.ts`, `src/world/ProceduralTextures.ts`
- **Tests / Build:** `npm test` (16) and `npm run build` pass. Wall faces wound the right way went from 0 of 354,084 to all 775,222 around downtown. Same buildings drawn as before. Triangles rose from 2.73 to 3.16 million.
- **Next steps:** signs, sidewalks, streetlights and vegetation.
- **Later the same day:** roofs now take their real colors from the aerial photo (`src/world/RoofColors.ts`), and `overrides/buildings.json` accepts confirmed facts per building.

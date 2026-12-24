# Initial Portable Setup & GitHub Upload
- **Date:** 2026-12-24
- **Who:** Antigravity
- **Done:**
  - Upgraded explorer to strict 1:1 WGS84 ECEF↔ENU projection starting in Pangasinan (`Dagupan City`, `16.0433° N, 120.3333° E`), astronomical solar lighting, live Overpass OSM tag enrichment, `1.7m` first-person street explore, and free Drone Fly-Over mode.
  - Upgraded `RoadGraph.ts` and `TileBuilder.ts` to fix acute Y-fork gore sidewalks, degree-2 bends/tapers, stop-line-trimmed lane markings, and strictly inscribed Yellow Box Junctions.
  - Added portable in-repo memory (`memory/memory.md`, `memory/decisions.md`, `memory/known-issues.md`, `memory/logs/`) plus `AGENTS.md` and `CLAUDE.md` so the repo can be cloned and continued with full memory on any device.
- **Files added:** `AGENTS.md`, `CLAUDE.md`, `memory/memory.md`, `memory/decisions.md`, `memory/known-issues.md`, `memory/logs/2026-12-24-initial-setup.md`
- **Tests / Build:** `tsc && vite build` passed with 0 errors.
- **Next steps:** Visually verify the updated Lingayen/Dagupan/Urdaneta roads and refine any remaining road-tile border seams if spotted.

# Known Issues & Future Improvements

## Active / Open
- **Cross-tile road border continuity:** `RoadGraph` currently solves intersections per `z=14` tile; roads crossing a `z=14` tile border can occasionally show a seam or slightly mismatched curb termination right at the tile boundary. Stitching border endpoints across adjacent loaded tiles would eliminate these.
- **Overpass public API rate limits:** The public `overpass-api.de` endpoint can occasionally throttle under rapid teleporting; `OverpassEnricher` falls back gracefully to MVT heights/widths, and a mirror list or optional self-hosted Overpass URL in `src/config.ts` can improve reliability.
- **Main roads only (by design for now):** Only `motorway`, `trunk`, `primary`, `secondary`, and `tertiary` classes are rendered as drivable roads; minor residential streets and alleys (`minor`, `service`, `path`) are intentionally excluded for visual clarity and can be re-enabled later.
- **Vite bundle size warning:** `dist/assets/index-*.js` is ~730 KB (~203 KB gzip) because Three.js is bundled in a single chunk; adding `manualChunks` in `vite.config.ts` can split `three` into a separate vendor chunk.

## Resolved
- **2026-12-21:** Fixed horizon ground skirt (`skirtMesh`) rising through streets when flying above `45 m` in Drone Mode (anchored to `groundY - 42`).
- **2026-12-21:** Fixed `#solar-slider` focus outline overlapping `#solar-readout`.
- **2026-12-22:** Fixed acute Y-fork gore sidewalk collisions, degree-2 bend/width-taper V-notches, lane markings slicing through zebra crosswalks, and Yellow Box Junction corners poking over curved curbs.
- **2026-12-21:** Fixed OpenFreeMap MVT MultiPolygon building batching (split by winding order + skip `hide_3d: true`) and all 17 QA audit items (mobile touch controls, pause/audio suspend, sticky keys, persistence, GPU disposal, teleport race guard).

# Known Issues & Future Improvements

## Active / Open
- **Most Dagupan road widths are estimates:** no OSM road there has a width tag, so 325 widths come from lane counts and 4,488 from road class. Add measured widths to `data/pangasinan/dagupan/overrides/roads.json`.
- **Water levels are estimates:** Dagupan's tidal level is 0 m EGM2008, the surface Copernicus DEM gives its rivers. The real mean sea level may differ by up to about a meter. Set `tidalLevelM` in `city.json` if a gauge reading becomes available.
- **Most back-street surfaces are a guess:** 1,401 of Dagupan's 1,768 small streets have no `surface` tag and are drawn as concrete (274 of the 361 with a clear tag are). Cracks, repairs and oil stains are invented everywhere.
- **3D facade parts are mostly typical, not real:** on buildings not matched to photos, windows, balconies, street-level shops, buttresses, sunshades, pipes and tanks follow the building type. Parts appear about 150 m away. Buildings with a courtyard or a raised base get none.
- **Building heights are approximate:** about 94% of Dagupan's buildings use satellite heights from 2023. Against the 43 with mapped floor counts they are off by 2.7 m on average (at 3.2 m per floor). Mapped one-floor buildings read about 3.6 m too high (17 checked) and five-floor ones about 3 m too low (4 checked). About 6% have no reading and default to 4 m.
- **Building use is mostly a guess:** few footprints have a mapped type, so house or shop is chosen from size, height, land use and places inside. Eight buildings around the plaza 45 on Perez Boulevard, 12 on Tapuac Road and 69 on MacArthur Highway are matched to photos (`overrides/buildings.json`). Their window styles are the nearest of five shared types, not copies; balconies are plain solid fronts along the whole wall; 55 have their real name in plain lettering (one main sign each, unlit at night, not the real logo or exact position); the YMCA's curved roof edge is missing; University of Luzon entrance heights are estimates. Many Tapuac Road buildings sit behind walls, trees or parking and could not be matched. Roof shape is still guessed, so some flat-fronted shops get a sloped roof. The street photos are from January 2026; the plaza ones date from 2013 and 2019, so signs and paint may have changed. The cathedral's front peak (17 m) is an estimate. Elsewhere, roof colors are real (from the aerial photo), but walls and shop signs are typical of the area, not copies. Sources that could fix this: UP's LiPAD laser-scan data for heights (by request), and about 1,900 located Dagupan photos on Wikimedia Commons for walls (33 shared positions, so each building must be recognized by eye; its API limits request rates).
- **Buildings in water:** 163 footprints stand in mapped rivers or ponds. Some may be real stilt or fishpond houses, so they are kept.
- **Walking on rivers:** the ground height over water is the bank height, so walkers cross rivers just above the surface.
- **Missing fishponds:** ponds visible in the imagery north of Pantal Road are not mapped as water in OSM.
- **Bridges on the border:** a road bridge that crosses into another province ends at the line, mid-span.
- **Bridge height across tile borders (live tiles only; fixed in baked Dagupan):** deck height is decided per tile, so a long bridge or flyover can change height at a `z=14` border when only one tile sees its landing or the road beneath it (e.g. the 342 m Dagupan bridge near local `-470,-278`: 1.4 m vs 8.5 m). Fixing it needs road data from neighboring tiles.
- **Steep flyovers:** a flyover that crosses a road close to its landing climbs very steeply (some over 100% grade), because OSM leaves the approach embankment on the ground road.
- **Dense junction clusters:** junctions a few meters apart (e.g. Baguio near local `333,-511`) can still show small gaps, overlapping asphalt and thin curb lines.
- **Overpass public API rate limits:** The public `overpass-api.de` endpoint can occasionally throttle under rapid teleporting; `OverpassEnricher` falls back gracefully to MVT heights/widths, and a mirror list or optional self-hosted Overpass URL in `src/config.ts` can improve reliability.
- **Main roads only outside baked cities:** Only `motorway`, `trunk`, `primary`, `secondary`, and `tertiary` classes are rendered as drivable roads; minor residential streets and alleys (`minor`, `service`, `path`) are intentionally excluded for visual clarity and can be re-enabled later.
- **Vite bundle size warning:** `dist/assets/index-*.js` is ~730 KB (~203 KB gzip) because Three.js is bundled in a single chunk; adding `manualChunks` in `vite.config.ts` can split `three` into a separate vendor chunk.

## Resolved
- **2026-12-24:** Every building wall and parapet was wound inside out, so walls were lit from the wrong side.
- **2026-12-24:** The map is cut to Pangasinan, and nobody can walk, drive or fly past the border.
- **2026-12-24:** Pitched roofs were wound upside down, so houses looked roofless from above.
- **2026-12-24:** Dagupan terrain noise and land poking through water, replaced with DeltaDTM and flat water levels. Aerial photos were also stretched by up to 12 m at tile edges.
- **2026-12-24:** First-time visitors no longer start at midnight (a missing saved hour was read as 0).
- **2026-12-24:** Fixed unconnected junctions at shared OSM vertices, roads drawn twice along tile borders, bridges floating 8.5 m above their approach roads, and bridge paint sinking into sloped decks.
- **2026-12-21:** Fixed horizon ground skirt (`skirtMesh`) rising through streets when flying above `45 m` in Drone Mode (anchored to `groundY - 42`).
- **2026-12-21:** Fixed `#solar-slider` focus outline overlapping `#solar-readout`.
- **2026-12-22:** Fixed acute Y-fork gore sidewalk collisions, degree-2 bend/width-taper V-notches, lane markings slicing through zebra crosswalks, and Yellow Box Junction corners poking over curved curbs.
- **2026-12-21:** Fixed OpenFreeMap MVT MultiPolygon building batching (split by winding order + skip `hide_3d: true`) and all 17 QA audit items (mobile touch controls, pause/audio suspend, sticky keys, persistence, GPU disposal, teleport race guard).

## Street poles
- Only on Perez Boulevard, Tapuac Road and MacArthur Highway. Position along the road is good to a few meters; the distance from the road edge is approximate.
- Not known from the detections, so typical values are used: pole height (10 m and 7.5 m), which poles carry power lines, wire count and sag. No transformers, lamps on poles, wires across the street or drops to buildings.
- Poles beside bridges are left out. Invented streetlights, palms, billboards, sheds, bushes and signs are dropped where they would crowd a pole or its wires.

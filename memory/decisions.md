# Architectural & UX Decisions

## 2026-12-21 — Three.js + OpenFreeMap MVT + Overpass + AWS Terrarium DEM Stack
- **Why:** Beats MapLibre custom layer (no Mercator distortion, full street-level 1.7m collision/physics control) and CesiumJS (lightweight bundle, zero API keys required, full control over custom unified intersection geometry and instanced street props).

## 2026-12-21 — Strict 1:1 WGS84 ECEF ↔ ENU Local Tangent Plane (`+X = East, +Y = Up, +Z = South`)
- **Why:** Eliminates Web Mercator latitude scale error so `1.70 m` eye height, `3.5 m` lane widths, `3.2 m` floors, and vehicle sizes match real-world dimensions accurately anywhere on Earth. Automatic floating-origin rebasing beyond `3,500 m` eliminates 32-bit WebGL coordinate jitter.

## 2026-12-21 — Topological RoadGraph for Ground Roads + Separate Elevated Skyway/Bridge Pipeline
- **Why:** Raw overlapping OSM polylines caused Z-fighting, crossing ledges, and jagged Y-splits. Splitting ground roads into canonical nodes/trimmed edges with unified intersection polygons, 6-step Bezier curb fillets, and dual building+road sidewalk clamping keeps junctions clean while preserving multi-level elevated Skyways (`layer >= 1`).

## 2026-12-21 — Non-Blocking Overpass Tag Enrichment
- **Why:** OpenFreeMap MVT tiles load in ~100 ms globally but omit `lanes`, `width`, `building:levels`, `roof:shape`, and `natural=tree`. Overpass enrichment runs asynchronously with a 4.5 s timeout and cache so initial load is never blocked if Overpass rate-limits or is offline.

## 2026-12-21 — Real-Time Astronomical Solar Lighting
- **Why:** Hardcoded time-of-day presets didn't match real sun direction or shadow length for the active latitude/longitude. `SolarPosition.ts` computes true azimuth, elevation, sky gradients, and fog continuously from `(lat, lng, localHour, dayOfYear)`.

## 2026-12-24 — In-Repo Portable Memory (`./memory/` + `AGENTS.md`)
- **Why:** Keeps project memory and agent instructions inside the Git repository so cloning `sorianojp/lakbay3D` on any other machine brings full context along automatically.

## 2026-12-24 — Bridge Height Comes From Context, Not the OSM `layer` Tag Alone
- **Why:** OSM tags nearly every bridge `layer=1`, so creek bridges were built as 8.5 m Skyways. A connected deck that lands on ground roads with nothing beneath it is now a low bridge.

## 2026-12-24 — Solve Roads With the Tile Buffer, Draw Only Inside the Tile
- **Why:** Both tiles need the buffered roads to solve a border junction the same way, but drawing them twice causes Z-fighting and duplicate props. Ownership is tested in tile coordinates so neighbors share an exact border.

## 2026-12-24 — Pangasinan Only, City by City, Starting With Dagupan
- **Why:** The user wants depth and real-world accuracy over global coverage. Keep Three.js; the proposed next step is baked per-city data instead of live global streaming.

## 2026-12-24 — Limit Teleport by Province Polygon, Not a Bounding Box
- **Why:** Pangasinan's bounding box also contains Baguio and parts of neighboring provinces.

## 2026-12-24 — Bake City Data Into the Existing z14 Tile Layout
- **Why:** The renderer already streams z14 tiles, so baked tiles drop in and any failure falls back to live data. Each tile carries whole roads and whole bridges, so neighbors agree on bridge heights.

## 2026-12-24 — Bridge Type Is Decided in the Pipeline
- **Why:** Only the full city network shows whether a bridge passes over a road (`flyover`) or just water (`low`).

## 2026-12-24 — Residential Streets Never Move Buildings
- **Why:** Their widths are mostly estimates, while building footprints are mapped. Nudging had shifted or removed 563 of about 4,460 buildings around downtown.

## 2026-12-24 — DeltaDTM v1.1 for City Terrain
- **Why:** It is bare-earth, made for low coasts, and CC BY 4.0 (credit DeltaDTM and Copernicus). Dagupan land is a plausible 1.2 to 3.7 m, versus up to 22 m in Terrarium. The fetch script reads one tile out of the 17 GB archive with range requests.

## 2026-12-24 — Water Is Cut Out of the Terrain, Not Draped Over It
- **Why:** A 24 m terrain grid cannot follow a riverbank, so land poked through draped water. A per-tile mask gives exact shorelines without a denser mesh. Ground height under rivers is interpolated between the banks so bridge decks do not sag.

## 2026-12-24 — Overture Footprints With Google Satellite Heights for Dagupan
- **Why:** OSM has only about 5,600 of Dagupan's roughly 73,000 buildings. Overture merges OSM with Microsoft and Google footprints (ODbL). Heights come from Google Open Buildings 2.5D Temporal, used under CC BY 4.0. Mapped heights and floor counts always win over satellite heights.

## 2026-12-24 — A Place Name Marks Only the Building It Stands In
- **Why:** With every house mapped, the old 18 to 48 m search radius would have turned whole blocks into schools or churches. This applies to baked buildings only.

## 2026-12-24 — Cut the Map at the Exact Province Line
- **Why:** The user wants Pangasinan only. The full OSM outline is just 2,153 points, so it is used unsimplified. Municipal waters count as part of the province. Data is clipped per tile in the browser, so it works for live and baked tiles.

## 2026-12-24 — Shop Signs Use Generic Trade Names
- **Why:** The map data does not say which business is where, so signs read "Bakery" or "Hardware" instead of naming real shops in possibly wrong places.

## 2026-12-24 — Measured Heights Include the Roof
- **Why:** Satellite heights reach into pitched roofs, so on baked buildings the walls stop below the measured height instead of the roof being added on top.

## 2026-12-24 — Real Looks Come Only From Real Evidence
- **Why:** The user wants buildings to match the real world 1:1. Roof colors are read live from the aerial photo. Confirmed facts go in `overrides/buildings.json` with a source. Google's 3D tiles are not used to build models, because its terms forbid extracting or storing that data.

## 2026-12-24 — Match Buildings To Photos One By One
- **Why:** Photos share map positions, so each building is matched by its sign, its corner and its outline. If two outlines could fit, it is left out. A confirmed class beats nearby map labels. Business signs are not copied, because the photos are years old.

## 2026-12-24 — Line Up The Height Grid Before Sampling
- **Why:** Google's height grid sits about 2 to 5 m north of the building outlines, and up to 3 m east or west, varying by area. `sampleHeights` measures this per 2 km block and corrects for it. It gives more buildings a measured height, but does not reduce the average error (about 2.7 m against 43 buildings with mapped floors). Heights are not rescaled to fit those floors, because 43 buildings are too few.

## 2026-12-24 — Mapillary, Not Google Street View
- **Why:** Google's Street View guidelines forbid creating data from its images, with no exceptions for nonprofit use. Mapillary photos are CC BY-SA 4.0 and cover Perez Boulevard, Tapuac Road, MacArthur Highway and Jose de Venecia Avenue (4,221 downtown photos, nearly all January 2026). Photos are not stored in the project; each record links to its photo, and the app credits Mapillary.
- Heights are not measured from these photos: camera positions are a few meters off sideways, so scale is wrong. Floor counts are used instead.

## 2026-12-24 — Shared Facade Styles for Photo-Matched Buildings
- **Why:** four upper-floor styles (`windows`, `ribbon`, `balcony`, `glass`) plus shutters or glass at street level cover most Perez Boulevard buildings and can be reused on other streets. Only landmarks get custom shapes. A building with a `facade` never gets invented shop signs.

## 2026-12-24 — Daylight Shows Recorded Colors
- **Why:** the film-style tone curve (ACES) and weak sky light turned a shaded white wall dark grey and mid-grey nearly black. Tone mapping is now linear at exposure 1, with stronger sun and sky light by day; night is almost unchanged. Judge building colors in the app's own light (`computeSolarAtmosphere`), not in a test scene.
- Heights counted from floors are the walls alone, so a sloped roof sits on top of them. Satellite heights include the roof, so walls are lowered to fit. Lowering both had drawn about 45 buildings one floor short.

## 2026-12-24 — Real Names in Plain Lettering
- **Why:** names make streets recognizable, but logos are other companies' artwork. Signs use one plain font with the real colors. Only names fully readable in a photo are recorded. `signFrom` (photo position) picks the wall, because the longest road-facing wall was often the wrong one.

## 2026-12-24 — Poles from Photo Detections
- Positions come from Mapillary's automatic pole detections (seen in 5+ photos, duplicates within 3 m merged), kept in `poles.json` so the bake needs no token.
- Photo cars drove each road one way only, so the sideways error cannot be found by averaging two directions. The two rows of poles are lined up with the road edges instead (checked on held-out poles: closer on all three roads, but only modestly).
- Poles are then set at the road edge. Those within 1.5 m of the center line are left out, because their side is a guess. Estimated poles fill only stretches with no detections and carry a fifth value of 1 in the tiles.

## 2026-12-24 — Solid Facade Parts Only Near the Player
- **Why:** real frames and balconies on 73,000 buildings would not fit in memory. Each tile keeps a short record per building and builds the parts for nearby 48 m blocks, about 3 ms per frame. They sit on the painted windows, so distant walls look the same without them.
- Photo-matched buildings only get solid versions of what is already painted there. Invented extras go on unmatched buildings only.
- Larger building types repeat one wall picture, so its layout lives in `WallSheets.ts` and the 3D parts are placed from it. Unmatched mid-rise blocks get shops on the street floor.

## 2026-12-24 — Road Surface From OSM, Not From the Road Class
- **Why:** mappers recorded the surface of about 570 Dagupan roads, and it was already in the baked tiles but unused (Perez Boulevard is partly concrete). Untagged small streets default to concrete, larger roads to asphalt. Residential and unpaved streets get no painted lines.
- Road paint is now lit like everything else, so it darkens at night and in shadow.

/**
 * Central configuration checklist for the 1:1 Real-World 3D OpenStreetMap Explorer.
 * Every scale constant, tile endpoint, optional API key, and starting coordinate lives here.
 */
export const EXPLORER_CONFIG = {
  /** Default starting location: Dagupan City, Pangasinan, Philippines */
  startLocation: {
    presetId: 'dagupan',
    name: 'Dagupan City, Pangasinan',
    lat: 16.0433,
    lng: 120.3333,
    headingDeg: 90,
  },

  /** Strict 1:1 real-world metric scale constants (1 Three.js scene unit = 1.0 meter) */
  scale: {
    metersPerUnit: 1.0,
    /** First-person street-level exploration eye height in meters */
    eyeHeightM: 1.7,
    /** Fallback meters per floor when OSM has building:levels but no height tag */
    floorHeightM: 3.2,
    /** Standard road lane width in meters when OSM has lanes but no width tag */
    laneWidthM: 3.5,
    /** Standard sidewalk / footway width in meters */
    footwayWidthM: 2.0,
    /** Automatic floating-origin rebase threshold (meters from local ENU origin) */
    rebaseDistanceM: 3500,
  },

  /** Tile & geospatial data endpoints (all free / zero-API-key by default) */
  endpoints: {
    openFreeMapTileJson: 'https://tiles.openfreemap.org/planet',
    openFreeMapFallbackTemplate: 'https://tiles.openfreemap.org/planet/latest/{z}/{x}/{y}.pbf',
    /** AWS Open Data Terrarium Terrain-RGB elevation tiles */
    terrariumDemUrl: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    /** Esri World Imagery aerial photography */
    satelliteImageryUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    /** Live OSM tag enrichment (exact height, min_height, building:levels, roof:shape, lanes, width, natural=tree) */
    overpassApiUrl: 'https://overpass-api.de/api/interpreter',
    /** Place-name geocoder (the HUD limits results to Pangasinan) */
    nominatimSearchUrl: 'https://nominatim.openstreetmap.org/search',
  },

  /**
   * Optional commercial provider keys (leave empty to use the free OpenFreeMap + Terrarium + Overpass stack).
   * If set via Vite env vars, these can be wired into custom tile templates.
   */
  optionalApiKeys: {
    mapTilerKey: '',
    mapboxAccessToken: '',
    cesiumIonToken: '',
  },

  /** Chunk / tile streaming and Overpass enrichment parameters */
  streaming: {
    vectorZoom: 14,
    demZoom: 12,
    loadRadius: 1, // 3x3 z14 vector tiles (~7km x 7km around active camera)
    keepRadius: 2,
    overpassEnabled: true,
    overpassRadiusM: 420,
    overpassTimeoutMs: 4500,
  },

  /** Real-world astronomical solar lighting defaults (Philippines = UTC+8) */
  solar: {
    defaultLocalHour: 15.5, // 15:30 local solar afternoon (crisp architectural shadows)
    defaultDayOfYear: 105, // Mid-April tropical dry season clear skies
  },
} as const;

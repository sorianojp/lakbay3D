/**
 * Strict 1:1 Real-World Geospatial Projection Module (WGS84 / EPSG:4326 <-> Local Tangent Plane ENU)
 *
 * Converts WGS84 geodetic coordinates (lat, lng) via exact WGS84 ellipsoidal ECEF
 * into a local tangent-plane East-North-Up (ENU) metric frame where:
 *   1 Three.js world unit = 1.000000 real-world meter (zero Web Mercator scale distortion!)
 *
 * Right-handed Three.js Y-up axis mapping:
 *   +X = East  (meters)
 *   +Y = Up    (meters above local DEM origin)
 *   +Z = South (-North, meters)
 *
 * Supports automatic floating-origin rebasing so coordinates stay near (0, 0) and
 * eliminate 32-bit WebGL floating-point jitter anywhere on Earth.
 */

const WGS84_A = 6378137.0; // Semi-major axis (meters)
const WGS84_F = 1 / 298.257223563; // Flattening
const WGS84_B = WGS84_A * (1 - WGS84_F); // Semi-minor axis
const WGS84_E2 = WGS84_F * (2 - WGS84_F); // First eccentricity squared
const WGS84_EP2 = (WGS84_A * WGS84_A - WGS84_B * WGS84_B) / (WGS84_B * WGS84_B); // Second eccentricity squared

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

/** Convert WGS84 geodetic (latDeg, lngDeg, hMeters) to ECEF (X, Y, Z) in meters */
function geodeticToEcef(latDeg: number, lngDeg: number, h = 0): [number, number, number] {
  const lat = latDeg * DEG2RAD;
  const lng = lngDeg * DEG2RAD;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLng = Math.sin(lng);
  const cosLng = Math.cos(lng);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const x = (N + h) * cosLat * cosLng;
  const y = (N + h) * cosLat * sinLng;
  const z = (N * (1 - WGS84_E2) + h) * sinLat;
  return [x, y, z];
}

/** Convert ECEF (X, Y, Z) meters back to WGS84 geodetic (latDeg, lngDeg) via Bowring's exact formula */
function ecefToGeodetic(x: number, y: number, z: number): LatLng {
  const p = Math.hypot(x, y);
  if (p < 1e-9) {
    return { lat: z >= 0 ? 90 : -90, lng: 0 };
  }
  const theta = Math.atan2(z * WGS84_A, p * WGS84_B);
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const latRad = Math.atan2(
    z + WGS84_EP2 * WGS84_B * sinT * sinT * sinT,
    p - WGS84_E2 * WGS84_A * cosT * cosT * cosT
  );
  const lngRad = Math.atan2(y, x);
  return {
    lat: latRad * RAD2DEG,
    lng: lngRad * RAD2DEG,
  };
}

export class LocalProjection {
  public originLat = 0;
  public originLng = 0;

  // Origin ECEF coordinates & ENU rotation matrix components
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private sinLat = 0;
  private cosLat = 1;
  private sinLng = 0;
  private cosLng = 1;

  constructor(originLat: number, originLng: number) {
    this.setOrigin(originLat, originLng);
  }

  public setOrigin(lat: number, lng: number): void {
    this.originLat = lat;
    this.originLng = lng;
    const [ox, oy, oz] = geodeticToEcef(lat, lng, 0);
    this.ox = ox;
    this.oy = oy;
    this.oz = oz;

    const latR = lat * DEG2RAD;
    const lngR = lng * DEG2RAD;
    this.sinLat = Math.sin(latR);
    this.cosLat = Math.cos(latR);
    this.sinLng = Math.sin(lngR);
    this.cosLng = Math.cos(lngR);
  }

  /**
   * Convert WGS84 (lat, lng) to strict 1:1 local ENU tangent-plane meters
   * mapped into Three.js coordinates (+X = East, +Z = South).
   */
  public latLngToLocal(lat: number, lng: number): { x: number; z: number } {
    const [ex, ey, ez] = geodeticToEcef(lat, lng, 0);
    const dx = ex - this.ox;
    const dy = ey - this.oy;
    const dz = ez - this.oz;

    const east = -this.sinLng * dx + this.cosLng * dy;
    const north =
      -this.sinLat * this.cosLng * dx -
      this.sinLat * this.sinLng * dy +
      this.cosLat * dz;

    return { x: east, z: -north };
  }

  /**
   * Convert local Three.js ENU meters (+X = East, +Z = South) back to exact WGS84 (lat, lng).
   */
  public localToLatLng(x: number, z: number): LatLng {
    const east = x;
    const north = -z;
    const up = 0;

    const dx =
      -this.sinLng * east -
      this.sinLat * this.cosLng * north +
      this.cosLat * this.cosLng * up;
    const dy =
      this.cosLng * east -
      this.sinLat * this.sinLng * north +
      this.cosLat * this.sinLng * up;
    const dz = this.cosLat * north + this.sinLat * up;

    return ecefToGeodetic(this.ox + dx, this.oy + dy, this.oz + dz);
  }

  /** Convert a point inside an MVT slippy tile (px, py in 0..extent) to 1:1 local ENU meters */
  public tilePointToLocal(
    tileX: number,
    tileY: number,
    z: number,
    px: number,
    py: number,
    extent: number
  ): { x: number; z: number } {
    const n = 1 << z;
    const fx = (tileX + px / extent) / n;
    const fy = (tileY + py / extent) / n;
    const lng = fx * 360 - 180;
    const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * fy)));
    const lat = latRad * RAD2DEG;
    return this.latLngToLocal(lat, lng);
  }

  /** Get the local-meter bounding box of a slippy tile */
  public tileBoundsLocal(tileX: number, tileY: number, z: number) {
    const nw = this.tilePointToLocal(tileX, tileY, z, 0, 0, 1);
    const se = this.tilePointToLocal(tileX, tileY, z, 1, 1, 1);
    return {
      minX: nw.x,
      maxX: se.x,
      minZ: nw.z,
      maxZ: se.z,
      width: se.x - nw.x,
      height: se.z - nw.z,
      centerX: (nw.x + se.x) * 0.5,
      centerZ: (nw.z + se.z) * 0.5,
    };
  }
}

export function latLngToTile(lat: number, lng: number, z: number): TileCoord {
  const n = 1 << z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = lat * DEG2RAD;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return { z, x, y };
}

export function formatCoords(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lng).toFixed(4)}° ${lngDir}`;
}

/**
 * Parse direct coordinate queries like:
 *   "16.0433, 120.3333"
 *   "16.0433 120.3333"
 *   "16.0433° N, 120.3333° E"
 */
export function parseCoordinateQuery(query: string): LatLng | null {
  const cleaned = query.trim();
  const match = cleaned.match(
    /^(-?\d+(?:\.\d+)?)\s*°?\s*([NSns])?\s*[,;\s]+\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EWew])?$/
  );
  if (!match) return null;

  let lat = parseFloat(match[1]);
  let lng = parseFloat(match[3]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  if (match[2] && match[2].toUpperCase() === 'S') lat = -Math.abs(lat);
  if (match[4] && match[4].toUpperCase() === 'W') lng = -Math.abs(lng);

  if (lat < -85 || lat > 85 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

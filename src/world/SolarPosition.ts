import * as THREE from 'three';

export interface SolarAtmosphere {
  localHour: number;
  azimuthDeg: number; // Degrees clockwise from true North (0=N, 90=E, 180=S, 270=W)
  elevationDeg: number; // Degrees above horizon (-90..+90)
  compassLabel: string;
  timeText: string; // e.g., "15:30"
  sunDir: THREE.Vector3; // Unit vector in Three.js ENU (+X=East, +Y=Up, +Z=South)
  lightOffset: THREE.Vector3; // Scaled directional light position relative to player
  sunColor: number;
  sunIntensity: number;
  topColor: number;
  horizonColor: number;
  bottomColor: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  headlights: number;
  nightFactor: number;
  starIntensity: number;
  cloudColor: number;
  cloudOpacity: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function lerpColorHex(a: number, b: number, t: number): number {
  const c = new THREE.Color(a);
  c.lerp(new THREE.Color(b), Math.max(0, Math.min(1, t)));
  return c.getHex();
}

function compassFromAzimuth(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return dirs[idx];
}

export function formatSolarHour(hour: number): string {
  const wrapped = ((hour % 24) + 24) % 24;
  const h = Math.floor(wrapped);
  const m = Math.floor((wrapped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Physically-based astronomical solar position & atmospheric lighting calculator.
 *
 * Uses NOAA-derived solar declination, equation of time, and local hour angle
 * for any WGS84 (lat, lng) on Earth, mapping azimuth/elevation directly into our
 * Three.js ENU coordinate frame (+X = East, +Y = Up, +Z = South) so shadows match
 * true real-world azimuth and length!
 */
export function computeSolarAtmosphere(
  latDeg: number,
  lngDeg: number,
  localHour: number,
  dayOfYear = 105
): SolarAtmosphere {
  const hourWrapped = ((localHour % 24) + 24) % 24;

  // Fractional year gamma (radians)
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hourWrapped - 12) / 24);

  // Equation of time (minutes) & solar declination (radians)
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const declRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  // Approximate local standard timezone meridian from longitude (15 deg per hour)
  const tzHours = Math.round(lngDeg / 15);
  const timeOffsetMin = eqTimeMin + 4 * lngDeg - 60 * tzHours;
  const trueSolarTimeMin = hourWrapped * 60 + timeOffsetMin;
  const hourAngleRad = ((trueSolarTimeMin / 4) - 180) * DEG2RAD;

  const latRad = Math.max(-85, Math.min(85, latDeg)) * DEG2RAD;
  const sinElev =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad);
  const elevRad = Math.asin(Math.max(-1, Math.min(1, sinElev)));
  const elevDeg = elevRad * RAD2DEG;

  // Solar azimuth clockwise from true North
  const cosElev = Math.max(1e-5, Math.cos(elevRad));
  const cosAz =
    (Math.sin(declRad) - Math.sin(latRad) * Math.sin(elevRad)) /
    (Math.cos(latRad) * cosElev);
  let azRad = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (Math.sin(hourAngleRad) > 0) {
    azRad = Math.PI * 2 - azRad;
  }
  const azDeg = azRad * RAD2DEG;

  // Map (azimuth from North, elevation above horizon) -> Three.js ENU (+X=East, +Y=Up, +Z=South)
  // North = -Z, East = +X, South = +Z
  const sunDir = new THREE.Vector3(
    Math.cos(elevRad) * Math.sin(azRad),
    Math.sin(elevRad),
    -Math.cos(elevRad) * Math.cos(azRad)
  ).normalize();

  // Keep directional light caster above horizon even at night (moonlight fills cleanly)
  const lightDir =
    elevDeg >= 4
      ? sunDir.clone()
      : new THREE.Vector3(-sunDir.x * 0.65, 0.62, -sunDir.z * 0.65).normalize();
  const lightOffset = lightDir.clone().multiplyScalar(260);

  // Physically motivated atmospheric palette interpolation by solar elevation
  let topColor: number;
  let horizonColor: number;
  let bottomColor: number;
  let fogColor: number;
  let sunColor: number;
  let hemiSky: number;
  let hemiGround: number;
  let sunIntensity: number;
  let hemiIntensity: number;
  let nightFactor: number;
  let starIntensity: number;
  let cloudColor: number;
  let cloudOpacity: number;
  let headlights: number;
  let fogDensity: number;

  if (elevDeg >= 22) {
    // Crisp tropical daytime -> solar noon
    const t = Math.min(1, (elevDeg - 22) / 55);
    topColor = lerpColorHex(0x286bb0, 0x1a68b8, t);
    horizonColor = lerpColorHex(0xdcebf7, 0xbfe2fa, t);
    bottomColor = lerpColorHex(0xa8b7a2, 0xb2c0aa, t);
    fogColor = lerpColorHex(0xd3e3f0, 0xc4e0f4, t);
    sunColor = lerpColorHex(0xfff1d6, 0xffffff, t);
    hemiSky = lerpColorHex(0xe8f4ff, 0xe0f2fe, t);
    hemiGround = lerpColorHex(0x6c7a89, 0x64748b, t);
    sunIntensity = 1.82 + t * 0.32;
    hemiIntensity = 0.92 + (1 - t) * 0.12;
    nightFactor = 0.0;
    starIntensity = 0.0;
    cloudColor = 0xffffff;
    cloudOpacity = 0.88;
    headlights = 0;
    fogDensity = 0.00058;
  } else if (elevDeg >= 4) {
    // Golden hour (sunrise / late afternoon)
    const t = (elevDeg - 4) / 18;
    topColor = lerpColorHex(0x2e3c6b, 0x286bb0, t);
    horizonColor = lerpColorHex(0xf38b54, 0xdcebf7, t);
    bottomColor = lerpColorHex(0x7c6e63, 0xa8b7a2, t);
    fogColor = lerpColorHex(0xd69674, 0xd3e3f0, t);
    sunColor = lerpColorHex(0xff924c, 0xfff1d6, t);
    hemiSky = lerpColorHex(0xfdba74, 0xe8f4ff, t);
    hemiGround = lerpColorHex(0x475569, 0x6c7a89, t);
    sunIntensity = 1.42 + t * 0.4;
    hemiIntensity = 0.76 + t * 0.28;
    nightFactor = (1 - t) * 0.45;
    starIntensity = (1 - t) * 0.12;
    cloudColor = lerpColorHex(0xfdba74, 0xfff8eb, t);
    cloudOpacity = 0.8 + t * 0.08;
    headlights = elevDeg < 10 ? 18 : 0;
    fogDensity = 0.00068;
  } else if (elevDeg >= -6) {
    // Civil twilight / dusk / dawn
    const t = (elevDeg + 6) / 10;
    topColor = lerpColorHex(0x0b152c, 0x2e3c6b, t);
    horizonColor = lerpColorHex(0x2a3b61, 0xf38b54, t);
    bottomColor = lerpColorHex(0x131d31, 0x7c6e63, t);
    fogColor = lerpColorHex(0x1b2947, 0xd69674, t);
    sunColor = lerpColorHex(0x93c5fd, 0xff924c, t);
    hemiSky = lerpColorHex(0x4b6390, 0xfdba74, t);
    hemiGround = lerpColorHex(0x1c273b, 0x475569, t);
    sunIntensity = 0.78 + t * 0.64;
    hemiIntensity = 0.7 + t * 0.08;
    nightFactor = 1.0 - t * 0.55;
    starIntensity = (1 - t) * 0.85 + 0.12;
    cloudColor = lerpColorHex(0x3b4d6b, 0xfdba74, t);
    cloudOpacity = 0.45 + t * 0.35;
    headlights = Math.round(70 - t * 50);
    fogDensity = 0.00078;
  } else {
    // True night with crisp moonlight & stars
    topColor = 0x060c1a;
    horizonColor = 0x1b2d50;
    bottomColor = 0x0e1729;
    fogColor = 0x14213d;
    sunColor = 0x93c5fd;
    hemiSky = 0x4c6490;
    hemiGround = 0x162033;
    sunIntensity = 0.76;
    hemiIntensity = 0.72;
    nightFactor = 1.0;
    starIntensity = 0.96;
    cloudColor = 0x3b4d6b;
    cloudOpacity = 0.42;
    headlights = 75;
    fogDensity = 0.0008;
  }

  return {
    localHour: hourWrapped,
    azimuthDeg: azDeg,
    elevationDeg: elevDeg,
    compassLabel: compassFromAzimuth(azDeg),
    timeText: formatSolarHour(hourWrapped),
    sunDir,
    lightOffset,
    sunColor,
    sunIntensity,
    topColor,
    horizonColor,
    bottomColor,
    fogColor,
    fogDensity,
    hemiSky,
    hemiGround,
    hemiIntensity,
    headlights,
    nightFactor,
    starIntensity,
    cloudColor,
    cloudOpacity,
  };
}

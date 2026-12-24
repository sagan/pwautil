import { getMoonIllumination, getMoonPosition } from "../sun-calculator/lunar-engine";
import { getSolarPosition } from "../sun-calculator/solar-engine";

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export interface HorizontalCoords {
  /** Altitude above horizon in degrees [-90, 90] */
  altitude: number;
  /** Azimuth in degrees [0, 360), 0 = North, 90 = East, 180 = South, 270 = West */
  azimuth: number;
}

export interface CelestialBody {
  id: string;
  kind: "sun" | "moon" | "planet";
  name: string;
  nameZh: string;
  symbol: string;
  color: string;
  /** Apparent visual magnitude (approximate for planets) */
  mag: number;
  /** J2000 Right Ascension in degrees [0, 360) */
  ra: number;
  /** J2000 Declination in degrees [-90, 90] */
  dec: number;
  altitude: number;
  azimuth: number;
  /** Distance from Earth in AU (or km for Moon) */
  distanceAu?: number;
  /** Moon illumination fraction [0, 1] */
  illumination?: number;
}

/** Normalize angle to [0, 360) */
export function norm360(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

/** Convert JavaScript Date (UTC) to Julian Date */
export function dateToJulianDate(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

/**
 * Greenwich Mean Sidereal Time (GMST) in degrees [0, 360)
 * Standard IAU / Meeus formula accurate to ~0.1 arcsecond.
 */
export function getGmstDeg(date: Date): number {
  const jd = dateToJulianDate(date);
  const d = jd - 2451545.0;
  const t = d / 36525.0;
  const gmst =
    280.46061837 +
    360.98564736629 * d +
    0.000387933 * t * t -
    (t * t * t) / 38710000.0;
  return norm360(gmst);
}

/** Local Sidereal Time (LST) in degrees [0, 360) for observer east longitude */
export function getLstDeg(date: Date, lngDeg: number): number {
  return norm360(getGmstDeg(date) + lngDeg);
}

/**
 * Convert Equatorial (RA, Dec in degrees) to Horizontal (Altitude, Azimuth in degrees)
 * for given observer latitude (degrees) and Local Sidereal Time (degrees).
 */
export function equatorialToHorizontal(
  raDeg: number,
  decDeg: number,
  latDeg: number,
  lstDeg: number,
): HorizontalCoords {
  const ha = (lstDeg - raDeg) * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;

  const sinDec = Math.sin(dec);
  const cosDec = Math.cos(dec);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const cosHa = Math.cos(ha);
  const sinHa = Math.sin(ha);

  const sinAlt = Math.max(-1, Math.min(1, sinDec * sinLat + cosDec * cosLat * cosHa));
  const altitude = Math.asin(sinAlt) * RAD2DEG;

  const y = -cosDec * sinHa;
  const x = sinDec * cosLat - cosDec * sinLat * cosHa;
  const azimuth = norm360(Math.atan2(y, x) * RAD2DEG);

  return { altitude, azimuth };
}

/**
 * Convert Horizontal (Altitude, Azimuth in degrees) to Equatorial (RA, Dec in degrees).
 */
export function horizontalToEquatorial(
  altDeg: number,
  azDeg: number,
  latDeg: number,
  lstDeg: number,
): { ra: number; dec: number } {
  const alt = altDeg * DEG2RAD;
  const az = azDeg * DEG2RAD;
  const lat = latDeg * DEG2RAD;

  const sinAlt = Math.sin(alt);
  const cosAlt = Math.cos(alt);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);

  const sinDec = Math.max(-1, Math.min(1, sinAlt * sinLat + cosAlt * cosLat * Math.cos(az)));
  const dec = Math.asin(sinDec) * RAD2DEG;

  const y = -cosAlt * Math.sin(az);
  const x = sinAlt * cosLat - cosAlt * sinLat * Math.cos(az);
  const ha = Math.atan2(y, x) * RAD2DEG;
  const ra = norm360(lstDeg - ha);

  return { ra, dec };
}

/**
 * Convert Equatorial (RA, Dec in degrees) to unit Cartesian vector in J2000 Equatorial frame.
 */
export function equatorialToUnitVec(raDeg: number, decDeg: number): [number, number, number] {
  const ra = raDeg * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const cosDec = Math.cos(dec);
  return [cosDec * Math.cos(ra), cosDec * Math.sin(ra), Math.sin(dec)];
}

/**
 * Convert Horizontal (Alt, Az in degrees) to Three.js Horizontal unit vector:
 * +X = East, +Y = Zenith, -Z = North, +Z = South.
 */
export function horizontalToThreeVec(altDeg: number, azDeg: number): [number, number, number] {
  const alt = altDeg * DEG2RAD;
  const az = azDeg * DEG2RAD;
  const cosAlt = Math.cos(alt);
  return [cosAlt * Math.sin(az), Math.sin(alt), -cosAlt * Math.cos(az)];
}

/**
 * Compute the 3x3 rotation matrix rows mapping J2000 Equatorial Cartesian (ex, ey, ez)
 * to Three.js Horizontal Cartesian (+X East, +Y Zenith, +Z South / -Z North).
 * Returns 9 numbers in row-major order [m00, m01, m02, m10, m11, m12, m20, m21, m22].
 */
export function getEquatorialToHorizontalMatrix3(latDeg: number, lstDeg: number): number[] {
  const phi = latDeg * DEG2RAD;
  const theta = lstDeg * DEG2RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);

  return [
    -sinT,
    cosT,
    0,
    cosPhi * cosT,
    cosPhi * sinT,
    sinPhi,
    sinPhi * cosT,
    sinPhi * sinT,
    -cosPhi,
  ];
}

/**
 * Convert B-V color index to realistic RGB values in [0, 1].
 * Based on Ballesteros (2012) blackbody temperature + perceptual star tinting.
 */
export function bvToRgb(bv: number): [number, number, number] {
  const clamped = Math.max(-0.4, Math.min(2.0, bv));
  let r = 1;
  let g = 1;
  let b = 1;

  if (clamped < 0.0) {
    // O / B blue-white
    const t = (clamped + 0.4) / 0.4;
    r = 0.62 + 0.34 * t;
    g = 0.76 + 0.22 * t;
    b = 1.0;
  } else if (clamped < 0.4) {
    // A / early F white to warm-white
    const t = clamped / 0.4;
    r = 0.96 + 0.04 * t;
    g = 0.98 - 0.02 * t;
    b = 1.0 - 0.08 * t;
  } else if (clamped < 0.8) {
    // F / G yellow-white
    const t = (clamped - 0.4) / 0.4;
    r = 1.0;
    g = 0.96 - 0.08 * t;
    b = 0.92 - 0.24 * t;
  } else if (clamped < 1.3) {
    // K amber-orange
    const t = (clamped - 0.8) / 0.5;
    r = 1.0;
    g = 0.88 - 0.16 * t;
    b = 0.68 - 0.28 * t;
  } else {
    // M orange-red
    const t = (clamped - 1.3) / 0.7;
    r = 1.0;
    g = 0.72 - 0.22 * t;
    b = 0.40 - 0.18 * t;
  }

  return [r, g, b];
}

export function bvToHex(bv: number): string {
  const [r, g, b] = bvToRgb(bv);
  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Format Right Ascension (degrees) as HHh MMm SS.Ss */
export function formatRa(raDeg: number): string {
  const totalSec = (norm360(raDeg) / 15) * 3600;
  const h = Math.floor(totalSec / 3600) % 24;
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m ${s.toFixed(1).padStart(4, "0")}s`;
}

/** Format Declination (degrees) as ±DD° MM′ SS″ */
export function formatDec(decDeg: number): string {
  const sign = decDeg >= 0 ? "+" : "−";
  const abs = Math.abs(decDeg);
  const d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  const m = Math.floor(mFloat);
  const s = Math.round((mFloat - m) * 60);
  if (s === 60) {
    return `${sign}${String(d).padStart(2, "0")}° ${String(m + 1).padStart(2, "0")}′ 00″`;
  }
  return `${sign}${String(d).padStart(2, "0")}° ${String(m).padStart(2, "0")}′ ${String(s).padStart(2, "0")}″`;
}

/** Format Sidereal Time (degrees) as HH:MM:SS */
export function formatSiderealTime(lstDeg: number): string {
  const totalSec = Math.floor((norm360(lstDeg) / 15) * 3600);
  const h = Math.floor(totalSec / 3600) % 24;
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Convert parallax (arcseconds) to distance in light-years */
export function parallaxToLightYears(parArcsec: number): number | null {
  if (!Number.isFinite(parArcsec) || parArcsec <= 0.0005) return null;
  return 3.26156 / parArcsec;
}

// --- Low-precision planetary ephemeris (JPL / Standish 1800-2050 elements) ---
interface OrbitalElements {
  id: string;
  name: string;
  nameZh: string;
  symbol: string;
  color: string;
  mag: number;
  // [value at J2000, rate per Julian century]
  a: [number, number]; // semi-major axis (AU)
  e: [number, number]; // eccentricity
  I: [number, number]; // inclination (deg)
  L: [number, number]; // mean longitude (deg)
  wBar: [number, number]; // longitude of perihelion (deg)
  O: [number, number]; // longitude of ascending node (deg)
}

const EARTH_ELEMENTS: OrbitalElements = {
  id: "earth",
  name: "Earth",
  nameZh: "地球",
  symbol: "⊕",
  color: "#60a5fa",
  mag: 0,
  a: [1.00000261, 0.00000562],
  e: [0.01671123, -0.00004392],
  I: [-0.00001531, -0.01294668],
  L: [100.46457166, 35999.37244981],
  wBar: [102.93768193, 0.32327364],
  O: [0.0, 0.0],
};

const NAKED_EYE_PLANETS: OrbitalElements[] = [
  {
    id: "mercury",
    name: "Mercury",
    nameZh: "水星",
    symbol: "☿",
    color: "#cbd5e1",
    mag: 0.2,
    a: [0.38709927, 0.00000037],
    e: [0.20563593, 0.00001906],
    I: [7.00497902, -0.00594749],
    L: [252.2503235, 149472.67411175],
    wBar: [77.45779628, 0.16047689],
    O: [48.33076593, -0.12534081],
  },
  {
    id: "venus",
    name: "Venus",
    nameZh: "金星",
    symbol: "♀",
    color: "#fef08a",
    mag: -4.0,
    a: [0.72333566, 0.0000039],
    e: [0.00677672, -0.00004107],
    I: [3.39467605, -0.0007889],
    L: [181.9790995, 58517.81538729],
    wBar: [131.60246718, 0.00268329],
    O: [76.67984255, -0.27769418],
  },
  {
    id: "mars",
    name: "Mars",
    nameZh: "火星",
    symbol: "♂",
    color: "#fb7185",
    mag: 0.4,
    a: [1.52371034, 0.00001847],
    e: [0.0933941, 0.00007882],
    I: [1.84969142, -0.00813131],
    L: [-4.55343205, 19140.30268499],
    wBar: [-23.94362959, 0.44441088],
    O: [49.55953891, -0.29257343],
  },
  {
    id: "jupiter",
    name: "Jupiter",
    nameZh: "木星",
    symbol: "♃",
    color: "#fed7aa",
    mag: -2.2,
    a: [5.202887, -0.00011607],
    e: [0.04838624, -0.00013253],
    I: [1.30439695, -0.00183714],
    L: [34.39644051, 3034.74612775],
    wBar: [14.72847983, 0.21252668],
    O: [100.47390909, 0.20469106],
  },
  {
    id: "saturn",
    name: "Saturn",
    nameZh: "土星",
    symbol: "♄",
    color: "#fde68a",
    mag: 0.5,
    a: [9.53667594, -0.0012506],
    e: [0.05386179, -0.00050991],
    I: [2.48599187, 0.00193609],
    L: [49.95424423, 1222.49362201],
    wBar: [92.59887831, -0.41897216],
    O: [113.66242448, -0.28867794],
  },
];

function heliocentricEclipticXYZ(el: OrbitalElements, T: number): [number, number, number] {
  const a = el.a[0] + el.a[1] * T;
  const e = el.e[0] + el.e[1] * T;
  const I = (el.I[0] + el.I[1] * T) * DEG2RAD;
  const L = el.L[0] + el.L[1] * T;
  const wBar = el.wBar[0] + el.wBar[1] * T;
  const O = (el.O[0] + el.O[1] * T) * DEG2RAD;
  const w = (wBar - (el.O[0] + el.O[1] * T)) * DEG2RAD;

  // Mean anomaly in [-180, 180]
  let M = norm360(L - wBar);
  if (M > 180) M -= 360;
  const Mrad = M * DEG2RAD;

  // Solve Kepler's equation E - e*sin(E) = M via Newton-Raphson
  let E = Mrad + e * Math.sin(Mrad);
  for (let i = 0; i < 6; i++) {
    const dE = (E - e * Math.sin(E) - Mrad) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-7) break;
  }

  const xOrb = a * (Math.cos(E) - e);
  const yOrb = a * Math.sqrt(1 - e * e) * Math.sin(E);

  const cosO = Math.cos(O);
  const sinO = Math.sin(O);
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);
  const cosI = Math.cos(I);
  const sinI = Math.sin(I);

  const x = (cosW * cosO - sinW * sinO * cosI) * xOrb + (-sinW * cosO - cosW * sinO * cosI) * yOrb;
  const y = (cosW * sinO + sinW * cosO * cosI) * xOrb + (-sinW * sinO + cosW * cosO * cosI) * yOrb;
  const z = sinW * sinI * xOrb + cosW * sinI * yOrb;
  return [x, y, z];
}

/**
 * Compute Sun, Moon, and the 5 naked-eye planets for the given UTC Date and observer location.
 */
export function getSolarSystemBodies(date: Date, latDeg: number, lngDeg: number): CelestialBody[] {
  const lstDeg = getLstDeg(date, lngDeg);
  const jd = dateToJulianDate(date);
  const T = (jd - 2451545.0) / 36525.0;
  const eps = (23.4392911 - 0.0130042 * T) * DEG2RAD;
  const cosEps = Math.cos(eps);
  const sinEps = Math.sin(eps);

  const bodies: CelestialBody[] = [];

  // 1. Sun
  const sunPos = getSolarPosition(date, latDeg, lngDeg);
  const sunEq = horizontalToEquatorial(sunPos.altitude, sunPos.azimuth, latDeg, lstDeg);
  bodies.push({
    id: "sun",
    kind: "sun",
    name: "Sun",
    nameZh: "太阳",
    symbol: "☉",
    color: "#fde047",
    mag: -26.74,
    ra: sunEq.ra,
    dec: sunEq.dec,
    altitude: sunPos.altitude,
    azimuth: sunPos.azimuth,
    distanceAu: 1.0,
  });

  // 2. Moon
  const moonPos = getMoonPosition(date, latDeg, lngDeg);
  const moonIllum = getMoonIllumination(date);
  const moonEq = horizontalToEquatorial(moonPos.altitude, moonPos.azimuth, latDeg, lstDeg);
  bodies.push({
    id: "moon",
    kind: "moon",
    name: "Moon",
    nameZh: "月球",
    symbol: "☾",
    color: "#e2e8f0",
    mag: -12.7 + (1 - moonIllum.fraction) * 6,
    ra: moonEq.ra,
    dec: moonEq.dec,
    altitude: moonPos.altitude,
    azimuth: moonPos.azimuth,
    illumination: moonIllum.fraction,
  });

  // 3. Naked-eye planets
  const [ex, ey, ez] = heliocentricEclipticXYZ(EARTH_ELEMENTS, T);
  for (const p of NAKED_EYE_PLANETS) {
    const [px, py, pz] = heliocentricEclipticXYZ(p, T);
    const gx = px - ex;
    const gy = py - ey;
    const gz = pz - ez;
    const distAu = Math.sqrt(gx * gx + gy * gy + gz * gz);

    // Ecliptic to Equatorial
    const xEq = gx;
    const yEq = gy * cosEps - gz * sinEps;
    const zEq = gy * sinEps + gz * cosEps;

    const ra = norm360(Math.atan2(yEq, xEq) * RAD2DEG);
    const dec = Math.asin(Math.max(-1, Math.min(1, zEq / distAu))) * RAD2DEG;
    const horiz = equatorialToHorizontal(ra, dec, latDeg, lstDeg);

    bodies.push({
      id: p.id,
      kind: "planet",
      name: p.name,
      nameZh: p.nameZh,
      symbol: p.symbol,
      color: p.color,
      mag: p.mag,
      ra,
      dec,
      altitude: horiz.altitude,
      azimuth: horiz.azimuth,
      distanceAu: distAu,
    });
  }

  return bodies;
}

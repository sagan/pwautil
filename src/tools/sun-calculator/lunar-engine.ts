/**
 * Open-source Lunar Position, Moon Phase & Moonrise/Moonset Calculator
 * Based on Jean Meeus "Astronomical Algorithms" (Ch. 47) and standard low-precision
 * geocentric-to-topocentric lunar ephemeris (accurate to ~0.3° position, ~1-2 min rise/set).
 *
 * Conventions match solar-engine.ts:
 * - Latitude: degrees, North positive (-90 to +90)
 * - Longitude: degrees, East positive (-180 to +180)
 * - Altitude: apparent topocentric degrees above horizon (-90 to +90)
 * - Azimuth: degrees clockwise from true North (0 = N, 90 = E, 180 = S, 270 = W)
 */

import { getSolarPosition, localDateTimeToUtc, toJulianDay } from "./solar-engine";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
export const SYNODIC_MONTH_DAYS = 29.530588853;

export type MoonPhaseKey =
  | "new"
  | "waxing_crescent"
  | "first_quarter"
  | "waxing_gibbous"
  | "full"
  | "waning_gibbous"
  | "last_quarter"
  | "waning_crescent";

export interface MoonPosition {
  /** Apparent topocentric altitude (including parallax & atmospheric refraction), in degrees */
  altitude: number;
  /** Geometric topocentric altitude (without atmospheric refraction), in degrees */
  geometricAltitude: number;
  /** Azimuth clockwise from North (0=N, 90=E, 180=S, 270=W), in degrees */
  azimuth: number;
  /** Zenith angle (90 - altitude), in degrees */
  zenith: number;
  /** Geocentric Right Ascension α, in degrees [0, 360) */
  rightAscension: number;
  /** Geocentric Declination δ, in degrees */
  declination: number;
  /** Earth-Moon center-to-center distance in km (~356,500 to 406,700 km) */
  distanceKm: number;
  /** Parallactic angle q in radians (used for sky-oriented moon phase tilt) */
  parallacticAngle: number;
}

export interface MoonIllumination {
  /** Illuminated fraction of the lunar disc (0 = New, 1 = Full) */
  fraction: number;
  /** Normalized lunar phase in [0, 1): 0 = New, 0.25 = First Quarter, 0.5 = Full, 0.75 = Last Quarter */
  phase: number;
  /** Approximate lunar age in days (0..29.53) */
  ageDays: number;
  /** Midpoint angle of illuminated limb (radians, measured eastward from North) */
  angle: number;
  /** Standard 8-phase classification key */
  phaseKey: MoonPhaseKey;
  /** True during waxing half (New -> Full), false during waning half (Full -> New) */
  isWaxing: boolean;
}

export interface MoonEventTime {
  date: Date | null;
  azimuth: number | null;
}

export type MoonDayCondition = "normal" | "always_up" | "always_down";

export interface DailyMoonEvents {
  condition: MoonDayCondition;
  moonrise: MoonEventTime;
  moonset: MoonEventTime;
  /** Highest altitude (culmination / lunar transit) during the local day */
  transit: Date;
  transitAltitude: number;
  transitAzimuth: number;
}

export interface MoonPathPoint {
  minuteOfDay: number;
  altitude: number;
  azimuth: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeDeg(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

interface LunarCoords {
  raRad: number;
  decRad: number;
  distanceKm: number;
  eclipticLonDeg: number;
}

/**
 * Compute geocentric equatorial coordinates & distance of the Moon (Meeus Ch. 47 principal terms).
 */
function calcLunarCoords(jd: number): LunarCoords {
  const d = jd - 2451545.0; // days since J2000.0
  const T = d / 36525.0;

  // Fundamental arguments (degrees)
  const Lprime = normalizeDeg(218.3164477 + 13.17639648 * d); // Moon's mean longitude
  const D = normalizeDeg(297.8501921 + 12.19074912 * d); // Mean elongation of Moon
  const M = normalizeDeg(357.5291092 + 0.98560028 * d); // Sun's mean anomaly
  const Mprime = normalizeDeg(134.9633964 + 13.06499295 * d); // Moon's mean anomaly
  const F = normalizeDeg(93.272095 + 13.22935024 * d); // Moon's argument of latitude

  const Dr = D * DEG2RAD;
  const Mr = M * DEG2RAD;
  const Mpr = Mprime * DEG2RAD;
  const Fr = F * DEG2RAD;

  // Principal periodic terms for ecliptic longitude (degrees)
  const dLon =
    6.288774 * Math.sin(Mpr) +
    1.274027 * Math.sin(2 * Dr - Mpr) +
    0.658314 * Math.sin(2 * Dr) +
    0.213618 * Math.sin(2 * Mpr) -
    0.185116 * Math.sin(Mr) -
    0.114332 * Math.sin(2 * Fr) +
    0.058793 * Math.sin(2 * Dr - 2 * Mpr) +
    0.057066 * Math.sin(2 * Dr - Mr - Mpr) +
    0.053322 * Math.sin(2 * Dr + Mpr) +
    0.045758 * Math.sin(2 * Dr - Mr) -
    0.040923 * Math.sin(Mr - Mpr) -
    0.03472 * Math.sin(Dr) -
    0.030383 * Math.sin(Mr + Mpr);

  // Principal periodic terms for ecliptic latitude (degrees)
  const dLat =
    5.128122 * Math.sin(Fr) +
    0.280602 * Math.sin(Mpr + Fr) +
    0.277693 * Math.sin(Mpr - Fr) +
    0.173237 * Math.sin(2 * Dr - Fr) +
    0.055413 * Math.sin(2 * Dr - Mpr + Fr) +
    0.046271 * Math.sin(2 * Dr - Mpr - Fr) +
    0.032573 * Math.sin(2 * Dr + Fr) +
    0.017198 * Math.sin(2 * Mpr + Fr);

  // Principal periodic terms for distance (km)
  const distanceKm =
    385000.56 -
    20905.355 * Math.cos(Mpr) -
    3699.111 * Math.cos(2 * Dr - Mpr) -
    2955.968 * Math.cos(2 * Dr) -
    569.925 * Math.cos(2 * Mpr) +
    48.888 * Math.cos(Mr) -
    3.149 * Math.cos(2 * Fr) +
    246.158 * Math.cos(2 * Dr - 2 * Mpr) -
    152.138 * Math.cos(2 * Dr - Mr - Mpr) -
    170.733 * Math.cos(2 * Dr + Mpr) -
    204.586 * Math.cos(2 * Dr - Mr);

  const eclipticLonDeg = normalizeDeg(Lprime + dLon);
  const lonRad = eclipticLonDeg * DEG2RAD;
  const latRad = dLat * DEG2RAD;

  // Mean obliquity of the ecliptic
  const epsRad = (23.439291 - 0.0130042 * T) * DEG2RAD;

  // Ecliptic -> Equatorial
  const raRad = Math.atan2(
    Math.sin(lonRad) * Math.cos(epsRad) - Math.tan(latRad) * Math.sin(epsRad),
    Math.cos(lonRad),
  );
  const decRad = Math.asin(
    clamp(
      Math.sin(latRad) * Math.cos(epsRad) + Math.cos(latRad) * Math.sin(epsRad) * Math.sin(lonRad),
      -1,
      1,
    ),
  );

  return { raRad, decRad, distanceKm, eclipticLonDeg };
}

/**
 * Greenwich Mean Sidereal Time in radians.
 */
function calcGmstRad(jd: number): number {
  const d = jd - 2451545.0;
  const gmstDeg = normalizeDeg(280.46061837 + 360.98564736629 * d);
  return gmstDeg * DEG2RAD;
}

/**
 * Standard atmospheric refraction in degrees for altitude h (degrees).
 */
function calcLunarRefraction(hDeg: number): number {
  if (hDeg < -1.5) return 0;
  const h = Math.max(hDeg, -1.0);
  // Saemundsson formula (arcminutes -> degrees)
  const rArcMin = 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * DEG2RAD);
  return Math.max(0, rArcMin / 60);
}

/**
 * Calculate topocentric Moon position (altitude, azimuth, distance, parallactic angle).
 */
export function getMoonPosition(date: Date, lat: number, lng: number): MoonPosition {
  const clampedLat = clamp(lat, -89.9999, 89.9999);
  const jd = toJulianDay(date);
  const c = calcLunarCoords(jd);

  const latRad = clampedLat * DEG2RAD;
  const lngRad = lng * DEG2RAD;

  // Local Sidereal Time & Hour Angle
  const lstRad = calcGmstRad(jd) + lngRad;
  const H = lstRad - c.raRad;

  // Geocentric altitude
  const sinGeoAlt = clamp(
    Math.sin(latRad) * Math.sin(c.decRad) + Math.cos(latRad) * Math.cos(c.decRad) * Math.cos(H),
    -1,
    1,
  );
  const geoAltRad = Math.asin(sinGeoAlt);

  // Topocentric parallax correction (~0.95° at horizon, 0° at zenith)
  const earthRadiusKm = 6378.14;
  const horizontalParallaxRad = Math.asin(clamp(earthRadiusKm / c.distanceKm, 0, 1));
  const topoAltRad = geoAltRad - horizontalParallaxRad * Math.cos(geoAltRad);

  const geometricAltitude = topoAltRad * RAD2DEG;
  const refraction = calcLunarRefraction(geometricAltitude);
  const altitude = geometricAltitude + refraction;
  const zenith = 90 - altitude;

  // Azimuth clockwise from North (0=N, 90=E, 180=S, 270=W)
  const azRad = Math.atan2(
    -Math.sin(H),
    Math.tan(c.decRad) * Math.cos(latRad) - Math.sin(latRad) * Math.cos(H),
  );
  const azimuth = normalizeDeg(azRad * RAD2DEG);

  // Parallactic angle (radians)
  const parallacticAngle = Math.atan2(
    Math.sin(H),
    Math.tan(latRad) * Math.cos(c.decRad) - Math.sin(c.decRad) * Math.cos(H),
  );

  return {
    altitude,
    geometricAltitude,
    azimuth,
    zenith,
    rightAscension: normalizeDeg(c.raRad * RAD2DEG),
    declination: c.decRad * RAD2DEG,
    distanceKm: c.distanceKm,
    parallacticAngle,
  };
}

/**
 * Calculate Moon illumination fraction, phase [0..1), age in days, and bright limb angle.
 */
export function getMoonIllumination(date: Date): MoonIllumination {
  const jd = toJulianDay(date);
  const moon = calcLunarCoords(jd);
  const sun = getSolarPosition(date, 0, 0);

  const sRa = sun.rightAscension * DEG2RAD;
  const sDec = sun.declination * DEG2RAD;
  const mRa = moon.raRad;
  const mDec = moon.decRad;

  const sDistKm = sun.distanceAU * 149597870.7;

  // Geocentric elongation phi (radians)
  const phi = Math.acos(
    clamp(
      Math.sin(sDec) * Math.sin(mDec) + Math.cos(sDec) * Math.cos(mDec) * Math.cos(sRa - mRa),
      -1,
      1,
    ),
  );

  // Phase angle i (Sun-Moon-Earth angle)
  const inc = Math.atan2(sDistKm * Math.sin(phi), moon.distanceKm - sDistKm * Math.cos(phi));
  const fraction = (1 + Math.cos(inc)) / 2;

  // Position angle of the Moon's bright limb
  const angle = Math.atan2(
    Math.cos(sDec) * Math.sin(sRa - mRa),
    Math.sin(sDec) * Math.cos(mDec) - Math.cos(sDec) * Math.sin(mDec) * Math.cos(sRa - mRa),
  );

  // Normalized phase in [0, 1): 0=New, 0.25=First Quarter, 0.5=Full, 0.75=Last Quarter
  const phase = (0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / Math.PI + 1) % 1;
  const ageDays = phase * SYNODIC_MONTH_DAYS;
  const isWaxing = phase < 0.5;

  let phaseKey: MoonPhaseKey;
  if (phase < 0.03 || phase >= 0.97) phaseKey = "new";
  else if (phase < 0.22) phaseKey = "waxing_crescent";
  else if (phase < 0.28) phaseKey = "first_quarter";
  else if (phase < 0.47) phaseKey = "waxing_gibbous";
  else if (phase < 0.53) phaseKey = "full";
  else if (phase < 0.72) phaseKey = "waning_gibbous";
  else if (phase < 0.78) phaseKey = "last_quarter";
  else phaseKey = "waning_crescent";

  return {
    fraction,
    phase,
    ageDays,
    angle,
    phaseKey,
    isWaxing,
  };
}

/**
 * Sample the Moon's path across 24 hours for a local calendar date in `timeZone`.
 */
export function getDailyMoonPath(
  year: number,
  month: number,
  day: number,
  lat: number,
  lng: number,
  timeZone: string,
  steps = 96,
): MoonPathPoint[] {
  const startUtc = localDateTimeToUtc(year, month, day, 0, 0, 0, timeZone).getTime();
  const points: MoonPathPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const minuteOfDay = (i / steps) * 1440;
    const pos = getMoonPosition(new Date(startUtc + minuteOfDay * 60000), lat, lng);
    points.push({
      minuteOfDay,
      altitude: pos.altitude,
      azimuth: pos.azimuth,
    });
  }
  return points;
}

/**
 * Bisect a horizon crossing between t0 and t1 where apparent altitude crosses `targetAlt`.
 */
function bisectMoonCrossing(
  t0: number,
  t1: number,
  lat: number,
  lng: number,
  targetAlt: number,
  isRise: boolean,
): Date {
  let lo = t0;
  let hi = t1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const alt = getMoonPosition(new Date(mid), lat, lng).altitude;
    if (isRise ? alt < targetAlt : alt > targetAlt) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return new Date((lo + hi) / 2);
}

/**
 * Calculate moonrise, moonset, and lunar transit (highest altitude) for a local calendar day.
 * Upper-limb horizon crossing corresponds to apparent center altitude ≈ -0.27° (lunar semi-diameter).
 */
export function getDailyMoonEvents(
  year: number,
  month: number,
  day: number,
  lat: number,
  lng: number,
  timeZone: string,
): DailyMoonEvents {
  const startUtc = localDateTimeToUtc(year, month, day, 0, 0, 0, timeZone).getTime();
  const TARGET_ALT = -0.27;
  const STEP_MIN = 10;
  const STEPS = Math.round(1440 / STEP_MIN);

  let riseDate: Date | null = null;
  let setDate: Date | null = null;

  let prevT = startUtc;
  let prevPos = getMoonPosition(new Date(prevT), lat, lng);
  let bestAlt = prevPos.altitude;
  let bestT = prevT;
  let everAbove = prevPos.altitude >= TARGET_ALT;
  let everBelow = prevPos.altitude < TARGET_ALT;

  for (let i = 1; i <= STEPS; i++) {
    const curT = startUtc + i * STEP_MIN * 60000;
    const curPos = getMoonPosition(new Date(curT), lat, lng);

    if (curPos.altitude >= TARGET_ALT) everAbove = true;
    else everBelow = true;

    if (curPos.altitude > bestAlt) {
      bestAlt = curPos.altitude;
      bestT = curT;
    }

    if (prevPos.altitude < TARGET_ALT && curPos.altitude >= TARGET_ALT && !riseDate) {
      riseDate = bisectMoonCrossing(prevT, curT, lat, lng, TARGET_ALT, true);
    } else if (prevPos.altitude >= TARGET_ALT && curPos.altitude < TARGET_ALT && !setDate) {
      setDate = bisectMoonCrossing(prevT, curT, lat, lng, TARGET_ALT, false);
    }

    prevT = curT;
    prevPos = curPos;
  }

  // Refine transit (maximum altitude) around bestT via golden-section search (±10 min)
  let a = Math.max(startUtc, bestT - STEP_MIN * 60000);
  let b = Math.min(startUtc + 1440 * 60000, bestT + STEP_MIN * 60000);
  const gr = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 14; i++) {
    const c = b - gr * (b - a);
    const d = a + gr * (b - a);
    if (
      getMoonPosition(new Date(c), lat, lng).altitude >
      getMoonPosition(new Date(d), lat, lng).altitude
    ) {
      b = d;
    } else {
      a = c;
    }
  }
  const transit = new Date((a + b) / 2);
  const transitPos = getMoonPosition(transit, lat, lng);

  let condition: MoonDayCondition = "normal";
  if (everAbove && !everBelow) condition = "always_up";
  else if (!everAbove && everBelow) condition = "always_down";

  return {
    condition,
    moonrise: {
      date: riseDate,
      azimuth: riseDate ? getMoonPosition(riseDate, lat, lng).azimuth : null,
    },
    moonset: {
      date: setDate,
      azimuth: setDate ? getMoonPosition(setDate, lat, lng).azimuth : null,
    },
    transit,
    transitAltitude: transitPos.altitude,
    transitAzimuth: transitPos.azimuth,
  };
}

/**
 * Geographic point on Earth where the Moon is directly at the zenith (sublunar point).
 */
export function getSublunarPoint(date: Date): { lat: number; lng: number } {
  const jd = toJulianDay(date);
  const c = calcLunarCoords(jd);
  const gmstDeg = calcGmstRad(jd) * RAD2DEG;
  const raDeg = normalizeDeg(c.raRad * RAD2DEG);
  let lng = raDeg - gmstDeg;
  lng = ((((lng + 180) % 360) + 360) % 360) - 180;
  return { lat: c.decRad * RAD2DEG, lng };
}

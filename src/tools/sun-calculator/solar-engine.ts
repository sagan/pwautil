/**
 * Open-source Astronomical Solar Position & Sun Events Calculator
 * Based on NOAA Solar Calculation equations & Jean Meeus, "Astronomical Algorithms" (2nd Ed.).
 *
 * Conventions:
 * - Latitude: degrees, North positive (-90 to +90)
 * - Longitude: degrees, East positive (-180 to +180)
 * - Altitude / Elevation: degrees above horizon (-90 to +90)
 * - Azimuth: degrees clockwise from true North (0 = N, 90 = E, 180 = S, 270 = W)
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const AU_KM = 149597870.7;

export interface SolarPosition {
  /** Apparent solar altitude (with atmospheric refraction), in degrees */
  altitude: number;
  /** Geometric solar altitude (without atmospheric refraction), in degrees */
  geometricAltitude: number;
  /** Atmospheric refraction correction applied, in degrees */
  refraction: number;
  /** Solar azimuth clockwise from North (0°=N, 90°=E, 180°=S, 270°=W), in degrees */
  azimuth: number;
  /** Zenith angle (90° - apparent altitude), in degrees */
  zenith: number;
  /** Solar declination δ, in degrees */
  declination: number;
  /** Solar right ascension α, in degrees [0, 360) */
  rightAscension: number;
  /** Local solar hour angle H, in degrees [-180, +180) (0 = solar noon) */
  hourAngle: number;
  /** Equation of time, in minutes */
  equationOfTime: number;
  /** Earth-Sun distance in Astronomical Units (AU) */
  distanceAU: number;
  /** Earth-Sun distance in million km */
  distanceMillionKm: number;
  /** Shadow length ratio for a 1-unit vertical gnomon (null when sun is at/below horizon) */
  shadowRatio: number | null;
  /** Direction the shadow points (opposite of sun azimuth), in degrees [0, 360) */
  shadowAzimuth: number;
}

export interface SunEventTime {
  date: Date | null;
  azimuth: number | null;
}

export type DayCondition = "normal" | "polar_day" | "polar_night";

export interface DailySunEvents {
  condition: DayCondition;
  solarNoon: Date;
  solarNoonAltitude: number;
  solarNoonAzimuth: number;
  solarMidnight: Date;
  solarMidnightAltitude: number;
  sunrise: SunEventTime;
  sunset: SunEventTime;
  civilDawn: Date | null;
  civilDusk: Date | null;
  nauticalDawn: Date | null;
  nauticalDusk: Date | null;
  astronomicalDawn: Date | null;
  astronomicalDusk: Date | null;
  goldenHourMorningEnd: Date | null;
  goldenHourEveningStart: Date | null;
  /** Daylight duration in minutes (0 to 1440) */
  daylightMinutes: number;
  /** Night duration in minutes (0 to 1440) */
  nightMinutes: number;
}

export interface SolarPathPoint {
  /** Minutes from local midnight (0..1440) */
  minuteOfDay: number;
  altitude: number;
  geometricAltitude: number;
  azimuth: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeDeg(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

export function toJulianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

function toJulianCentury(jd: number): number {
  return (jd - 2451545.0) / 36525.0;
}

interface Ephemeris {
  declination: number; // deg
  rightAscension: number; // deg [0, 360)
  equationOfTime: number; // minutes
  distanceAU: number;
}

function calcSolarEphemeris(jd: number): Ephemeris {
  const T = toJulianCentury(jd);

  // Geometric Mean Longitude of the Sun (deg)
  const L0 = normalizeDeg(280.46646 + T * (36000.76983 + 0.0003032 * T));

  // Geometric Mean Anomaly of the Sun (deg)
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mrad = M * DEG2RAD;

  // Eccentricity of Earth's Orbit
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  // Sun Equation of Center (deg)
  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;

  // Sun True Longitude & True Anomaly
  const trueLong = L0 + C;
  const trueAnom = M + C;

  // Sun Rad Vector (AU)
  const distanceAU = (1.000001018 * (1 - e * e)) / (1 + e * Math.cos(trueAnom * DEG2RAD));

  // Sun Apparent Longitude (deg)
  const omega = 125.04 - 1934.136 * T;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG2RAD);
  const lambdaRad = lambda * DEG2RAD;

  // Mean & Corrected Obliquity of Ecliptic (deg)
  const seconds = 21.448 - T * (46.815 + T * (0.00059 - T * 0.001813));
  const eps0 = 23 + (26 + seconds / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * DEG2RAD);
  const epsRad = eps * DEG2RAD;

  // Sun Declination (deg)
  const sinDec = Math.sin(epsRad) * Math.sin(lambdaRad);
  const declination = Math.asin(clamp(sinDec, -1, 1)) * RAD2DEG;

  // Sun Right Ascension (deg)
  const rightAscension = normalizeDeg(
    Math.atan2(Math.cos(epsRad) * Math.sin(lambdaRad), Math.cos(lambdaRad)) * RAD2DEG,
  );

  // Equation of Time (minutes)
  const y = Math.tan(epsRad / 2) ** 2;
  const L0rad = L0 * DEG2RAD;
  const eotRad =
    y * Math.sin(2 * L0rad) -
    2 * e * Math.sin(Mrad) +
    4 * e * y * Math.sin(Mrad) * Math.cos(2 * L0rad) -
    0.5 * y * y * Math.sin(4 * L0rad) -
    1.25 * e * e * Math.sin(2 * Mrad);
  const equationOfTime = 4 * eotRad * RAD2DEG;

  return {
    declination,
    rightAscension,
    equationOfTime,
    distanceAU,
  };
}

/**
 * Approximate atmospheric refraction (degrees) as a function of geometric elevation (degrees).
 * Standard NOAA formulation.
 */
function calcAtmosphericRefraction(geometricElevDeg: number): number {
  if (geometricElevDeg > 85) return 0;
  const te = Math.tan(geometricElevDeg * DEG2RAD);
  let refArcSec = 0;
  if (geometricElevDeg > 5) {
    refArcSec = 58.1 / te - 0.07 / (te * te * te) + 0.000086 / (te ** 5);
  } else if (geometricElevDeg > -0.575) {
    refArcSec =
      1735 +
      geometricElevDeg *
        (-518.2 + geometricElevDeg * (103.4 + geometricElevDeg * (-12.79 + geometricElevDeg * 0.711)));
  } else {
    refArcSec = -20.774 / te;
  }
  return refArcSec / 3600;
}

/**
 * Calculate the solar position for a given UTC Date and geographic coordinates.
 */
export function getSolarPosition(date: Date, lat: number, lng: number): SolarPosition {
  const clampedLat = clamp(lat, -89.9999, 89.9999);
  const jd = toJulianDay(date);
  const eph = calcSolarEphemeris(jd);

  const utcMinutes =
    date.getUTCHours() * 60 +
    date.getUTCMinutes() +
    date.getUTCSeconds() / 60 +
    date.getUTCMilliseconds() / 60000;

  let trueSolarTime = (utcMinutes + eph.equationOfTime + 4 * lng) % 1440;
  if (trueSolarTime < 0) trueSolarTime += 1440;

  // Hour angle in degrees: 0 at solar noon, negative in morning, positive in afternoon
  const hourAngle = trueSolarTime / 4 - 180;

  const latRad = clampedLat * DEG2RAD;
  const decRad = eph.declination * DEG2RAD;
  const haRad = hourAngle * DEG2RAD;

  const cosZenith = clamp(
    Math.sin(latRad) * Math.sin(decRad) + Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad),
    -1,
    1,
  );
  const geometricZenith = Math.acos(cosZenith) * RAD2DEG;
  const geometricAltitude = 90 - geometricZenith;
  const refraction = calcAtmosphericRefraction(geometricAltitude);
  const altitude = geometricAltitude + refraction;
  const zenith = 90 - altitude;

  // Azimuth clockwise from North (0=N, 90=E, 180=S, 270=W)
  const azRad = Math.atan2(
    -Math.sin(haRad),
    Math.tan(decRad) * Math.cos(latRad) - Math.sin(latRad) * Math.cos(haRad),
  );
  const azimuth = normalizeDeg(azRad * RAD2DEG);
  const shadowAzimuth = normalizeDeg(azimuth + 180);

  let shadowRatio: number | null = null;
  if (altitude > 0.05) {
    shadowRatio = 1 / Math.tan(altitude * DEG2RAD);
  }

  return {
    altitude,
    geometricAltitude,
    refraction,
    azimuth,
    zenith,
    declination: eph.declination,
    rightAscension: eph.rightAscension,
    hourAngle,
    equationOfTime: eph.equationOfTime,
    distanceAU: eph.distanceAU,
    distanceMillionKm: (eph.distanceAU * AU_KM) / 1e6,
    shadowRatio,
    shadowAzimuth,
  };
}

/**
 * Get the UTC offset in minutes for an IANA timezone at a given UTC Date.
 * Positive for east of UTC (e.g., Asia/Shanghai => +480), negative for west (e.g., America/New_York => -300 or -240).
 */
export function getTimeZoneOffsetMinutes(date: Date, timeZone: string): number {
  // Handle fixed offset strings like "UTC+8", "UTC-5:30", "UTC"
  if (timeZone === "UTC" || timeZone === "GMT") return 0;
  const fixedMatch = /^UTC([+-])(\d{1,2})(?::(\d{2}))?$/.exec(timeZone);
  if (fixedMatch) {
    const sign = fixedMatch[1] === "+" ? 1 : -1;
    const h = parseInt(fixedMatch[2], 10);
    const m = fixedMatch[3] ? parseInt(fixedMatch[3], 10) : 0;
    return sign * (h * 60 + m);
  }

  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = dtf.formatToParts(date);
    const vals: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== "literal") vals[p.type] = parseInt(p.value, 10);
    }
    const hour = vals.hour === 24 ? 0 : vals.hour;
    const asUtc = Date.UTC(vals.year, vals.month - 1, vals.day, hour, vals.minute, vals.second);
    return Math.round((asUtc - date.getTime()) / 60000);
  } catch {
    return 0;
  }
}

/**
 * Convert a local wall-clock date/time in `timeZone` into a UTC Date.
 */
export function localDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset1 = getTimeZoneOffsetMinutes(new Date(naiveUtc), timeZone);
  const guess = naiveUtc - offset1 * 60000;
  const offset2 = getTimeZoneOffsetMinutes(new Date(guess), timeZone);
  return new Date(naiveUtc - offset2 * 60000);
}

/**
 * Format a UTC Date into local wall-clock parts in `timeZone`.
 */
export function getLocalParts(
  date: Date,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const offsetMin = getTimeZoneOffsetMinutes(date, timeZone);
  const shifted = new Date(date.getTime() + offsetMin * 60000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

export function formatTimeInZone(date: Date | null, timeZone: string, showSeconds = false): string {
  if (!date || Number.isNaN(date.getTime())) return "--:--";
  const p = getLocalParts(date, timeZone);
  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  if (showSeconds) {
    const ss = String(p.second).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }
  return `${hh}:${mm}`;
}

export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, "0")}`;
}

export function estimateUtcZoneFromLng(lng: number): string {
  const offsetHours = Math.round(lng / 15);
  if (offsetHours === 0) return "UTC";
  return offsetHours > 0 ? `UTC+${offsetHours}` : `UTC${offsetHours}`;
}

/**
 * Find exact solar noon UTC Date for a given local calendar date (year, month, day) in `timeZone`.
 */
function findSolarNoonUtc(
  year: number,
  month: number,
  day: number,
  lat: number,
  lng: number,
  timeZone: string,
): Date {
  // Start at 12:00 local time
  let tMs = localDateTimeToUtc(year, month, day, 12, 0, 0, timeZone).getTime();

  // Iteratively drive hourAngle -> 0 (3 iterations converges to < 0.01s)
  for (let i = 0; i < 3; i++) {
    const pos = getSolarPosition(new Date(tMs), lat, lng);
    // hourAngle is in degrees; 15 deg = 60 min = 3600000 ms => 1 deg = 240000 ms
    tMs -= pos.hourAngle * 240000;
  }
  return new Date(tMs);
}

/**
 * Solve for the UTC time when the sun's geometric altitude crosses `targetAltDeg`
 * on either the morning (`isRise = true`) or evening (`isRise = false`) side of `solarNoon`.
 */
function findSolarEvent(
  solarNoon: Date,
  lat: number,
  lng: number,
  targetAltDeg: number,
  isRise: boolean,
): Date | null {
  const clampedLat = clamp(lat, -89.9999, 89.9999);
  const latRad = clampedLat * DEG2RAD;
  const targetSin = Math.sin(targetAltDeg * DEG2RAD);

  let estimateMs = solarNoon.getTime();
  for (let iter = 0; iter < 3; iter++) {
    const eph = calcSolarEphemeris(toJulianDay(new Date(estimateMs)));
    const decRad = eph.declination * DEG2RAD;
    const cosH0 = (targetSin - Math.sin(latRad) * Math.sin(decRad)) / (Math.cos(latRad) * Math.cos(decRad));
    if (cosH0 > 1 || cosH0 < -1) {
      return null;
    }
    const H0deg = Math.acos(cosH0) * RAD2DEG;
    // Solar noon at this ephemeris
    const noonPos = getSolarPosition(solarNoon, lat, lng);
    const refinedNoonMs = solarNoon.getTime() - noonPos.hourAngle * 240000;
    const deltaMs = H0deg * 240000;
    estimateMs = isRise ? refinedNoonMs - deltaMs : refinedNoonMs + deltaMs;
  }

  return new Date(estimateMs);
}

/**
 * Calculate all daily sun events for a given local calendar date (year, month, day) in `timeZone`.
 */
export function getDailySunEvents(
  year: number,
  month: number,
  day: number,
  lat: number,
  lng: number,
  timeZone: string,
): DailySunEvents {
  const solarNoon = findSolarNoonUtc(year, month, day, lat, lng, timeZone);
  const noonPos = getSolarPosition(solarNoon, lat, lng);

  // Solar midnight (~12 hours before/after noon; refine by driving hourAngle -> ±180)
  let midnightMs = solarNoon.getTime() - 12 * 3600 * 1000;
  for (let i = 0; i < 2; i++) {
    const p = getSolarPosition(new Date(midnightMs), lat, lng);
    const err = p.hourAngle >= 0 ? p.hourAngle - 180 : p.hourAngle + 180;
    midnightMs -= err * 240000;
  }
  const solarMidnight = new Date(midnightMs);
  const midnightPos = getSolarPosition(solarMidnight, lat, lng);

  // Standard sunrise/sunset geometric altitude = -0.833° (34' refraction + 16' solar semi-diameter)
  const riseDate = findSolarEvent(solarNoon, lat, lng, -0.833, true);
  const setDate = findSolarEvent(solarNoon, lat, lng, -0.833, false);

  const civilDawn = findSolarEvent(solarNoon, lat, lng, -6, true);
  const civilDusk = findSolarEvent(solarNoon, lat, lng, -6, false);
  const nauticalDawn = findSolarEvent(solarNoon, lat, lng, -12, true);
  const nauticalDusk = findSolarEvent(solarNoon, lat, lng, -12, false);
  const astronomicalDawn = findSolarEvent(solarNoon, lat, lng, -18, true);
  const astronomicalDusk = findSolarEvent(solarNoon, lat, lng, -18, false);
  const goldenHourMorningEnd = findSolarEvent(solarNoon, lat, lng, 6, true);
  const goldenHourEveningStart = findSolarEvent(solarNoon, lat, lng, 6, false);

  let condition: DayCondition = "normal";
  let daylightMinutes = 0;

  if (riseDate && setDate) {
    daylightMinutes = clamp((setDate.getTime() - riseDate.getTime()) / 60000, 0, 1440);
  } else if (noonPos.geometricAltitude >= -0.833) {
    condition = "polar_day";
    daylightMinutes = 1440;
  } else {
    condition = "polar_night";
    daylightMinutes = 0;
  }

  return {
    condition,
    solarNoon,
    solarNoonAltitude: noonPos.altitude,
    solarNoonAzimuth: noonPos.azimuth,
    solarMidnight,
    solarMidnightAltitude: midnightPos.altitude,
    sunrise: {
      date: riseDate,
      azimuth: riseDate ? getSolarPosition(riseDate, lat, lng).azimuth : null,
    },
    sunset: {
      date: setDate,
      azimuth: setDate ? getSolarPosition(setDate, lat, lng).azimuth : null,
    },
    civilDawn,
    civilDusk,
    nauticalDawn,
    nauticalDusk,
    astronomicalDawn,
    astronomicalDusk,
    goldenHourMorningEnd,
    goldenHourEveningStart,
    daylightMinutes,
    nightMinutes: Math.max(0, 1440 - daylightMinutes),
  };
}

/**
 * Sample the sun's path across 24 hours for a local calendar date in `timeZone`.
 */
export function getDailySolarPath(
  year: number,
  month: number,
  day: number,
  lat: number,
  lng: number,
  timeZone: string,
  steps = 96,
): SolarPathPoint[] {
  const startUtc = localDateTimeToUtc(year, month, day, 0, 0, 0, timeZone).getTime();
  const points: SolarPathPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const minuteOfDay = (i / steps) * 1440;
    const d = new Date(startUtc + minuteOfDay * 60000);
    const pos = getSolarPosition(d, lat, lng);
    points.push({
      minuteOfDay,
      altitude: pos.altitude,
      geometricAltitude: pos.geometricAltitude,
      azimuth: pos.azimuth,
    });
  }
  return points;
}

/**
 * Convert day-of-year (1..365 or 366) to { month, day } for a given year.
 */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

export function dateToDayOfYear(year: number, month: number, day: number): number {
  const start = Date.UTC(year, 0, 1);
  const cur = Date.UTC(year, month - 1, day);
  return Math.floor((cur - start) / 86400000) + 1;
}

export function dayOfYearToDate(year: number, doy: number): { month: number; day: number } {
  const clamped = clamp(Math.round(doy), 1, daysInYear(year));
  const d = new Date(Date.UTC(year, 0, clamped));
  return {
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function formatDuration(minutes: number): { hours: number; mins: number; text: string } {
  const total = Math.round(clamp(minutes, 0, 1440));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  return {
    hours,
    mins,
    text: `${hours}h ${String(mins).padStart(2, "0")}m`,
  };
}

/**
 * 16-point compass direction label from azimuth (0..360)
 */
const COMPASS_EN = [
  "N", "NNE", "NE", "ENE",
  "E", "ESE", "SE", "SSE",
  "S", "SSW", "SW", "WSW",
  "W", "WNW", "NW", "NNW",
];

const COMPASS_ZH = [
  "北", "北偏东", "东北", "东偏北",
  "东", "东偏南", "东南", "南偏东",
  "南", "南偏西", "西南", "西偏南",
  "西", "西偏北", "西北", "北偏西",
];

export function getCompassLabel(azimuth: number, locale: "zh-CN" | "en"): string {
  const idx = Math.round(normalizeDeg(azimuth) / 22.5) % 16;
  return locale === "zh-CN" ? COMPASS_ZH[idx] : COMPASS_EN[idx];
}

export function formatLat(lat: number): string {
  const dir = lat >= 0 ? "N" : "S";
  return `${Math.abs(lat).toFixed(2)}° ${dir}`;
}

export function formatLng(lng: number): string {
  const dir = lng >= 0 ? "E" : "W";
  return `${Math.abs(lng).toFixed(2)}° ${dir}`;
}

/**
 * Geographic point on Earth where the Sun is directly at the zenith (subsolar point).
 */
export function getSubsolarPoint(date: Date): { lat: number; lng: number } {
  const pos = getSolarPosition(date, 0, 0);
  const utcMinutes =
    date.getUTCHours() * 60 +
    date.getUTCMinutes() +
    date.getUTCSeconds() / 60 +
    date.getUTCMilliseconds() / 60000;
  let lng = 180 - (utcMinutes + pos.equationOfTime) / 4;
  lng = ((((lng + 180) % 360) + 360) % 360) - 180;
  return { lat: pos.declination, lng };
}

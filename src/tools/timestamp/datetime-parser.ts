import { formatRelativeTime } from "../../lib/utils/clipboard";
import { getDayOfYear, getIsoWeek, isLeapYear, pad2 } from "./calendar-data";
import { formatUtcOffset, getTimeZoneOffsetMinutes } from "./world-clock";

export type ParseMode =
  | "auto"
  | "unix-s"
  | "unix-ms"
  | "unix-us"
  | "unix-ns"
  | "excel"
  | "cocoa"
  | "filetime"
  | "date";

export interface ParsedDateResult {
  date: Date;
  detectedFormat: string;
  error?: string;
}

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30); // Excel 1900 date system (with Lotus 1-2-3 leap bug)
const COCOA_EPOCH_SEC = 978307200; // 2001-01-01T00:00:00Z
const FILETIME_EPOCH_DIFF_MS = 11644473600000; // ms between 1601-01-01 and 1970-01-01

export function parseSmartDateTime(rawInput: string, mode: ParseMode = "auto"): ParsedDateResult | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  // Relative shortcuts in auto mode
  if (mode === "auto") {
    const lower = raw.toLowerCase();
    const now = new Date();
    if (lower === "now") return { date: now, detectedFormat: "Relative (now)" };
    if (lower === "today") {
      return {
        date: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0),
        detectedFormat: "Relative (today)",
      };
    }
    if (lower === "tomorrow") {
      return {
        date: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0),
        detectedFormat: "Relative (tomorrow)",
      };
    }
    if (lower === "yesterday") {
      return {
        date: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0),
        detectedFormat: "Relative (yesterday)",
      };
    }

    const relMatch = lower.match(/^([+-])\s*(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hr|d|day|w|wk)$/);
    if (relMatch) {
      const sign = relMatch[1] === "-" ? -1 : 1;
      const val = parseFloat(relMatch[2]);
      const unit = relMatch[3];
      const mult: Record<string, number> = {
        s: 1000, sec: 1000,
        m: 60000, min: 60000,
        h: 3600000, hr: 3600000,
        d: 86400000, day: 86400000,
        w: 604800000, wk: 604800000,
      };
      return {
        date: new Date(Date.now() + sign * val * mult[unit]),
        detectedFormat: `Relative (${raw})`,
      };
    }

    // Hex unix timestamp (e.g. 0x67748580)
    if (/^0x[0-9a-f]{6,16}$/i.test(raw)) {
      const n = parseInt(raw, 16);
      const ms = n < 1e11 ? n * 1000 : n;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        return { date: d, detectedFormat: "Hex Unix Timestamp" };
      }
    }

    // Compact numeric date: YYYYMMDD or YYYYMMDDHHmmss
    if (/^(19|20|21)\d{6}$/.test(raw)) {
      const y = Number(raw.slice(0, 4));
      const mo = Number(raw.slice(4, 6));
      const da = Number(raw.slice(6, 8));
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        return { date: new Date(y, mo - 1, da, 0, 0, 0), detectedFormat: "Compact Date (YYYYMMDD)" };
      }
    }
    if (/^(19|20|21)\d{12}$/.test(raw)) {
      const y = Number(raw.slice(0, 4));
      const mo = Number(raw.slice(4, 6));
      const da = Number(raw.slice(6, 8));
      const hh = Number(raw.slice(8, 10));
      const mm = Number(raw.slice(10, 12));
      const ss = Number(raw.slice(12, 14));
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31 && hh <= 23 && mm <= 59 && ss <= 59) {
        return { date: new Date(y, mo - 1, da, hh, mm, ss), detectedFormat: "Compact Datetime (YYYYMMDDHHmmss)" };
      }
    }
  }

  // Numeric parsing
  const isNumeric = /^[+-]?\d+(?:\.\d+)?$/.test(raw);
  if (isNumeric && mode !== "date") {
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      return { date: new Date(NaN), detectedFormat: "", error: "Invalid numeric value" };
    }

    let ms: number;
    let detectedFormat = "";

    if (mode === "unix-s") {
      ms = num * 1000;
      detectedFormat = "Unix Seconds";
    } else if (mode === "unix-ms") {
      ms = num;
      detectedFormat = "Unix Milliseconds";
    } else if (mode === "unix-us") {
      ms = num / 1000;
      detectedFormat = "Unix Microseconds";
    } else if (mode === "unix-ns") {
      ms = num / 1e6;
      detectedFormat = "Unix Nanoseconds";
    } else if (mode === "excel") {
      ms = EXCEL_EPOCH_MS + num * 86400000;
      detectedFormat = "Excel Serial Date";
    } else if (mode === "cocoa") {
      ms = (num + COCOA_EPOCH_SEC) * 1000;
      detectedFormat = "Apple Cocoa Timestamp";
    } else if (mode === "filetime") {
      ms = num / 10000 - FILETIME_EPOCH_DIFF_MS;
      detectedFormat = "Windows FILETIME";
    } else {
      // Auto detect magnitude
      const abs = Math.abs(num);
      if (abs >= 1e17 && num > 1e17 && num < 2e17) {
        // Likely Windows FILETIME (e.g. 134100000000000000 for 2026)
        ms = num / 10000 - FILETIME_EPOCH_DIFF_MS;
        detectedFormat = "Windows FILETIME (100ns)";
      } else if (abs >= 1e17) {
        ms = num / 1e6;
        detectedFormat = "Unix Nanoseconds (ns)";
      } else if (abs >= 1e14) {
        ms = num / 1000;
        detectedFormat = "Unix Microseconds (μs)";
      } else if (abs >= 1e11) {
        ms = num;
        detectedFormat = "Unix Milliseconds (ms)";
      } else {
        ms = num * 1000;
        detectedFormat = "Unix Seconds (s)";
      }
    }

    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) {
      return { date: d, detectedFormat: "", error: "Timestamp out of valid Date range" };
    }
    return { date: d, detectedFormat };
  }

  // Chinese date format: 2026年12月15日 11时51分31秒
  const zhMatch = raw.match(
    /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*(\d{1,2})[时:](\d{1,2})(?:[分:](\d{1,2})秒?)?)?$/
  );
  if (zhMatch) {
    const y = Number(zhMatch[1]);
    const mo = Number(zhMatch[2]);
    const da = Number(zhMatch[3]);
    const hh = zhMatch[4] ? Number(zhMatch[4]) : 0;
    const mm = zhMatch[5] ? Number(zhMatch[5]) : 0;
    const ss = zhMatch[6] ? Number(zhMatch[6]) : 0;
    const d = new Date(y, mo - 1, da, hh, mm, ss);
    if (!Number.isNaN(d.getTime())) {
      return { date: d, detectedFormat: "Chinese Date String" };
    }
  }

  // Standard Date string parsing (ISO 8601, RFC 2822, SQL, etc.)
  // Replace single space between date and time with 'T' only if no timezone/word tokens to avoid Safari quirks
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw)
    ? raw.replace(/\s+/, "T")
    : raw;
  const d = new Date(normalized);
  if (!Number.isNaN(d.getTime())) {
    let fmt = "Date String";
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) fmt = "ISO 8601";
    else if (/GMT|UTC|[A-Z]{3},/.test(raw)) fmt = "RFC 2822 / HTTP Date";
    else if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:/.test(raw)) fmt = "SQL Datetime";
    return { date: d, detectedFormat: fmt };
  }

  return { date: new Date(NaN), detectedFormat: "", error: "Unrecognized date/time format" };
}

export function formatInTimeZoneIso(date: Date, timeZone: string): string {
  const offsetMin = getTimeZoneOffsetMinutes(date, timeZone);
  const shifted = new Date(date.getTime() + offsetMin * 60000);
  const y = shifted.getUTCFullYear();
  const mo = pad2(shifted.getUTCMonth() + 1);
  const da = pad2(shifted.getUTCDate());
  const hh = pad2(shifted.getUTCHours());
  const mm = pad2(shifted.getUTCMinutes());
  const ss = pad2(shifted.getUTCSeconds());
  const ms = String(shifted.getUTCMilliseconds()).padStart(3, "0");

  if (offsetMin === 0) {
    return `${y}-${mo}-${da}T${hh}:${mm}:${ss}.${ms}Z`;
  }
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = pad2(Math.floor(abs / 60));
  const om = pad2(abs % 60);
  return `${y}-${mo}-${da}T${hh}:${mm}:${ss}.${ms}${sign}${oh}:${om}`;
}

export function formatSqlInTimeZone(date: Date, timeZone: string): string {
  const offsetMin = getTimeZoneOffsetMinutes(date, timeZone);
  const shifted = new Date(date.getTime() + offsetMin * 60000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())} ${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())}`;
}

export interface FormattedOutputs {
  localFormatted: string;
  targetTzFormatted: string;
  targetTzOffset: string;
  isoUtc: string;
  isoTargetTz: string;
  rfc2822: string;
  sqlTargetTz: string;
  unixSec: string;
  unixMs: string;
  unixUs: string;
  unixNs: string;
  unixHex: string;
  excelSerial: string;
  cocoaSec: string;
  filetime: string;
  relative: string;
  dayOfYear: number;
  daysInYear: number;
  isoWeek: number;
  quarter: number;
  isLeap: boolean;
}

export function formatAllRepresentations(
  date: Date,
  targetTimeZone: string,
  locale: string
): FormattedOutputs {
  const ms = date.getTime();
  const sec = Math.floor(ms / 1000);
  const offsetMin = getTimeZoneOffsetMinutes(date, targetTimeZone);
  const shifted = new Date(ms + offsetMin * 60000);
  const y = shifted.getUTCFullYear();
  const mo = shifted.getUTCMonth() + 1;
  const da = shifted.getUTCDate();

  const localFormatted = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hour12: false,
  }).format(date);

  const targetTzFormatted = new Intl.DateTimeFormat(locale, {
    timeZone: targetTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hour12: false,
  }).format(date);

  const excelSerial = ((ms - EXCEL_EPOCH_MS) / 86400000).toFixed(6);
  const cocoaSec = (ms / 1000 - COCOA_EPOCH_SEC).toFixed(3);
  const filetimeBig = BigInt(Math.trunc(ms) + FILETIME_EPOCH_DIFF_MS) * 10000n;
  const unixUsBig = BigInt(Math.trunc(ms)) * 1000n;
  const unixNsBig = BigInt(Math.trunc(ms)) * 1000000n;

  return {
    localFormatted,
    targetTzFormatted,
    targetTzOffset: formatUtcOffset(offsetMin),
    isoUtc: date.toISOString(),
    isoTargetTz: formatInTimeZoneIso(date, targetTimeZone),
    rfc2822: date.toUTCString(),
    sqlTargetTz: formatSqlInTimeZone(date, targetTimeZone),
    unixSec: String(sec),
    unixMs: String(ms),
    unixUs: unixUsBig.toString(),
    unixNs: unixNsBig.toString(),
    unixHex: "0x" + (sec >>> 0).toString(16).toUpperCase(),
    excelSerial,
    cocoaSec,
    filetime: filetimeBig.toString(),
    relative: formatRelativeTime(ms, locale),
    dayOfYear: getDayOfYear(y, mo, da),
    daysInYear: isLeapYear(y) ? 366 : 365,
    isoWeek: getIsoWeek(y, mo, da).week,
    quarter: Math.floor((mo - 1) / 3) + 1,
    isLeap: isLeapYear(y),
  };
}

export interface DateDiffResult {
  isNegative: boolean;
  years: number;
  months: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalDays: number;
  totalWeeks: number;
  remDaysAfterWeeks: number;
  totalHours: number;
  totalMinutes: number;
  totalSeconds: number;
  workdays: number;
  weekendDays: number;
}

export function computeDateDiff(start: Date, end: Date): DateDiffResult {
  const isNegative = end.getTime() < start.getTime();
  const a = isNegative ? end : start;
  const b = isNegative ? start : end;

  let years = b.getFullYear() - a.getFullYear();
  let months = b.getMonth() - a.getMonth();
  let days = b.getDate() - a.getDate();
  let hours = b.getHours() - a.getHours();
  let minutes = b.getMinutes() - a.getMinutes();
  let seconds = b.getSeconds() - a.getSeconds();

  if (seconds < 0) {
    seconds += 60;
    minutes--;
  }
  if (minutes < 0) {
    minutes += 60;
    hours--;
  }
  if (hours < 0) {
    hours += 24;
    days--;
  }
  if (days < 0) {
    const prevMonthLastDay = new Date(b.getFullYear(), b.getMonth(), 0).getDate();
    days += prevMonthLastDay;
    months--;
  }
  if (months < 0) {
    months += 12;
    years--;
  }

  const diffMs = b.getTime() - a.getTime();
  const totalSeconds = Math.floor(diffMs / 1000);
  const totalMinutes = Math.floor(diffMs / 60000);
  const totalHours = Math.floor(diffMs / 3600000);
  const totalDays = Math.floor(diffMs / 86400000);
  const totalWeeks = Math.floor(totalDays / 7);
  const remDaysAfterWeeks = totalDays % 7;

  // Compute workdays (Mon-Fri) between start calendar date (inclusive) and end calendar date (exclusive)
  const startDay = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const endDay = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  const calendarDays = Math.max(0, Math.round((endDay - startDay) / 86400000));
  const fullWeeks = Math.floor(calendarDays / 7);
  let workdays = fullWeeks * 5;
  let weekendDays = fullWeeks * 2;
  const startDow = new Date(startDay).getUTCDay();
  for (let i = 0; i < calendarDays % 7; i++) {
    const dow = (startDow + i) % 7;
    if (dow === 0 || dow === 6) weekendDays++;
    else workdays++;
  }

  return {
    isNegative,
    years,
    months,
    days,
    hours,
    minutes,
    seconds,
    totalDays,
    totalWeeks,
    remDaysAfterWeeks,
    totalHours,
    totalMinutes,
    totalSeconds,
    workdays,
    weekendDays,
  };
}

export function addBusinessDays(base: Date, businessDays: number): Date {
  const result = new Date(base.getTime());
  if (businessDays === 0) return result;
  const step = businessDays > 0 ? 1 : -1;
  let remaining = Math.abs(businessDays);
  while (remaining > 0) {
    result.setDate(result.getDate() + step);
    const dow = result.getDay();
    if (dow !== 0 && dow !== 6) {
      remaining--;
    }
  }
  return result;
}

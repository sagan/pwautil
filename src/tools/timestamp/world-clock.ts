export interface WorldCity {
  timeZone: string;
  cityZh: string;
  cityEn: string;
  countryZh: string;
  countryEn: string;
  flag: string;
}

export const POPULAR_CITIES: WorldCity[] = [
  { timeZone: "Asia/Shanghai", cityZh: "北京 / 上海", cityEn: "Beijing / Shanghai", countryZh: "中国", countryEn: "China", flag: "🇨🇳" },
  { timeZone: "Asia/Hong_Kong", cityZh: "香港", cityEn: "Hong Kong", countryZh: "中国香港", countryEn: "Hong Kong", flag: "🇭🇰" },
  { timeZone: "Asia/Taipei", cityZh: "台北", cityEn: "Taipei", countryZh: "中国台湾", countryEn: "Taiwan", flag: "🇹🇼" },
  { timeZone: "Asia/Tokyo", cityZh: "东京", cityEn: "Tokyo", countryZh: "日本", countryEn: "Japan", flag: "🇯🇵" },
  { timeZone: "Asia/Seoul", cityZh: "首尔", cityEn: "Seoul", countryZh: "韩国", countryEn: "South Korea", flag: "🇰🇷" },
  { timeZone: "Asia/Singapore", cityZh: "新加坡", cityEn: "Singapore", countryZh: "新加坡", countryEn: "Singapore", flag: "🇸🇬" },
  { timeZone: "Asia/Bangkok", cityZh: "曼谷", cityEn: "Bangkok", countryZh: "泰国", countryEn: "Thailand", flag: "🇹🇭" },
  { timeZone: "Asia/Kolkata", cityZh: "新德里 / 孟买", cityEn: "Mumbai / Delhi", countryZh: "印度", countryEn: "India", flag: "🇮🇳" },
  { timeZone: "Asia/Dubai", cityZh: "迪拜", cityEn: "Dubai", countryZh: "阿联酋", countryEn: "UAE", flag: "🇦🇪" },
  { timeZone: "Europe/London", cityZh: "伦敦", cityEn: "London", countryZh: "英国", countryEn: "UK", flag: "🇬🇧" },
  { timeZone: "Europe/Paris", cityZh: "巴黎", cityEn: "Paris", countryZh: "法国", countryEn: "France", flag: "🇫🇷" },
  { timeZone: "Europe/Berlin", cityZh: "柏林", cityEn: "Berlin", countryZh: "德国", countryEn: "Germany", flag: "🇩🇪" },
  { timeZone: "Europe/Zurich", cityZh: "苏黎世", cityEn: "Zurich", countryZh: "瑞士", countryEn: "Switzerland", flag: "🇨🇭" },
  { timeZone: "Europe/Moscow", cityZh: "莫斯科", cityEn: "Moscow", countryZh: "俄罗斯", countryEn: "Russia", flag: "🇷🇺" },
  { timeZone: "America/New_York", cityZh: "纽约", cityEn: "New York", countryZh: "美国", countryEn: "USA", flag: "🇺🇸" },
  { timeZone: "America/Chicago", cityZh: "芝加哥", cityEn: "Chicago", countryZh: "美国", countryEn: "USA", flag: "🇺🇸" },
  { timeZone: "America/Denver", cityZh: "丹佛", cityEn: "Denver", countryZh: "美国", countryEn: "USA", flag: "🇺🇸" },
  { timeZone: "America/Los_Angeles", cityZh: "洛杉矶 / 旧金山", cityEn: "Los Angeles / SF", countryZh: "美国", countryEn: "USA", flag: "🇺🇸" },
  { timeZone: "America/Toronto", cityZh: "多伦多", cityEn: "Toronto", countryZh: "加拿大", countryEn: "Canada", flag: "🇨🇦" },
  { timeZone: "America/Vancouver", cityZh: "温哥华", cityEn: "Vancouver", countryZh: "加拿大", countryEn: "Canada", flag: "🇨🇦" },
  { timeZone: "America/Sao_Paulo", cityZh: "圣保罗", cityEn: "São Paulo", countryZh: "巴西", countryEn: "Brazil", flag: "🇧🇷" },
  { timeZone: "Australia/Sydney", cityZh: "悉尼", cityEn: "Sydney", countryZh: "澳大利亚", countryEn: "Australia", flag: "🇦🇺" },
  { timeZone: "Pacific/Auckland", cityZh: "奥克兰", cityEn: "Auckland", countryZh: "新西兰", countryEn: "New Zealand", flag: "🇳🇿" },
  { timeZone: "UTC", cityZh: "协调世界时", cityEn: "Coordinated Universal Time", countryZh: "UTC", countryEn: "UTC", flag: "🌐" },
];

export const DEFAULT_WORLD_CLOCK_ZONES = [
  "UTC",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/Berlin",
  "Australia/Sydney",
];

const CITY_BY_TZ = new Map<string, WorldCity>(POPULAR_CITIES.map((c) => [c.timeZone, c]));

let allTimeZonesCache: string[] | null = null;

export function getAllTimeZones(): string[] {
  if (allTimeZonesCache) return allTimeZonesCache;
  try {
    const supported = Intl.supportedValuesOf("timeZone");
    allTimeZonesCache = supported.includes("UTC") ? supported : ["UTC", ...supported];
  } catch {
    allTimeZonesCache = POPULAR_CITIES.map((c) => c.timeZone);
  }
  return allTimeZonesCache;
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function getCityMeta(timeZone: string): WorldCity {
  const known = CITY_BY_TZ.get(timeZone);
  if (known) return known;
  const parts = timeZone.split("/");
  const rawCity = (parts[parts.length - 1] || timeZone).replaceAll("_", " ");
  const region = parts.length > 1 ? parts[0] : "";
  return {
    timeZone,
    cityZh: rawCity,
    cityEn: rawCity,
    countryZh: region,
    countryEn: region,
    flag: "🌍",
  };
}

/**
 * Returns timezone offset in minutes relative to UTC (e.g., Asia/Shanghai => +480, America/New_York => -300 or -240)
 */
export function getTimeZoneOffsetMinutes(date: Date, timeZone: string): number {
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

export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${String(m).padStart(2, "0")}`;
}

export function getTimeZoneAbbreviation(date: Date, timeZone: string, locale: string): string {
  try {
    const parts = new Intl.DateTimeFormat(locale, {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(date);
    return parts.find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    return "";
  }
}

export interface ZonedTimeInfo {
  timeZone: string;
  timeStr: string;
  secondsStr: string;
  periodStr: string;
  dateStr: string;
  weekdayStr: string;
  hour24: number;
  isDaytime: boolean;
  isBusinessHour: boolean;
  offsetMinutes: number;
  offsetLabel: string;
  abbr: string;
  diffFromBaseHours: number;
  dayDiff: number; // -1 yesterday, 0 today, +1 tomorrow relative to base
}

export function getZonedTimeInfo(
  date: Date,
  timeZone: string,
  baseTimeZone: string,
  locale: string,
  use24Hour: boolean
): ZonedTimeInfo {
  const offsetMinutes = getTimeZoneOffsetMinutes(date, timeZone);
  const baseOffsetMinutes = getTimeZoneOffsetMinutes(date, baseTimeZone);
  const diffFromBaseHours = (offsetMinutes - baseOffsetMinutes) / 60;

  const parts24 = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);

  const map24: Record<string, string> = {};
  for (const p of parts24) {
    if (p.type !== "literal") map24[p.type] = p.value;
  }
  const hour24 = parseInt(map24.hour, 10) % 24;

  // Compare calendar day with base timezone
  const baseParts = new Intl.DateTimeFormat("en-US", {
    timeZone: baseTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const bMap: Record<string, string> = {};
  for (const p of baseParts) {
    if (p.type !== "literal") bMap[p.type] = p.value;
  }
  const targetDayUtc = Date.UTC(Number(map24.year), Number(map24.month) - 1, Number(map24.day));
  const baseDayUtc = Date.UTC(Number(bMap.year), Number(bMap.month) - 1, Number(bMap.day));
  const dayDiff = Math.round((targetDayUtc - baseDayUtc) / 86400000);

  let timeStr = `${String(hour24).padStart(2, "0")}:${map24.minute}`;
  let periodStr = "";
  if (!use24Hour) {
    const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    timeStr = `${String(h12).padStart(2, "0")}:${map24.minute}`;
    periodStr = hour24 < 12 ? "AM" : "PM";
  }

  const dateStr = new Intl.DateTimeFormat(locale, {
    timeZone,
    month: "short",
    day: "numeric",
  }).format(date);

  const weekdayStr = new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
  }).format(date);

  return {
    timeZone,
    timeStr,
    secondsStr: map24.second,
    periodStr,
    dateStr,
    weekdayStr,
    hour24,
    isDaytime: hour24 >= 6 && hour24 < 18,
    isBusinessHour: hour24 >= 9 && hour24 < 18,
    offsetMinutes,
    offsetLabel: formatUtcOffset(offsetMinutes),
    abbr: getTimeZoneAbbreviation(date, timeZone, locale),
    diffFromBaseHours,
    dayDiff,
  };
}

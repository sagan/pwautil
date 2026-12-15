export type HolidayRegion = "cn" | "jp" | "us" | "eu";

export interface LunarInfo {
  relatedYear: number;
  ganzhi: string;
  zodiac: string;
  zodiacEn: string;
  monthStr: string;
  monthNum: number;
  isLeapMonth: boolean;
  dayNum: number;
  dayStr: string;
  displayShort: string;
  fullText: string;
}

export interface HolidayItem {
  region: HolidayRegion;
  name: string;
  nameEn: string;
  isPublicHoliday: boolean;
}

export type MoonPhaseKey =
  | "new"
  | "waxingCrescent"
  | "firstQuarter"
  | "waxingGibbous"
  | "full"
  | "waningGibbous"
  | "lastQuarter"
  | "waningCrescent";

export interface MoonPhaseInfo {
  key: MoonPhaseKey;
  emoji: string;
  zh: string;
  en: string;
  isMajor: boolean;
  illumination: number; // 0-100 (%)
  age: number; // approximate lunar age in days (0-29.5)
}

export interface DayDetails {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  isoDate: string; // YYYY-MM-DD
  weekday: number; // 0=Sun..6=Sat
  dayOfYear: number;
  daysInYear: number;
  isoWeek: number;
  isoWeekYear: number;
  quarter: number;
  lunar: LunarInfo;
  moonPhase: MoonPhaseInfo;
  solarTerm: { zh: string; en: string } | null;
  japaneseEra: string;
  islamicDate: string;
  hebrewDate: string;
  holidays: HolidayItem[];
}

const LUNAR_DAYS = [
  "",
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

const LUNAR_MONTH_MAP: Record<string, number> = {
  正月: 1, 一月: 1,
  二月: 2,
  三月: 3,
  四月: 4,
  五月: 5,
  六月: 6,
  七月: 7,
  八月: 8,
  九月: 9,
  十月: 10,
  十一月: 11, 冬月: 11,
  十二月: 12, 腊月: 12,
};

const EARTHLY_BRANCHES = "子丑寅卯辰巳午未申酉戌亥";
const ZODIAC_ZH = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];
const ZODIAC_EN = ["Rat", "Ox", "Tiger", "Rabbit", "Dragon", "Snake", "Horse", "Goat", "Monkey", "Rooster", "Dog", "Pig"];

// 24 Solar Terms in calendar order (starting from Xiaohan in Jan)
// Using the classic C-value formula accurate for 1900–2100
const SOLAR_TERMS: Array<{ month: number; zh: string; en: string; c20: number; c21: number }> = [
  { month: 1, zh: "小寒", en: "Minor Cold", c20: 6.11, c21: 5.4055 },
  { month: 1, zh: "大寒", en: "Major Cold", c20: 20.84, c21: 20.12 },
  { month: 2, zh: "立春", en: "Start of Spring", c20: 4.6295, c21: 3.87 },
  { month: 2, zh: "雨水", en: "Rain Water", c20: 19.4599, c21: 18.73 },
  { month: 3, zh: "惊蛰", en: "Awakening of Insects", c20: 6.3826, c21: 5.63 },
  { month: 3, zh: "春分", en: "Spring Equinox", c20: 21.4155, c21: 20.646 },
  { month: 4, zh: "清明", en: "Pure Brightness", c20: 5.59, c21: 4.81 },
  { month: 4, zh: "谷雨", en: "Grain Rain", c20: 20.888, c21: 20.1 },
  { month: 5, zh: "立夏", en: "Start of Summer", c20: 6.318, c21: 5.52 },
  { month: 5, zh: "小满", en: "Grain Buds", c20: 21.86, c21: 21.04 },
  { month: 6, zh: "芒种", en: "Grain in Ear", c20: 6.5, c21: 5.678 },
  { month: 6, zh: "夏至", en: "Summer Solstice", c20: 22.2, c21: 21.37 },
  { month: 7, zh: "小暑", en: "Minor Heat", c20: 7.928, c21: 7.108 },
  { month: 7, zh: "大暑", en: "Major Heat", c20: 23.65, c21: 22.83 },
  { month: 8, zh: "立秋", en: "Start of Autumn", c20: 8.35, c21: 7.5 },
  { month: 8, zh: "处暑", en: "End of Heat", c20: 23.95, c21: 23.13 },
  { month: 9, zh: "白露", en: "White Dew", c20: 8.44, c21: 7.646 },
  { month: 9, zh: "秋分", en: "Autumn Equinox", c20: 23.822, c21: 23.042 },
  { month: 10, zh: "寒露", en: "Cold Dew", c20: 9.098, c21: 8.318 },
  { month: 10, zh: "霜降", en: "Frost's Descent", c20: 24.218, c21: 23.438 },
  { month: 11, zh: "立冬", en: "Start of Winter", c20: 8.218, c21: 7.438 },
  { month: 11, zh: "小雪", en: "Minor Snow", c20: 23.08, c21: 22.36 },
  { month: 12, zh: "大雪", en: "Major Snow", c20: 7.9, c21: 7.18 },
  { month: 12, zh: "冬至", en: "Winter Solstice", c20: 22.6, c21: 21.94 },
];

const SOLAR_TERM_EXCEPTIONS: Record<string, number> = {
  "2019-小寒": -1,
  "2082-小寒": 1,
  "2026-雨水": -1,
  "2084-春分": 1,
  "2008-小满": 1,
  "2016-小暑": 1,
  "2002-立秋": 1,
  "2027-白露": 1,
  "2042-秋分": 1,
  "2089-霜降": 1,
  "2021-冬至": -1,
};

let chineseFmt: Intl.DateTimeFormat | null = null;
let japaneseFmt: Intl.DateTimeFormat | null = null;
let islamicFmt: Intl.DateTimeFormat | null = null;
let hebrewFmt: Intl.DateTimeFormat | null = null;

function getChineseFmt(): Intl.DateTimeFormat | null {
  if (chineseFmt) return chineseFmt;
  try {
    chineseFmt = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch {
    chineseFmt = null;
  }
  return chineseFmt;
}

function getJapaneseFmt(): Intl.DateTimeFormat | null {
  if (japaneseFmt) return japaneseFmt;
  try {
    japaneseFmt = new Intl.DateTimeFormat("ja-JP-u-ca-japanese", {
      era: "long",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
  } catch {
    japaneseFmt = null;
  }
  return japaneseFmt;
}

function getIslamicFmt(): Intl.DateTimeFormat | null {
  if (islamicFmt) return islamicFmt;
  try {
    islamicFmt = new Intl.DateTimeFormat("en-u-ca-islamic-civil", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    islamicFmt = null;
  }
  return islamicFmt;
}

function getHebrewFmt(): Intl.DateTimeFormat | null {
  if (hebrewFmt) return hebrewFmt;
  try {
    hebrewFmt = new Intl.DateTimeFormat("en-u-ca-hebrew", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    hebrewFmt = null;
  }
  return hebrewFmt;
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function getDayOfYear(year: number, month: number, day: number): number {
  const start = Date.UTC(year, 0, 1);
  const curr = Date.UTC(year, month - 1, day);
  return Math.floor((curr - start) / 86400000) + 1;
}

export function getIsoWeek(year: number, month: number, day: number): { week: number; weekYear: number } {
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const weekYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(weekYear, 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { week, weekYear };
}

export function getLunarInfo(year: number, month: number, day: number): LunarInfo {
  const d = new Date(year, month - 1, day, 12, 0, 0);
  const fmt = getChineseFmt();
  if (!fmt) {
    return {
      relatedYear: year,
      ganzhi: "",
      zodiac: "",
      zodiacEn: "",
      monthStr: "",
      monthNum: 1,
      isLeapMonth: false,
      dayNum: 1,
      dayStr: "",
      displayShort: "",
      fullText: "",
    };
  }

  const parts = fmt.formatToParts(d);
  let relatedYear = year;
  let ganzhi = "";
  let monthStr = "";
  let dayNum = 1;

  for (const p of parts) {
    const partType: string = p.type;
    if (partType === "relatedYear") relatedYear = parseInt(p.value, 10) || year;
    else if (partType === "yearName") ganzhi = p.value;
    else if (partType === "month") monthStr = p.value;
    else if (partType === "day") dayNum = parseInt(p.value, 10) || 1;
  }

  const isLeapMonth = monthStr.startsWith("闰");
  const cleanMonth = isLeapMonth ? monthStr.slice(1) : monthStr;
  const monthNum = LUNAR_MONTH_MAP[cleanMonth] ?? (parseInt(cleanMonth, 10) || 1);
  const dayStr = LUNAR_DAYS[dayNum] ?? `${dayNum}`;

  // Normalize month display (e.g., 十二月 -> 腊月, 一月 -> 正月)
  let prettyMonth = monthStr;
  if (cleanMonth === "一月") prettyMonth = (isLeapMonth ? "闰" : "") + "正月";
  if (cleanMonth === "十二月") prettyMonth = (isLeapMonth ? "闰" : "") + "腊月";

  let zodiac = "";
  let zodiacEn = "";
  if (ganzhi.length >= 2) {
    const branchIdx = EARTHLY_BRANCHES.indexOf(ganzhi[1]);
    if (branchIdx >= 0) {
      zodiac = ZODIAC_ZH[branchIdx];
      zodiacEn = ZODIAC_EN[branchIdx];
    }
  }

  const displayShort = dayNum === 1 ? prettyMonth : dayStr;
  const fullText = `${ganzhi}${zodiac ? `(${zodiac})` : ""}年 ${prettyMonth}${dayStr}`;

  return {
    relatedYear,
    ganzhi,
    zodiac,
    zodiacEn,
    monthStr: prettyMonth,
    monthNum,
    isLeapMonth,
    dayNum,
    dayStr,
    displayShort,
    fullText,
  };
}

export function getSolarTerm(year: number, month: number, day: number): { zh: string; en: string } | null {
  if (year < 1900 || year > 2100) return null;
  const y = year % 100;
  const is21st = year >= 2000;
  const leapCount = Math.floor((y - 1) / 4);

  for (const term of SOLAR_TERMS) {
    if (term.month !== month) continue;
    const c = is21st ? term.c21 : term.c20;
    let computed = Math.floor(y * 0.2422 + c) - (month <= 2 ? leapCount : Math.floor(y / 4));
    const exc = SOLAR_TERM_EXCEPTIONS[`${year}-${term.zh}`];
    if (exc) computed += exc;
    if (computed === day) {
      return { zh: term.zh, en: term.en };
    }
  }
  return null;
}

const DEG2RAD = Math.PI / 180;
const SYNODIC_MONTH = 29.530588853;

const MOON_PHASE_META: Record<MoonPhaseKey, { emoji: string; zh: string; en: string; isMajor: boolean }> = {
  new: { emoji: "🌑", zh: "新月", en: "New Moon", isMajor: true },
  waxingCrescent: { emoji: "🌒", zh: "蛾眉月", en: "Waxing Crescent", isMajor: false },
  firstQuarter: { emoji: "🌓", zh: "上弦月", en: "First Quarter", isMajor: true },
  waxingGibbous: { emoji: "🌔", zh: "盈凸月", en: "Waxing Gibbous", isMajor: false },
  full: { emoji: "🌕", zh: "满月", en: "Full Moon", isMajor: true },
  waningGibbous: { emoji: "🌖", zh: "亏凸月", en: "Waning Gibbous", isMajor: false },
  lastQuarter: { emoji: "🌗", zh: "下弦月", en: "Last Quarter", isMajor: true },
  waningCrescent: { emoji: "🌘", zh: "残月", en: "Waning Crescent", isMajor: false },
};

function norm360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

// Moon true elongation (0° = New Moon, 90° = First Quarter, 180° = Full Moon, 270° = Last Quarter)
// Based on Jean Meeus, Astronomical Algorithms, Ch. 48
function getMoonElongation(ms: number): number {
  const jd = ms / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;

  const D = norm360(297.8501921 + 445267.1114034 * T - 0.0018819 * T2 + T3 / 545868 - T4 / 113065000);
  const M = norm360(357.5291092 + 35999.0502909 * T - 0.0001536 * T2 + T3 / 24490000);
  const Mp = norm360(134.9633964 + 477198.8675055 * T + 0.0087414 * T2 + T3 / 69699 - T4 / 14712000);

  const elong =
    D +
    6.289 * Math.sin(Mp * DEG2RAD) -
    2.1 * Math.sin(M * DEG2RAD) +
    1.274 * Math.sin((2 * D - Mp) * DEG2RAD) +
    0.658 * Math.sin(2 * D * DEG2RAD) +
    0.214 * Math.sin(2 * Mp * DEG2RAD) +
    0.11 * Math.sin(D * DEG2RAD);

  return norm360(elong);
}

export function getMoonPhase(year: number, month: number, day: number): MoonPhaseInfo {
  const startMs = new Date(year, month - 1, day, 0, 0, 0).getTime();
  const noonMs = new Date(year, month - 1, day, 12, 0, 0).getTime();
  const endMs = new Date(year, month - 1, day + 1, 0, 0, 0).getTime();

  const eStart = getMoonElongation(startMs);
  const eNoon = getMoonElongation(noonMs);
  const eEnd = getMoonElongation(endMs);

  let key: MoonPhaseKey;
  if (eStart > eEnd || eStart === 0) {
    key = "new";
  } else if (eStart < 90 && eEnd >= 90) {
    key = "firstQuarter";
  } else if (eStart < 180 && eEnd >= 180) {
    key = "full";
  } else if (eStart < 270 && eEnd >= 270) {
    key = "lastQuarter";
  } else if (eNoon < 90) {
    key = "waxingCrescent";
  } else if (eNoon < 180) {
    key = "waxingGibbous";
  } else if (eNoon < 270) {
    key = "waningGibbous";
  } else {
    key = "waningCrescent";
  }

  const meta = MOON_PHASE_META[key];
  const illumination = Math.round(((1 - Math.cos(eNoon * DEG2RAD)) / 2) * 100);
  const age = Number(((eNoon / 360) * SYNODIC_MONTH).toFixed(1));

  return {
    key,
    emoji: meta.emoji,
    zh: meta.zh,
    en: meta.en,
    isMajor: meta.isMajor,
    illumination,
    age,
  };
}

// Anonymous Gregorian algorithm for Easter Sunday
export function getEasterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function addDays(year: number, month: number, day: number, delta: number): string {
  const d = new Date(Date.UTC(year, month - 1, day + delta));
  return toIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

// Nth weekday of month (weekday: 0=Sun..6=Sat, n: 1..5 or -1 for last)
function nthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): number {
  if (n > 0) {
    const firstDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const diff = (weekday - firstDay + 7) % 7;
    return 1 + diff + (n - 1) * 7;
  } else {
    const lastDate = daysInMonth(year, month);
    const lastDay = new Date(Date.UTC(year, month - 1, lastDate)).getUTCDay();
    const diff = (lastDay - weekday + 7) % 7;
    return lastDate - diff;
  }
}

// Japanese vernal/autumnal equinox day (1980-2099 accurate formula)
function getJapaneseEquinoxDay(year: number, type: "vernal" | "autumnal"): number {
  if (type === "vernal") {
    return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  }
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

const yearHolidayCache = new Map<string, Map<string, HolidayItem[]>>();

function pushHoliday(map: Map<string, HolidayItem[]>, iso: string, item: HolidayItem) {
  const list = map.get(iso);
  if (list) list.push(item);
  else map.set(iso, [item]);
}

function computeJapaneseHolidays(year: number): Map<string, HolidayItem[]> {
  const map = new Map<string, HolidayItem[]>();
  const add = (m: number, d: number, name: string, nameEn: string) => {
    pushHoliday(map, toIsoDate(year, m, d), { region: "jp", name, nameEn, isPublicHoliday: true });
  };

  add(1, 1, "元日", "New Year's Day");
  add(1, year >= 2000 ? nthWeekdayOfMonth(year, 1, 1, 2) : 15, "成人の日", "Coming of Age Day");
  add(2, 11, "建国記念の日", "National Foundation Day");
  if (year >= 2020) add(2, 23, "天皇誕生日", "Emperor's Birthday");
  else if (year >= 1989 && year <= 2018) add(12, 23, "天皇誕生日", "Emperor's Birthday");

  add(3, getJapaneseEquinoxDay(year, "vernal"), "春分の日", "Vernal Equinox Day");
  add(4, 29, "昭和の日", "Showa Day");
  add(5, 3, "憲法記念日", "Constitution Memorial Day");
  add(5, 4, "みどりの日", "Greenery Day");
  add(5, 5, "こどもの日", "Children's Day");
  add(7, year >= 2003 ? nthWeekdayOfMonth(year, 7, 1, 3) : 20, "海の日", "Marine Day");
  if (year >= 2016) add(8, 11, "山の日", "Mountain Day");
  add(9, year >= 2003 ? nthWeekdayOfMonth(year, 9, 1, 3) : 15, "敬老の日", "Respect for the Aged Day");
  add(9, getJapaneseEquinoxDay(year, "autumnal"), "秋分の日", "Autumnal Equinox Day");
  add(10, year >= 2000 ? nthWeekdayOfMonth(year, 10, 1, 2) : 10, "スポーツの日", "Sports Day");
  add(11, 3, "文化の日", "Culture Day");
  add(11, 23, "勤労感謝の日", "Labor Thanksgiving Day");

  // 振替休日 (Substitute holiday when a national holiday falls on Sunday)
  const baseDates = Array.from(map.keys()).sort();
  for (const iso of baseDates) {
    const [y, m, d] = iso.split("-").map(Number);
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (wd === 0) {
      let delta = 1;
      let nextIso = addDays(y, m, d, delta);
      while (map.has(nextIso)) {
        delta++;
        nextIso = addDays(y, m, d, delta);
      }
      pushHoliday(map, nextIso, {
        region: "jp",
        name: "振替休日",
        nameEn: "Substitute Holiday",
        isPublicHoliday: true,
      });
    }
  }

  // 国民の休日 (Citizen's Holiday: a weekday sandwiched between two national holidays)
  const allDates = Array.from(map.keys()).sort();
  for (let i = 0; i < allDates.length - 1; i++) {
    const [y1, m1, d1] = allDates[i].split("-").map(Number);
    const twoDaysLater = addDays(y1, m1, d1, 2);
    if (allDates[i + 1] === twoDaysLater) {
      const midIso = addDays(y1, m1, d1, 1);
      const [ym, mm, dm] = midIso.split("-").map(Number);
      const wd = new Date(Date.UTC(ym, mm - 1, dm)).getUTCDay();
      if (wd !== 0 && !map.has(midIso)) {
        pushHoliday(map, midIso, {
          region: "jp",
          name: "国民の休日",
          nameEn: "Citizen's Holiday",
          isPublicHoliday: true,
        });
      }
    }
  }

  return map;
}

function computeUsHolidays(year: number): Map<string, HolidayItem[]> {
  const map = new Map<string, HolidayItem[]>();
  const add = (m: number, d: number, name: string, nameEn: string, isPublicHoliday = true) => {
    pushHoliday(map, toIsoDate(year, m, d), { region: "us", name, nameEn, isPublicHoliday });
  };

  add(1, 1, "元旦", "New Year's Day");
  add(1, nthWeekdayOfMonth(year, 1, 1, 3), "马丁·路德·金日", "MLK Jr. Day");
  add(2, 14, "情人节", "Valentine's Day", false);
  add(2, nthWeekdayOfMonth(year, 2, 1, 3), "总统日", "Presidents' Day");
  const easter = getEasterSunday(year);
  add(easter.month, easter.day, "复活节", "Easter Sunday", false);
  add(5, nthWeekdayOfMonth(year, 5, 0, 2), "母亲节", "Mother's Day", false);
  add(5, nthWeekdayOfMonth(year, 5, 1, -1), "阵亡将士纪念日", "Memorial Day");
  if (year >= 2021) add(6, 19, "六月节", "Juneteenth");
  add(6, nthWeekdayOfMonth(year, 6, 0, 3), "父亲节", "Father's Day", false);
  add(7, 4, "美国独立日", "Independence Day");
  add(9, nthWeekdayOfMonth(year, 9, 1, 1), "美国劳动节", "Labor Day");
  add(10, nthWeekdayOfMonth(year, 10, 1, 2), "哥伦布日", "Columbus Day");
  add(10, 31, "万圣节", "Halloween", false);
  add(11, 11, "退伍军人节", "Veterans Day");
  add(11, nthWeekdayOfMonth(year, 11, 4, 4), "感恩节", "Thanksgiving");
  add(12, 25, "圣诞节", "Christmas Day");

  return map;
}

function computeEuHolidays(year: number): Map<string, HolidayItem[]> {
  const map = new Map<string, HolidayItem[]>();
  const addIso = (iso: string, name: string, nameEn: string, isPublicHoliday = true) => {
    pushHoliday(map, iso, { region: "eu", name, nameEn, isPublicHoliday });
  };
  const add = (m: number, d: number, name: string, nameEn: string, isPublicHoliday = true) => {
    addIso(toIsoDate(year, m, d), name, nameEn, isPublicHoliday);
  };

  const easter = getEasterSunday(year);
  add(1, 1, "元旦", "New Year's Day");
  addIso(addDays(year, easter.month, easter.day, -2), "耶稣受难日", "Good Friday");
  add(easter.month, easter.day, "复活节", "Easter Sunday");
  addIso(addDays(year, easter.month, easter.day, 1), "复活节星期一", "Easter Monday");
  add(5, 1, "国际劳动节", "Labour Day");
  add(5, 9, "欧洲日", "Europe Day", false);
  addIso(addDays(year, easter.month, easter.day, 39), "耶稣升天节", "Ascension Day");
  addIso(addDays(year, easter.month, easter.day, 50), "圣灵降临节星期一", "Whit Monday");
  add(7, 14, "法国国庆日", "Bastille Day (FR)", false);
  add(10, 3, "德国统一日", "German Unity Day (DE)", false);
  add(11, 1, "万圣节(诸圣节)", "All Saints' Day");
  add(11, 11, "停战纪念日", "Armistice Day", false);
  add(12, 25, "圣诞节", "Christmas Day");
  add(12, 26, "节礼日", "Boxing Day");

  return map;
}

function computeCnHolidays(year: number): Map<string, HolidayItem[]> {
  const map = new Map<string, HolidayItem[]>();
  const add = (m: number, d: number, name: string, nameEn: string, isPublicHoliday = true) => {
    pushHoliday(map, toIsoDate(year, m, d), { region: "cn", name, nameEn, isPublicHoliday });
  };

  // Fixed Gregorian holidays in China
  add(1, 1, "元旦", "New Year's Day", true);
  add(3, 8, "妇女节", "Women's Day", false);
  add(5, 1, "劳动节", "Labor Day", true);
  add(5, 4, "青年节", "Youth Day", false);
  add(6, 1, "儿童节", "Children's Day", false);
  add(9, 10, "教师节", "Teachers' Day", false);
  add(10, 1, "国庆节", "National Day", true);

  // Scan the year for Lunar traditional festivals & Qingming
  const totalDays = isLeapYear(year) ? 366 : 365;
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(year, 0, 1 + i, 12, 0, 0);
    const m = d.getMonth() + 1;
    const day = d.getDate();

    const term = getSolarTerm(year, m, day);
    if (term?.zh === "清明") {
      add(m, day, "清明节", "Qingming Festival", true);
    }

    const lunar = getLunarInfo(year, m, day);
    if (!lunar.isLeapMonth) {
      if (lunar.monthNum === 1 && lunar.dayNum === 1) {
        add(m, day, "春节", "Spring Festival", true);
        // Previous day is 除夕 (Chinese New Year's Eve)
        const eve = new Date(year, m - 1, day - 1, 12, 0, 0);
        if (eve.getFullYear() === year) {
          add(eve.getMonth() + 1, eve.getDate(), "除夕", "Chinese New Year's Eve", true);
        }
      } else if (lunar.monthNum === 1 && lunar.dayNum === 15) {
        add(m, day, "元宵节", "Lantern Festival", false);
      } else if (lunar.monthNum === 2 && lunar.dayNum === 2) {
        add(m, day, "龙抬头", "Dragon Head-Raising", false);
      } else if (lunar.monthNum === 5 && lunar.dayNum === 5) {
        add(m, day, "端午节", "Dragon Boat Festival", true);
      } else if (lunar.monthNum === 7 && lunar.dayNum === 7) {
        add(m, day, "七夕节", "Qixi Festival", false);
      } else if (lunar.monthNum === 7 && lunar.dayNum === 15) {
        add(m, day, "中元节", "Ghost Festival", false);
      } else if (lunar.monthNum === 8 && lunar.dayNum === 15) {
        add(m, day, "中秋节", "Mid-Autumn Festival", true);
      } else if (lunar.monthNum === 9 && lunar.dayNum === 9) {
        add(m, day, "重阳节", "Double Ninth Festival", false);
      } else if (lunar.monthNum === 12 && lunar.dayNum === 8) {
        add(m, day, "腊八节", "Laba Festival", false);
      }
    }
  }

  return map;
}

export function getYearHolidays(year: number, region: HolidayRegion): Map<string, HolidayItem[]> {
  const key = `${year}:${region}`;
  const cached = yearHolidayCache.get(key);
  if (cached) return cached;

  let result: Map<string, HolidayItem[]>;
  switch (region) {
    case "cn":
      result = computeCnHolidays(year);
      break;
    case "jp":
      result = computeJapaneseHolidays(year);
      break;
    case "us":
      result = computeUsHolidays(year);
      break;
    case "eu":
      result = computeEuHolidays(year);
      break;
  }

  yearHolidayCache.set(key, result);
  return result;
}

export function getDayDetails(
  year: number,
  month: number,
  day: number,
  enabledRegions: HolidayRegion[]
): DayDetails {
  const d = new Date(year, month - 1, day, 12, 0, 0);
  const isoDate = toIsoDate(year, month, day);
  const { week: isoWeek, weekYear: isoWeekYear } = getIsoWeek(year, month, day);
  const lunar = getLunarInfo(year, month, day);
  const moonPhase = getMoonPhase(year, month, day);
  const solarTerm = getSolarTerm(year, month, day);

  const holidays: HolidayItem[] = [];
  for (const region of enabledRegions) {
    const list = getYearHolidays(year, region).get(isoDate);
    if (list) holidays.push(...list);
  }

  const jpFmt = getJapaneseFmt();
  const islFmt = getIslamicFmt();
  const hebFmt = getHebrewFmt();

  return {
    year,
    month,
    day,
    isoDate,
    weekday: d.getDay(),
    dayOfYear: getDayOfYear(year, month, day),
    daysInYear: isLeapYear(year) ? 366 : 365,
    isoWeek,
    isoWeekYear,
    quarter: Math.floor((month - 1) / 3) + 1,
    lunar,
    moonPhase,
    solarTerm,
    japaneseEra: jpFmt ? jpFmt.format(d) : "",
    islamicDate: islFmt ? islFmt.format(d) : "",
    hebrewDate: hebFmt ? hebFmt.format(d) : "",
    holidays,
  };
}

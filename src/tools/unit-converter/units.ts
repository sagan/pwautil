import type { Locale } from "../../lib/i18n/translations";

export interface UnitDef {
  id: string;
  symbol: string;
  name: Record<Locale, string>;
  /** Linear factor to convert 1 unit -> base unit. Omitted for non-linear units. */
  factor?: number;
  /** Custom conversion to base unit (used for temperature, fuel economy, etc.) */
  toBase?: (value: number) => number;
  /** Custom conversion from base unit */
  fromBase?: (baseValue: number) => number;
  /** Optional group label for organizing units visually */
  group?: Record<Locale, string>;
}

export interface UnitCategory {
  id: string;
  name: Record<Locale, string>;
  defaultFrom: string;
  defaultTo: string;
  quickValues: number[];
  nonLinear?: boolean;
  units: UnitDef[];
}

const G_METRIC: Record<Locale, string> = { "zh-CN": "公制", en: "Metric" };
const G_IMPERIAL: Record<Locale, string> = { "zh-CN": "英制 / 美制", en: "Imperial / US" };
const G_US: Record<Locale, string> = { "zh-CN": "美制", en: "US Customary" };
const G_UK: Record<Locale, string> = { "zh-CN": "英制", en: "Imperial (UK)" };
const G_CHINESE: Record<Locale, string> = { "zh-CN": "市制 / 东亚", en: "Chinese / East Asian" };
const G_ASTRO: Record<Locale, string> = { "zh-CN": "天文", en: "Astronomical" };
const G_SI: Record<Locale, string> = { "zh-CN": "十进制 (SI, 1000)", en: "Decimal (SI, 1000)" };
const G_IEC: Record<Locale, string> = { "zh-CN": "二进制 (IEC, 1024)", en: "Binary (IEC, 1024)" };
const G_BITS: Record<Locale, string> = { "zh-CN": "比特率 (bps)", en: "Bit Rate (bps)" };
const G_BYTES: Record<Locale, string> = { "zh-CN": "字节率 (B/s)", en: "Byte Rate (B/s)" };

export const UNIT_CATEGORIES: UnitCategory[] = [
  {
    id: "length",
    name: { "zh-CN": "长度", en: "Length" },
    defaultFrom: "m",
    defaultTo: "ft",
    quickValues: [1, 10, 100, 1000],
    units: [
      { id: "km", symbol: "km", name: { "zh-CN": "千米 / 公里", en: "Kilometer" }, factor: 1000, group: G_METRIC },
      { id: "m", symbol: "m", name: { "zh-CN": "米", en: "Meter" }, factor: 1, group: G_METRIC },
      { id: "dm", symbol: "dm", name: { "zh-CN": "分米", en: "Decimeter" }, factor: 0.1, group: G_METRIC },
      { id: "cm", symbol: "cm", name: { "zh-CN": "厘米", en: "Centimeter" }, factor: 0.01, group: G_METRIC },
      { id: "mm", symbol: "mm", name: { "zh-CN": "毫米", en: "Millimeter" }, factor: 0.001, group: G_METRIC },
      { id: "um", symbol: "μm", name: { "zh-CN": "微米", en: "Micrometer" }, factor: 1e-6, group: G_METRIC },
      { id: "nm", symbol: "nm", name: { "zh-CN": "纳米", en: "Nanometer" }, factor: 1e-9, group: G_METRIC },
      { id: "mi", symbol: "mi", name: { "zh-CN": "英里", en: "Mile" }, factor: 1609.344, group: G_IMPERIAL },
      { id: "yd", symbol: "yd", name: { "zh-CN": "码", en: "Yard" }, factor: 0.9144, group: G_IMPERIAL },
      { id: "ft", symbol: "ft", name: { "zh-CN": "英尺", en: "Foot" }, factor: 0.3048, group: G_IMPERIAL },
      { id: "in", symbol: "in", name: { "zh-CN": "英寸", en: "Inch" }, factor: 0.0254, group: G_IMPERIAL },
      { id: "nmi", symbol: "nmi", name: { "zh-CN": "海里", en: "Nautical Mile" }, factor: 1852, group: G_IMPERIAL },
      { id: "li", symbol: "里", name: { "zh-CN": "市里", en: "Chinese Li" }, factor: 500, group: G_CHINESE },
      { id: "zhang", symbol: "丈", name: { "zh-CN": "市丈", en: "Chinese Zhang" }, factor: 10 / 3, group: G_CHINESE },
      { id: "chi", symbol: "尺", name: { "zh-CN": "市尺", en: "Chinese Chi" }, factor: 1 / 3, group: G_CHINESE },
      { id: "cun", symbol: "寸", name: { "zh-CN": "市寸", en: "Chinese Cun" }, factor: 1 / 30, group: G_CHINESE },
      { id: "au", symbol: "AU", name: { "zh-CN": "天文单位", en: "Astronomical Unit" }, factor: 149597870700, group: G_ASTRO },
      { id: "ly", symbol: "ly", name: { "zh-CN": "光年", en: "Light-year" }, factor: 9.4607304725808e15, group: G_ASTRO },
    ],
  },
  {
    id: "area",
    name: { "zh-CN": "面积", en: "Area" },
    defaultFrom: "m2",
    defaultTo: "ft2",
    quickValues: [1, 10, 100, 1000],
    units: [
      { id: "km2", symbol: "km²", name: { "zh-CN": "平方千米", en: "Square Kilometer" }, factor: 1e6, group: G_METRIC },
      { id: "ha", symbol: "ha", name: { "zh-CN": "公顷", en: "Hectare" }, factor: 1e4, group: G_METRIC },
      { id: "a", symbol: "a", name: { "zh-CN": "公亩", en: "Are" }, factor: 100, group: G_METRIC },
      { id: "m2", symbol: "m²", name: { "zh-CN": "平方米", en: "Square Meter" }, factor: 1, group: G_METRIC },
      { id: "dm2", symbol: "dm²", name: { "zh-CN": "平方分米", en: "Square Decimeter" }, factor: 0.01, group: G_METRIC },
      { id: "cm2", symbol: "cm²", name: { "zh-CN": "平方厘米", en: "Square Centimeter" }, factor: 1e-4, group: G_METRIC },
      { id: "mm2", symbol: "mm²", name: { "zh-CN": "平方毫米", en: "Square Millimeter" }, factor: 1e-6, group: G_METRIC },
      { id: "mi2", symbol: "mi²", name: { "zh-CN": "平方英里", en: "Square Mile" }, factor: 2589988.110336, group: G_IMPERIAL },
      { id: "ac", symbol: "ac", name: { "zh-CN": "英亩", en: "Acre" }, factor: 4046.8564224, group: G_IMPERIAL },
      { id: "yd2", symbol: "yd²", name: { "zh-CN": "平方码", en: "Square Yard" }, factor: 0.83612736, group: G_IMPERIAL },
      { id: "ft2", symbol: "ft²", name: { "zh-CN": "平方英尺", en: "Square Foot" }, factor: 0.09290304, group: G_IMPERIAL },
      { id: "in2", symbol: "in²", name: { "zh-CN": "平方英寸", en: "Square Inch" }, factor: 0.00064516, group: G_IMPERIAL },
      { id: "mu", symbol: "亩", name: { "zh-CN": "市亩", en: "Chinese Mu" }, factor: 2000 / 3, group: G_CHINESE },
      { id: "ping", symbol: "坪", name: { "zh-CN": "坪", en: "Ping / Tsubo" }, factor: 400 / 121, group: G_CHINESE },
    ],
  },
  {
    id: "volume",
    name: { "zh-CN": "体积", en: "Volume" },
    defaultFrom: "L",
    defaultTo: "gal_us",
    quickValues: [1, 10, 100, 1000],
    units: [
      { id: "m3", symbol: "m³", name: { "zh-CN": "立方米", en: "Cubic Meter" }, factor: 1, group: G_METRIC },
      { id: "dm3", symbol: "dm³", name: { "zh-CN": "立方分米", en: "Cubic Decimeter" }, factor: 1e-3, group: G_METRIC },
      { id: "cm3", symbol: "cm³", name: { "zh-CN": "立方厘米 (cc)", en: "Cubic Centimeter (cc)" }, factor: 1e-6, group: G_METRIC },
      { id: "mm3", symbol: "mm³", name: { "zh-CN": "立方毫米", en: "Cubic Millimeter" }, factor: 1e-9, group: G_METRIC },
      { id: "L", symbol: "L", name: { "zh-CN": "升", en: "Liter" }, factor: 1e-3, group: G_METRIC },
      { id: "dL", symbol: "dL", name: { "zh-CN": "分升", en: "Deciliter" }, factor: 1e-4, group: G_METRIC },
      { id: "cL", symbol: "cL", name: { "zh-CN": "厘升", en: "Centiliter" }, factor: 1e-5, group: G_METRIC },
      { id: "mL", symbol: "mL", name: { "zh-CN": "毫升", en: "Milliliter" }, factor: 1e-6, group: G_METRIC },
      { id: "gal_us", symbol: "gal (US)", name: { "zh-CN": "美制加仑", en: "US Gallon" }, factor: 0.003785411784, group: G_US },
      { id: "qt_us", symbol: "qt (US)", name: { "zh-CN": "美制夸脱", en: "US Quart" }, factor: 0.000946352946, group: G_US },
      { id: "pt_us", symbol: "pt (US)", name: { "zh-CN": "美制品脱", en: "US Pint" }, factor: 0.000473176473, group: G_US },
      { id: "cup_us", symbol: "cup", name: { "zh-CN": "美制杯", en: "US Cup" }, factor: 0.0002365882365, group: G_US },
      { id: "floz_us", symbol: "fl oz (US)", name: { "zh-CN": "美制液量盎司", en: "US Fluid Ounce" }, factor: 0.0000295735295625, group: G_US },
      { id: "tbsp_us", symbol: "tbsp", name: { "zh-CN": "美制汤匙", en: "US Tablespoon" }, factor: 0.00001478676478125, group: G_US },
      { id: "tsp_us", symbol: "tsp", name: { "zh-CN": "美制茶匙", en: "US Teaspoon" }, factor: 0.00000492892159375, group: G_US },
      { id: "gal_uk", symbol: "gal (UK)", name: { "zh-CN": "英制加仑", en: "Imperial Gallon" }, factor: 0.00454609, group: G_UK },
      { id: "floz_uk", symbol: "fl oz (UK)", name: { "zh-CN": "英制液量盎司", en: "Imperial Fluid Ounce" }, factor: 0.00454609 / 160, group: G_UK },
      { id: "ft3", symbol: "ft³", name: { "zh-CN": "立方英尺", en: "Cubic Foot" }, factor: 0.028316846592, group: G_IMPERIAL },
      { id: "in3", symbol: "in³", name: { "zh-CN": "立方英寸", en: "Cubic Inch" }, factor: 0.000016387064, group: G_IMPERIAL },
      { id: "bbl", symbol: "bbl", name: { "zh-CN": "石油桶", en: "Oil Barrel" }, factor: 0.158987294928, group: G_IMPERIAL },
    ],
  },
  {
    id: "temperature",
    name: { "zh-CN": "温度", en: "Temperature" },
    defaultFrom: "C",
    defaultTo: "F",
    quickValues: [-40, 0, 20, 37, 100],
    nonLinear: true,
    units: [
      {
        id: "C",
        symbol: "°C",
        name: { "zh-CN": "摄氏度", en: "Celsius" },
        toBase: (v) => v + 273.15,
        fromBase: (v) => v - 273.15,
      },
      {
        id: "F",
        symbol: "°F",
        name: { "zh-CN": "华氏度", en: "Fahrenheit" },
        toBase: (v) => ((v - 32) * 5) / 9 + 273.15,
        fromBase: (v) => ((v - 273.15) * 9) / 5 + 32,
      },
      {
        id: "K",
        symbol: "K",
        name: { "zh-CN": "开尔文", en: "Kelvin" },
        toBase: (v) => v,
        fromBase: (v) => v,
      },
      {
        id: "R",
        symbol: "°R",
        name: { "zh-CN": "兰氏度", en: "Rankine" },
        toBase: (v) => (v * 5) / 9,
        fromBase: (v) => (v * 9) / 5,
      },
    ],
  },
  {
    id: "mass",
    name: { "zh-CN": "质量 / 重量", en: "Mass / Weight" },
    defaultFrom: "kg",
    defaultTo: "lb",
    quickValues: [1, 10, 100, 1000],
    units: [
      { id: "t", symbol: "t", name: { "zh-CN": "公吨", en: "Metric Ton" }, factor: 1000, group: G_METRIC },
      { id: "kg", symbol: "kg", name: { "zh-CN": "千克 / 公斤", en: "Kilogram" }, factor: 1, group: G_METRIC },
      { id: "g", symbol: "g", name: { "zh-CN": "克", en: "Gram" }, factor: 1e-3, group: G_METRIC },
      { id: "mg", symbol: "mg", name: { "zh-CN": "毫克", en: "Milligram" }, factor: 1e-6, group: G_METRIC },
      { id: "ug", symbol: "μg", name: { "zh-CN": "微克", en: "Microgram" }, factor: 1e-9, group: G_METRIC },
      { id: "lb", symbol: "lb", name: { "zh-CN": "磅", en: "Pound" }, factor: 0.45359237, group: G_IMPERIAL },
      { id: "oz", symbol: "oz", name: { "zh-CN": "盎司", en: "Ounce" }, factor: 0.45359237 / 16, group: G_IMPERIAL },
      { id: "st", symbol: "st", name: { "zh-CN": "英石", en: "Stone" }, factor: 0.45359237 * 14, group: G_IMPERIAL },
      { id: "ton_us", symbol: "sh tn", name: { "zh-CN": "美吨 / 短吨", en: "US Short Ton" }, factor: 0.45359237 * 2000, group: G_IMPERIAL },
      { id: "ton_uk", symbol: "lg tn", name: { "zh-CN": "英吨 / 长吨", en: "UK Long Ton" }, factor: 0.45359237 * 2240, group: G_IMPERIAL },
      { id: "ct", symbol: "ct", name: { "zh-CN": "克拉", en: "Carat" }, factor: 0.0002, group: G_METRIC },
      { id: "jin", symbol: "斤", name: { "zh-CN": "市斤", en: "Chinese Jin" }, factor: 0.5, group: G_CHINESE },
      { id: "liang", symbol: "两", name: { "zh-CN": "市两", en: "Chinese Liang" }, factor: 0.05, group: G_CHINESE },
      { id: "qian", symbol: "钱", name: { "zh-CN": "市钱", en: "Chinese Qian" }, factor: 0.005, group: G_CHINESE },
    ],
  },
  {
    id: "speed",
    name: { "zh-CN": "速度", en: "Speed" },
    defaultFrom: "kmh",
    defaultTo: "mph",
    quickValues: [1, 10, 60, 100, 120],
    units: [
      { id: "mps", symbol: "m/s", name: { "zh-CN": "米/秒", en: "Meters per second" }, factor: 1 },
      { id: "kmh", symbol: "km/h", name: { "zh-CN": "千米/时", en: "Kilometers per hour" }, factor: 1 / 3.6 },
      { id: "mph", symbol: "mph", name: { "zh-CN": "英里/时", en: "Miles per hour" }, factor: 1609.344 / 3600 },
      { id: "kn", symbol: "kn", name: { "zh-CN": "节", en: "Knot" }, factor: 1852 / 3600 },
      { id: "fps", symbol: "ft/s", name: { "zh-CN": "英尺/秒", en: "Feet per second" }, factor: 0.3048 },
      { id: "mach", symbol: "Ma", name: { "zh-CN": "马赫 (海平面)", en: "Mach (sea level)" }, factor: 340.29 },
      { id: "c", symbol: "c", name: { "zh-CN": "光速", en: "Speed of light" }, factor: 299792458 },
    ],
  },
  {
    id: "time",
    name: { "zh-CN": "时间", en: "Time" },
    defaultFrom: "h",
    defaultTo: "min",
    quickValues: [1, 24, 60, 365],
    units: [
      { id: "ns", symbol: "ns", name: { "zh-CN": "纳秒", en: "Nanosecond" }, factor: 1e-9 },
      { id: "us", symbol: "μs", name: { "zh-CN": "微秒", en: "Microsecond" }, factor: 1e-6 },
      { id: "ms", symbol: "ms", name: { "zh-CN": "毫秒", en: "Millisecond" }, factor: 1e-3 },
      { id: "s", symbol: "s", name: { "zh-CN": "秒", en: "Second" }, factor: 1 },
      { id: "min", symbol: "min", name: { "zh-CN": "分钟", en: "Minute" }, factor: 60 },
      { id: "h", symbol: "h", name: { "zh-CN": "小时", en: "Hour" }, factor: 3600 },
      { id: "d", symbol: "d", name: { "zh-CN": "天", en: "Day" }, factor: 86400 },
      { id: "wk", symbol: "wk", name: { "zh-CN": "周", en: "Week" }, factor: 604800 },
      { id: "mo", symbol: "mo", name: { "zh-CN": "月 (平均)", en: "Month (avg)" }, factor: 2629746 },
      { id: "yr", symbol: "yr", name: { "zh-CN": "年 (365天)", en: "Year (365 d)" }, factor: 31536000 },
      { id: "century", symbol: "c.", name: { "zh-CN": "世纪", en: "Century" }, factor: 3155760000 },
    ],
  },
  {
    id: "data",
    name: { "zh-CN": "数据存储", en: "Data Storage" },
    defaultFrom: "GB",
    defaultTo: "GiB",
    quickValues: [1, 64, 256, 1000, 1024],
    units: [
      { id: "bit", symbol: "b", name: { "zh-CN": "比特 / 位", en: "Bit" }, factor: 0.125, group: G_SI },
      { id: "B", symbol: "B", name: { "zh-CN": "字节", en: "Byte" }, factor: 1, group: G_SI },
      { id: "KB", symbol: "KB", name: { "zh-CN": "千字节 (10³)", en: "Kilobyte (10³)" }, factor: 1e3, group: G_SI },
      { id: "MB", symbol: "MB", name: { "zh-CN": "兆字节 (10⁶)", en: "Megabyte (10⁶)" }, factor: 1e6, group: G_SI },
      { id: "GB", symbol: "GB", name: { "zh-CN": "吉字节 (10⁹)", en: "Gigabyte (10⁹)" }, factor: 1e9, group: G_SI },
      { id: "TB", symbol: "TB", name: { "zh-CN": "太字节 (10¹²)", en: "Terabyte (10¹²)" }, factor: 1e12, group: G_SI },
      { id: "PB", symbol: "PB", name: { "zh-CN": "拍字节 (10¹⁵)", en: "Petabyte (10¹⁵)" }, factor: 1e15, group: G_SI },
      { id: "KiB", symbol: "KiB", name: { "zh-CN": "二进制千字节 (2¹⁰)", en: "Kibibyte (2¹⁰)" }, factor: 1024, group: G_IEC },
      { id: "MiB", symbol: "MiB", name: { "zh-CN": "二进制兆字节 (2²⁰)", en: "Mebibyte (2²⁰)" }, factor: 1024 ** 2, group: G_IEC },
      { id: "GiB", symbol: "GiB", name: { "zh-CN": "二进制吉字节 (2³⁰)", en: "Gibibyte (2³⁰)" }, factor: 1024 ** 3, group: G_IEC },
      { id: "TiB", symbol: "TiB", name: { "zh-CN": "二进制太字节 (2⁴⁰)", en: "Tebibyte (2⁴⁰)" }, factor: 1024 ** 4, group: G_IEC },
      { id: "PiB", symbol: "PiB", name: { "zh-CN": "二进制拍字节 (2⁵⁰)", en: "Pebibyte (2⁵⁰)" }, factor: 1024 ** 5, group: G_IEC },
    ],
  },
  {
    id: "data-rate",
    name: { "zh-CN": "传输速率", en: "Data Rate" },
    defaultFrom: "Mbps",
    defaultTo: "MBps",
    quickValues: [10, 100, 500, 1000],
    units: [
      { id: "bps", symbol: "bps", name: { "zh-CN": "比特/秒", en: "Bits per second" }, factor: 1, group: G_BITS },
      { id: "Kbps", symbol: "Kbps", name: { "zh-CN": "千比特/秒", en: "Kilobits per second" }, factor: 1e3, group: G_BITS },
      { id: "Mbps", symbol: "Mbps", name: { "zh-CN": "兆比特/秒", en: "Megabits per second" }, factor: 1e6, group: G_BITS },
      { id: "Gbps", symbol: "Gbps", name: { "zh-CN": "吉比特/秒", en: "Gigabits per second" }, factor: 1e9, group: G_BITS },
      { id: "Tbps", symbol: "Tbps", name: { "zh-CN": "太比特/秒", en: "Terabits per second" }, factor: 1e12, group: G_BITS },
      { id: "Bps", symbol: "B/s", name: { "zh-CN": "字节/秒", en: "Bytes per second" }, factor: 8, group: G_BYTES },
      { id: "KBps", symbol: "KB/s", name: { "zh-CN": "千字节/秒 (10³)", en: "Kilobytes per second" }, factor: 8e3, group: G_BYTES },
      { id: "MBps", symbol: "MB/s", name: { "zh-CN": "兆字节/秒 (10⁶)", en: "Megabytes per second" }, factor: 8e6, group: G_BYTES },
      { id: "GBps", symbol: "GB/s", name: { "zh-CN": "吉字节/秒 (10⁹)", en: "Gigabytes per second" }, factor: 8e9, group: G_BYTES },
      { id: "KiBps", symbol: "KiB/s", name: { "zh-CN": "二进制千字节/秒", en: "Kibibytes per second" }, factor: 8 * 1024, group: G_BYTES },
      { id: "MiBps", symbol: "MiB/s", name: { "zh-CN": "二进制兆字节/秒", en: "Mebibytes per second" }, factor: 8 * 1024 ** 2, group: G_BYTES },
      { id: "GiBps", symbol: "GiB/s", name: { "zh-CN": "二进制吉字节/秒", en: "Gibibytes per second" }, factor: 8 * 1024 ** 3, group: G_BYTES },
    ],
  },
  {
    id: "pressure",
    name: { "zh-CN": "压强", en: "Pressure" },
    defaultFrom: "atm",
    defaultTo: "kPa",
    quickValues: [1, 10, 100, 101.325],
    units: [
      { id: "Pa", symbol: "Pa", name: { "zh-CN": "帕斯卡", en: "Pascal" }, factor: 1 },
      { id: "kPa", symbol: "kPa", name: { "zh-CN": "千帕", en: "Kilopascal" }, factor: 1e3 },
      { id: "MPa", symbol: "MPa", name: { "zh-CN": "兆帕", en: "Megapascal" }, factor: 1e6 },
      { id: "bar", symbol: "bar", name: { "zh-CN": "巴", en: "Bar" }, factor: 1e5 },
      { id: "mbar", symbol: "mbar", name: { "zh-CN": "毫巴 / 百帕", en: "Millibar / hPa" }, factor: 100 },
      { id: "atm", symbol: "atm", name: { "zh-CN": "标准大气压", en: "Atmosphere" }, factor: 101325 },
      { id: "psi", symbol: "psi", name: { "zh-CN": "磅/平方英寸", en: "Pound per sq inch" }, factor: 6894.757293168361 },
      { id: "mmHg", symbol: "mmHg", name: { "zh-CN": "毫米汞柱 / 托", en: "mmHg / Torr" }, factor: 133.322387415 },
    ],
  },
  {
    id: "energy",
    name: { "zh-CN": "能量 / 热量", en: "Energy" },
    defaultFrom: "kcal",
    defaultTo: "kJ",
    quickValues: [1, 100, 1000, 2000],
    units: [
      { id: "J", symbol: "J", name: { "zh-CN": "焦耳", en: "Joule" }, factor: 1 },
      { id: "kJ", symbol: "kJ", name: { "zh-CN": "千焦", en: "Kilojoule" }, factor: 1e3 },
      { id: "MJ", symbol: "MJ", name: { "zh-CN": "兆焦", en: "Megajoule" }, factor: 1e6 },
      { id: "cal", symbol: "cal", name: { "zh-CN": "卡路里", en: "Calorie" }, factor: 4.184 },
      { id: "kcal", symbol: "kcal", name: { "zh-CN": "千卡 / 大卡", en: "Kilocalorie" }, factor: 4184 },
      { id: "Wh", symbol: "Wh", name: { "zh-CN": "瓦时", en: "Watt-hour" }, factor: 3600 },
      { id: "kWh", symbol: "kWh", name: { "zh-CN": "千瓦时 / 度", en: "Kilowatt-hour" }, factor: 3.6e6 },
      { id: "eV", symbol: "eV", name: { "zh-CN": "电子伏特", en: "Electronvolt" }, factor: 1.602176634e-19 },
      { id: "BTU", symbol: "BTU", name: { "zh-CN": "英热单位", en: "British Thermal Unit" }, factor: 1055.05585262 },
    ],
  },
  {
    id: "power",
    name: { "zh-CN": "功率", en: "Power" },
    defaultFrom: "kW",
    defaultTo: "hp",
    quickValues: [1, 10, 100, 1000],
    units: [
      { id: "W", symbol: "W", name: { "zh-CN": "瓦特", en: "Watt" }, factor: 1 },
      { id: "kW", symbol: "kW", name: { "zh-CN": "千瓦", en: "Kilowatt" }, factor: 1e3 },
      { id: "MW", symbol: "MW", name: { "zh-CN": "兆瓦", en: "Megawatt" }, factor: 1e6 },
      { id: "GW", symbol: "GW", name: { "zh-CN": "吉瓦", en: "Gigawatt" }, factor: 1e9 },
      { id: "PS", symbol: "PS", name: { "zh-CN": "公制马力", en: "Metric Horsepower" }, factor: 735.49875 },
      { id: "hp", symbol: "hp", name: { "zh-CN": "英制马力", en: "Mechanical Horsepower" }, factor: 745.6998715822702 },
      { id: "BTUh", symbol: "BTU/h", name: { "zh-CN": "英热单位/时", en: "BTU per hour" }, factor: 1055.05585262 / 3600 },
    ],
  },
  {
    id: "angle",
    name: { "zh-CN": "角度", en: "Angle" },
    defaultFrom: "deg",
    defaultTo: "rad",
    quickValues: [30, 45, 90, 180, 360],
    units: [
      { id: "deg", symbol: "°", name: { "zh-CN": "度", en: "Degree" }, factor: 1 },
      { id: "rad", symbol: "rad", name: { "zh-CN": "弧度", en: "Radian" }, factor: 180 / Math.PI },
      { id: "grad", symbol: "grad", name: { "zh-CN": "百分度", en: "Gradian" }, factor: 0.9 },
      { id: "arcmin", symbol: "′", name: { "zh-CN": "角分", en: "Arcminute" }, factor: 1 / 60 },
      { id: "arcsec", symbol: "″", name: { "zh-CN": "角秒", en: "Arcsecond" }, factor: 1 / 3600 },
      { id: "rev", symbol: "rev", name: { "zh-CN": "圈 / 转", en: "Revolution" }, factor: 360 },
    ],
  },
  {
    id: "frequency",
    name: { "zh-CN": "频率", en: "Frequency" },
    defaultFrom: "MHz",
    defaultTo: "GHz",
    quickValues: [1, 60, 100, 1000],
    units: [
      { id: "Hz", symbol: "Hz", name: { "zh-CN": "赫兹", en: "Hertz" }, factor: 1 },
      { id: "kHz", symbol: "kHz", name: { "zh-CN": "千赫", en: "Kilohertz" }, factor: 1e3 },
      { id: "MHz", symbol: "MHz", name: { "zh-CN": "兆赫", en: "Megahertz" }, factor: 1e6 },
      { id: "GHz", symbol: "GHz", name: { "zh-CN": "吉赫", en: "Gigahertz" }, factor: 1e9 },
      { id: "RPM", symbol: "RPM", name: { "zh-CN": "转/分钟", en: "Revolutions per min" }, factor: 1 / 60 },
    ],
  },
  {
    id: "force",
    name: { "zh-CN": "力", en: "Force" },
    defaultFrom: "N",
    defaultTo: "kgf",
    quickValues: [1, 10, 100, 1000],
    units: [
      { id: "N", symbol: "N", name: { "zh-CN": "牛顿", en: "Newton" }, factor: 1 },
      { id: "kN", symbol: "kN", name: { "zh-CN": "千牛", en: "Kilonewton" }, factor: 1e3 },
      { id: "dyn", symbol: "dyn", name: { "zh-CN": "达因", en: "Dyne" }, factor: 1e-5 },
      { id: "kgf", symbol: "kgf", name: { "zh-CN": "千克力", en: "Kilogram-force" }, factor: 9.80665 },
      { id: "lbf", symbol: "lbf", name: { "zh-CN": "磅力", en: "Pound-force" }, factor: 4.4482216152605 },
    ],
  },
  {
    id: "fuel",
    name: { "zh-CN": "油耗", en: "Fuel Economy" },
    defaultFrom: "L100km",
    defaultTo: "mpg_us",
    quickValues: [5, 6.5, 8, 10, 30],
    nonLinear: true,
    units: [
      {
        id: "L100km",
        symbol: "L/100km",
        name: { "zh-CN": "升/百公里", en: "Liters per 100 km" },
        toBase: (v) => (v === 0 ? NaN : 100 / v),
        fromBase: (v) => (v === 0 ? NaN : 100 / v),
      },
      {
        id: "kmL",
        symbol: "km/L",
        name: { "zh-CN": "千米/升", en: "Kilometers per liter" },
        toBase: (v) => v,
        fromBase: (v) => v,
      },
      {
        id: "mpg_us",
        symbol: "mpg (US)",
        name: { "zh-CN": "英里/美制加仑", en: "Miles per US gallon" },
        toBase: (v) => v * (1.609344 / 3.785411784),
        fromBase: (v) => v * (3.785411784 / 1.609344),
      },
      {
        id: "mpg_uk",
        symbol: "mpg (UK)",
        name: { "zh-CN": "英里/英制加仑", en: "Miles per UK gallon" },
        toBase: (v) => v * (1.609344 / 4.54609),
        fromBase: (v) => v * (4.54609 / 1.609344),
      },
    ],
  },
];

export function getUnitCategory(categoryId: string): UnitCategory {
  return UNIT_CATEGORIES.find((c) => c.id === categoryId) ?? UNIT_CATEGORIES[0];
}

export function getUnit(category: UnitCategory, unitId: string): UnitDef {
  return category.units.find((u) => u.id === unitId) ?? category.units[0];
}

export function convertUnit(value: number, from: UnitDef, to: UnitDef): number {
  if (!Number.isFinite(value)) return NaN;
  if (from.id === to.id) return value;

  const base = from.toBase ? from.toBase(value) : value * (from.factor ?? 1);
  if (!Number.isFinite(base)) return NaN;

  return to.fromBase ? to.fromBase(base) : base / (to.factor ?? 1);
}

/**
 * Format a numeric value cleanly without floating-point noise.
 * precision: "auto" or a fixed decimal count ("2", "4", "6", "8").
 */
export function formatValue(value: number, precision: string = "auto", useGrouping = false): string {
  if (!Number.isFinite(value)) return "—";
  if (Object.is(value, -0) || value === 0) return "0";

  const abs = Math.abs(value);

  if (precision !== "auto") {
    const digits = Number(precision);
    if (Number.isInteger(digits) && digits >= 0 && digits <= 12) {
      if (abs >= 1e15 || (abs > 0 && abs < Math.pow(10, -(digits + 2)))) {
        return value.toExponential(Math.min(digits, 8)).replace(/\.?0+e/, "e");
      }
      const fixed = value.toFixed(digits);
      return useGrouping ? addGrouping(fixed) : fixed;
    }
  }

  // Auto precision
  if (abs >= 1e12 || abs < 1e-6) {
    return value.toExponential(6).replace(/\.?0+e/, "e");
  }

  // Round to 10 significant digits to eliminate IEEE-754 artifacts like 0.30000000000000004
  const rounded = Number(value.toPrecision(10));
  let str = String(rounded);

  // Convert small scientific notation from Number.prototype.toString if still within [1e-6, 1e12)
  if (str.includes("e") || str.includes("E")) {
    str = rounded.toFixed(10).replace(/\.?0+$/, "");
  }

  return useGrouping ? addGrouping(str) : str;
}

function addGrouping(numStr: string): string {
  if (numStr.includes("e") || numStr.includes("E")) return numStr;
  const neg = numStr.startsWith("-");
  const body = neg ? numStr.slice(1) : numStr;
  const [intPart, decPart] = body.split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + grouped + (decPart !== undefined ? `.${decPart}` : "");
}

/**
 * Generate a human-readable conversion formula between two units.
 */
export function getFormulaText(category: UnitCategory, from: UnitDef, to: UnitDef): string {
  if (from.id === to.id) {
    return `1 ${from.symbol} = 1 ${to.symbol}`;
  }

  if (category.id === "temperature") {
    const pair = `${from.id}->${to.id}`;
    switch (pair) {
      case "C->F":
        return "°F = °C × 9/5 + 32";
      case "F->C":
        return "°C = (°F − 32) × 5/9";
      case "C->K":
        return "K = °C + 273.15";
      case "K->C":
        return "°C = K − 273.15";
      case "F->K":
        return "K = (°F − 32) × 5/9 + 273.15";
      case "K->F":
        return "°F = (K − 273.15) × 9/5 + 32";
      case "C->R":
        return "°R = (°C + 273.15) × 9/5";
      case "R->C":
        return "°C = °R × 5/9 − 273.15";
      case "F->R":
        return "°R = °F + 459.67";
      case "R->F":
        return "°F = °R − 459.67";
      case "K->R":
        return "°R = K × 9/5";
      case "R->K":
        return "K = °R × 5/9";
    }
  }

  if (category.id === "fuel") {
    if (from.id === "L100km" && to.id === "kmL") return "km/L = 100 ÷ (L/100km)";
    if (from.id === "kmL" && to.id === "L100km") return "L/100km = 100 ÷ (km/L)";
    if (from.id === "L100km" && to.id === "mpg_us") return "mpg (US) ≈ 235.214583 ÷ (L/100km)";
    if (from.id === "mpg_us" && to.id === "L100km") return "L/100km ≈ 235.214583 ÷ mpg (US)";
    if (from.id === "L100km" && to.id === "mpg_uk") return "mpg (UK) ≈ 282.480936 ÷ (L/100km)";
    if (from.id === "mpg_uk" && to.id === "L100km") return "L/100km ≈ 282.480936 ÷ mpg (UK)";
  }

  const ratio = convertUnit(1, from, to);
  return `1 ${from.symbol} = ${formatValue(ratio, "auto", false)} ${to.symbol}`;
}

export interface UnitSearchHit {
  category: UnitCategory;
  unit: UnitDef;
}

export function searchAllUnits(query: string): UnitSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: UnitSearchHit[] = [];
  for (const cat of UNIT_CATEGORIES) {
    const catMatch =
      cat.id.toLowerCase().includes(q) ||
      cat.name["zh-CN"].toLowerCase().includes(q) ||
      cat.name.en.toLowerCase().includes(q);
    for (const unit of cat.units) {
      if (
        catMatch ||
        unit.id.toLowerCase().includes(q) ||
        unit.symbol.toLowerCase().includes(q) ||
        unit.name["zh-CN"].toLowerCase().includes(q) ||
        unit.name.en.toLowerCase().includes(q)
      ) {
        hits.push({ category: cat, unit });
      }
    }
  }
  return hits;
}

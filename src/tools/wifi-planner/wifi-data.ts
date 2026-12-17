export type WifiBand = "2.4g" | "5g" | "6g";
export type ChannelWidth = 20 | 40 | 80 | 160 | 320;

export interface ChannelInfo {
  channel: number;
  centerMhz: number;
  band: WifiBand;
  subBand: string;
  /** True if this channel is a Preferred Scanning Channel (6 GHz) */
  isPsc?: boolean;
  /** True if this channel is a Weather Radar / TDWR channel (5 GHz 120-128) */
  isWeatherRadar?: boolean;
}

export interface CountryRegDomain {
  code: string;
  flag: string;
  nameZh: string;
  nameEn: string;
  region: string;
  /** Allowed 2.4 GHz channels */
  ch24: number[];
  /** Allowed 5 GHz channels */
  ch5: number[];
  /** DFS channels in 5 GHz for this country */
  dfs5: number[];
  /** Allowed 6 GHz channels (empty if 6 GHz WiFi is not authorized) */
  ch6: number[];
  /** Optional regulatory note */
  noteZh?: string;
  noteEn?: string;
}

export interface OccupiedRange {
  band: WifiBand;
  primaryChannel: number;
  widthMhz: ChannelWidth;
  startMhz: number;
  endMhz: number;
  /** All 20 MHz constituent channels covered (for 5G/6G) or primary+secondary (for 2.4G) */
  channels: number[];
  /** Whether any constituent channel is DFS in the given country */
  usesDfs: boolean;
  /** Whether any constituent channel is Weather Radar (TDWR) */
  usesWeatherRadar: boolean;
  /** Whether the entire block is legal in the given country */
  isAllowed: boolean;
  /** Channels within the block that are disallowed in the country */
  disallowedChannels: number[];
}

export const BAND_WIDTHS: Record<WifiBand, ChannelWidth[]> = {
  "2.4g": [20, 40],
  "5g": [20, 40, 80, 160],
  "6g": [20, 40, 80, 160, 320],
};

// --- 2.4 GHz Channels (1..14) ---
export const CHANNELS_24G: ChannelInfo[] = Array.from({ length: 14 }, (_, idx) => {
  const ch = idx + 1;
  return {
    channel: ch,
    centerMhz: ch === 14 ? 2484 : 2407 + ch * 5,
    band: "2.4g",
    subBand: "ISM 2.4G",
  };
});

// --- 5 GHz Channels (U-NII-1, U-NII-2A, U-NII-2C, U-NII-3) ---
const CH5_UNII1 = [36, 40, 44, 48];
const CH5_UNII2A = [52, 56, 60, 64];
const CH5_UNII2C = [100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144];
const CH5_UNII3 = [149, 153, 157, 161, 165];
const WEATHER_RADAR_5G = new Set([120, 124, 128]);

export const CHANNELS_5G: ChannelInfo[] = [
  ...CH5_UNII1.map((ch) => ({ channel: ch, centerMhz: 5000 + ch * 5, band: "5g" as const, subBand: "U-NII-1" })),
  ...CH5_UNII2A.map((ch) => ({ channel: ch, centerMhz: 5000 + ch * 5, band: "5g" as const, subBand: "U-NII-2A" })),
  ...CH5_UNII2C.map((ch) => ({
    channel: ch,
    centerMhz: 5000 + ch * 5,
    band: "5g" as const,
    subBand: "U-NII-2C",
    isWeatherRadar: WEATHER_RADAR_5G.has(ch),
  })),
  ...CH5_UNII3.map((ch) => ({ channel: ch, centerMhz: 5000 + ch * 5, band: "5g" as const, subBand: "U-NII-3" })),
];

// --- 6 GHz Channels (1, 5, 9, ..., 233 -> 59 channels, 5955..7115 MHz) ---
const PSC_6G = new Set([5, 21, 37, 53, 69, 85, 101, 117, 133, 149, 165, 181, 197, 213, 229]);

function get6gSubBand(ch: number): string {
  if (ch <= 93) return "U-NII-5";
  if (ch <= 117) return "U-NII-6";
  if (ch <= 185) return "U-NII-7";
  return "U-NII-8";
}

export const CHANNELS_6G: ChannelInfo[] = Array.from({ length: 59 }, (_, idx) => {
  const ch = 1 + idx * 4;
  return {
    channel: ch,
    centerMhz: 5950 + ch * 5,
    band: "6g",
    subBand: get6gSubBand(ch),
    isPsc: PSC_6G.has(ch),
  };
});

export function getBandChannels(band: WifiBand): ChannelInfo[] {
  if (band === "2.4g") return CHANNELS_24G;
  if (band === "5g") return CHANNELS_5G;
  return CHANNELS_6G;
}

// --- 5 GHz IEEE 802.11 Bonding Groups ---
const BLOCKS_5G_40: number[][] = [
  [36, 40],
  [44, 48],
  [52, 56],
  [60, 64],
  [100, 104],
  [108, 112],
  [116, 120],
  [124, 128],
  [132, 136],
  [140, 144],
  [149, 153],
  [157, 161],
];

const BLOCKS_5G_80: number[][] = [
  [36, 40, 44, 48],
  [52, 56, 60, 64],
  [100, 104, 108, 112],
  [116, 120, 124, 128],
  [132, 136, 140, 144],
  [149, 153, 157, 161],
];

const BLOCKS_5G_160: number[][] = [
  [36, 40, 44, 48, 52, 56, 60, 64],
  [100, 104, 108, 112, 116, 120, 124, 128],
];

// --- 6 GHz IEEE 802.11ax/be Bonding Groups ---
function buildContiguousBlocks(channels: number[], groupSize: number): number[][] {
  const blocks: number[][] = [];
  for (let i = 0; i + groupSize <= channels.length; i += groupSize) {
    blocks.push(channels.slice(i, i + groupSize));
  }
  return blocks;
}

const ALL_6G_NUMS = CHANNELS_6G.map((c) => c.channel);
const BLOCKS_6G_40 = buildContiguousBlocks(ALL_6G_NUMS, 2);
const BLOCKS_6G_80 = buildContiguousBlocks(ALL_6G_NUMS, 4);
const BLOCKS_6G_160 = buildContiguousBlocks(ALL_6G_NUMS, 8);
const BLOCKS_6G_320 = buildContiguousBlocks(ALL_6G_NUMS, 16); // 320-1: 1-61, 65-125, 129-189

export function getBondingBlock(band: WifiBand, primaryChannel: number, widthMhz: ChannelWidth): number[] {
  if (band === "2.4g") {
    if (widthMhz === 40 && primaryChannel <= 13) {
      const secondary = primaryChannel <= 7 ? primaryChannel + 4 : primaryChannel - 4;
      const lo = Math.min(primaryChannel, secondary);
      const hi = Math.max(primaryChannel, secondary);
      const list: number[] = [];
      for (let c = lo; c <= hi; c++) list.push(c);
      return list;
    }
    return [primaryChannel];
  }

  if (band === "5g") {
    if (widthMhz === 40) {
      return BLOCKS_5G_40.find((b) => b.includes(primaryChannel)) ?? [primaryChannel];
    }
    if (widthMhz === 80) {
      return BLOCKS_5G_80.find((b) => b.includes(primaryChannel)) ?? [primaryChannel];
    }
    if (widthMhz === 160) {
      return BLOCKS_5G_160.find((b) => b.includes(primaryChannel)) ?? [primaryChannel];
    }
    return [primaryChannel];
  }

  // 6 GHz
  if (widthMhz === 40) {
    return BLOCKS_6G_40.find((b) => b.includes(primaryChannel)) ?? [primaryChannel];
  }
  if (widthMhz === 80) {
    return BLOCKS_6G_80.find((b) => b.includes(primaryChannel)) ?? [primaryChannel];
  }
  if (widthMhz === 160) {
    return BLOCKS_6G_160.find((b) => b.includes(primaryChannel)) ?? [primaryChannel];
  }
  if (widthMhz === 320) {
    return BLOCKS_6G_320.find((b) => b.includes(primaryChannel)) ?? [primaryChannel];
  }
  return [primaryChannel];
}

// --- Country Regulatory Database ---
const CH24_1_11 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const CH24_1_13 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const CH24_1_14 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

const CH5_CN = [...CH5_UNII1, ...CH5_UNII2A, ...CH5_UNII3];
const CH5_US = [...CH5_UNII1, ...CH5_UNII2A, ...CH5_UNII2C, ...CH5_UNII3];
const CH5_JP = [...CH5_UNII1, ...CH5_UNII2A, ...CH5_UNII2C];
const CH5_EU = [...CH5_UNII1, ...CH5_UNII2A, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140];
const CH5_AU = [...CH5_UNII1, ...CH5_UNII2A, 100, 104, 108, 112, 116, 132, 136, 140, 144, ...CH5_UNII3];
const CH5_RU = [...CH5_UNII1, ...CH5_UNII2A, 132, 136, 140, 149, 153, 157, 161, 165];
const CH5_IN = [...CH5_UNII1, ...CH5_UNII2A, ...CH5_UNII3];

const DFS_CN = [...CH5_UNII2A];
const DFS_US = [...CH5_UNII2A, ...CH5_UNII2C];
const DFS_JP = [...CH5_UNII2A, ...CH5_UNII2C];
const DFS_EU = [...CH5_UNII2A, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140];
const DFS_AU = [...CH5_UNII2A, 100, 104, 108, 112, 116, 132, 136, 140, 144];
const DFS_RU = [...CH5_UNII2A, 132, 136, 140];

const CH6_NONE: number[] = [];
const CH6_LOWER = ALL_6G_NUMS.filter((c) => c <= 93); // 5925-6425 MHz (U-NII-5)
const CH6_FULL = [...ALL_6G_NUMS]; // 5925-7125 MHz (U-NII-5..8)

export const QUICK_COUNTRY_CODES = ["CN", "US", "JP", "DE", "GB", "AU"] as const;

export const COUNTRIES: CountryRegDomain[] = [
  {
    code: "CN",
    flag: "🇨🇳",
    nameZh: "中国",
    nameEn: "China",
    region: "SRRC",
    ch24: CH24_1_13,
    ch5: CH5_CN,
    dfs5: DFS_CN,
    ch6: CH6_NONE,
    noteZh: "5 GHz 仅开放 36–64（52–64 为 DFS）与 149–165；6 GHz 暂未开放 Wi-Fi",
    noteEn: "5 GHz allows 36–64 (52–64 DFS) & 149–165; 6 GHz not allocated for Wi-Fi",
  },
  {
    code: "US",
    flag: "🇺🇸",
    nameZh: "美国",
    nameEn: "United States",
    region: "FCC",
    ch24: CH24_1_11,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_FULL,
    noteZh: "2.4 GHz 开放 1–11；5 GHz 全频段开放（52–144 为 DFS）；6 GHz 全频段 1200 MHz 开放",
    noteEn: "2.4 GHz Ch 1–11; full 5 GHz (52–144 DFS); full 1200 MHz 6 GHz band",
  },
  {
    code: "JP",
    flag: "🇯🇵",
    nameZh: "日本",
    nameEn: "Japan",
    region: "MIC / TELEC",
    ch24: CH24_1_14,
    ch5: CH5_JP,
    dfs5: DFS_JP,
    ch6: CH6_LOWER,
    noteZh: "2.4 GHz 含 Ch 14（仅 802.11b）；5 GHz 不开放 149–165；6 GHz 开放低频段 5925–6425 MHz",
    noteEn: "2.4 GHz incl. Ch 14 (11b only); 5 GHz excludes 149–165; 6 GHz lower 500 MHz",
  },
  {
    code: "DE",
    flag: "🇩🇪",
    nameZh: "德国",
    nameEn: "Germany",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
    noteZh: "ETSI 规范：5 GHz 开放 36–64、100–140（DFS）；6 GHz 开放低频段 5945–6425 MHz",
    noteEn: "ETSI: 5 GHz 36–64 & 100–140 (DFS); 6 GHz lower 480 MHz (Ch 1–93)",
  },
  {
    code: "GB",
    flag: "🇬🇧",
    nameZh: "英国",
    nameEn: "United Kingdom",
    region: "Ofcom",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
    noteZh: "5 GHz 开放 36–64、100–140（DFS）；6 GHz 开放 5925–6425 MHz",
    noteEn: "5 GHz 36–64 & 100–140 (DFS); 6 GHz lower 500 MHz (Ch 1–93)",
  },
  {
    code: "HK",
    flag: "🇭🇰",
    nameZh: "中国香港",
    nameEn: "Hong Kong",
    region: "OFCA",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "TW",
    flag: "🇹🇼",
    nameZh: "中国台湾",
    nameEn: "Taiwan",
    region: "NCC",
    ch24: CH24_1_11,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "MO",
    flag: "🇲🇴",
    nameZh: "中国澳门",
    nameEn: "Macau",
    region: "CTT",
    ch24: CH24_1_13,
    ch5: CH5_CN,
    dfs5: DFS_CN,
    ch6: CH6_LOWER,
  },
  {
    code: "SG",
    flag: "🇸🇬",
    nameZh: "新加坡",
    nameEn: "Singapore",
    region: "IMDA",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "KR",
    flag: "🇰🇷",
    nameZh: "韩国",
    nameEn: "South Korea",
    region: "KCC / MSIT",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_FULL,
  },
  {
    code: "CA",
    flag: "🇨🇦",
    nameZh: "加拿大",
    nameEn: "Canada",
    region: "ISED",
    ch24: CH24_1_11,
    ch5: CH5_AU,
    dfs5: DFS_AU,
    ch6: CH6_FULL,
  },
  {
    code: "AU",
    flag: "🇦🇺",
    nameZh: "澳大利亚",
    nameEn: "Australia",
    region: "ACMA",
    ch24: CH24_1_13,
    ch5: CH5_AU,
    dfs5: DFS_AU,
    ch6: CH6_LOWER,
  },
  {
    code: "NZ",
    flag: "🇳🇿",
    nameZh: "新西兰",
    nameEn: "New Zealand",
    region: "RSM",
    ch24: CH24_1_13,
    ch5: CH5_AU,
    dfs5: DFS_AU,
    ch6: CH6_LOWER,
  },
  {
    code: "FR",
    flag: "🇫🇷",
    nameZh: "法国",
    nameEn: "France",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "IT",
    flag: "🇮🇹",
    nameZh: "意大利",
    nameEn: "Italy",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "ES",
    flag: "🇪🇸",
    nameZh: "西班牙",
    nameEn: "Spain",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "NL",
    flag: "🇳🇱",
    nameZh: "荷兰",
    nameEn: "Netherlands",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "SE",
    flag: "🇸🇪",
    nameZh: "瑞典",
    nameEn: "Sweden",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "CH",
    flag: "🇨🇭",
    nameZh: "瑞士",
    nameEn: "Switzerland",
    region: "OFCOM / ETSI",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "NO",
    flag: "🇳🇴",
    nameZh: "挪威",
    nameEn: "Norway",
    region: "ETSI",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "FI",
    flag: "🇫🇮",
    nameZh: "芬兰",
    nameEn: "Finland",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "DK",
    flag: "🇩🇰",
    nameZh: "丹麦",
    nameEn: "Denmark",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "PL",
    flag: "🇵🇱",
    nameZh: "波兰",
    nameEn: "Poland",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "AT",
    flag: "🇦🇹",
    nameZh: "奥地利",
    nameEn: "Austria",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "BE",
    flag: "🇧🇪",
    nameZh: "比利时",
    nameEn: "Belgium",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "IE",
    flag: "🇮🇪",
    nameZh: "爱尔兰",
    nameEn: "Ireland",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "PT",
    flag: "🇵🇹",
    nameZh: "葡萄牙",
    nameEn: "Portugal",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "CZ",
    flag: "🇨🇿",
    nameZh: "捷克",
    nameEn: "Czechia",
    region: "ETSI / EU",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "RU",
    flag: "🇷🇺",
    nameZh: "俄罗斯",
    nameEn: "Russia",
    region: "SRD / RU",
    ch24: CH24_1_13,
    ch5: CH5_RU,
    dfs5: DFS_RU,
    ch6: CH6_NONE,
  },
  {
    code: "IN",
    flag: "🇮🇳",
    nameZh: "印度",
    nameEn: "India",
    region: "WPC",
    ch24: CH24_1_13,
    ch5: CH5_IN,
    dfs5: DFS_CN,
    ch6: CH6_NONE,
  },
  {
    code: "BR",
    flag: "🇧🇷",
    nameZh: "巴西",
    nameEn: "Brazil",
    region: "ANATEL",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_FULL,
  },
  {
    code: "MX",
    flag: "🇲🇽",
    nameZh: "墨西哥",
    nameEn: "Mexico",
    region: "IFT",
    ch24: CH24_1_11,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "AR",
    flag: "🇦🇷",
    nameZh: "阿根廷",
    nameEn: "Argentina",
    region: "ENACOM",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_FULL,
  },
  {
    code: "CL",
    flag: "🇨🇱",
    nameZh: "智利",
    nameEn: "Chile",
    region: "SUBTEL",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "MY",
    flag: "🇲🇾",
    nameZh: "马来西亚",
    nameEn: "Malaysia",
    region: "MCMC",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "TH",
    flag: "🇹🇭",
    nameZh: "泰国",
    nameEn: "Thailand",
    region: "NBTC",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "VN",
    flag: "🇻🇳",
    nameZh: "越南",
    nameEn: "Vietnam",
    region: "MIC",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "PH",
    flag: "🇵🇭",
    nameZh: "菲律宾",
    nameEn: "Philippines",
    region: "NTC",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "ID",
    flag: "🇮🇩",
    nameZh: "印度尼西亚",
    nameEn: "Indonesia",
    region: "KOMINFO",
    ch24: CH24_1_13,
    ch5: CH5_CN,
    dfs5: DFS_CN,
    ch6: CH6_NONE,
  },
  {
    code: "AE",
    flag: "🇦🇪",
    nameZh: "阿联酋",
    nameEn: "United Arab Emirates",
    region: "TDRA",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_LOWER,
  },
  {
    code: "SA",
    flag: "🇸🇦",
    nameZh: "沙特阿拉伯",
    nameEn: "Saudi Arabia",
    region: "CST",
    ch24: CH24_1_13,
    ch5: CH5_US,
    dfs5: DFS_US,
    ch6: CH6_FULL,
  },
  {
    code: "IL",
    flag: "🇮🇱",
    nameZh: "以色列",
    nameEn: "Israel",
    region: "MOC",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
  {
    code: "TR",
    flag: "🇹🇷",
    nameZh: "土耳其",
    nameEn: "Turkey",
    region: "BTK",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_NONE,
  },
  {
    code: "ZA",
    flag: "🇿🇦",
    nameZh: "南非",
    nameEn: "South Africa",
    region: "ICASA",
    ch24: CH24_1_13,
    ch5: CH5_EU,
    dfs5: DFS_EU,
    ch6: CH6_LOWER,
  },
];

const COUNTRY_MAP = new Map<string, CountryRegDomain>(COUNTRIES.map((c) => [c.code, c]));

export function getCountryReg(code: string): CountryRegDomain {
  return COUNTRY_MAP.get(code.toUpperCase()) ?? COUNTRIES[0];
}

export function getAllowedChannels(country: CountryRegDomain, band: WifiBand): Set<number> {
  if (band === "2.4g") return new Set(country.ch24);
  if (band === "5g") return new Set(country.ch5);
  return new Set(country.ch6);
}

export function isChannelDfs(country: CountryRegDomain, band: WifiBand, channel: number): boolean {
  if (band !== "5g") return false;
  return country.dfs5.includes(channel);
}

export function isChannelAllowed(country: CountryRegDomain, band: WifiBand, channel: number): boolean {
  return getAllowedChannels(country, band).has(channel);
}

export function getChannelCenterMhz(band: WifiBand, channel: number): number {
  if (band === "2.4g") return channel === 14 ? 2484 : 2407 + channel * 5;
  if (band === "5g") return 5000 + channel * 5;
  return 5950 + channel * 5;
}

/**
 * Compute the exact frequency span, constituent channels, DFS status, and country legality
 * for a given (band, primaryChannel, widthMhz) tuple.
 */
export function computeOccupiedRange(
  country: CountryRegDomain,
  band: WifiBand,
  primaryChannel: number,
  widthMhz: ChannelWidth,
): OccupiedRange {
  const allowedSet = getAllowedChannels(country, band);
  const block = getBondingBlock(band, primaryChannel, widthMhz);

  let startMhz: number;
  let endMhz: number;

  if (band === "2.4g") {
    if (widthMhz === 40 && block.length > 1) {
      const firstCenter = getChannelCenterMhz("2.4g", block[0]);
      const lastCenter = getChannelCenterMhz("2.4g", block[block.length - 1]);
      startMhz = firstCenter - 10;
      endMhz = lastCenter + 10;
    } else {
      const c = getChannelCenterMhz("2.4g", primaryChannel);
      startMhz = c - 10;
      endMhz = c + 10;
    }
  } else {
    const firstCenter = getChannelCenterMhz(band, block[0]);
    const lastCenter = getChannelCenterMhz(band, block[block.length - 1]);
    startMhz = firstCenter - 10;
    endMhz = lastCenter + 10;
  }

  // Check if requested width actually formed a valid full block
  const expectedChannels = band === "2.4g" ? (widthMhz === 40 ? 5 : 1) : widthMhz / 20;
  const blockValid = block.length === expectedChannels;

  const disallowedChannels = block.filter((ch) => !allowedSet.has(ch));
  const usesDfs = band === "5g" && block.some((ch) => country.dfs5.includes(ch));
  const usesWeatherRadar = band === "5g" && block.some((ch) => WEATHER_RADAR_5G.has(ch));

  return {
    band,
    primaryChannel,
    widthMhz,
    startMhz,
    endMhz,
    channels: block,
    usesDfs,
    usesWeatherRadar,
    isAllowed: blockValid && disallowedChannels.length === 0,
    disallowedChannels,
  };
}

/**
 * Compute frequency overlap in MHz between two occupied ranges on the same band.
 */
export function computeOverlapMhz(a: OccupiedRange, b: OccupiedRange): number {
  if (a.band !== b.band) return 0;
  const start = Math.max(a.startMhz, b.startMhz);
  const end = Math.min(a.endMhz, b.endMhz);
  return Math.max(0, end - start);
}

/**
 * Format frequency range nicely, e.g. "5170–5250 MHz"
 */
export function formatFreqRange(startMhz: number, endMhz: number): string {
  return `${startMhz}–${endMhz} MHz`;
}

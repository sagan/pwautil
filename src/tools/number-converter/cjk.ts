import { roundDecimalExact, type ParsedNumber } from "./parse";

export interface CjkResult {
  value: string;
  rounded?: boolean;
  errorKey?: "cjk.outOfRange";
}

// ============================================================================
// Chinese Numerals (Simplified PRC Accounting & Traditional HK/TW)
// ============================================================================

interface ChineseCharset {
  digits: readonly string[];
  units: readonly string[];
  sections: readonly string[];
  yuan: string;
  jiao: string;
  fen: string;
  zheng: string;
  dot: string;
  minus: string;
  /** Whether leading 10..19 omits "一" (true for lowercase "十二", false for financial "壹拾贰") */
  omitLeadingOneTen: boolean;
}

const ZH_CN_UPPER: ChineseCharset = {
  digits: ["零", "壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖"],
  units: ["", "拾", "佰", "仟"],
  sections: ["", "万", "亿", "万亿"],
  yuan: "元",
  jiao: "角",
  fen: "分",
  zheng: "整",
  dot: "点",
  minus: "负",
  omitLeadingOneTen: false,
};

const ZH_CN_LOWER: ChineseCharset = {
  digits: ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"],
  units: ["", "十", "百", "千"],
  sections: ["", "万", "亿", "万亿"],
  yuan: "元",
  jiao: "角",
  fen: "分",
  zheng: "整",
  dot: "点",
  minus: "负",
  omitLeadingOneTen: true,
};

const ZH_TW_UPPER: ChineseCharset = {
  digits: ["零", "壹", "貳", "參", "肆", "伍", "陸", "柒", "捌", "玖"],
  units: ["", "拾", "佰", "仟"],
  sections: ["", "萬", "億", "兆"],
  yuan: "圓",
  jiao: "角",
  fen: "分",
  zheng: "整",
  dot: "點",
  minus: "負",
  omitLeadingOneTen: false,
};

const ZH_TW_LOWER: ChineseCharset = {
  digits: ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"],
  units: ["", "十", "百", "千"],
  sections: ["", "萬", "億", "兆"],
  yuan: "圓",
  jiao: "角",
  fen: "分",
  zheng: "整",
  dot: "點",
  minus: "負",
  omitLeadingOneTen: true,
};

function convertChineseSection(secNum: number, cs: ChineseCharset, isHighestSection: boolean): string {
  const d3 = Math.floor(secNum / 1000);
  const d2 = Math.floor((secNum % 1000) / 100);
  const d1 = Math.floor((secNum % 100) / 10);
  const d0 = secNum % 10;
  const digits = [d3, d2, d1, d0];

  let out = "";
  let zeroPending = false;

  for (let i = 0; i < 4; i++) {
    const d = digits[i];
    const unitIdx = 3 - i;
    if (d === 0) {
      if (out.length > 0) {
        zeroPending = true;
      }
    } else {
      if (zeroPending) {
        out += cs.digits[0];
        zeroPending = false;
      }
      // In lowercase Chinese, 10..19 at the very front is "十.." instead of "一十.."
      if (cs.omitLeadingOneTen && isHighestSection && unitIdx === 1 && d === 1 && out.length === 0) {
        out += cs.units[1];
      } else {
        out += cs.digits[d] + cs.units[unitIdx];
      }
    }
  }
  return out;
}

function convertChineseInteger(intStr: string, cs: ChineseCharset): string | null {
  // Support up to 16 digits (9999 万亿 / 9999 兆)
  if (intStr.length > 16) return null;
  if (intStr === "0") return cs.digits[0];

  // Split into 4-digit sections from right to left
  const sections: number[] = [];
  for (let end = intStr.length; end > 0; end -= 4) {
    const start = Math.max(0, end - 4);
    sections.unshift(Number(intStr.slice(start, end)));
  }

  let out = "";
  let needZeroBeforeNext = false;

  for (let i = 0; i < sections.length; i++) {
    const secVal = sections[i];
    const secUnitIdx = sections.length - 1 - i;

    if (secVal === 0) {
      if (out.length > 0) {
        needZeroBeforeNext = true;
      }
      continue;
    }

    if (out.length > 0 && (needZeroBeforeNext || secVal < 1000)) {
      out += cs.digits[0];
    }

    const isHighest = out.length === 0;
    out += convertChineseSection(secVal, cs, isHighest) + cs.sections[secUnitIdx];
    needZeroBeforeNext = false;
  }

  return out;
}

function toChineseCurrency(parsed: ParsedNumber, cs: ChineseCharset): CjkResult {
  const { intStr, fracStr, rounded } = roundDecimalExact(parsed.intStr, parsed.decStr, 2);
  const intText = convertChineseInteger(intStr, cs);
  if (intText === null) {
    return { value: "", errorKey: "cjk.outOfRange" };
  }

  const jiao = Number(fracStr[0] ?? "0");
  const fen = Number(fracStr[1] ?? "0");
  const isIntZero = intStr === "0";
  const prefix = parsed.negative && !(isIntZero && jiao === 0 && fen === 0) ? cs.minus : "";

  // Zero amount
  if (isIntZero && jiao === 0 && fen === 0) {
    return { value: `${cs.digits[0]}${cs.yuan}${cs.zheng}`, rounded };
  }

  let result = "";
  if (!isIntZero) {
    result += `${intText}${cs.yuan}`;
  }

  if (jiao === 0 && fen === 0) {
    result += cs.zheng;
  } else if (jiao > 0 && fen === 0) {
    result += `${cs.digits[jiao]}${cs.jiao}${cs.zheng}`;
  } else if (jiao === 0 && fen > 0) {
    if (!isIntZero) {
      result += cs.digits[0];
    }
    result += `${cs.digits[fen]}${cs.fen}`;
  } else {
    result += `${cs.digits[jiao]}${cs.jiao}${cs.digits[fen]}${cs.fen}`;
  }

  return { value: prefix + result, rounded };
}

function toChinesePlain(parsed: ParsedNumber, cs: ChineseCharset): CjkResult {
  const intText = convertChineseInteger(parsed.intStr, cs);
  if (intText === null) {
    return { value: "", errorKey: "cjk.outOfRange" };
  }
  const prefix = parsed.negative ? cs.minus : "";
  if (parsed.isInteger) {
    return { value: prefix + intText };
  }
  const decText = Array.from(parsed.trimmedDecStr)
    .map((ch) => cs.digits[Number(ch)])
    .join("");
  return { value: `${prefix}${intText}${cs.dot}${decText}` };
}

export function toSimplifiedRmb(parsed: ParsedNumber): CjkResult {
  return toChineseCurrency(parsed, ZH_CN_UPPER);
}

export function toSimplifiedUpperPlain(parsed: ParsedNumber): CjkResult {
  return toChinesePlain(parsed, ZH_CN_UPPER);
}

export function toSimplifiedLower(parsed: ParsedNumber): CjkResult {
  return toChinesePlain(parsed, ZH_CN_LOWER);
}

export function toTraditionalRmb(parsed: ParsedNumber): CjkResult {
  return toChineseCurrency(parsed, ZH_TW_UPPER);
}

export function toTraditionalUpperPlain(parsed: ParsedNumber): CjkResult {
  return toChinesePlain(parsed, ZH_TW_UPPER);
}

export function toTraditionalLower(parsed: ParsedNumber): CjkResult {
  return toChinesePlain(parsed, ZH_TW_LOWER);
}

// ============================================================================
// Japanese Numerals (Modern Daiji, Traditional Daiji, Standard Kanji)
// ============================================================================

interface JapaneseCharset {
  digits: readonly string[];
  units: readonly string[];
  sections: readonly string[];
  dot: string;
  minus: string;
  /**
   * In Daiji (大字), "壱" is always written before 拾/百/千/万/億/兆 to prevent forgery.
   * In standard Kanji (漢数字), "一" is omitted before 十/百/千 (e.g. 12 => 十二, 1250 => 千二百五十),
   * while "一" is kept before 万/億/兆 (10000 => 一万).
   */
  explicitOneOnSubUnits: boolean;
}

const JA_DAIJI_MODERN: JapaneseCharset = {
  digits: ["零", "壱", "弐", "参", "四", "五", "六", "七", "八", "九"],
  units: ["", "拾", "百", "千"],
  sections: ["", "万", "億", "兆", "京"],
  dot: "点",
  minus: "マイナス",
  explicitOneOnSubUnits: true,
};

const JA_DAIJI_TRADITIONAL: JapaneseCharset = {
  digits: ["零", "壱", "弐", "参", "肆", "伍", "陸", "漆", "捌", "玖"],
  units: ["", "拾", "佰", "阡"],
  sections: ["", "萬", "億", "兆", "京"],
  dot: "点",
  minus: "マイナス",
  explicitOneOnSubUnits: true,
};

const JA_KANJI_STANDARD: JapaneseCharset = {
  digits: ["〇", "一", "二", "三", "四", "五", "六", "七", "八", "九"],
  units: ["", "十", "百", "千"],
  sections: ["", "万", "億", "兆", "京"],
  dot: "点",
  minus: "マイナス",
  explicitOneOnSubUnits: false,
};

function convertJapaneseSection(secNum: number, cs: JapaneseCharset): string {
  const d3 = Math.floor(secNum / 1000);
  const d2 = Math.floor((secNum % 1000) / 100);
  const d1 = Math.floor((secNum % 100) / 10);
  const d0 = secNum % 10;
  const digits = [d3, d2, d1, d0];

  let out = "";
  for (let i = 0; i < 4; i++) {
    const d = digits[i];
    const unitIdx = 3 - i;
    if (d === 0) continue;

    // Japanese does NOT write intermediate zeros!
    if (!cs.explicitOneOnSubUnits && unitIdx > 0 && d === 1) {
      out += cs.units[unitIdx];
    } else {
      out += cs.digits[d] + cs.units[unitIdx];
    }
  }
  return out;
}

function convertJapaneseInteger(intStr: string, cs: JapaneseCharset): string | null {
  // Support up to 20 digits (京)
  if (intStr.length > 20) return null;
  if (intStr === "0") return cs.digits[0];

  const sections: number[] = [];
  for (let end = intStr.length; end > 0; end -= 4) {
    const start = Math.max(0, end - 4);
    sections.unshift(Number(intStr.slice(start, end)));
  }

  let out = "";
  for (let i = 0; i < sections.length; i++) {
    const secVal = sections[i];
    const secUnitIdx = sections.length - 1 - i;
    if (secVal === 0) continue;

    out += convertJapaneseSection(secVal, cs) + cs.sections[secUnitIdx];
  }
  return out;
}

function toJapanese(parsed: ParsedNumber, cs: JapaneseCharset): CjkResult {
  const intText = convertJapaneseInteger(parsed.intStr, cs);
  if (intText === null) {
    return { value: "", errorKey: "cjk.outOfRange" };
  }
  const prefix = parsed.negative ? cs.minus : "";
  if (parsed.isInteger) {
    return { value: prefix + intText };
  }
  const decText = Array.from(parsed.trimmedDecStr)
    .map((ch) => cs.digits[Number(ch)])
    .join("");
  return { value: `${prefix}${intText}${cs.dot}${decText}` };
}

export function toJapaneseDaijiModern(parsed: ParsedNumber): CjkResult {
  return toJapanese(parsed, JA_DAIJI_MODERN);
}

export function toJapaneseDaijiTraditional(parsed: ParsedNumber): CjkResult {
  return toJapanese(parsed, JA_DAIJI_TRADITIONAL);
}

export function toJapaneseKanji(parsed: ParsedNumber): CjkResult {
  return toJapanese(parsed, JA_KANJI_STANDARD);
}

export function toJapaneseYenReceipt(parsed: ParsedNumber): CjkResult {
  const { intStr, rounded } = roundDecimalExact(parsed.intStr, parsed.decStr, 0);
  const intText = convertJapaneseInteger(intStr, JA_DAIJI_MODERN);
  if (intText === null) {
    return { value: "", errorKey: "cjk.outOfRange" };
  }
  const isIntZero = intStr === "0";
  const prefix = parsed.negative && !isIntZero ? "▲" : "";
  return {
    value: `金${prefix}${intText}円也`,
    rounded,
  };
}

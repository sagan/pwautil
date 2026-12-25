import {
  toJapaneseDaijiModern,
  toJapaneseDaijiTraditional,
  toJapaneseKanji,
  toJapaneseYenReceipt,
  toSimplifiedLower,
  toSimplifiedRmb,
  toSimplifiedUpperPlain,
  toTraditionalLower,
  toTraditionalRmb,
  toTraditionalUpperPlain,
} from "./cjk";
import type { ParsedNumber } from "./parse";
import { toRoman } from "./roman";
import {
  toEnglish,
  toFrench,
  toGerman,
  toItalian,
  toPortuguese,
  toSpanish,
  type EnglishStyle,
  type FrenchVariant,
} from "./western";

export type ConversionGroupId = "roman" | "chinese" | "japanese" | "western" | "numeric";

export interface ConversionOptions {
  enStyle: EnglishStyle;
  frVariant: FrenchVariant;
  capitalizeWestern: boolean;
}

export interface ConversionItem {
  id: string;
  labelKey: string;
  sublabel?: string;
  value: string;
  noteKey?: string;
  unavailableKey?: string;
  mono?: boolean;
  large?: boolean;
}

export interface ConversionGroup {
  id: ConversionGroupId;
  titleKey: string;
  items: ConversionItem[];
}

function formatWithSeparators(intStr: string, sep: string): string {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

function formatScientific(parsed: ParsedNumber): string {
  if (parsed.isZero) return "0";
  const sign = parsed.negative ? "-" : "";
  if (parsed.intStr !== "0") {
    const exp = parsed.intStr.length - 1;
    const allDigits = (parsed.intStr + parsed.trimmedDecStr).replace(/0+$/, "");
    const mantissa = allDigits.length > 1 ? `${allDigits[0]}.${allDigits.slice(1)}` : allDigits[0];
    return `${sign}${mantissa}e+${exp}`;
  }
  const firstNonZero = parsed.trimmedDecStr.search(/[1-9]/);
  if (firstNonZero === -1) return "0";
  const exp = -(firstNonZero + 1);
  const sig = parsed.trimmedDecStr.slice(firstNonZero);
  const mantissa = sig.length > 1 ? `${sig[0]}.${sig.slice(1)}` : sig[0];
  return `${sign}${mantissa}e${exp}`;
}

export function buildConversionGroups(
  parsed: ParsedNumber | null,
  options: ConversionOptions,
): ConversionGroup[] {
  if (!parsed) return [];

  // 1. Roman numerals
  const roman = toRoman(parsed);
  const romanGroup: ConversionGroup = {
    id: "roman",
    titleKey: "numconv.group.roman",
    items: [
      {
        id: "roman-unicode",
        labelKey: "numconv.item.romanUnicode",
        sublabel: "Unicode (Ⅰ–Ⅻ, Ⅼ, Ⅽ, Ⅾ, Ⅿ)",
        value: roman.unicodeUpper,
        noteKey: roman.usesVinculum ? "numconv.note.vinculum" : undefined,
        unavailableKey: roman.errorKey ? `numconv.${roman.errorKey}` : undefined,
        large: true,
      },
      {
        id: "roman-ascii",
        labelKey: "numconv.item.romanAscii",
        sublabel: "ASCII (I, V, X, L, C, D, M)",
        value: roman.asciiUpper,
        noteKey: roman.usesVinculum ? "numconv.note.vinculum" : undefined,
        unavailableKey: roman.errorKey ? `numconv.${roman.errorKey}` : undefined,
        mono: true,
        large: true,
      },
      {
        id: "roman-unicode-lower",
        labelKey: "numconv.item.romanUnicodeLower",
        sublabel: "Unicode (ⅰ–ⅻ)",
        value: roman.unicodeLower,
        noteKey: roman.usesVinculum ? "numconv.note.vinculum" : undefined,
        unavailableKey: roman.errorKey ? `numconv.${roman.errorKey}` : undefined,
      },
      {
        id: "roman-ascii-lower",
        labelKey: "numconv.item.romanAsciiLower",
        sublabel: "ASCII (i, v, x, l, c, d, m)",
        value: roman.asciiLower,
        noteKey: roman.usesVinculum ? "numconv.note.vinculum" : undefined,
        unavailableKey: roman.errorKey ? `numconv.${roman.errorKey}` : undefined,
        mono: true,
      },
    ],
  };

  // 2. Chinese (Simplified PRC & Traditional HK/TW)
  const zhRmb = toSimplifiedRmb(parsed);
  const zhUpper = toSimplifiedUpperPlain(parsed);
  const zhLower = toSimplifiedLower(parsed);
  const twRmb = toTraditionalRmb(parsed);
  const twUpper = toTraditionalUpperPlain(parsed);
  const twLower = toTraditionalLower(parsed);

  const chineseGroup: ConversionGroup = {
    id: "chinese",
    titleKey: "numconv.group.chinese",
    items: [
      {
        id: "zh-cn-rmb",
        labelKey: "numconv.item.zhCnRmb",
        sublabel: "人民币 / 会计规范",
        value: zhRmb.value,
        noteKey: zhRmb.rounded ? "numconv.note.roundedFen" : undefined,
        unavailableKey: zhRmb.errorKey ? `numconv.${zhRmb.errorKey}` : undefined,
        large: true,
      },
      {
        id: "zh-tw-rmb",
        labelKey: "numconv.item.zhTwRmb",
        sublabel: "港台繁體（萬/億/圓）",
        value: twRmb.value,
        noteKey: twRmb.rounded ? "numconv.note.roundedFen" : undefined,
        unavailableKey: twRmb.errorKey ? `numconv.${twRmb.errorKey}` : undefined,
        large: true,
      },
      {
        id: "zh-cn-upper",
        labelKey: "numconv.item.zhCnUpper",
        sublabel: "简体大写（非货币）",
        value: zhUpper.value,
        unavailableKey: zhUpper.errorKey ? `numconv.${zhUpper.errorKey}` : undefined,
      },
      {
        id: "zh-tw-upper",
        labelKey: "numconv.item.zhTwUpper",
        sublabel: "繁體大寫（非貨幣）",
        value: twUpper.value,
        unavailableKey: twUpper.errorKey ? `numconv.${twUpper.errorKey}` : undefined,
      },
      {
        id: "zh-cn-lower",
        labelKey: "numconv.item.zhCnLower",
        sublabel: "简体小写",
        value: zhLower.value,
        unavailableKey: zhLower.errorKey ? `numconv.${zhLower.errorKey}` : undefined,
      },
      {
        id: "zh-tw-lower",
        labelKey: "numconv.item.zhTwLower",
        sublabel: "繁體小寫",
        value: twLower.value,
        unavailableKey: twLower.errorKey ? `numconv.${twLower.errorKey}` : undefined,
      },
    ],
  };

  // 3. Japanese (Modern Daiji, Traditional Daiji, Yen Receipt, Standard Kanji)
  const jaDaiji = toJapaneseDaijiModern(parsed);
  const jaDaijiTrad = toJapaneseDaijiTraditional(parsed);
  const jaReceipt = toJapaneseYenReceipt(parsed);
  const jaKanji = toJapaneseKanji(parsed);

  const japaneseGroup: ConversionGroup = {
    id: "japanese",
    titleKey: "numconv.group.japanese",
    items: [
      {
        id: "ja-daiji-modern",
        labelKey: "numconv.item.jaDaijiModern",
        sublabel: "現代大字（壱・弐・参・拾・百・千・万）",
        value: jaDaiji.value,
        unavailableKey: jaDaiji.errorKey ? `numconv.${jaDaiji.errorKey}` : undefined,
        large: true,
      },
      {
        id: "ja-daiji-trad",
        labelKey: "numconv.item.jaDaijiTrad",
        sublabel: "旧大字（壱・弐・参・肆・伍・陸・漆・捌・玖・佰・阡・萬）",
        value: jaDaijiTrad.value,
        unavailableKey: jaDaijiTrad.errorKey ? `numconv.${jaDaijiTrad.errorKey}` : undefined,
      },
      {
        id: "ja-yen-receipt",
        labelKey: "numconv.item.jaYenReceipt",
        sublabel: "領収書表記（金〜円也）",
        value: jaReceipt.value,
        noteKey: jaReceipt.rounded ? "numconv.note.roundedYen" : undefined,
        unavailableKey: jaReceipt.errorKey ? `numconv.${jaReceipt.errorKey}` : undefined,
      },
      {
        id: "ja-kanji",
        labelKey: "numconv.item.jaKanji",
        sublabel: "漢数字（一般表記）",
        value: jaKanji.value,
        unavailableKey: jaKanji.errorKey ? `numconv.${jaKanji.errorKey}` : undefined,
      },
    ],
  };

  // 4. Western Languages
  const en = toEnglish(parsed, options.enStyle, true);
  const fr = toFrench(parsed, options.frVariant, options.capitalizeWestern);
  const de = toGerman(parsed, options.capitalizeWestern);
  const es = toSpanish(parsed, options.capitalizeWestern);
  const it = toItalian(parsed, options.capitalizeWestern);
  const pt = toPortuguese(parsed, options.capitalizeWestern);

  const frSub =
    options.frVariant === "fr"
      ? "Français (France)"
      : options.frVariant === "be"
        ? "Français (Belgique)"
        : "Français (Suisse)";

  const westernGroup: ConversionGroup = {
    id: "western",
    titleKey: "numconv.group.western",
    items: [
      {
        id: "lang-en",
        labelKey: "numconv.item.en",
        sublabel: options.enStyle === "us" ? "English (US)" : "English (UK)",
        value: en.value,
        unavailableKey: en.errorKey ? `numconv.${en.errorKey}` : undefined,
        large: true,
      },
      {
        id: "lang-fr",
        labelKey: "numconv.item.fr",
        sublabel: frSub,
        value: fr.value,
        unavailableKey: fr.errorKey ? `numconv.${fr.errorKey}` : undefined,
        large: true,
      },
      {
        id: "lang-de",
        labelKey: "numconv.item.de",
        sublabel: "Deutsch",
        value: de.value,
        unavailableKey: de.errorKey ? `numconv.${de.errorKey}` : undefined,
      },
      {
        id: "lang-es",
        labelKey: "numconv.item.es",
        sublabel: "Español",
        value: es.value,
        unavailableKey: es.errorKey ? `numconv.${es.errorKey}` : undefined,
      },
      {
        id: "lang-it",
        labelKey: "numconv.item.it",
        sublabel: "Italiano",
        value: it.value,
        unavailableKey: it.errorKey ? `numconv.${it.errorKey}` : undefined,
      },
      {
        id: "lang-pt",
        labelKey: "numconv.item.pt",
        sublabel: "Português",
        value: pt.value,
        unavailableKey: pt.errorKey ? `numconv.${pt.errorKey}` : undefined,
      },
    ],
  };

  // 5. Standard numeric representations (thousands, European comma decimal, scientific, integer radices)
  const sign = parsed.negative ? "-" : "";
  const decPart = parsed.trimmedDecStr ? `.${parsed.trimmedDecStr}` : "";
  const decPartEu = parsed.trimmedDecStr ? `,${parsed.trimmedDecStr}` : "";
  const groupedUs = `${sign}${formatWithSeparators(parsed.intStr, ",")}${decPart}`;
  const groupedEu = `${sign}${formatWithSeparators(parsed.intStr, ".")}${decPartEu}`;
  const scientific = formatScientific(parsed);

  const numericItems: ConversionItem[] = [
    {
      id: "num-grouped-us",
      labelKey: "numconv.item.groupedUs",
      sublabel: "1,234,567.89",
      value: groupedUs,
      mono: true,
    },
    {
      id: "num-grouped-eu",
      labelKey: "numconv.item.groupedEu",
      sublabel: "1.234.567,89",
      value: groupedEu,
      mono: true,
    },
    {
      id: "num-scientific",
      labelKey: "numconv.item.scientific",
      sublabel: "E-notation",
      value: scientific,
      mono: true,
    },
  ];

  if (parsed.isInteger) {
    const absHex = parsed.intBigInt.toString(16).toUpperCase();
    const absBin = parsed.intBigInt.toString(2);
    const absOct = parsed.intBigInt.toString(8);
    numericItems.push(
      {
        id: "num-hex",
        labelKey: "numconv.item.hex",
        sublabel: "Base 16",
        value: `${sign}0x${absHex}`,
        mono: true,
      },
      {
        id: "num-bin",
        labelKey: "numconv.item.bin",
        sublabel: "Base 2",
        value: `${sign}0b${absBin}`,
        mono: true,
      },
      {
        id: "num-oct",
        labelKey: "numconv.item.oct",
        sublabel: "Base 8",
        value: `${sign}0o${absOct}`,
        mono: true,
      },
    );
  }

  const numericGroup: ConversionGroup = {
    id: "numeric",
    titleKey: "numconv.group.numeric",
    items: numericItems,
  };

  return [romanGroup, chineseGroup, japaneseGroup, westernGroup, numericGroup];
}

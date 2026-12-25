import type { ParsedNumber } from "./parse";

export interface RomanResult {
  unicodeUpper: string;
  unicodeLower: string;
  asciiUpper: string;
  asciiLower: string;
  usesVinculum: boolean;
  errorKey?: "roman.needPositiveInt" | "roman.zeroUnsupported" | "roman.outOfRange";
}

const ASCII_TABLE: [number, string][] = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

// Unicode Roman Numeral glyphs (U+2160..U+216F)
// Single-codepoint glyphs exist for 1..12 (Ⅰ..Ⅻ), 50 (Ⅼ), 100 (Ⅽ), 500 (Ⅾ), 1000 (Ⅿ)
const UNICODE_UPPER_TABLE: [number, string][] = [
  [1000, "\u216F"], // Ⅿ
  [900, "\u216D\u216F"], // ⅭⅯ
  [500, "\u216E"], // Ⅾ
  [400, "\u216D\u216E"], // ⅭⅮ
  [100, "\u216D"], // Ⅽ
  [90, "\u2169\u216D"], // ⅩⅭ
  [50, "\u216C"], // Ⅼ
  [40, "\u2169\u216C"], // ⅩⅬ
  [12, "\u216B"], // Ⅻ
  [11, "\u216A"], // Ⅺ
  [10, "\u2169"], // Ⅹ
  [9, "\u2168"], // Ⅸ
  [8, "\u2167"], // Ⅷ
  [7, "\u2166"], // Ⅶ
  [6, "\u2165"], // Ⅵ
  [5, "\u2164"], // Ⅴ
  [4, "\u2163"], // Ⅳ
  [3, "\u2162"], // Ⅲ
  [2, "\u2161"], // Ⅱ
  [1, "\u2160"], // Ⅰ
];

const UNICODE_LOWER_TABLE: [number, string][] = [
  [1000, "\u217F"], // ⅿ
  [900, "\u217D\u217F"], // ⅽⅿ
  [500, "\u217E"], // ⅾ
  [400, "\u217D\u217E"], // ⅽⅾ
  [100, "\u217D"], // ⅽ
  [90, "\u2179\u217D"], // ⅹⅽ
  [50, "\u217C"], // ⅼ
  [40, "\u2179\u217C"], // ⅹⅼ
  [12, "\u217B"], // ⅻ
  [11, "\u217A"], // ⅺ
  [10, "\u2179"], // ⅹ
  [9, "\u2178"], // ⅸ
  [8, "\u2177"], // ⅷ
  [7, "\u2176"], // ⅶ
  [6, "\u2175"], // ⅵ
  [5, "\u2174"], // ⅴ
  [4, "\u2173"], // ⅳ
  [3, "\u2172"], // ⅲ
  [2, "\u2171"], // ⅱ
  [1, "\u2170"], // ⅰ
];

function encodeBasic(n: number, table: [number, string][]): string {
  let rem = n;
  let out = "";
  for (const [val, sym] of table) {
    // Only use 11/12 single-glyph shortcuts when rem is exact 11 or 12,
    // so e.g. 22 becomes ⅩⅩⅡ rather than ⅫⅩ, while 12 becomes Ⅻ and 2012 becomes ⅯⅯⅫ.
    if ((val === 12 || val === 11) && rem !== val) {
      continue;
    }
    while (rem >= val) {
      out += sym;
      rem -= val;
    }
  }
  return out;
}

function addOverline(s: string): string {
  return Array.from(s)
    .map((ch) => `${ch}\u0305`)
    .join("");
}

/**
 * Convert a positive integer (1 .. 3,999,999) to Roman numerals.
 * Uses standard notation for 1..3,999 and Vinculum (overline = x1000) for 4,000..3,999,999.
 */
export function toRoman(parsed: ParsedNumber): RomanResult {
  if (parsed.isZero) {
    return {
      unicodeUpper: "",
      unicodeLower: "",
      asciiUpper: "",
      asciiLower: "",
      usesVinculum: false,
      errorKey: "roman.zeroUnsupported",
    };
  }
  if (parsed.negative || !parsed.isInteger) {
    return {
      unicodeUpper: "",
      unicodeLower: "",
      asciiUpper: "",
      asciiLower: "",
      usesVinculum: false,
      errorKey: "roman.needPositiveInt",
    };
  }
  if (parsed.intBigInt < 1n || parsed.intBigInt > 3_999_999n) {
    return {
      unicodeUpper: "",
      unicodeLower: "",
      asciiUpper: "",
      asciiLower: "",
      usesVinculum: false,
      errorKey: "roman.outOfRange",
    };
  }

  const n = Number(parsed.intBigInt);
  if (n <= 3999) {
    const asciiUpper = encodeBasic(n, ASCII_TABLE);
    return {
      unicodeUpper: encodeBasic(n, UNICODE_UPPER_TABLE),
      unicodeLower: encodeBasic(n, UNICODE_LOWER_TABLE),
      asciiUpper,
      asciiLower: asciiUpper.toLowerCase(),
      usesVinculum: false,
    };
  }

  const thousands = Math.floor(n / 1000);
  const rest = n % 1000;
  const asciiUpper = addOverline(encodeBasic(thousands, ASCII_TABLE)) + encodeBasic(rest, ASCII_TABLE);
  const unicodeUpper =
    addOverline(encodeBasic(thousands, UNICODE_UPPER_TABLE)) + encodeBasic(rest, UNICODE_UPPER_TABLE);
  const unicodeLower =
    addOverline(encodeBasic(thousands, UNICODE_LOWER_TABLE)) + encodeBasic(rest, UNICODE_LOWER_TABLE);

  return {
    unicodeUpper,
    unicodeLower,
    asciiUpper,
    asciiLower: asciiUpper.toLowerCase(),
    usesVinculum: true,
  };
}

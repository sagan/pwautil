export interface ParsedNumber {
  raw: string;
  negative: boolean;
  intStr: string; // normalized integer digits, no leading zeros except "0"
  decStr: string; // raw fractional digits without decimal point, "" if none
  trimmedDecStr: string; // fractional digits with trailing zeros stripped
  isZero: boolean;
  isInteger: boolean; // decStr is empty or all zeros
  intBigInt: bigint;
}

export type ParseResult =
  | { ok: true; value: ParsedNumber }
  | { ok: false; error: "empty" | "invalid" };

/**
 * Expand simple scientific notation like "1.25e6" or "5e-3" into a plain decimal string.
 */
function expandScientific(s: string): string | null {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(s);
  if (!match) return null;
  const [, sign, intPart, fracPart = "", expRaw] = match;
  const exp = Number(expRaw);
  if (!Number.isInteger(exp) || Math.abs(exp) > 100) return null;

  const digits = intPart + fracPart;
  const pointPos = intPart.length + exp;

  if (pointPos <= 0) {
    return `${sign}0.${"0".repeat(-pointPos)}${digits}`;
  }
  if (pointPos >= digits.length) {
    return `${sign}${digits}${"0".repeat(pointPos - digits.length)}`;
  }
  return `${sign}${digits.slice(0, pointPos)}.${digits.slice(pointPos)}`;
}

/**
 * Parse user numeric input cleanly without IEEE 754 floating-point precision loss.
 * Supports signs, thousands commas/spaces/underscores, leading currency symbols,
 * and scientific notation.
 */
export function parseNumberInput(raw: string): ParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "empty" };
  }

  // Strip optional leading currency symbols, spaces, underscores, and thousands commas
  let cleaned = trimmed
    .replace(/^[¥￥$€£₩]+\s*/, "")
    .replace(/[,\s_]+/g, "");

  // Handle scientific notation if present
  if (/[eE]/.test(cleaned)) {
    const expanded = expandScientific(cleaned);
    if (!expanded) {
      return { ok: false, error: "invalid" };
    }
    cleaned = expanded;
  }

  // Match optional sign, digits with optional decimal part (including ".5" or "5.")
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(cleaned);
  if (!match) {
    return { ok: false, error: "invalid" };
  }

  const sign = match[1];
  const rawInt = match[2] ?? "0";
  const rawDec = match[3] ?? match[4] ?? "";

  const intStr = rawInt.replace(/^0+/, "") || "0";
  const trimmedDecStr = rawDec.replace(/0+$/, "");
  const isZero = intStr === "0" && trimmedDecStr === "";
  const negative = sign === "-" && !isZero;
  const isInteger = trimmedDecStr === "";

  return {
    ok: true,
    value: {
      raw: trimmed,
      negative,
      intStr,
      decStr: rawDec,
      trimmedDecStr,
      isZero,
      isInteger,
      intBigInt: BigInt(intStr),
    },
  };
}

/**
 * Round a parsed decimal to `places` fractional digits (half-up) using exact string math.
 * Returns { intStr, fracStr, rounded } where `rounded` is true if truncation/rounding altered the value.
 */
export function roundDecimalExact(
  intStr: string,
  decStr: string,
  places: number,
): { intStr: string; fracStr: string; rounded: boolean } {
  const padded = decStr.padEnd(places, "0");
  if (decStr.length <= places) {
    return { intStr, fracStr: padded.slice(0, places), rounded: false };
  }

  const keptFrac = padded.slice(0, places);
  const dropped = decStr.slice(places);
  const hasNonZeroDropped = /[1-9]/.test(dropped);
  const nextDigit = Number(dropped[0]);

  if (nextDigit < 5) {
    return { intStr, fracStr: keptFrac, rounded: hasNonZeroDropped };
  }

  // Carry +1 into combined integer+fraction string
  const combined = BigInt(intStr + keptFrac) + 1n;
  const combinedStr = combined.toString().padStart(places + 1, "0");
  const newInt = combinedStr.slice(0, combinedStr.length - places) || "0";
  const newFrac = places > 0 ? combinedStr.slice(combinedStr.length - places) : "";
  return { intStr: newInt, fracStr: newFrac, rounded: true };
}

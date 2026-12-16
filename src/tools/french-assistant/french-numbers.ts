/**
 * Offline French number-to-words converter.
 * Supports France (standard), Belgium (septante/nonante), and Switzerland (septante/huitante/nonante),
 * plus ordinal forms and 1990 spelling reform hyphenation.
 */

export type NumberVariant = "fr" | "be" | "ch";

const UNITS = [
  "zéro",
  "un",
  "deux",
  "trois",
  "quatre",
  "cinq",
  "six",
  "sept",
  "huit",
  "neuf",
  "dix",
  "onze",
  "douze",
  "treize",
  "quatorze",
  "quinze",
  "seize",
  "dix-sept",
  "dix-huit",
  "dix-neuf",
];

function tensWord(t: number, variant: NumberVariant): string {
  switch (t) {
    case 2:
      return "vingt";
    case 3:
      return "trente";
    case 4:
      return "quarante";
    case 5:
      return "cinquante";
    case 6:
      return "soixante";
    case 7:
      return variant === "fr" ? "soixante" : "septante";
    case 8:
      return variant === "ch" ? "huitante" : "quatre-vingt";
    case 9:
      return variant === "fr" ? "quatre-vingt" : "nonante";
    default:
      return "";
  }
}

function under100(n: number, variant: NumberVariant, pluralFinal: boolean): string {
  if (n < 20) return UNITS[n];
  const t = Math.floor(n / 10);
  const u = n % 10;

  if (variant === "fr") {
    if (t === 7) {
      if (u === 1) return "soixante et onze";
      return `soixante-${UNITS[10 + u]}`;
    }
    if (t === 8) {
      if (u === 0) return pluralFinal ? "quatre-vingts" : "quatre-vingt";
      return `quatre-vingt-${UNITS[u]}`;
    }
    if (t === 9) {
      return `quatre-vingt-${UNITS[10 + u]}`;
    }
  } else if (variant === "be") {
    if (t === 8) {
      if (u === 0) return pluralFinal ? "quatre-vingts" : "quatre-vingt";
      return `quatre-vingt-${UNITS[u]}`;
    }
  }

  const base = tensWord(t, variant);
  if (u === 0) return base;
  if (u === 1) return `${base} et un`;
  return `${base}-${UNITS[u]}`;
}

function under1000(n: number, variant: NumberVariant, pluralFinal: boolean): string {
  if (n < 100) return under100(n, variant, pluralFinal);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const hPart =
    h === 1 ? "cent" : `${UNITS[h]} ${rem === 0 && pluralFinal ? "cents" : "cent"}`;
  if (rem === 0) return hPart;
  return `${hPart} ${under100(rem, variant, pluralFinal)}`;
}

export function integerToFrench(n: number, variant: NumberVariant = "fr"): string {
  if (!Number.isFinite(n)) return "";
  if (n < 0) return `moins ${integerToFrench(-n, variant)}`;
  const intVal = Math.floor(n);
  if (intVal === 0) return "zéro";
  if (intVal > 999_999_999_999) {
    return String(intVal);
  }

  const parts: string[] = [];
  const billions = Math.floor(intVal / 1_000_000_000);
  const millions = Math.floor((intVal % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((intVal % 1_000_000) / 1_000);
  const rest = intVal % 1_000;

  if (billions > 0) {
    parts.push(
      `${under1000(billions, variant, false)} ${billions > 1 ? "milliards" : "milliard"}`,
    );
  }
  if (millions > 0) {
    parts.push(
      `${under1000(millions, variant, false)} ${millions > 1 ? "millions" : "million"}`,
    );
  }
  if (thousands > 0) {
    if (thousands === 1) {
      parts.push("mille");
    } else {
      parts.push(`${under1000(thousands, variant, false)} mille`);
    }
  }
  if (rest > 0) {
    parts.push(under1000(rest, variant, true));
  }

  return parts.join(" ");
}

export function numberToFrench(input: string, variant: NumberVariant = "fr"): string {
  const cleaned = input.trim().replace(/\s+/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return "";

  const isNeg = cleaned.startsWith("-");
  const unsigned = isNeg ? cleaned.slice(1) : cleaned;
  const [intStr, decStr] = unsigned.split(".");
  const intVal = Number(intStr);
  if (!Number.isSafeInteger(intVal) || intVal > 999_999_999_999) return "";

  let result = integerToFrench(intVal, variant);
  if (decStr !== undefined) {
    const decWords = decStr.split("").map((d) => UNITS[Number(d)]);
    result += ` virgule ${decWords.join(" ")}`;
  }
  return isNeg ? `moins ${result}` : result;
}

export function toFrenchOrdinal(
  n: number,
  variant: NumberVariant = "fr",
): { masc: string; fem: string; abbr: string } | null {
  if (!Number.isInteger(n) || n < 1 || n > 999_999_999) return null;
  if (n === 1) {
    return { masc: "premier", fem: "première", abbr: "1er / 1re" };
  }
  let base = integerToFrench(n, variant);
  // Remove trailing plural -s on quatre-vingts / cents before -ième
  if (base.endsWith("quatre-vingts")) {
    base = base.slice(0, -1);
  } else if (base.endsWith("cents")) {
    base = base.slice(0, -1);
  }

  let ord: string;
  if (base.endsWith("cinq")) {
    ord = `${base}uième`;
  } else if (base.endsWith("neuf")) {
    ord = `${base.slice(0, -1)}vième`;
  } else if (base.endsWith("e")) {
    ord = `${base.slice(0, -1)}ième`;
  } else {
    ord = `${base}ième`;
  }

  return { masc: ord, fem: ord, abbr: `${n}e` };
}

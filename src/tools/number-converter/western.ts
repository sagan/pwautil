import type { ParsedNumber } from "./parse";

export type EnglishStyle = "us" | "uk";
export type FrenchVariant = "fr" | "be" | "ch";

export interface WesternResult {
  value: string;
  errorKey?: "western.outOfRange";
}

function capitalizeFirst(s: string): string {
  if (!s) return s;
  return s[0].toUpperCase() + s.slice(1);
}

function splitThousands(intStr: string): number[] {
  const groups: number[] = [];
  for (let end = intStr.length; end > 0; end -= 3) {
    const start = Math.max(0, end - 3);
    groups.unshift(Number(intStr.slice(start, end)));
  }
  return groups;
}

// ============================================================================
// English (US / UK, short scale up to quadrillions - 18 digits)
// ============================================================================

const EN_ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];

const EN_TENS = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];

const EN_SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion"];

function enUnder100(n: number): string {
  if (n < 20) return EN_ONES[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  return u === 0 ? EN_TENS[t] : `${EN_TENS[t]}-${EN_ONES[u]}`;
}

function enUnder1000(n: number, useAnd: boolean): string {
  if (n < 100) return enUnder100(n);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (rem === 0) return `${EN_ONES[h]} hundred`;
  return `${EN_ONES[h]} hundred${useAnd ? " and " : " "}${enUnder100(rem)}`;
}

export function toEnglish(
  parsed: ParsedNumber,
  style: EnglishStyle = "us",
  capitalize = true,
): WesternResult {
  if (parsed.intStr.length > 18) {
    return { value: "", errorKey: "western.outOfRange" };
  }

  const useAnd = style === "uk";
  let intWords: string;

  if (parsed.intStr === "0") {
    intWords = "zero";
  } else {
    const groups = splitThousands(parsed.intStr);
    const parts: string[] = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const scaleIdx = groups.length - 1 - i;
      if (g === 0) continue;

      const chunk = enUnder1000(g, useAnd);
      const scale = EN_SCALES[scaleIdx];
      if (useAnd && scaleIdx === 0 && g < 100 && parts.length > 0) {
        parts.push(`and ${chunk}`);
      } else {
        parts.push(scale ? `${chunk} ${scale}` : chunk);
      }
    }
    intWords = parts.join(" ");
  }

  let out = intWords;
  if (!parsed.isInteger) {
    const decWords = Array.from(parsed.trimmedDecStr)
      .map((ch) => EN_ONES[Number(ch)])
      .join(" ");
    out += ` point ${decWords}`;
  }
  if (parsed.negative) {
    out = `minus ${out}`;
  }
  return { value: capitalize ? capitalizeFirst(out) : out };
}

// ============================================================================
// French (France / Belgium / Switzerland, long scale up to billiard - 18 digits)
// ============================================================================

const FR_UNITS = [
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

function frTensWord(t: number, variant: FrenchVariant): string {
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

function frUnder100(n: number, variant: FrenchVariant, pluralFinal: boolean): string {
  if (n < 20) return FR_UNITS[n];
  const t = Math.floor(n / 10);
  const u = n % 10;

  if (variant === "fr") {
    if (t === 7) {
      if (u === 1) return "soixante et onze";
      return `soixante-${FR_UNITS[10 + u]}`;
    }
    if (t === 8) {
      if (u === 0) return pluralFinal ? "quatre-vingts" : "quatre-vingt";
      return `quatre-vingt-${FR_UNITS[u]}`;
    }
    if (t === 9) {
      return `quatre-vingt-${FR_UNITS[10 + u]}`;
    }
  } else if (variant === "be" && t === 8) {
    if (u === 0) return pluralFinal ? "quatre-vingts" : "quatre-vingt";
    return `quatre-vingt-${FR_UNITS[u]}`;
  }

  const base = frTensWord(t, variant);
  if (u === 0) return base;
  if (u === 1) return `${base} et un`;
  return `${base}-${FR_UNITS[u]}`;
}

function frUnder1000(n: number, variant: FrenchVariant, pluralFinal: boolean): string {
  if (n < 100) return frUnder100(n, variant, pluralFinal);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const hPart = h === 1 ? "cent" : `${FR_UNITS[h]} ${rem === 0 && pluralFinal ? "cents" : "cent"}`;
  if (rem === 0) return hPart;
  return `${hPart} ${frUnder100(rem, variant, pluralFinal)}`;
}

const FR_SCALES: [string, string][] = [
  ["", ""],
  ["mille", "mille"],
  ["million", "millions"],
  ["milliard", "milliards"],
  ["billion", "billions"],
  ["billiard", "billiards"],
];

export function toFrench(
  parsed: ParsedNumber,
  variant: FrenchVariant = "fr",
  capitalize = false,
): WesternResult {
  if (parsed.intStr.length > 18) {
    return { value: "", errorKey: "western.outOfRange" };
  }

  let intWords: string;
  if (parsed.intStr === "0") {
    intWords = "zéro";
  } else {
    const groups = splitThousands(parsed.intStr);
    const parts: string[] = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const scaleIdx = groups.length - 1 - i;
      if (g === 0) continue;

      if (scaleIdx === 0) {
        parts.push(frUnder1000(g, variant, true));
      } else if (scaleIdx === 1) {
        // "mille" is invariable; never "un mille", and no plural -s before "mille"
        parts.push(g === 1 ? "mille" : `${frUnder1000(g, variant, false)} mille`);
      } else {
        // million, milliard, billion, billiard are nouns, so "deux cents millions" / "quatre-vingts millions" take -s
        const [sing, plur] = FR_SCALES[scaleIdx];
        parts.push(`${frUnder1000(g, variant, true)} ${g > 1 ? plur : sing}`);
      }
    }
    intWords = parts.join(" ");
  }

  let out = intWords;
  if (!parsed.isInteger) {
    const decWords = Array.from(parsed.trimmedDecStr)
      .map((ch) => FR_UNITS[Number(ch)])
      .join(" ");
    out += ` virgule ${decWords}`;
  }
  if (parsed.negative) {
    out = `moins ${out}`;
  }
  return { value: capitalize ? capitalizeFirst(out) : out };
}

// ============================================================================
// German (Duden standard, long scale up to Billiarde - 18 digits)
// ============================================================================

const DE_UNITS = [
  "null",
  "eins",
  "zwei",
  "drei",
  "vier",
  "fünf",
  "sechs",
  "sieben",
  "acht",
  "neun",
  "zehn",
  "elf",
  "zwölf",
  "dreizehn",
  "vierzehn",
  "fünfzehn",
  "sechzehn",
  "siebzehn",
  "achtzehn",
  "neunzehn",
];

const DE_TENS = [
  "",
  "",
  "zwanzig",
  "dreißig",
  "vierzig",
  "fünfzig",
  "sechzig",
  "siebzig",
  "achtzig",
  "neunzig",
];

function deUnder100(n: number, standaloneOne: boolean): string {
  if (n === 1) return standaloneOne ? "eins" : "ein";
  if (n < 20) return DE_UNITS[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  if (u === 0) return DE_TENS[t];
  const uWord = u === 1 ? "ein" : DE_UNITS[u];
  return `${uWord}und${DE_TENS[t]}`;
}

function deUnder1000(n: number, standaloneOne: boolean): string {
  if (n < 100) return deUnder100(n, standaloneOne);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const hWord = h === 1 ? "einhundert" : `${DE_UNITS[h]}hundert`;
  if (rem === 0) return hWord;
  return `${hWord}${deUnder100(rem, standaloneOne)}`;
}

// Long scale feminine nouns for 10^6, 10^9, 10^12, 10^15
const DE_LARGE_SCALES: [string, string][] = [
  ["", ""],
  ["", ""],
  ["Million", "Millionen"],
  ["Milliarde", "Milliarden"],
  ["Billion", "Billionen"],
  ["Billiarde", "Billiarden"],
];

export function toGerman(parsed: ParsedNumber, capitalize = false): WesternResult {
  if (parsed.intStr.length > 18) {
    return { value: "", errorKey: "western.outOfRange" };
  }

  let intWords: string;
  if (parsed.intStr === "0") {
    intWords = "null";
  } else {
    const groups = splitThousands(parsed.intStr);
    const spaceParts: string[] = [];
    let tailCompound = "";

    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const scaleIdx = groups.length - 1 - i;
      if (g === 0) continue;

      if (scaleIdx >= 2) {
        const [sing, plur] = DE_LARGE_SCALES[scaleIdx];
        if (g === 1) {
          spaceParts.push(`eine ${sing}`);
        } else {
          spaceParts.push(`${deUnder1000(g, false)} ${plur}`);
        }
      } else if (scaleIdx === 1) {
        tailCompound += `${deUnder1000(g, false)}tausend`;
      } else {
        tailCompound += deUnder1000(g, true);
      }
    }

    if (tailCompound) {
      spaceParts.push(tailCompound);
    }
    intWords = spaceParts.join(" ");
  }

  let out = intWords;
  if (!parsed.isInteger) {
    const decWords = Array.from(parsed.trimmedDecStr)
      .map((ch) => DE_UNITS[Number(ch)])
      .join(" ");
    out += ` Komma ${decWords}`;
  }
  if (parsed.negative) {
    out = `minus ${out}`;
  }
  return { value: capitalize ? capitalizeFirst(out) : out };
}

// ============================================================================
// Spanish (RAE Ortografía, long scale up to mil billones - 18 digits)
// ============================================================================

const ES_UNITS = [
  "cero",
  "uno",
  "dos",
  "tres",
  "cuatro",
  "cinco",
  "seis",
  "siete",
  "ocho",
  "nueve",
  "diez",
  "once",
  "doce",
  "trece",
  "catorce",
  "quince",
  "dieciséis",
  "diecisiete",
  "dieciocho",
  "diecinueve",
  "veinte",
  "veintiuno",
  "veintidós",
  "veintitrés",
  "veinticuatro",
  "veinticinco",
  "veintiséis",
  "veintisiete",
  "veintiocho",
  "veintinueve",
];

const ES_TENS = [
  "",
  "",
  "veinte",
  "treinta",
  "cuarenta",
  "cincuenta",
  "sesenta",
  "setenta",
  "ochenta",
  "noventa",
];

const ES_HUNDREDS = [
  "",
  "ciento",
  "doscientos",
  "trescientos",
  "cuatrocientos",
  "quinientos",
  "seiscientos",
  "setecientos",
  "ochocientos",
  "novecientos",
];

function esUnder100(n: number, apocopate: boolean): string {
  if (n === 1) return apocopate ? "un" : "uno";
  if (n === 21) return apocopate ? "veintiún" : "veintiuno";
  if (n < 30) return ES_UNITS[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  if (u === 0) return ES_TENS[t];
  return `${ES_TENS[t]} y ${u === 1 && apocopate ? "un" : ES_UNITS[u]}`;
}

function esUnder1000(n: number, apocopate: boolean): string {
  if (n === 100) return "cien";
  if (n < 100) return esUnder100(n, apocopate);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (rem === 0) return ES_HUNDREDS[h];
  return `${ES_HUNDREDS[h]} ${esUnder100(rem, apocopate)}`;
}

function esUnderMillion(n: number, apocopate: boolean): string {
  if (n < 1000) return esUnder1000(n, apocopate);
  const thousands = Math.floor(n / 1000);
  const rest = n % 1000;
  const tPart = thousands === 1 ? "mil" : `${esUnder1000(thousands, true)} mil`;
  if (rest === 0) return tPart;
  return `${tPart} ${esUnder1000(rest, apocopate)}`;
}

export function toSpanish(parsed: ParsedNumber, capitalize = false): WesternResult {
  if (parsed.intStr.length > 18) {
    return { value: "", errorKey: "western.outOfRange" };
  }

  let intWords: string;
  if (parsed.intStr === "0") {
    intWords = "cero";
  } else {
    // Spanish long scale splits by 10^6: billones (10^12), millones (10^6), units
    const padded = parsed.intStr.padStart(18, "0");
    const billones = Number(padded.slice(0, 6));
    const millones = Number(padded.slice(6, 12));
    const units = Number(padded.slice(12, 18));

    const parts: string[] = [];
    if (billones > 0) {
      parts.push(billones === 1 ? "un billón" : `${esUnderMillion(billones, true)} billones`);
    }
    if (millones > 0) {
      parts.push(millones === 1 ? "un millón" : `${esUnderMillion(millones, true)} millones`);
    }
    if (units > 0) {
      parts.push(esUnderMillion(units, false));
    }
    intWords = parts.join(" ");
  }

  let out = intWords;
  if (!parsed.isInteger) {
    const decWords = Array.from(parsed.trimmedDecStr)
      .map((ch) => ES_UNITS[Number(ch)])
      .join(" ");
    out += ` coma ${decWords}`;
  }
  if (parsed.negative) {
    out = `menos ${out}`;
  }
  return { value: capitalize ? capitalizeFirst(out) : out };
}

// ============================================================================
// Italian (standard, long scale up to biliardo - 18 digits)
// ============================================================================

const IT_UNITS = [
  "zero",
  "uno",
  "due",
  "tre",
  "quattro",
  "cinque",
  "sei",
  "sette",
  "otto",
  "nove",
  "dieci",
  "undici",
  "dodici",
  "tredici",
  "quattordici",
  "quindici",
  "sedici",
  "diciassette",
  "diciotto",
  "diciannove",
];

const IT_TENS = [
  "",
  "",
  "venti",
  "trenta",
  "quaranta",
  "cinquanta",
  "sessanta",
  "settanta",
  "ottanta",
  "novanta",
];

function itUnder100(n: number, isCompound: boolean): string {
  if (n < 20) {
    if (n === 3 && isCompound) return "tré";
    return IT_UNITS[n];
  }
  const t = Math.floor(n / 10);
  const u = n % 10;
  let tenWord = IT_TENS[t];
  if (u === 0) return tenWord;
  // Drop final vowel of tens before uno (1) or otto (8)
  if (u === 1 || u === 8) {
    tenWord = tenWord.slice(0, -1);
  }
  const unitWord = u === 3 ? "tré" : IT_UNITS[u];
  return tenWord + unitWord;
}

function itUnder1000(n: number): string {
  if (n < 100) return itUnder100(n, false);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const hPrefix = h === 1 ? "cento" : `${IT_UNITS[h]}cento`;
  if (rem === 0) return hPrefix;
  // "centottanta" drops one 'o' before 80..89 (optional in modern Italian, standard in "centottanta")
  if (rem >= 80 && rem < 90) {
    return `${hPrefix.slice(0, -1)}${itUnder100(rem, true)}`;
  }
  return `${hPrefix}${itUnder100(rem, true)}`;
}

const IT_LARGE_SCALES: [string, string][] = [
  ["", ""],
  ["", ""],
  ["milione", "milioni"],
  ["miliardo", "miliardi"],
  ["bilione", "bilioni"],
  ["biliardo", "biliardi"],
];

export function toItalian(parsed: ParsedNumber, capitalize = false): WesternResult {
  if (parsed.intStr.length > 18) {
    return { value: "", errorKey: "western.outOfRange" };
  }

  let intWords: string;
  if (parsed.intStr === "0") {
    intWords = "zero";
  } else {
    const groups = splitThousands(parsed.intStr);
    const spaceParts: string[] = [];
    let tailCompound = "";

    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const scaleIdx = groups.length - 1 - i;
      if (g === 0) continue;

      if (scaleIdx >= 2) {
        const [sing, plur] = IT_LARGE_SCALES[scaleIdx];
        spaceParts.push(g === 1 ? `un ${sing}` : `${itUnder1000(g)} ${plur}`);
      } else if (scaleIdx === 1) {
        tailCompound += g === 1 ? "mille" : `${itUnder1000(g)}mila`;
      } else {
        tailCompound += itUnder1000(g);
      }
    }

    if (tailCompound) {
      spaceParts.push(tailCompound);
    }
    intWords = spaceParts.join(" ");
  }

  let out = intWords;
  if (!parsed.isInteger) {
    const decWords = Array.from(parsed.trimmedDecStr)
      .map((ch) => IT_UNITS[Number(ch)])
      .join(" ");
    out += ` virgola ${decWords}`;
  }
  if (parsed.negative) {
    out = `meno ${out}`;
  }
  return { value: capitalize ? capitalizeFirst(out) : out };
}

// ============================================================================
// Portuguese (standard short scale up to quatrilhão - 18 digits)
// ============================================================================

const PT_UNITS = [
  "zero",
  "um",
  "dois",
  "três",
  "quatro",
  "cinco",
  "seis",
  "sete",
  "oito",
  "nove",
  "dez",
  "onze",
  "doze",
  "treze",
  "catorze",
  "quinze",
  "dezesseis",
  "dezessete",
  "dezoito",
  "dezenove",
];

const PT_TENS = [
  "",
  "",
  "vinte",
  "trinta",
  "quarenta",
  "cinquenta",
  "sessenta",
  "setenta",
  "oitenta",
  "noventa",
];

const PT_HUNDREDS = [
  "",
  "cento",
  "duzentos",
  "trezentos",
  "quatrocentos",
  "quinhentos",
  "seiscentos",
  "setecentos",
  "oitocentos",
  "novecentos",
];

const PT_SCALES: [string, string][] = [
  ["", ""],
  ["mil", "mil"],
  ["milhão", "milhões"],
  ["bilhão", "bilhões"],
  ["trilhão", "trilhões"],
  ["quatrilhão", "quatrilhões"],
];

function ptUnder100(n: number): string {
  if (n < 20) return PT_UNITS[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  return u === 0 ? PT_TENS[t] : `${PT_TENS[t]} e ${PT_UNITS[u]}`;
}

function ptUnder1000(n: number): string {
  if (n === 100) return "cem";
  if (n < 100) return ptUnder100(n);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (rem === 0) return PT_HUNDREDS[h];
  return `${PT_HUNDREDS[h]} e ${ptUnder100(rem)}`;
}

export function toPortuguese(parsed: ParsedNumber, capitalize = false): WesternResult {
  if (parsed.intStr.length > 18) {
    return { value: "", errorKey: "western.outOfRange" };
  }

  let intWords: string;
  if (parsed.intStr === "0") {
    intWords = "zero";
  } else {
    const groups = splitThousands(parsed.intStr);
    const items: { text: string; val: number; scaleIdx: number }[] = [];

    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const scaleIdx = groups.length - 1 - i;
      if (g === 0) continue;

      if (scaleIdx === 0) {
        items.push({ text: ptUnder1000(g), val: g, scaleIdx });
      } else if (scaleIdx === 1) {
        items.push({ text: g === 1 ? "mil" : `${ptUnder1000(g)} mil`, val: g, scaleIdx });
      } else {
        const [sing, plur] = PT_SCALES[scaleIdx];
        items.push({ text: `${ptUnder1000(g)} ${g === 1 ? sing : plur}`, val: g, scaleIdx });
      }
    }

    // Portuguese connecting rule:
    // Use " e " before the final group when it is < 100 or an exact multiple of 100 (e.g. 1200 => "mil e duzentos"),
    // otherwise space (e.g. 1250 => "mil duzentos e cinquenta").
    let joined = "";
    for (let i = 0; i < items.length; i++) {
      const cur = items[i];
      if (i === 0) {
        joined = cur.text;
        continue;
      }
      const isLast = i === items.length - 1;
      if (isLast && cur.scaleIdx === 0 && (cur.val < 100 || cur.val % 100 === 0)) {
        joined += ` e ${cur.text}`;
      } else {
        joined += ` ${cur.text}`;
      }
    }
    intWords = joined;
  }

  let out = intWords;
  if (!parsed.isInteger) {
    const decWords = Array.from(parsed.trimmedDecStr)
      .map((ch) => PT_UNITS[Number(ch)])
      .join(" ");
    out += ` vírgula ${decWords}`;
  }
  if (parsed.negative) {
    out = `menos ${out}`;
  }
  return { value: capitalize ? capitalizeFirst(out) : out };
}

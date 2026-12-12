import { VALID_PINYIN_SYLLABLES } from "./ime-core-data";

export type ZhPinyinScheme = "quanpin" | "xiaohe" | "ziranma" | "microsoft" | "sogou";

export interface ZhSchemeOption {
  id: ZhPinyinScheme;
  labelKey: string;
  usesSemicolon: boolean;
}

export const ZH_SCHEME_OPTIONS: ZhSchemeOption[] = [
  { id: "quanpin", labelKey: "textInput.zhScheme.quanpin", usesSemicolon: false },
  { id: "xiaohe", labelKey: "textInput.zhScheme.xiaohe", usesSemicolon: false },
  { id: "ziranma", labelKey: "textInput.zhScheme.ziranma", usesSemicolon: false },
  { id: "microsoft", labelKey: "textInput.zhScheme.microsoft", usesSemicolon: true },
  { id: "sogou", labelKey: "textInput.zhScheme.sogou", usesSemicolon: true },
];

interface ShuangpinTable {
  initials: Record<string, string>;
  finals: Record<string, string[]>;
  zeroInitials: Record<string, string>;
  usesSemicolon: boolean;
}

const COMMON_INITIALS: Record<string, string> = {
  b: "b",
  p: "p",
  m: "m",
  f: "f",
  d: "d",
  t: "t",
  n: "n",
  l: "l",
  g: "g",
  k: "k",
  h: "h",
  j: "j",
  q: "q",
  x: "x",
  r: "r",
  z: "z",
  c: "c",
  s: "s",
  y: "y",
  w: "w",
  v: "zh",
  i: "ch",
  u: "sh",
};

const XIAOHE_ZERO: Record<string, string> = {
  aa: "a",
  ai: "ai",
  an: "an",
  ah: "ang",
  ao: "ao",
  ee: "e",
  ei: "ei",
  en: "en",
  eg: "eng",
  er: "er",
  oo: "o",
  ou: "ou",
};

const O_ZERO_BASE: Record<string, string> = {
  oa: "a",
  ol: "ai",
  oj: "an",
  oh: "ang",
  ok: "ao",
  oe: "e",
  oz: "ei",
  of: "en",
  og: "eng",
  or: "er",
  oo: "o",
  ob: "ou",
};

const ZIRANMA_FINALS: Record<string, string[]> = {
  a: ["a"],
  b: ["ou"],
  c: ["iao"],
  d: ["iang", "uang"],
  e: ["e"],
  f: ["en"],
  g: ["eng"],
  h: ["ang"],
  i: ["i"],
  j: ["an"],
  k: ["ao"],
  l: ["ai"],
  m: ["ian"],
  n: ["in"],
  o: ["o", "uo"],
  p: ["un"],
  q: ["iu"],
  r: ["uan", "er"],
  s: ["ong", "iong"],
  t: ["ue", "ve"],
  u: ["u"],
  v: ["ui", "v"],
  w: ["ia", "ua"],
  x: ["ie"],
  y: ["uai", "ing"],
  z: ["ei"],
};

const SHUANGPIN_TABLES: Record<Exclude<ZhPinyinScheme, "quanpin">, ShuangpinTable> = {
  xiaohe: {
    initials: COMMON_INITIALS,
    finals: {
      a: ["a"],
      b: ["in"],
      c: ["ao"],
      d: ["ai"],
      e: ["e"],
      f: ["en"],
      g: ["eng"],
      h: ["ang"],
      i: ["i"],
      j: ["an"],
      k: ["ing", "uai"],
      l: ["iang", "uang"],
      m: ["ian"],
      n: ["iao"],
      o: ["o", "uo"],
      p: ["ie"],
      q: ["iu"],
      r: ["uan", "er"],
      s: ["ong", "iong"],
      t: ["ue", "ve"],
      u: ["u"],
      v: ["ui", "v"],
      w: ["ei"],
      x: ["ia", "ua"],
      y: ["un"],
      z: ["ou"],
    },
    zeroInitials: XIAOHE_ZERO,
    usesSemicolon: false,
  },
  ziranma: {
    initials: COMMON_INITIALS,
    finals: ZIRANMA_FINALS,
    zeroInitials: XIAOHE_ZERO,
    usesSemicolon: false,
  },
  microsoft: {
    initials: COMMON_INITIALS,
    finals: {
      ...ZIRANMA_FINALS,
      t: ["ue"],
      v: ["ui", "ve"],
      y: ["uai", "v"],
      ";": ["ing"],
    },
    zeroInitials: O_ZERO_BASE,
    usesSemicolon: true,
  },
  sogou: {
    initials: COMMON_INITIALS,
    finals: {
      ...ZIRANMA_FINALS,
      t: ["ue", "ve"],
      v: ["ui", "v"],
      y: ["uai", "v"],
      ";": ["ing"],
    },
    zeroInitials: O_ZERO_BASE,
    usesSemicolon: true,
  },
};

export function schemeUsesSemicolon(scheme: ZhPinyinScheme): boolean {
  return scheme === "microsoft" || scheme === "sogou";
}

export interface DecodedShuangpinSegment {
  /** Decoded full-pinyin syllable (or partial initial if incomplete). */
  syllable: string;
  /** Number of raw characters consumed from the input buffer for this segment. */
  rawLen: number;
  /** Whether this segment is a complete valid syllable. */
  complete: boolean;
}

function decodePair(pair: string, table: ShuangpinTable): string | null {
  // 1. Check zero-initial table first (e.g. "aa" -> "a", "oj" -> "an", "ai" -> "ai")
  const zero = table.zeroInitials[pair];
  if (zero && VALID_PINYIN_SYLLABLES.has(zero)) {
    return zero;
  }

  // 2. Decode initial + final
  const initial = table.initials[pair[0]];
  const finals = table.finals[pair[1]];
  if (!initial || !finals) return null;

  for (const f of finals) {
    const candidate = initial + f;
    if (VALID_PINYIN_SYLLABLES.has(candidate)) {
      return candidate;
    }
    // Handle j/q/x/y + ü (v) -> ju/qu/xu/yu and jue/que/xue/yue
    if ((initial === "j" || initial === "q" || initial === "x" || initial === "y") && f.startsWith("v")) {
      const normalized = initial + "u" + f.slice(1);
      if (VALID_PINYIN_SYLLABLES.has(normalized)) {
        return normalized;
      }
    }
  }

  return null;
}

/**
 * Decode a Shuangpin input buffer (with optional `'` separators) into full-pinyin segments.
 */
export function decodeShuangpin(
  raw: string,
  scheme: Exclude<ZhPinyinScheme, "quanpin">
): DecodedShuangpinSegment[] {
  const table = SHUANGPIN_TABLES[scheme];
  const segments: DecodedShuangpinSegment[] = [];
  const lower = raw.toLowerCase();

  let i = 0;
  while (i < lower.length) {
    // Skip explicit apostrophes and attach them to previous segment or consume
    if (lower[i] === "'") {
      if (segments.length > 0) {
        segments[segments.length - 1].rawLen += 1;
      }
      i += 1;
      continue;
    }

    // Try 2-char pair if next char is not an apostrophe
    if (i + 1 < lower.length && lower[i + 1] !== "'") {
      const pair = lower.slice(i, i + 2);
      const decoded = decodePair(pair, table);
      if (decoded) {
        segments.push({ syllable: decoded, rawLen: 2, complete: true });
        i += 2;
        continue;
      }
    }

    // Incomplete single character (either at end of buffer or invalid pair)
    const ch = lower[i];
    const mappedInitial = table.initials[ch] ?? ch;
    segments.push({ syllable: mappedInitial, rawLen: 1, complete: false });
    i += 1;
  }

  return segments;
}

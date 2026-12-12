import { Converter as createOpenCCConverter } from "opencc-js";
import {
  CORE_JA_WORDS,
  CORE_ZH_CHARS,
  CORE_ZH_PHRASES,
  hiraganaToKatakana,
  romajiToHiragana,
  segmentPinyin,
} from "./ime-core-data";
import { getLoadedJaDict, getLoadedZhDict } from "./ime-dict";
import { decodeShuangpin, type ZhPinyinScheme } from "./shuangpin";

export type ImeLang = "zh-CN" | "zh-TW" | "ja-kanji" | "ja-hiragana" | "ja-katakana";

export interface ImeCandidate {
  text: string;
  /** How many characters of the current raw buffer (ZH) or kana string (JA) are consumed. */
  consumeChars: number;
  /** Optional subtle tag (e.g. "平", "片"). */
  tag?: string;
}

export interface ImeLookupResult {
  /** Display string shown in the composition preview (e.g. "ni'hao" or "にほんご"). */
  preedit: string;
  /** Candidate list for selection. */
  candidates: ImeCandidate[];
}

const s2twp = createOpenCCConverter({ from: "cn", to: "twp" });

const USER_FREQ_KEY = "pwautil_ime_user_freq_v1";
const MAX_FREQ_KEYS = 200;

let userFreqCache: Record<string, Record<string, number>> | null = null;

function loadUserFreq(): Record<string, Record<string, number>> {
  if (userFreqCache) return userFreqCache;
  try {
    const raw = localStorage.getItem(USER_FREQ_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        userFreqCache = parsed as Record<string, Record<string, number>>;
        return userFreqCache;
      }
    }
  } catch {
    // Ignore storage errors
  }
  userFreqCache = {};
  return userFreqCache;
}

export function recordImeSelection(lang: ImeLang, key: string, word: string): void {
  if (!key || !word) return;
  const freq = loadUserFreq();
  const bucketKey = `${lang}:${key}`;
  if (!freq[bucketKey]) {
    const keys = Object.keys(freq);
    if (keys.length >= MAX_FREQ_KEYS) {
      delete freq[keys[0]];
    }
    freq[bucketKey] = {};
  }
  freq[bucketKey][word] = (freq[bucketKey][word] || 0) + 1;
  try {
    localStorage.setItem(USER_FREQ_KEY, JSON.stringify(freq));
  } catch {
    // Ignore storage quota errors
  }
}

function getUserBoosted(lang: ImeLang, key: string): string[] {
  const freq = loadUserFreq();
  const bucket = freq[`${lang}:${key}`];
  if (!bucket) return [];
  return Object.entries(bucket)
    .sort((a, b) => b[1] - a[1])
    .map(([w]) => w);
}

// ============================================================================
// Punctuation mapping
// ============================================================================

const ZH_CN_PUNCT: Record<string, string> = {
  ",": "，",
  ".": "。",
  "?": "？",
  "!": "！",
  ":": "：",
  ";": "；",
  "(": "（",
  ")": "）",
  "[": "【",
  "]": "】",
  "<": "《",
  ">": "》",
  "\\": "、",
  "^": "……",
  _: "——",
};

const ZH_TW_PUNCT: Record<string, string> = {
  ...ZH_CN_PUNCT,
  "[": "「",
  "]": "」",
  "{": "『",
  "}": "』",
};

const JA_PUNCT: Record<string, string> = {
  ",": "、",
  ".": "。",
  "?": "？",
  "!": "！",
  ":": "：",
  ";": "；",
  "(": "（",
  ")": "）",
  "[": "「",
  "]": "」",
  "{": "『",
  "}": "』",
  "/": "・",
  "~": "〜",
};

export function mapImePunctuation(
  key: string,
  lang: ImeLang,
  fullWidth: boolean,
  quoteState: { doubleOpen: boolean; singleOpen: boolean }
): string | null {
  if (!fullWidth) return null;

  if (lang === "zh-CN" || lang === "zh-TW") {
    if (key === '"') {
      const ch = quoteState.doubleOpen ? "”" : "“";
      quoteState.doubleOpen = !quoteState.doubleOpen;
      return ch;
    }
    if (key === "'") {
      const ch = quoteState.singleOpen ? "’" : "‘";
      quoteState.singleOpen = !quoteState.singleOpen;
      return ch;
    }
    const table = lang === "zh-TW" ? ZH_TW_PUNCT : ZH_CN_PUNCT;
    return table[key] ?? null;
  }

  return JA_PUNCT[key] ?? null;
}

// ============================================================================
// Chinese Pinyin Lookup
// ============================================================================

function getSingleCharsForSyllable(syl: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  // When Rime 雾凇拼音 is loaded, prefer its frequency-ranked 8105 char order first
  const fullDict = getLoadedZhDict();
  if (fullDict) {
    const ext = fullDict.chars.get(syl);
    if (ext) {
      for (const ch of ext) {
        if (!seen.has(ch)) {
          seen.add(ch);
          result.push(ch);
        }
      }
    }
  }

  const core = CORE_ZH_CHARS[syl];
  if (core) {
    for (const ch of core) {
      if (!seen.has(ch)) {
        seen.add(ch);
        result.push(ch);
      }
    }
  }

  return result;
}

function getPhrasesForKey(key: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  // When Rime 雾凇拼音 is loaded, prefer its frequency-ranked phrase order first
  const fullDict = getLoadedZhDict();
  if (fullDict) {
    const ext = fullDict.phrases.get(key);
    if (ext) {
      for (const w of ext) {
        if (!seen.has(w)) {
          seen.add(w);
          result.push(w);
        }
      }
    }
  }

  const core = CORE_ZH_PHRASES[key];
  if (core) {
    for (const w of core) {
      if (!seen.has(w)) {
        seen.add(w);
        result.push(w);
      }
    }
  }

  return result;
}

function getInitialPhrases(initKey: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const fullDict = getLoadedZhDict();
  if (fullDict) {
    const ext = fullDict.initials.get(initKey);
    if (ext) {
      for (const w of ext) {
        if (!seen.has(w)) {
          seen.add(w);
          result.push(w);
        }
      }
    }
  }

  // Also check core phrases initials if needed
  if (result.length < 8) {
    for (const [py, words] of Object.entries(CORE_ZH_PHRASES)) {
      const segs = segmentPinyin(py);
      if (segs.length === initKey.length && segs.map((s) => s[0]).join("") === initKey) {
        for (const w of words) {
          if (!seen.has(w)) {
            seen.add(w);
            result.push(w);
          }
        }
      }
      if (result.length >= 12) break;
    }
  }

  return result;
}

/**
 * Compute how many raw characters in `raw` correspond to the first `syllableCount` segments
 * (accounting for optional `'` separators).
 */
function rawLengthForSegments(raw: string, segments: string[], count: number): number {
  let targetChars = 0;
  for (let i = 0; i < count; i++) {
    targetChars += segments[i].length;
  }
  let seenLetters = 0;
  let pos = 0;
  while (pos < raw.length && seenLetters < targetChars) {
    if (raw[pos] !== "'") {
      seenLetters++;
    }
    pos++;
  }
  // Also consume an immediately following apostrophe separator if present
  while (pos < raw.length && raw[pos] === "'") {
    pos++;
  }
  return pos;
}

function lookupChinese(
  raw: string,
  isTraditional: boolean,
  zhScheme: ZhPinyinScheme = "quanpin"
): ImeLookupResult {
  const lang: ImeLang = isTraditional ? "zh-TW" : "zh-CN";

  let segments: string[];
  let consumeForCount: (count: number) => number;

  if (zhScheme === "quanpin") {
    segments = segmentPinyin(raw);
    consumeForCount = (count: number) => rawLengthForSegments(raw, segments, count);
  } else {
    const decoded = decodeShuangpin(raw, zhScheme);
    segments = decoded.map((d) => d.syllable);
    consumeForCount = (count: number) => {
      let total = 0;
      for (let i = 0; i < Math.min(count, decoded.length); i++) {
        total += decoded[i].rawLen;
      }
      return total;
    };
  }

  const preedit = segments.join("'");
  const flatKey = segments.join("");

  const candidates: ImeCandidate[] = [];
  const seen = new Set<string>();

  const addCand = (rawWord: string, consumeChars: number) => {
    const text = isTraditional ? s2twp(rawWord) : rawWord;
    if (!text || seen.has(text)) return;
    seen.add(text);
    candidates.push({ text, consumeChars });
  };

  // 1. User-learned top candidates for exact key
  for (const w of getUserBoosted(lang, flatKey)) {
    addCand(w, raw.length);
  }

  // 2. Exact full-phrase match
  for (const w of getPhrasesForKey(flatKey)) {
    addCand(w, raw.length);
  }

  // 3. Multi-syllable composition: greedy longest-phrase join across all segments
  if (segments.length >= 2) {
    let composed = "";
    let idx = 0;
    let validCompose = true;
    while (idx < segments.length) {
      let matched = false;
      for (let end = Math.min(segments.length, idx + 4); end > idx + 1; end--) {
        const subKey = segments.slice(idx, end).join("");
        const subPhrases = getPhrasesForKey(subKey);
        if (subPhrases.length > 0) {
          composed += subPhrases[0];
          idx = end;
          matched = true;
          break;
        }
      }
      if (!matched) {
        const chars = getSingleCharsForSyllable(segments[idx]);
        if (chars.length > 0) {
          composed += chars[0];
          idx++;
        } else {
          validCompose = false;
          break;
        }
      }
    }
    if (validCompose && composed.length >= 2) {
      addCand(composed, raw.length);
    }
  }

  // 4. Initials / abbreviated pinyin match (e.g. "nh" -> "你好", "zg" -> "中国")
  if (zhScheme === "quanpin" && flatKey.length >= 2 && flatKey.length <= 4 && /^[a-z]+$/.test(flatKey)) {
    for (const w of getInitialPhrases(flatKey)) {
      addCand(w, raw.length);
    }
  }

  // 5. Longest prefix phrases (so user can commit first word and keep typing remaining syllables)
  if (segments.length >= 2) {
    for (let len = Math.min(segments.length - 1, 4); len >= 2; len--) {
      const prefixKey = segments.slice(0, len).join("");
      const consume = consumeForCount(len);
      for (const w of getPhrasesForKey(prefixKey).slice(0, 6)) {
        addCand(w, consume);
      }
    }
  }

  // 6. Single characters for the first syllable
  if (segments.length >= 1) {
    const firstSyl = segments[0];
    const consumeFirst = consumeForCount(1);
    for (const ch of getSingleCharsForSyllable(firstSyl)) {
      addCand(ch, consumeFirst);
      if (candidates.length >= 60) break;
    }

    // If first segment is an incomplete prefix (e.g. "zh", "ch", "sh", "b"), suggest top chars from matching syllables
    if (candidates.length < 18 && firstSyl.length >= 1) {
      for (const [syl, chars] of Object.entries(CORE_ZH_CHARS)) {
        if (syl.startsWith(firstSyl) && syl !== firstSyl) {
          for (const ch of chars.slice(0, 3)) {
            addCand(ch, consumeFirst);
          }
          if (candidates.length >= 36) break;
        }
      }
    }
  }

  return { preedit, candidates };
}

// ============================================================================
// Japanese Romaji -> Kana -> Kanji Lookup
// ============================================================================

const HIRAGANA_TO_CONSONANT: Record<string, string> = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "k", き: "k", く: "k", け: "k", こ: "k",
  が: "g", ぎ: "g", ぐ: "g", げ: "g", ご: "g",
  さ: "s", し: "s", す: "s", せ: "s", そ: "s",
  ざ: "z", じ: "z", ず: "z", ぜ: "z", ぞ: "z",
  た: "t", ち: "t", つ: "t", て: "t", と: "t",
  だ: "d", ぢ: "d", づ: "d", で: "d", ど: "d",
  な: "n", に: "n", ぬ: "n", ね: "n", の: "n",
  は: "h", ひ: "h", ふ: "h", へ: "h", ほ: "h",
  ば: "b", び: "b", ぶ: "b", べ: "b", ぼ: "b",
  ぱ: "p", ぴ: "p", ぷ: "p", ぺ: "p", ぽ: "p",
  ま: "m", み: "m", む: "m", め: "m", も: "m",
  や: "y", ゆ: "y", よ: "y",
  ら: "r", り: "r", る: "r", れ: "r", ろ: "r",
  わ: "w", を: "w",
};

function lookupJapaneseKanjiForReading(reading: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushAll = (list?: string[]) => {
    if (!list) return;
    for (const item of list) {
      if (!seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  };

  pushAll(getUserBoosted("ja-kanji", reading));
  pushAll(CORE_JA_WORDS[reading]);

  const jaDict = getLoadedJaDict();
  if (jaDict) {
    pushAll(jaDict.okuriNasi.get(reading));

    // Try okuri-ari stem + okurigana split (e.g. "たべる" -> stem "たべ" + okuri "る" (r))
    if (reading.length >= 2) {
      for (let split = reading.length - 1; split >= 1; split--) {
        const stem = reading.slice(0, split);
        const okuri = reading.slice(split);
        const okuriInitial = HIRAGANA_TO_CONSONANT[okuri[0]];
        if (!okuriInitial) continue;
        const cands = jaDict.okuriAri.get(stem + okuriInitial);
        if (cands) {
          for (const c of cands) {
            const full = c + okuri;
            if (!seen.has(full)) {
              seen.add(full);
              result.push(full);
            }
          }
        }
      }
    }
  }

  return result;
}

function lookupJapanese(raw: string, mode: "ja-kanji" | "ja-hiragana" | "ja-katakana"): ImeLookupResult {
  const { kana, pending } = romajiToHiragana(raw, false);
  const { kana: finalizedKana } = romajiToHiragana(raw, true);

  if (mode === "ja-hiragana") {
    const preedit = kana + pending;
    const candidates: ImeCandidate[] = [];
    if (finalizedKana) {
      candidates.push({ text: finalizedKana, consumeChars: raw.length, tag: "平" });
      const kata = hiraganaToKatakana(finalizedKana);
      if (kata !== finalizedKana) {
        candidates.push({ text: kata, consumeChars: raw.length, tag: "片" });
      }
    }
    return { preedit, candidates };
  }

  if (mode === "ja-katakana") {
    const kata = hiraganaToKatakana(kana);
    const finalizedKata = hiraganaToKatakana(finalizedKana);
    const preedit = kata + pending;
    const candidates: ImeCandidate[] = [];
    if (finalizedKata) {
      candidates.push({ text: finalizedKata, consumeChars: raw.length, tag: "片" });
      if (finalizedKana !== finalizedKata) {
        candidates.push({ text: finalizedKana, consumeChars: raw.length, tag: "平" });
      }
    }
    return { preedit, candidates };
  }

  // ja-kanji mode
  const preedit = kana + pending;
  const candidates: ImeCandidate[] = [];
  const seen = new Set<string>();

  const addCand = (text: string, consumeChars: number, tag?: string) => {
    if (!text || seen.has(text)) return;
    seen.add(text);
    candidates.push({ text, consumeChars, tag });
  };

  if (finalizedKana) {
    // 1. Exact reading Kanji matches
    const exact = lookupJapaneseKanjiForReading(finalizedKana);
    for (const w of exact) {
      addCand(w, raw.length);
      if (candidates.length >= 30) break;
    }

    // 2. Always include Hiragana and Katakana forms
    addCand(finalizedKana, raw.length, "平");
    const kata = hiraganaToKatakana(finalizedKana);
    if (kata !== finalizedKana) {
      addCand(kata, raw.length, "片");
    }

    // 3. Prefix Kanji matches if exact had few results (helps when user hasn't finished a word)
    if (candidates.length < 10 && finalizedKana.length >= 2) {
      for (const [reading, words] of Object.entries(CORE_JA_WORDS)) {
        if (reading.startsWith(finalizedKana) && reading !== finalizedKana) {
          for (const w of words.slice(0, 2)) {
            addCand(w, raw.length);
          }
          if (candidates.length >= 16) break;
        }
      }
    }
  }

  return { preedit, candidates };
}

export function lookupImeCandidates(
  raw: string,
  lang: ImeLang,
  zhScheme: ZhPinyinScheme = "quanpin"
): ImeLookupResult {
  if (!raw) return { preedit: "", candidates: [] };
  if (lang === "zh-CN") return lookupChinese(raw, false, zhScheme);
  if (lang === "zh-TW") return lookupChinese(raw, true, zhScheme);
  return lookupJapanese(raw, lang);
}

import Kuroshiro, {
  type KuroshiroAnalyzer,
  type KuroshiroConvertOptions,
  type KuroshiroMode,
  type KuroshiroRomajiSystem,
  type KuroshiroTarget,
  type KuroshiroToken,
} from "kuroshiro";
import DynamicDictionaries from "kuromoji/src/dict/DynamicDictionaries.js";
import Tokenizer, { type RawKuromojiToken } from "kuromoji/src/Tokenizer.js";
import {
  clearKuromojiDictCache,
  loadKuromojiDictBuffers,
  type KuromojiDictProgress,
} from "./kuromoji-dict";

export type { KuroshiroMode, KuroshiroRomajiSystem, KuroshiroTarget };

export interface MorphemeToken {
  index: number;
  surface_form: string;
  pos: string;
  pos_detail_1: string;
  pos_detail_2: string;
  pos_detail_3: string;
  posDetails: string[];
  conjugated_type: string;
  conjugated_form: string;
  basic_form: string;
  reading: string;
  readingHiragana: string;
  readingRomaji: string;
  pronunciation: string;
  word_type: string;
  word_position: number;
  isKanjiWord: boolean;
  isSymbol: boolean;
}

export interface JapaneseTextStats {
  total: number;
  kanji: number;
  hiragana: number;
  katakana: number;
  latin: number;
  other: number;
  lines: number;
}

export type RubySegment =
  | { type: "text"; text: string }
  | { type: "ruby"; base: string; rt: string };

export interface JapaneseAnalysisResult {
  hiraganaNormal: string;
  hiraganaSpaced: string;
  katakanaNormal: string;
  katakanaSpaced: string;
  romajiNormal: string;
  romajiSpaced: string;
  furiganaHtml: string;
  furiganaLines: RubySegment[][];
  okuriganaText: string;
  morphemes: MorphemeToken[];
  durationMs: number;
}

export interface PosMeta {
  ja: string;
  zh: string;
  en: string;
  color: string;
}

export const POS_META_MAP: Record<string, PosMeta> = {
  名詞: { ja: "名詞", zh: "名词", en: "Noun", color: "blue" },
  動詞: { ja: "動詞", zh: "动词", en: "Verb", color: "green" },
  形容詞: { ja: "形容詞", zh: "形容词", en: "Adjective", color: "purple" },
  副詞: { ja: "副詞", zh: "副词", en: "Adverb", color: "amber" },
  助詞: { ja: "助詞", zh: "助词", en: "Particle", color: "teal" },
  助動詞: { ja: "助動詞", zh: "助动词", en: "Aux. Verb", color: "cyan" },
  接続詞: { ja: "接続詞", zh: "接续词", en: "Conjunction", color: "pink" },
  連体詞: { ja: "連体詞", zh: "连体词", en: "Adnominal", color: "indigo" },
  感動詞: { ja: "感動詞", zh: "感叹词", en: "Interjection", color: "rose" },
  接頭詞: { ja: "接頭詞", zh: "接头词", en: "Prefix", color: "orange" },
  フィラー: { ja: "フィラー", zh: "填充词", en: "Filler", color: "slate" },
  記号: { ja: "記号", zh: "符号", en: "Symbol", color: "gray" },
  その他: { ja: "その他", zh: "其他", en: "Other", color: "gray" },
};

export function getPosMeta(pos: string): PosMeta {
  return POS_META_MAP[pos] ?? { ja: pos || "その他", zh: pos || "其他", en: pos || "Other", color: "gray" };
}

export interface SamplePreset {
  id: string;
  labelKey: string;
  text: string;
}

export const JAPANESE_SAMPLES: SamplePreset[] = [
  {
    id: "classic",
    labelKey: "ja.sample.classic",
    text: "吾輩は猫である。名前はまだ無い。\nどこで生れたかとんと見当がつかぬ。",
  },
  {
    id: "weather",
    labelKey: "ja.sample.weather",
    text: "今日の東京は晴れ時々曇りで、最高気温は22度の予想です。\n電車に乗って渋谷駅へ向かいます。",
  },
  {
    id: "daily",
    labelKey: "ja.sample.daily",
    text: "昨日は友達と美味しいラーメンを食べに行きました。\nとても楽しかったです！",
  },
  {
    id: "lyrics",
    labelKey: "ja.sample.lyrics",
    text: "感じ取れたら手を繋ごう、重なるのは人生のライン。",
  },
];

// Private-use placeholders so user-supplied `<`, `>`, `&` never interfere with
// Kuroshiro's `<ruby>/<rp>/<rt>` output and remain 100% XSS-safe.
const PH_AMP = "\uE000";
const PH_LT = "\uE001";
const PH_GT = "\uE002";

function maskHtmlChars(str: string): string {
  return str.replace(/&/g, PH_AMP).replace(/</g, PH_LT).replace(/>/g, PH_GT);
}

function unmaskToPlain(str: string): string {
  return str.replace(/\uE000/g, "&").replace(/\uE001/g, "<").replace(/\uE002/g, ">");
}

function unmaskToHtmlEscaped(str: string): string {
  return str.replace(/\uE000/g, "&amp;").replace(/\uE001/g, "&lt;").replace(/\uE002/g, "&gt;");
}

class CachedKuromojiAnalyzer implements KuroshiroAnalyzer {
  private tokenizer: Tokenizer | null = null;
  private onProgress?: (progress: KuromojiDictProgress) => void;
  private signal?: AbortSignal;

  constructor(onProgress?: (progress: KuromojiDictProgress) => void, signal?: AbortSignal) {
    this.onProgress = onProgress;
    this.signal = signal;
  }

  async init(): Promise<void> {
    if (this.tokenizer) return;

    const { buffers, allFromCache } = await loadKuromojiDictBuffers(this.onProgress, this.signal);

    const dic = new DynamicDictionaries();
    dic.loadTrie(new Int32Array(buffers["base.dat.gz"]), new Int32Array(buffers["check.dat.gz"]));
    dic.loadTokenInfoDictionaries(
      new Uint8Array(buffers["tid.dat.gz"]),
      new Uint8Array(buffers["tid_pos.dat.gz"]),
      new Uint8Array(buffers["tid_map.dat.gz"]),
    );
    dic.loadConnectionCosts(new Int16Array(buffers["cc.dat.gz"]));
    dic.loadUnknownDictionaries(
      new Uint8Array(buffers["unk.dat.gz"]),
      new Uint8Array(buffers["unk_pos.dat.gz"]),
      new Uint8Array(buffers["unk_map.dat.gz"]),
      new Uint8Array(buffers["unk_char.dat.gz"]),
      new Uint32Array(buffers["unk_compat.dat.gz"]),
      new Uint8Array(buffers["unk_invoke.dat.gz"]),
    );

    this.tokenizer = new Tokenizer(dic);
    const totalBytes = Object.values(buffers).reduce((sum, b) => sum + b.byteLength, 0);
    this.onProgress?.({
      phase: "ready",
      loadedBytes: totalBytes,
      totalBytes,
      percent: 100,
      fromCache: allFromCache,
    });
  }

  async parse(str = ""): Promise<KuroshiroToken[]> {
    if (!this.tokenizer) {
      throw new Error("Kuromoji analyzer is not initialized.");
    }
    if (str.trim() === "") return [];
    const raw: RawKuromojiToken[] = this.tokenizer.tokenize(str);
    return raw.map((tok) => ({
      surface_form: tok.surface_form,
      pos: tok.pos,
      pos_detail_1: tok.pos_detail_1,
      pos_detail_2: tok.pos_detail_2,
      pos_detail_3: tok.pos_detail_3,
      conjugated_type: tok.conjugated_type,
      conjugated_form: tok.conjugated_form,
      basic_form: tok.basic_form,
      reading: tok.reading,
      pronunciation: tok.pronunciation,
      verbose: {
        word_id: tok.word_id,
        word_type: tok.word_type,
        word_position: tok.word_position,
      },
    }));
  }
}

interface EngineInstance {
  kuroshiro: Kuroshiro;
  analyzer: CachedKuromojiAnalyzer;
}

let engineInstance: EngineInstance | null = null;
let engineInitPromise: Promise<EngineInstance> | null = null;

export function isJapaneseEngineReady(): boolean {
  return engineInstance !== null;
}

export async function ensureJapaneseEngine(
  onProgress?: (progress: KuromojiDictProgress) => void,
  signal?: AbortSignal,
): Promise<EngineInstance> {
  if (engineInstance) {
    return engineInstance;
  }
  if (engineInitPromise) {
    return engineInitPromise;
  }

  const promise = (async () => {
    const analyzer = new CachedKuromojiAnalyzer(onProgress, signal);
    const kuroshiro = new Kuroshiro();
    await kuroshiro.init(analyzer);
    const instance: EngineInstance = { kuroshiro, analyzer };
    engineInstance = instance;
    return instance;
  })();

  engineInitPromise = promise;
  try {
    return await promise;
  } finally {
    if (engineInitPromise === promise) {
      engineInitPromise = null;
    }
  }
}

export async function resetJapaneseEngineAndCache(): Promise<void> {
  engineInstance = null;
  engineInitPromise = null;
  await clearKuromojiDictCache();
}

export function computeJapaneseStats(text: string): JapaneseTextStats {
  if (!text) {
    return { total: 0, kanji: 0, hiragana: 0, katakana: 0, latin: 0, other: 0, lines: 0 };
  }
  let kanji = 0;
  let hiragana = 0;
  let katakana = 0;
  let latin = 0;
  let other = 0;
  let total = 0;

  for (const ch of text) {
    total++;
    if (Kuroshiro.Util.isKanji(ch)) {
      kanji++;
    } else if (Kuroshiro.Util.isHiragana(ch)) {
      hiragana++;
    } else if (Kuroshiro.Util.isKatakana(ch)) {
      katakana++;
    } else if (/[A-Za-z0-9]/.test(ch)) {
      latin++;
    } else {
      other++;
    }
  }

  const lines = text.split(/\r?\n/).length;
  return { total, kanji, hiragana, katakana, latin, other, lines };
}

/**
 * Safely parse Kuroshiro's `<ruby>` output for a single line into structured segments.
 * Handles both per-kanji `<ruby>漢<rp>(</rp><rt>かん</rt><rp>)</rp></ruby>`
 * and romaji multi-entry `<ruby>A<rp>(</rp><rt>a</rt><rp>)</rp>B<rp>(</rp><rt>b</rt><rp>)</rp></ruby>`.
 */
export function parseFuriganaLine(maskedRubyHtml: string): RubySegment[] {
  const segments: RubySegment[] = [];
  const rubyBlockRe = /<ruby>([\s\S]*?)<\/ruby>/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = rubyBlockRe.exec(maskedRubyHtml)) !== null) {
    if (match.index > lastIdx) {
      const plain = unmaskToPlain(maskedRubyHtml.slice(lastIdx, match.index));
      if (plain) segments.push({ type: "text", text: plain });
    }

    const inner = match[1];
    // Inside <ruby>, items are: base + <rp>...</rp><rt>reading</rt><rp>...</rp>
    const itemRe = /([\s\S]*?)<rp>[\s\S]*?<\/rp><rt>([\s\S]*?)<\/rt><rp>[\s\S]*?<\/rp>/g;
    let innerLast = 0;
    let itemMatch: RegExpExecArray | null;

    while ((itemMatch = itemRe.exec(inner)) !== null) {
      const base = unmaskToPlain(itemMatch[1]);
      const rt = unmaskToPlain(itemMatch[2]);
      if (base) {
        if (rt && rt !== base) {
          segments.push({ type: "ruby", base, rt });
        } else {
          segments.push({ type: "text", text: base });
        }
      }
      innerLast = itemRe.lastIndex;
    }

    if (innerLast < inner.length) {
      const rest = unmaskToPlain(inner.slice(innerLast));
      if (rest) segments.push({ type: "text", text: rest });
    }

    lastIdx = rubyBlockRe.lastIndex;
  }

  if (lastIdx < maskedRubyHtml.length) {
    const tail = unmaskToPlain(maskedRubyHtml.slice(lastIdx));
    if (tail) segments.push({ type: "text", text: tail });
  }

  return segments;
}

async function convertLineByLine(
  kuroshiro: Kuroshiro,
  text: string,
  options: KuroshiroConvertOptions,
): Promise<string[]> {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") {
      out.push(line);
    } else {
      out.push(await kuroshiro.convert(line, options));
    }
  }
  return out;
}

export interface AnalyzeOptions {
  rubyTarget: KuroshiroTarget;
  romajiSystem: KuroshiroRomajiSystem;
  delimiterStart: string;
  delimiterEnd: string;
}

export async function analyzeJapaneseText(
  text: string,
  options: AnalyzeOptions,
  onProgress?: (progress: KuromojiDictProgress) => void,
  signal?: AbortSignal,
): Promise<JapaneseAnalysisResult> {
  const startedAt = performance.now();
  const { kuroshiro, analyzer } = await ensureJapaneseEngine(onProgress, signal);

  const { rubyTarget, romajiSystem, delimiterStart, delimiterEnd } = options;

  const [
    hiraganaNormalLines,
    hiraganaSpacedLines,
    katakanaNormalLines,
    katakanaSpacedLines,
    romajiNormalLines,
    romajiSpacedLines,
    okuriganaLines,
    maskedFuriganaLines,
    rawTokens,
  ] = await Promise.all([
    convertLineByLine(kuroshiro, text, { to: "hiragana", mode: "normal" }),
    convertLineByLine(kuroshiro, text, { to: "hiragana", mode: "spaced" }),
    convertLineByLine(kuroshiro, text, { to: "katakana", mode: "normal" }),
    convertLineByLine(kuroshiro, text, { to: "katakana", mode: "spaced" }),
    convertLineByLine(kuroshiro, text, { to: "romaji", mode: "normal", romajiSystem }),
    convertLineByLine(kuroshiro, text, { to: "romaji", mode: "spaced", romajiSystem }),
    convertLineByLine(kuroshiro, text, {
      to: rubyTarget,
      mode: "okurigana",
      romajiSystem,
      delimiter_start: delimiterStart,
      delimiter_end: delimiterEnd,
    }),
    convertLineByLine(kuroshiro, maskHtmlChars(text), {
      to: rubyTarget,
      mode: "furigana",
      romajiSystem,
      delimiter_start: delimiterStart,
      delimiter_end: delimiterEnd,
    }),
    analyzer.parse(text),
  ]);

  const furiganaLines = maskedFuriganaLines.map((line) => parseFuriganaLine(line));
  const furiganaHtml = maskedFuriganaLines.map((line) => unmaskToHtmlEscaped(line)).join("\n");

  const morphemes: MorphemeToken[] = rawTokens
    .filter((tok) => tok.surface_form !== "\r" && tok.surface_form !== "\n")
    .map((tok, idx) => {
      const readingKata = tok.reading && tok.reading !== "*" ? tok.reading : "";
      const pronKata = tok.pronunciation && tok.pronunciation !== "*" ? tok.pronunciation : readingKata;
      const readingHira = readingKata ? Kuroshiro.Util.kanaToHiragna(readingKata) : "";
      const romajiSource = pronKata || (Kuroshiro.Util.hasKana(tok.surface_form) ? tok.surface_form : "");
      const readingRomaji = romajiSource
        ? Kuroshiro.Util.kanaToRomaji(Kuroshiro.Util.kanaToHiragna(romajiSource), romajiSystem)
        : "";

      const posDetails = [tok.pos_detail_1, tok.pos_detail_2, tok.pos_detail_3].filter(
        (d) => d && d !== "*",
      );

      const basicForm = tok.basic_form && tok.basic_form !== "*" ? tok.basic_form : tok.surface_form;

      return {
        index: idx + 1,
        surface_form: tok.surface_form,
        pos: tok.pos || "その他",
        pos_detail_1: tok.pos_detail_1 || "*",
        pos_detail_2: tok.pos_detail_2 || "*",
        pos_detail_3: tok.pos_detail_3 || "*",
        posDetails,
        conjugated_type: tok.conjugated_type && tok.conjugated_type !== "*" ? tok.conjugated_type : "",
        conjugated_form: tok.conjugated_form && tok.conjugated_form !== "*" ? tok.conjugated_form : "",
        basic_form: basicForm,
        reading: readingKata,
        readingHiragana: readingHira,
        readingRomaji,
        pronunciation: pronKata,
        word_type: tok.verbose?.word_type || "KNOWN",
        word_position: tok.verbose?.word_position ?? idx + 1,
        isKanjiWord: Kuroshiro.Util.hasKanji(tok.surface_form),
        isSymbol: tok.pos === "記号" || /^\s+$/.test(tok.surface_form),
      };
    });

  return {
    hiraganaNormal: hiraganaNormalLines.join("\n"),
    hiraganaSpaced: hiraganaSpacedLines.join("\n"),
    katakanaNormal: katakanaNormalLines.join("\n"),
    katakanaSpaced: katakanaSpacedLines.join("\n"),
    romajiNormal: romajiNormalLines.join("\n"),
    romajiSpaced: romajiSpacedLines.join("\n"),
    furiganaHtml,
    furiganaLines,
    okuriganaText: okuriganaLines.join("\n"),
    morphemes,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

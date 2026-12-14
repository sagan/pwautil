declare module "kuroshiro" {
  export type KuroshiroTarget = "hiragana" | "katakana" | "romaji";
  export type KuroshiroMode = "normal" | "spaced" | "okurigana" | "furigana";
  export type KuroshiroRomajiSystem = "nippon" | "passport" | "hepburn";

  export interface KuroshiroConvertOptions {
    to?: KuroshiroTarget;
    mode?: KuroshiroMode;
    romajiSystem?: KuroshiroRomajiSystem;
    delimiter_start?: string;
    delimiter_end?: string;
  }

  export interface KuroshiroToken {
    surface_form: string;
    pos: string;
    pos_detail_1: string;
    pos_detail_2: string;
    pos_detail_3: string;
    conjugated_type: string;
    conjugated_form: string;
    basic_form: string;
    reading?: string;
    pronunciation?: string;
    verbose?: {
      word_id?: number;
      word_type?: string;
      word_position?: number;
    };
  }

  export interface KuroshiroAnalyzer {
    init(): Promise<void>;
    parse(str?: string): Promise<KuroshiroToken[]>;
  }

  export interface KuroshiroUtil {
    isHiragana(ch: string): boolean;
    isKatakana(ch: string): boolean;
    isKana(ch: string): boolean;
    isKanji(ch: string): boolean;
    isJapanese(ch: string): boolean;
    hasHiragana(str: string): boolean;
    hasKatakana(str: string): boolean;
    hasKana(str: string): boolean;
    hasKanji(str: string): boolean;
    hasJapanese(str: string): boolean;
    kanaToHiragna(str: string): string;
    kanaToKatakana(str: string): string;
    kanaToRomaji(str: string, system?: KuroshiroRomajiSystem): string;
  }

  export default class Kuroshiro {
    static Util: KuroshiroUtil;
    init(analyzer: KuroshiroAnalyzer): Promise<void>;
    convert(str: string, options?: KuroshiroConvertOptions): Promise<string>;
  }
}

declare module "kuromoji/src/dict/DynamicDictionaries.js" {
  export default class DynamicDictionaries {
    loadTrie(baseBuffer: Int32Array, checkBuffer: Int32Array): DynamicDictionaries;
    loadTokenInfoDictionaries(
      tokenInfoBuffer: Uint8Array,
      posBuffer: Uint8Array,
      targetMapBuffer: Uint8Array,
    ): DynamicDictionaries;
    loadConnectionCosts(ccBuffer: Int16Array): DynamicDictionaries;
    loadUnknownDictionaries(
      unkBuffer: Uint8Array,
      unkPosBuffer: Uint8Array,
      unkMapBuffer: Uint8Array,
      catMapBuffer: Uint8Array,
      compatCatMapBuffer: Uint32Array,
      invokeDefBuffer: Uint8Array,
    ): DynamicDictionaries;
  }
}

declare module "kuromoji/src/Tokenizer.js" {
  import type DynamicDictionaries from "kuromoji/src/dict/DynamicDictionaries.js";

  export interface RawKuromojiToken {
    word_id: number;
    word_type: string;
    word_position: number;
    surface_form: string;
    pos: string;
    pos_detail_1: string;
    pos_detail_2: string;
    pos_detail_3: string;
    conjugated_type: string;
    conjugated_form: string;
    basic_form: string;
    reading?: string;
    pronunciation?: string;
  }

  export default class Tokenizer {
    constructor(dic: DynamicDictionaries);
    tokenize(text: string): RawKuromojiToken[];
  }
}

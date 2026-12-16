/**
 * Offline French Grapheme-to-Phoneme (IPA) Transcription Engine.
 * Combines a rule-based French phonological engine (works on ANY French word)
 * with a compact Lexique383 exception lexicon + sentence liaison rules.
 */

import { takesElision } from "./french-normalize";
import { numberToFrench } from "./french-numbers";

interface IpaLexiconData {
  lex: Record<string, string>;
  aspH: string[];
}

export interface IpaWordToken {
  raw: string;
  normalizedWord: string;
  ipa: string;
  source: "lexicon" | "rules" | "number" | "punct";
  liaisonWithNext?: string;
  elisionPrefix?: string;
}

export interface IpaTranscriptionResult {
  input: string;
  fullIpa: string;
  tokens: IpaWordToken[];
  wordCount: number;
  lexiconHits: number;
  ruleHits: number;
}

let lexPromise: Promise<{ lex: Record<string, string>; aspH: Set<string> }> | null = null;
let lexCache: { lex: Record<string, string>; aspH: Set<string> } | null = null;

export function isIpaLexiconLoaded(): boolean {
  return lexCache !== null;
}

export async function loadIpaLexicon(): Promise<{ lex: Record<string, string>; aspH: Set<string> }> {
  if (lexCache) return lexCache;
  if (!lexPromise) {
    lexPromise = import("./data/ipa-lexicon.json").then((mod) => {
      const raw = (mod.default ?? mod) as IpaLexiconData;
      lexCache = {
        lex: raw.lex,
        aspH: new Set(raw.aspH),
      };
      return lexCache;
    });
  }
  return lexPromise;
}

const VOWELS = new Set("aàâäeéèêëiîïoôöuùûüyœæ".split(""));

function isVowel(ch: string | undefined): boolean {
  return !!ch && VOWELS.has(ch);
}

function isConsonant(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[bcçdfghjklmnpqrstvwxz]/.test(ch);
}

function isNasalTrigger(word: string, nextIdx: number): boolean {
  // Nasalizes if at end of word OR followed by a consonant OTHER than n/m/h
  if (nextIdx >= word.length) return true;
  const c1 = word[nextIdx];
  if (isVowel(c1)) return false;
  if (c1 === "n" || c1 === "m" || c1 === "h") return false;
  return isConsonant(c1);
}

/**
 * Pure offline rule-based French Grapheme-to-Phoneme (G2P) converter.
 * Works on any arbitrary French word (including rare words, neologisms, and conjugated verbs).
 */
export function wordToIpaByRules(rawWord: string): string {
  const w = rawWord
    .toLowerCase()
    .trim()
    .replace(/[’‘`]/g, "'")
    .replace(/^[^a-zàâäæçéèêëîïôöœùûüÿ]+|[^a-zàâäæçéèêëîïôöœùûüÿ]+$/g, "");

  if (!w) return "";

  // Handle hyphenated words recursively
  if (w.includes("-")) {
    return w
      .split("-")
      .filter(Boolean)
      .map((part) => wordToIpaByRules(part))
      .join("");
  }

  // Monosyllabic e -> ə words
  const schwaMono: Record<string, string> = {
    le: "lə",
    de: "də",
    me: "mə",
    te: "tə",
    se: "sə",
    ne: "nə",
    ce: "sə",
    je: "ʒə",
    que: "kə",
  };
  if (schwaMono[w]) return schwaMono[w];

  let out = "";
  let i = 0;
  const len = w.length;

  // Detect probable 3rd-person plural silent -ent (words >= 5 chars ending in -ent,
  // excluding -ment adverbs and common non-verb adjectives/nouns in -ent)
  const NON_VERB_ENT = new Set([
    "argent",
    "accent",
    "absent",
    "client",
    "content",
    "couvent",
    "différent",
    "évident",
    "excellent",
    "fréquent",
    "parent",
    "patient",
    "présent",
    "président",
    "prudent",
    "récent",
    "serpent",
    "silent",
    "souvent",
    "student",
    "talent",
    "torrent",
    "urgent",
    "violent",
  ]);
  const isSilentVerbEnt =
    len >= 5 &&
    w.endsWith("ent") &&
    !w.endsWith("ment") &&
    !NON_VERB_ENT.has(w);

  while (i < len) {
    const ch = w[i];
    const next = w[i + 1];
    const next2 = w[i + 2];
    const next3 = w[i + 3];
    const prev = i > 0 ? w[i - 1] : undefined;
    const rem = len - i;

    // 1. Word-final multi-letter endings
    if (rem === 3 && w.slice(i) === "ent" && isSilentVerbEnt) {
      i += 3;
      continue;
    }

    if (rem === 4 && w.slice(i) === "tion" && prev !== "s") {
      out += "sjɔ̃";
      i += 4;
      continue;
    }

    if (rem === 5 && w.slice(i) === "tions" && prev !== "s") {
      out += "sjɔ̃";
      i += 5;
      continue;
    }

    if (rem === 4 && w.slice(i) === "eaux") {
      out += "o";
      i += 4;
      continue;
    }

    if (rem === 3 && w.slice(i) === "eau") {
      out += "o";
      i += 3;
      continue;
    }

    if (rem === 4 && w.slice(i) === "oient") {
      out += "wa";
      i += 4;
      continue;
    }

    if (rem === 5 && w.slice(i) === "aient") {
      out += "ɛ";
      i += 5;
      continue;
    }

    if (rem === 4 && (w.slice(i) === "ille" || w.slice(i) === "ills")) {
      // After consonant -> ij, after vowel -> j
      out += isVowel(prev) ? "j" : "ij";
      i += 4;
      continue;
    }

    if (rem === 3 && w.slice(i) === "ail") {
      out += "aj";
      i += 3;
      continue;
    }

    if (rem === 4 && w.slice(i) === "ails") {
      out += "aj";
      i += 4;
      continue;
    }

    if (rem === 3 && (w.slice(i) === "eil" || w.slice(i) === "œil")) {
      out += "ɛj";
      i += 3;
      continue;
    }

    if (rem === 4 && (w.slice(i) === "eils" || w.slice(i) === "euil")) {
      out += w.slice(i) === "euil" ? "œj" : "ɛj";
      i += 4;
      continue;
    }

    if (rem === 2 && w.slice(i) === "er") {
      // Multi-syllable words ending in -er usually pronounce /e/ (infinitives, métiers)
      if (len >= 4) {
        out += "e";
      } else {
        out += "ɛʁ";
      }
      i += 2;
      continue;
    }

    if (rem === 2 && w.slice(i) === "ez") {
      out += "e";
      i += 2;
      continue;
    }

    if (rem === 2 && w.slice(i) === "et") {
      out += "ɛ";
      i += 2;
      continue;
    }

    if (rem === 3 && w.slice(i) === "ets") {
      out += "ɛ";
      i += 3;
      continue;
    }

    if (rem === 2 && w.slice(i) === "es") {
      // Silent final -es in polysyllables
      if (len >= 4) {
        i += 2;
        continue;
      }
    }

    // 2. Trigraphs & special clusters
    if (w.startsWith("eau", i)) {
      out += "o";
      i += 3;
      continue;
    }

    if (w.startsWith("oin", i) && isNasalTrigger(w, i + 3)) {
      out += "wɛ̃";
      i += 3;
      continue;
    }

    if ((w.startsWith("ain", i) || w.startsWith("aim", i) || w.startsWith("ein", i) || w.startsWith("eim", i)) && isNasalTrigger(w, i + 3)) {
      out += "ɛ̃";
      i += 3;
      continue;
    }

    if (w.startsWith("ien", i) && isNasalTrigger(w, i + 3)) {
      out += "jɛ̃";
      i += 3;
      continue;
    }

    if (w.startsWith("œu", i) || w.startsWith("oeu", i)) {
      const adv = w.startsWith("œu", i) ? 2 : 3;
      const after = w[i + adv];
      out += !after || after === "s" || after === "x" ? "ø" : "œ";
      i += adv;
      continue;
    }

    if (w.startsWith("ill", i) && i > 0) {
      out += isVowel(prev) ? "j" : "ij";
      i += 3;
      continue;
    }

    if (w.startsWith("sch", i)) {
      out += "ʃ";
      i += 3;
      continue;
    }

    // 3. Digraphs — Vowels & Nasals
    if (w.startsWith("au", i)) {
      out += "o";
      i += 2;
      continue;
    }

    if (w.startsWith("ou", i) || w.startsWith("où", i) || w.startsWith("oû", i)) {
      // ou + vowel -> w (e.g. oui, ouest, jouer)
      if (isVowel(next2) && next2 !== "e") {
        out += "w";
      } else {
        out += "u";
      }
      i += 2;
      continue;
    }

    if (w.startsWith("oi", i) || w.startsWith("oî", i)) {
      out += "wa";
      i += 2;
      continue;
    }

    if (w.startsWith("oy", i) && isVowel(next2)) {
      out += "waj";
      i += 2;
      continue;
    }

    if (w.startsWith("ay", i) && isVowel(next2)) {
      out += "ɛj";
      i += 2;
      continue;
    }

    if (w.startsWith("eu", i) || w.startsWith("eû", i)) {
      const after = w[i + 2];
      // Closed /ø/ at end of word or before /z/ (euse) or silent consonant
      if (!after || after === "x" || after === "s" || after === "t" || after === "z") {
        out += "ø";
      } else {
        out += "œ";
      }
      i += 2;
      continue;
    }

    if (w.startsWith("ai", i) || w.startsWith("aî", i) || w.startsWith("ei", i) || w.startsWith("eî", i)) {
      // Final -ai in verbs is often /e/, otherwise /ɛ/
      out += rem === 2 && w.startsWith("ai", i) ? "e" : "ɛ";
      i += 2;
      continue;
    }

    if (w.startsWith("ui", i)) {
      out += "ɥi";
      i += 2;
      continue;
    }

    // Nasal digraphs
    if ((ch === "a" || ch === "e") && (next === "n" || next === "m") && isNasalTrigger(w, i + 2)) {
      out += "ɑ̃";
      i += 2;
      continue;
    }

    if ((ch === "i" || ch === "y") && (next === "n" || next === "m") && isNasalTrigger(w, i + 2)) {
      out += "ɛ̃";
      i += 2;
      continue;
    }

    if (ch === "o" && (next === "n" || next === "m") && isNasalTrigger(w, i + 2)) {
      out += "ɔ̃";
      i += 2;
      continue;
    }

    if (ch === "u" && (next === "n" || next === "m") && isNasalTrigger(w, i + 2)) {
      out += "œ̃";
      i += 2;
      continue;
    }

    // 4. Digraphs — Consonants
    if (w.startsWith("ch", i)) {
      out += "ʃ";
      i += 2;
      continue;
    }

    if (w.startsWith("ph", i)) {
      out += "f";
      i += 2;
      continue;
    }

    if (w.startsWith("th", i)) {
      out += "t";
      i += 2;
      continue;
    }

    if (w.startsWith("gn", i)) {
      out += "ɲ";
      i += 2;
      continue;
    }

    if (w.startsWith("qu", i)) {
      out += "k";
      i += 2;
      continue;
    }

    if (w.startsWith("gu", i) && (next2 === "e" || next2 === "é" || next2 === "è" || next2 === "ê" || next2 === "i" || next2 === "y")) {
      out += "ɡ";
      i += 2;
      continue;
    }

    if (w.startsWith("ge", i) && (next2 === "a" || next2 === "o" || next2 === "u")) {
      out += "ʒ";
      i += 2;
      continue;
    }

    // ti + vowel -> sj in suffixes (-tiel, -tieux, -tial, -tion)
    if (ch === "t" && next === "i" && isVowel(next2) && prev !== "s" && i >= 2) {
      if (w.startsWith("tion", i) || w.startsWith("tiel", i) || w.startsWith("tieux", i) || w.startsWith("tial", i)) {
        out += "sj";
        i += 2;
        continue;
      }
    }

    // 5. Double consonants (reduce to single, except cc before e/i -> ks)
    if (next === ch && isConsonant(ch)) {
      if (ch === "c" && (next2 === "e" || next2 === "é" || next2 === "è" || next2 === "i" || next2 === "y")) {
        out += "ks";
        i += 2;
        continue;
      }
      if (ch === "s") {
        out += "s";
        i += 2;
        continue;
      }
      // Skip duplicate consonant
      i += 1;
      continue;
    }

    // 6. Silent word-final consonants (s, t, d, p, x, z, g, b)
    if (rem === 1 && "stdpxzgb".includes(ch)) {
      i += 1;
      continue;
    }

    // Silent final -e (e caduc)
    if (rem === 1 && ch === "e") {
      i += 1;
      continue;
    }

    // 7. Single letters
    switch (ch) {
      case "a":
      case "à":
      case "â":
      case "ä":
        out += "a";
        break;
      case "é":
        out += "e";
        break;
      case "è":
      case "ê":
      case "ë":
        out += "ɛ";
        break;
      case "e":
        // Closed syllable (followed by 2 consonants or final pronounced consonant) -> ɛ
        if (
          (isConsonant(next) && isConsonant(next2) && next2 !== "r" && next2 !== "l" && next !== "h") ||
          (rem === 2 && isConsonant(next) && "lrfc".includes(next))
        ) {
          out += "ɛ";
        } else {
          out += "ə";
        }
        break;
      case "i":
      case "î":
      case "ï":
        // i + vowel -> j (except after consonant+r/l cluster)
        if (isVowel(next) && next !== "e" && !(prev && "rl".includes(prev) && i >= 2 && isConsonant(w[i - 2]))) {
          out += "j";
        } else {
          out += "i";
        }
        break;
      case "y":
        out += isVowel(next) ? "j" : "i";
        break;
      case "o":
      case "ô":
      case "ö":
        if (ch === "ô" || rem === 1 || (rem === 2 && "st".includes(next ?? ""))) {
          out += "o";
        } else {
          out += "ɔ";
        }
        break;
      case "u":
      case "ù":
      case "û":
      case "ü":
        out += "y";
        break;
      case "œ":
        out += "œ";
        break;
      case "æ":
        out += "e";
        break;
      case "b":
        out += "b";
        break;
      case "c":
        if (next === "e" || next === "é" || next === "è" || next === "ê" || next === "i" || next === "î" || next === "y") {
          out += "s";
        } else {
          out += "k";
        }
        break;
      case "ç":
        out += "s";
        break;
      case "d":
        out += "d";
        break;
      case "f":
        out += "f";
        break;
      case "g":
        if (next === "e" || next === "é" || next === "è" || next === "ê" || next === "i" || next === "î" || next === "y") {
          out += "ʒ";
        } else {
          out += "ɡ";
        }
        break;
      case "h":
        // Always silent in French
        break;
      case "j":
        out += "ʒ";
        break;
      case "k":
        out += "k";
        break;
      case "l":
        out += "l";
        break;
      case "m":
        out += "m";
        break;
      case "n":
        out += "n";
        break;
      case "p":
        out += "p";
        break;
      case "q":
        out += "k";
        break;
      case "r":
        out += "ʁ";
        break;
      case "s":
        // Single s between vowels -> z
        if (isVowel(prev) && isVowel(next)) {
          out += "z";
        } else {
          out += "s";
        }
        break;
      case "t":
        out += "t";
        break;
      case "v":
        out += "v";
        break;
      case "w":
        out += "w";
        break;
      case "x":
        // ex- + vowel -> ɡz
        if (i === 1 && prev === "e" && (isVowel(next) || next === "h")) {
          out += "ɡz";
        } else {
          out += "ks";
        }
        break;
      case "z":
        out += "z";
        break;
      default:
        break;
    }

    i += 1;
  }

  return out;
}

// Mandatory / common French liaison triggers -> liaison consonant
const LIAISON_MAP: Record<string, string> = {
  les: "z",
  des: "z",
  ces: "z",
  mes: "z",
  tes: "z",
  ses: "z",
  nos: "z",
  vos: "z",
  leurs: "z",
  aux: "z",
  nous: "z",
  vous: "z",
  ils: "z",
  elles: "z",
  deux: "z",
  trois: "z",
  six: "z",
  dix: "z",
  quelques: "z",
  plusieurs: "z",
  certains: "z",
  autres: "z",
  dans: "z",
  chez: "z",
  sans: "z",
  sous: "z",
  très: "z",
  plus: "z",
  moins: "z",
  beaux: "z",
  nouveaux: "z",
  vieux: "z",
  gros: "z",
  grands: "z",
  petits: "z",
  bons: "z",
  tous: "z",
  un: "n",
  mon: "n",
  ton: "n",
  son: "n",
  aucun: "n",
  on: "n",
  en: "n",
  bien: "n",
  rien: "n",
  bon: "n",
  plein: "n",
  est: "t",
  sont: "t",
  ont: "t",
  était: "t",
  étaient: "t",
  tout: "t",
  petit: "t",
  grand: "t",
  quand: "t",
  comment: "t",
  vingt: "t",
  cent: "t",
  "c'est": "t",
  neuf: "v",
};

const ELISION_PREFIX_IPA: Record<string, string> = {
  l: "l",
  d: "d",
  j: "ʒ",
  n: "n",
  m: "m",
  t: "t",
  s: "s",
  c: "s",
  qu: "k",
  jusqu: "ʒysk",
  lorsqu: "lɔʁsk",
  puisqu: "pɥisk",
  quelqu: "kɛlk",
};

function lookupSingleWord(
  word: string,
  lex: Record<string, string>,
): { ipa: string; source: "lexicon" | "rules" } {
  const lower = word.toLowerCase().replace(/[’‘`]/g, "'");
  if (lex[lower]) {
    return { ipa: lex[lower], source: "lexicon" };
  }
  // Handle elision prefixes like l'aéroport, j'aime, d'accord, qu'est-ce
  const apoIdx = lower.indexOf("'");
  if (apoIdx > 0 && apoIdx < lower.length - 1) {
    const prefix = lower.slice(0, apoIdx);
    const rest = lower.slice(apoIdx + 1);
    const prefIpa = ELISION_PREFIX_IPA[prefix];
    if (prefIpa) {
      const restRes = lookupSingleWord(rest, lex);
      return { ipa: prefIpa + restRes.ipa, source: restRes.source };
    }
  }
  return { ipa: wordToIpaByRules(lower), source: "rules" };
}

/**
 * Transcribe a French word or full sentence into IPA with liaison support.
 */
export async function transcribeFrenchText(
  text: string,
  options: { enableLiaison?: boolean } = {},
): Promise<IpaTranscriptionResult> {
  const { lex, aspH } = await loadIpaLexicon();
  const enableLiaison = options.enableLiaison ?? true;

  // Tokenize into French words (with apostrophes/hyphens), numbers, and punctuation
  const rawTokens =
    text.match(/[A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+(?:['’][A-Za-zÀ-ÖØ-öø-ÿœŒæÆ]+)*|[0-9]+(?:[.,][0-9]+)?|[.,!?;:()«»"—–-]+/g) ??
    [];

  const tokens: IpaWordToken[] = [];
  let lexiconHits = 0;
  let ruleHits = 0;

  for (const raw of rawTokens) {
    if (/^[.,!?;:()«»"—–-]+$/.test(raw)) {
      tokens.push({
        raw,
        normalizedWord: "",
        ipa: raw,
        source: "punct",
      });
      continue;
    }

    if (/^[0-9]/.test(raw)) {
      const numWords = numberToFrench(raw, "fr");
      if (numWords) {
        const subIpa = numWords
          .split(/\s+/)
          .map((w) => lookupSingleWord(w, lex).ipa)
          .join(" ");
        tokens.push({
          raw,
          normalizedWord: numWords,
          ipa: subIpa,
          source: "number",
        });
        continue;
      }
    }

    const lower = raw.toLowerCase().replace(/[’‘`]/g, "'");
    const res = lookupSingleWord(lower, lex);
    if (res.source === "lexicon") lexiconHits++;
    else ruleHits++;

    tokens.push({
      raw,
      normalizedWord: lower,
      ipa: res.ipa,
      source: res.source,
    });
  }

  // Apply liaison between adjacent word tokens
  if (enableLiaison) {
    for (let i = 0; i < tokens.length - 1; i++) {
      const curr = tokens[i];
      const next = tokens[i + 1];
      if (curr.source === "punct" || next.source === "punct") continue;

      const liaisonCons = LIAISON_MAP[curr.normalizedWord];
      if (!liaisonCons) continue;

      const nextWord = next.normalizedWord;
      const isAsp =
        aspH.has(nextWord) ||
        (nextWord.endsWith("s") && aspH.has(nextWord.slice(0, -1))) ||
        (nextWord.endsWith("x") && aspH.has(nextWord.slice(0, -1)));
      if (takesElision(nextWord, isAsp)) {
        curr.liaisonWithNext = liaisonCons;
      }
    }
  }

  // Assemble full IPA string
  const parts: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.source === "punct") {
      if (parts.length > 0 && /^[.,!?;:)]$/.test(tok.raw)) {
        parts[parts.length - 1] += tok.raw;
      } else {
        parts.push(tok.raw);
      }
    } else if (tok.liaisonWithNext) {
      parts.push(`${tok.ipa}.${tok.liaisonWithNext}‿`);
    } else {
      parts.push(tok.ipa);
    }
  }

  const fullIpa = parts
    .join(" ")
    .replace(/‿\s+/g, "‿")
    .trim();

  return {
    input: text,
    fullIpa: fullIpa ? `/${fullIpa}/` : "",
    tokens,
    wordCount: tokens.filter((t) => t.source !== "punct").length,
    lexiconHits,
    ruleHits,
  };
}

/**
 * Quick synchronous IPA helper (uses lexicon if already loaded, otherwise rules).
 */
export function quickWordIpa(word: string): string {
  const lower = word.toLowerCase().trim().replace(/[’‘`]/g, "'");
  if (!lower) return "";
  if (lexCache) {
    return lookupSingleWord(lower, lexCache.lex).ipa;
  }
  return wordToIpaByRules(lower);
}

export const IPA_SAMPLES = [
  {
    label: "Bonjour & Liaison",
    text: "Bonjour ! Les amis arrivent à l'aéroport demain matin.",
  },
  {
    label: "Vie quotidienne",
    text: "Je voudrais un café et deux croissants, s'il vous plaît.",
  },
  {
    label: "Prononciation irrégulière",
    text: "Monsieur, cette femme et son fils habitent dans une petite ville.",
  },
  {
    label: "Œufs & Bœufs",
    text: "Un œuf, deux œufs, un bœuf, deux bœufs, et un bel oiseau.",
  },
  {
    label: "H aspiré vs H muet",
    text: "L'homme mange les haricots à l'hôtel avec le héros.",
  },
];

export const IPA_REFERENCE_GROUPS = [
  {
    id: "nasals",
    titleZh: "鼻化元音 (Voyelles nasales)",
    titleEn: "Nasal Vowels",
    items: [
      { ipa: "ɑ̃", spellings: "an, am, en, em", example: "enfant /ɑ̃fɑ̃/, temps /tɑ̃/" },
      { ipa: "ɛ̃", spellings: "in, im, ain, ein, yn", example: "pain /pɛ̃/, matin /matɛ̃/" },
      { ipa: "ɔ̃", spellings: "on, om", example: "bonjour /bɔ̃ʒuʁ/, nom /nɔ̃/" },
      { ipa: "œ̃", spellings: "un, um", example: "un /œ̃/, parfum /paʁfœ̃/" },
    ],
  },
  {
    id: "vowels",
    titleZh: "常用元音 (Voyelles orales)",
    titleEn: "Oral Vowels",
    items: [
      { ipa: "e", spellings: "é, -er, -ez, les/des", example: "été /ete/, parler /paʁle/" },
      { ipa: "ɛ", spellings: "è, ê, ai, ei, -et", example: "mère /mɛʁ/, lait /lɛ/" },
      { ipa: "ø", spellings: "eu (词尾/z前), œu", example: "peu /pø/, yeux /jø/" },
      { ipa: "œ", spellings: "eu/œu (闭音节)", example: "cœur /kœʁ/, fleur /flœʁ/" },
      { ipa: "y", spellings: "u, û", example: "lune /lyn/, rue /ʁy/" },
      { ipa: "u", spellings: "ou, où, oû", example: "jour /ʒuʁ/, nous /nu/" },
      { ipa: "o", spellings: "ô, au, eau", example: "eau /o/, château /ʃato/" },
      { ipa: "ɔ", spellings: "o (闭音节)", example: "porte /pɔʁt/, aéroport /aeʁopɔʁ/" },
      { ipa: "ə", spellings: "e (开音节/单音节)", example: "le /lə/, cheval /ʃəval/" },
    ],
  },
  {
    id: "consonants",
    titleZh: "特色辅音与半元音",
    titleEn: "Key Consonants & Glides",
    items: [
      { ipa: "ʁ", spellings: "r, rr (小舌音)", example: "rue /ʁy/, Paris /paʁi/" },
      { ipa: "ʃ", spellings: "ch", example: "chat /ʃa/, château /ʃato/" },
      { ipa: "ʒ", spellings: "j, g+e/i/y", example: "jour /ʒuʁ/, plage /plaʒ/" },
      { ipa: "ɲ", spellings: "gn", example: "agneau /aɲo/, montagne /mɔ̃taɲ/" },
      { ipa: "ɥ", spellings: "u+i (ui)", example: "nuit /nɥi/, huit /ɥit/" },
      { ipa: "w", spellings: "oi (/wa/), ou+元音", example: "oiseau /wazo/, oui /wi/" },
      { ipa: "j", spellings: "ill, -ail/-eil, i+元音", example: "fille /fij/, travail /tʁavaj/" },
    ],
  },
];

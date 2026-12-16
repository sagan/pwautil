/**
 * French Noun Gender, Articles & Special Plural Engine.
 * Uses compact static Lexique383-derived nouns.json (17,300+ nouns) split-bundled
 * and loaded on demand, plus rule-based fallback for rare/unknown nouns.
 */

import { normalizeFrench, scoreFrenchMatch, takesElision } from "./french-normalize";
import { wordToIpaByRules } from "./french-ipa";

export type NounGender = "m" | "f" | "mf";

export type PluralRuleKind =
  | "regular"
  | "al-aux"
  | "eau-x"
  | "ou-oux"
  | "ail-aux"
  | "invariable"
  | "irregular"
  | "plural-only";

// Compact JSON tuple: [word, gender, ipa, plural?, pluralIpa?, aspH?]
type RawNounTuple = [
  string,
  NounGender,
  string,
  (string | null)?,
  (string | null)?,
  (number | null)?,
];

export interface NounEntry {
  word: string;
  norm: string;
  gender: NounGender;
  ipa: string;
  plural: string;
  pluralNorm: string;
  pluralIpa: string;
  pluralRule: PluralRuleKind;
  isPluralOnly: boolean;
  aspirateH: boolean;
  definiteSg: string;
  indefiniteSg: string;
  definitePl: string;
  indefinitePl: string;
  rank: number;
  fromLexicon: boolean;
  noteZh?: string;
  noteEn?: string;
}

// Well-known dual-gender French nouns whose meaning changes with gender!
const DUAL_GENDER_NOTES: Record<string, { zh: string; en: string }> = {
  livre: { zh: "le livre（书）/ la livre（磅；里弗尔）", en: "le livre (book) / la livre (pound)" },
  tour: { zh: "le tour（游览、圈、顺序）/ la tour（塔）", en: "le tour (turn, trip) / la tour (tower)" },
  poste: { zh: "le poste（职位、电视/收音机）/ la poste（邮局）", en: "le poste (position, TV set) / la poste (post office)" },
  mode: { zh: "le mode（方式、语法式）/ la mode（时尚）", en: "le mode (method, mood) / la mode (fashion)" },
  voile: { zh: "le voile（面纱）/ la voile（帆、帆船运动）", en: "le voile (veil) / la voile (sail, sailing)" },
  manche: { zh: "le manche（手柄）/ la manche（袖子；海峡）", en: "le manche (handle) / la manche (sleeve; English Channel)" },
  mémoire: { zh: "le mémoire（论文、报告）/ la mémoire（记忆）", en: "le mémoire (thesis, report) / la mémoire (memory)" },
  vase: { zh: "le vase（花瓶）/ la vase（淤泥）", en: "le vase (vase) / la vase (mud, silt)" },
  page: { zh: "le page（侍童）/ la page（页）", en: "le page (pageboy) / la page (page)" },
  poêle: { zh: "le poêle（火炉）/ la poêle（平底煎锅）", en: "le poêle (stove) / la poêle (frying pan)" },
  somme: { zh: "le somme（小睡）/ la somme（总和、金额）", en: "le somme (nap) / la somme (sum, amount)" },
  critique: { zh: "le critique（评论家）/ la critique（评论、批评）", en: "le critique (critic) / la critique (review, criticism)" },
  physique: { zh: "le physique（体格、外貌）/ la physique（物理学）", en: "le physique (physique) / la physique (physics)" },
  politique: { zh: "le politique（政治家）/ la politique（政治、政策）", en: "le politique (politician) / la politique (politics, policy)" },
  moule: { zh: "le moule（模具）/ la moule（贻贝、青口）", en: "le moule (mold) / la moule (mussel)" },
  pendule: { zh: "le pendule（摆锤）/ la pendule（座钟、挂钟）", en: "le pendule (pendulum) / la pendule (clock)" },
  enfant: { zh: "阳性/阴性通用：un enfant（男孩）/ une enfant（女孩）", en: "Both genders: un enfant (boy) / une enfant (girl)" },
  élève: { zh: "阳性/阴性通用：un élève / une élève（学生）", en: "Both genders: un élève / une élève (student)" },
  gens: { zh: "集合复数名词（形容词前置多用阴性，后置用阳性）", en: "Plural noun (preceding adjectives often feminine, following masculine)" },
};

interface LoadedNouns {
  entries: NounEntry[];
  byWord: Map<string, NounEntry>;
  byNorm: Map<string, NounEntry[]>;
  byPluralNorm: Map<string, NounEntry[]>;
}

let loadPromise: Promise<LoadedNouns> | null = null;
let loadedCache: LoadedNouns | null = null;

function classifyPluralRule(word: string, rawPl: string | null | undefined): {
  plural: string;
  rule: PluralRuleKind;
  isPluralOnly: boolean;
} {
  if (rawPl === "!") {
    return { plural: word, rule: "plural-only", isPluralOnly: true };
  }
  if (rawPl === "") {
    return { plural: word, rule: "invariable", isPluralOnly: false };
  }
  if (rawPl === undefined || rawPl === null) {
    return { plural: word + "s", rule: "regular", isPluralOnly: false };
  }
  const plural = rawPl;
  if (plural === word) {
    return { plural, rule: "invariable", isPluralOnly: false };
  }
  if (word.endsWith("al") && plural === word.slice(0, -2) + "aux") {
    return { plural, rule: "al-aux", isPluralOnly: false };
  }
  if ((word.endsWith("eau") || word.endsWith("au") || word.endsWith("eu") || word.endsWith("œu")) && plural === word + "x") {
    return { plural, rule: "eau-x", isPluralOnly: false };
  }
  if (word.endsWith("ou") && plural === word + "x") {
    return { plural, rule: "ou-oux", isPluralOnly: false };
  }
  if (word.endsWith("ail") && plural === word.slice(0, -3) + "aux") {
    return { plural, rule: "ail-aux", isPluralOnly: false };
  }
  if (plural === word + "s") {
    return { plural, rule: "regular", isPluralOnly: false };
  }
  return { plural, rule: "irregular", isPluralOnly: false };
}

function buildArticles(
  word: string,
  plural: string,
  gender: NounGender,
  aspirateH: boolean,
  isPluralOnly: boolean,
): {
  definiteSg: string;
  indefiniteSg: string;
  definitePl: string;
  indefinitePl: string;
} {
  const definitePl = `les ${plural}`;
  const indefinitePl = `des ${plural}`;

  if (isPluralOnly) {
    return {
      definiteSg: "—",
      indefiniteSg: "—",
      definitePl,
      indefinitePl,
    };
  }

  const elide = takesElision(word, aspirateH);
  let definiteSg: string;
  let indefiniteSg: string;

  if (gender === "m") {
    definiteSg = elide ? `l'${word}` : `le ${word}`;
    indefiniteSg = `un ${word}`;
  } else if (gender === "f") {
    definiteSg = elide ? `l'${word}` : `la ${word}`;
    indefiniteSg = `une ${word}`;
  } else {
    definiteSg = elide ? `l'${word}` : `le / la ${word}`;
    indefiniteSg = `un / une ${word}`;
  }

  return { definiteSg, indefiniteSg, definitePl, indefinitePl };
}

export function isNounsLoaded(): boolean {
  return loadedCache !== null;
}

export async function loadNounsData(): Promise<LoadedNouns> {
  if (loadedCache) return loadedCache;
  if (!loadPromise) {
    loadPromise = import("./data/nouns.json").then((mod) => {
      const raw = (mod.default ?? mod) as RawNounTuple[];
      const entries: NounEntry[] = [];
      const byWord = new Map<string, NounEntry>();
      const byNorm = new Map<string, NounEntry[]>();
      const byPluralNorm = new Map<string, NounEntry[]>();

      for (let i = 0; i < raw.length; i++) {
        const [word, gender, ipa, rawPl, rawPlIpa, rawAspH] = raw[i];
        const aspirateH = rawAspH === 1;
        const { plural, rule, isPluralOnly } = classifyPluralRule(word, rawPl);
        const pluralIpa = rawPlIpa || ipa;
        const norm = normalizeFrench(word);
        const pluralNorm = normalizeFrench(plural);
        const articles = buildArticles(word, plural, gender, aspirateH, isPluralOnly);
        const dualNote = DUAL_GENDER_NOTES[word];

        const entry: NounEntry = {
          word,
          norm,
          gender,
          ipa,
          plural,
          pluralNorm,
          pluralIpa,
          pluralRule: rule,
          isPluralOnly,
          aspirateH,
          ...articles,
          rank: i,
          fromLexicon: true,
          noteZh: dualNote?.zh,
          noteEn: dualNote?.en,
        };

        entries.push(entry);
        byWord.set(word, entry);

        const normArr = byNorm.get(norm);
        if (normArr) normArr.push(entry);
        else byNorm.set(norm, [entry]);

        if (pluralNorm !== norm) {
          const plArr = byPluralNorm.get(pluralNorm);
          if (plArr) plArr.push(entry);
          else byPluralNorm.set(pluralNorm, [entry]);
        }
      }

      loadedCache = { entries, byWord, byNorm, byPluralNorm };
      return loadedCache;
    });
  }
  return loadPromise;
}

/**
 * Strip leading French article if user typed e.g. "l'aeroport", "un cheval", "la maison", "les yeux".
 */
export function stripFrenchArticle(raw: string): string {
  const cleaned = raw.trim().replace(/[’‘`]/g, "'");
  return cleaned.replace(/^(?:l'|le\s+|la\s+|les\s+|un\s+|une\s+|des\s+|du\s+|de\s+la\s+|de\s+l')/i, "").trim();
}

/**
 * Autocomplete search for French nouns.
 * Supports diacritic-insensitive search (e.g., "aeroport" -> "aéroport", "oeil" -> "œil")
 * AND reverse plural search (e.g., "chevaux" -> "cheval", "yeux" -> "œil").
 */
export async function searchNouns(query: string, limit = 16): Promise<NounEntry[]> {
  const data = await loadNounsData();
  const stripped = stripFrenchArticle(query);
  const qRaw = stripped.toLowerCase();
  const qNorm = normalizeFrench(stripped);
  if (!qNorm) {
    return data.entries.slice(0, limit);
  }

  const buckets: NounEntry[][] = [[], [], [], [], [], [], []];
  const seen = new Set<string>();

  // First check exact plural matches (e.g. "yeux" -> "œil", "chevaux" -> "cheval")
  const exactPl = data.byPluralNorm.get(qNorm);
  if (exactPl) {
    for (const item of exactPl) {
      if (!seen.has(item.word)) {
        seen.add(item.word);
        buckets[1].push(item);
      }
    }
  }

  for (let i = 0; i < data.entries.length; i++) {
    const entry = data.entries[i];
    if (seen.has(entry.word)) continue;
    const score = scoreFrenchMatch(entry.word, entry.norm, qRaw, qNorm);
    if (score >= 0) {
      seen.add(entry.word);
      buckets[score].push(entry);
    } else if (entry.pluralNorm !== entry.norm && entry.pluralNorm.startsWith(qNorm)) {
      seen.add(entry.word);
      buckets[4].push(entry);
    }
  }

  const out: NounEntry[] = [];
  for (const b of buckets) {
    for (const item of b) {
      out.push(item);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/**
 * Look up a specific French noun (exact, normalized, or by plural form).
 * Falls back to rule-based gender/plural estimation if not found in the lexicon.
 */
export async function lookupNoun(query: string): Promise<NounEntry | null> {
  const data = await loadNounsData();
  const stripped = stripFrenchArticle(query);
  const qRaw = stripped.toLowerCase();
  const qNorm = normalizeFrench(stripped);
  if (!qNorm) return null;

  const exact = data.byWord.get(qRaw);
  if (exact) return exact;

  const normHits = data.byNorm.get(qNorm);
  if (normHits && normHits.length > 0) return normHits[0];

  const plHits = data.byPluralNorm.get(qNorm);
  if (plHits && plHits.length > 0) return plHits[0];

  return predictNounByRules(qRaw);
}

const FEM_SUFFIXES = [
  "tion",
  "sion",
  "xion",
  "té",
  "tié",
  "ette",
  "elle",
  "enne",
  "esse",
  "euse",
  "trice",
  "ance",
  "ence",
  "ure",
  "ude",
  "ade",
  "ie",
  "ique",
  "ine",
  "ise",
  "aison",
  "oison",
];

const MASC_SUFFIXES = [
  "ment",
  "age",
  "isme",
  "eau",
  "oir",
  "ier",
  "eur",
  "phone",
  "scope",
  "gramme",
  "mètre",
  "ège",
  "ard",
  "et",
  "ot",
  "on",
  "in",
  "ain",
];

/**
 * Rule-based fallback gender & plural estimation for nouns outside the lexicon.
 */
export function predictNounByRules(rawWord: string): NounEntry | null {
  const word = rawWord.trim().toLowerCase();
  if (!word || !/[a-zà-ÿœæ]/i.test(word)) return null;

  let gender: NounGender = "m";
  let matchedRuleZh = "按一般词尾规则推测";
  let matchedRuleEn = "Estimated by general suffix rules";

  const femHit = FEM_SUFFIXES.find((s) => word.endsWith(s));
  const mascHit = MASC_SUFFIXES.find((s) => word.endsWith(s));

  if (femHit) {
    gender = "f";
    matchedRuleZh = `词尾 -${femHit} 通常为阴性名词`;
    matchedRuleEn = `Suffix -${femHit} is typically feminine`;
  } else if (mascHit) {
    gender = "m";
    matchedRuleZh = `词尾 -${mascHit} 通常为阳性名词`;
    matchedRuleEn = `Suffix -${mascHit} is typically masculine`;
  } else if (word.endsWith("e")) {
    gender = "f";
    matchedRuleZh = "词尾 -e 倾向于阴性名词（存在较多例外）";
    matchedRuleEn = "Ending in -e tends to be feminine (many exceptions)";
  } else {
    gender = "m";
    matchedRuleZh = "非 -e 结尾通常为阳性名词";
    matchedRuleEn = "Non -e endings are typically masculine";
  }

  let plural = word + "s";
  let pluralRule: PluralRuleKind = "regular";
  if (word.endsWith("s") || word.endsWith("x") || word.endsWith("z")) {
    plural = word;
    pluralRule = "invariable";
  } else if (word.endsWith("al")) {
    plural = word.slice(0, -2) + "aux";
    pluralRule = "al-aux";
  } else if (word.endsWith("eau") || word.endsWith("au") || word.endsWith("eu")) {
    plural = word + "x";
    pluralRule = "eau-x";
  }

  const ipa = wordToIpaByRules(word);
  const pluralIpa = plural === word ? ipa : wordToIpaByRules(plural);
  const articles = buildArticles(word, plural, gender, false, false);

  return {
    word,
    norm: normalizeFrench(word),
    gender,
    ipa,
    plural,
    pluralNorm: normalizeFrench(plural),
    pluralIpa,
    pluralRule,
    isPluralOnly: false,
    aspirateH: false,
    ...articles,
    rank: 999999,
    fromLexicon: false,
    noteZh: matchedRuleZh,
    noteEn: matchedRuleEn,
  };
}

export const NOUN_SHOWCASE_GROUPS: {
  id: string;
  labelZh: string;
  labelEn: string;
  words: string[];
}[] = [
  {
    id: "irregular",
    labelZh: "经典不规则复数",
    labelEn: "Classic Irregular Plurals",
    words: ["œil", "ciel", "monsieur", "madame", "œuf", "bœuf", "os", "aïeul"],
  },
  {
    id: "ou-oux",
    labelZh: "-ou → -oux（7个经典词）",
    labelEn: "-ou → -oux (7 Exceptions)",
    words: ["bijou", "caillou", "chou", "genou", "hibou", "joujou", "pou"],
  },
  {
    id: "al-aux",
    labelZh: "-al → -aux（与 -als 例外）",
    labelEn: "-al → -aux (& -als Exceptions)",
    words: ["cheval", "journal", "hôpital", "animal", "métal", "festival", "bal", "carnaval"],
  },
  {
    id: "ail-aux",
    labelZh: "-ail → -aux",
    labelEn: "-ail → -aux",
    words: ["travail", "corail", "émail", "vitrail", "bail", "soupirail"],
  },
  {
    id: "dual",
    labelZh: "阴阳双性异义词",
    labelEn: "Dual-Gender Nouns",
    words: ["livre", "tour", "poste", "mode", "voile", "manche", "mémoire", "poêle"],
  },
  {
    id: "asp-h",
    labelZh: "嘘音 H（不省音）",
    labelEn: "Aspirate H (No Elision)",
    words: ["haricot", "héros", "hibou", "hasard", "honte", "hauteur", "homard", "hamster"],
  },
];

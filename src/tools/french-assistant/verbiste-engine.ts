/**
 * Verbiste French Verb Conjugation & Deconjugation Engine.
 * Uses Verbiste 0.1.49 static data split-bundled and loaded on demand.
 */

import { normalizeFrench, scoreFrenchMatch, takesElision } from "./french-normalize";

type RawSlot = string | string[] | null;
type RawTemplate = [string, RawSlot[][]];
type RawVerb = [string, number] | [string, number, 1];

interface VerbisteRawData {
  templates: RawTemplate[];
  verbs: RawVerb[];
}

export type VerbGroup = "1" | "2" | "3" | "aux";

export interface VerbIndexEntry {
  infinitive: string;
  norm: string;
  templateIdx: number;
  templateName: string;
  aspirateH: boolean;
  group: VerbGroup;
  auxiliary: "avoir" | "être";
  rank: number;
}

export interface ConjugatedSlot {
  pronoun: string;
  forms: string[];
  display: string;
}

export interface ConjugatedTense {
  id: string;
  mood: "indicatif" | "conditionnel" | "subjonctif" | "imperatif" | "participe";
  labelFr: string;
  labelZh: string;
  labelEn: string;
  slots: ConjugatedSlot[];
}

export interface ConjugationResult {
  infinitive: string;
  displayInfinitive: string;
  reflexive: boolean;
  templateName: string;
  group: VerbGroup;
  auxiliary: "avoir" | "être";
  aspirateH: boolean;
  tenses: ConjugatedTense[];
  infinitivePresent: string;
  presentParticiple: string;
  pastParticiples: string[];
}

export interface DeconjugationMatch {
  infinitive: string;
  matchedForm: string;
  tenseId: string;
  tenseLabelFr: string;
  tenseLabelZh: string;
  tenseLabelEn: string;
  personLabel: string;
  exact: boolean;
}

// Classic French verbs taking "être" as auxiliary in compound tenses (DR MRS VANDERTRAMP + derivatives)
const ETRE_AUX_VERBS = new Set([
  "aller",
  "arriver",
  "descendre",
  "redescendre",
  "devenir",
  "redevenir",
  "entrer",
  "rentrer",
  "monter",
  "remonter",
  "mourir",
  "naître",
  "renaître",
  "partir",
  "repartir",
  "passer",
  "repasser",
  "rester",
  "retourner",
  "sortir",
  "ressortir",
  "tomber",
  "retomber",
  "venir",
  "revenir",
  "parvenir",
  "intervenir",
  "survenir",
  "advenir",
  "décéder",
]);

// Verbs that are inherently pronominal (commonly used with se)
export const COMMON_VERBS = [
  "être",
  "avoir",
  "faire",
  "aller",
  "dire",
  "pouvoir",
  "vouloir",
  "voir",
  "savoir",
  "devoir",
  "venir",
  "prendre",
  "parler",
  "aimer",
  "finir",
  "manger",
  "commencer",
  "appeler",
  "préférer",
  "acheter",
  "boire",
  "écrire",
  "lire",
  "connaître",
  "mettre",
  "ouvrir",
  "partir",
  "sortir",
  "dormir",
  "recevoir",
  "s'asseoir",
  "se lever",
];

const SUBJECT_PRONOUNS_6 = ["je", "tu", "il / elle", "nous", "vous", "ils / elles"];
const SUBJ_PRONOUNS_6 = ["que je", "que tu", "qu'il / elle", "que nous", "que vous", "qu'ils / elles"];
const IMPERATIVE_PRONOUNS_3 = ["(tu)", "(nous)", "(vous)"];
const PAST_PART_LABELS = ["m. sg.", "m. pl.", "f. sg.", "f. pl."];

const REFLEXIVE_PRONOUNS_6 = ["me", "te", "se", "nous", "vous", "se"];
const IMPERATIVE_REFLEXIVE_3 = ["-toi", "-nous", "-vous"];

const AVOIR_PRESENT = ["ai", "as", "a", "avons", "avez", "ont"];
const ETRE_PRESENT = ["suis", "es", "est", "sommes", "êtes", "sont"];
const AVOIR_COND = ["aurais", "aurais", "aurait", "aurions", "auriez", "auraient"];
const ETRE_COND = ["serais", "serais", "serait", "serions", "seriez", "seraient"];

const TENSE_META: {
  idx: number;
  id: string;
  mood: ConjugatedTense["mood"];
  labelFr: string;
  labelZh: string;
  labelEn: string;
}[] = [
  { idx: 1, id: "ind-pres", mood: "indicatif", labelFr: "Présent", labelZh: "直陈式现在时", labelEn: "Present" },
  { idx: 2, id: "ind-imp", mood: "indicatif", labelFr: "Imparfait", labelZh: "未完成过去时", labelEn: "Imperfect" },
  { idx: 3, id: "ind-fut", mood: "indicatif", labelFr: "Futur simple", labelZh: "简单将来时", labelEn: "Simple Future" },
  { idx: 4, id: "ind-ps", mood: "indicatif", labelFr: "Passé simple", labelZh: "简单过去时", labelEn: "Simple Past" },
  { idx: 5, id: "cond-pres", mood: "conditionnel", labelFr: "Présent", labelZh: "条件式现在时", labelEn: "Conditional Present" },
  { idx: 6, id: "subj-pres", mood: "subjonctif", labelFr: "Présent", labelZh: "虚拟式现在时", labelEn: "Subjunctive Present" },
  { idx: 7, id: "subj-imp", mood: "subjonctif", labelFr: "Imparfait", labelZh: "虚拟式未完成过去时", labelEn: "Subjunctive Imperfect" },
  { idx: 8, id: "imp-pres", mood: "imperatif", labelFr: "Présent", labelZh: "命令式现在时", labelEn: "Imperative Present" },
];

interface LoadedVerbiste {
  templates: RawTemplate[];
  templateTerms: string[];
  verbs: VerbIndexEntry[];
  verbMap: Map<string, VerbIndexEntry>;
  normMap: Map<string, VerbIndexEntry[]>;
  // Precomputed suffix lists for fast deconjugation
  templateSuffixes: {
    templateIdx: number;
    term: string;
    entries: {
      suffix: string;
      suffixNorm: string;
      tenseId: string;
      tenseLabelFr: string;
      tenseLabelZh: string;
      tenseLabelEn: string;
      personLabel: string;
    }[];
  }[];
}

let loadPromise: Promise<LoadedVerbiste> | null = null;
let loadedCache: LoadedVerbiste | null = null;

function classifyGroup(infinitive: string, templateName: string): VerbGroup {
  if (infinitive === "être" || infinitive === "avoir") return "aux";
  if (infinitive === "aller") return "3";
  if (infinitive.endsWith("er")) return "1";
  if (templateName === "fin:ir" || templateName === "ha:ïr") return "2";
  return "3";
}

function slotToArray(slot: RawSlot | undefined): string[] {
  if (!slot) return [];
  if (Array.isArray(slot)) return slot;
  return [slot];
}

export function isVerbisteLoaded(): boolean {
  return loadedCache !== null;
}

export async function loadVerbisteData(): Promise<LoadedVerbiste> {
  if (loadedCache) return loadedCache;
  if (!loadPromise) {
    loadPromise = import("./data/verbiste.json").then((mod) => {
      const raw = (mod.default ?? mod) as VerbisteRawData;
      const templates = raw.templates;
      const templateTerms = templates.map(([name]) => {
        const colon = name.indexOf(":");
        return colon >= 0 ? name.slice(colon + 1) : "";
      });

      const verbs: VerbIndexEntry[] = [];
      const verbMap = new Map<string, VerbIndexEntry>();
      const normMap = new Map<string, VerbIndexEntry[]>();

      for (let i = 0; i < raw.verbs.length; i++) {
        const item = raw.verbs[i];
        const infinitive = item[0];
        const templateIdx = item[1];
        const aspirateH = item.length > 2 && item[2] === 1;
        const templateName = templates[templateIdx][0];
        const norm = normalizeFrench(infinitive);
        const entry: VerbIndexEntry = {
          infinitive,
          norm,
          templateIdx,
          templateName,
          aspirateH,
          group: classifyGroup(infinitive, templateName),
          auxiliary: ETRE_AUX_VERBS.has(infinitive) ? "être" : "avoir",
          rank: i,
        };
        verbs.push(entry);
        verbMap.set(infinitive, entry);
        const arr = normMap.get(norm);
        if (arr) arr.push(entry);
        else normMap.set(norm, [entry]);
      }

      // Build suffix tables for fast deconjugation
      const templateSuffixes = templates.map(([name, tenses], templateIdx) => {
        const colon = name.indexOf(":");
        const term = colon >= 0 ? name.slice(colon + 1) : "";
        const entries: LoadedVerbiste["templateSuffixes"][number]["entries"] = [];

        const addSlot = (
          suffixes: string[],
          tenseId: string,
          labelFr: string,
          labelZh: string,
          labelEn: string,
          personLabel: string,
        ) => {
          for (const suffix of suffixes) {
            entries.push({
              suffix,
              suffixNorm: normalizeFrench(suffix),
              tenseId,
              tenseLabelFr: labelFr,
              tenseLabelZh: labelZh,
              tenseLabelEn: labelEn,
              personLabel,
            });
          }
        };

        for (const meta of TENSE_META) {
          const slots = tenses[meta.idx] ?? [];
          const pLabels =
            meta.mood === "imperatif"
              ? IMPERATIVE_PRONOUNS_3
              : meta.mood === "subjonctif"
                ? SUBJ_PRONOUNS_6
                : SUBJECT_PRONOUNS_6;
          for (let p = 0; p < slots.length; p++) {
            addSlot(
              slotToArray(slots[p]),
              meta.id,
              meta.labelFr,
              meta.labelZh,
              meta.labelEn,
              pLabels[p] ?? "",
            );
          }
        }
        // Participles
        const presPart = tenses[9]?.[0];
        addSlot(slotToArray(presPart), "part-pres", "Participe présent", "现在分词", "Present Participle", "");
        const pastParts = tenses[10] ?? [];
        for (let p = 0; p < pastParts.length; p++) {
          addSlot(
            slotToArray(pastParts[p]),
            "part-past",
            "Participe passé",
            "过去分词",
            "Past Participle",
            PAST_PART_LABELS[p] ?? "",
          );
        }

        return { templateIdx, term, entries };
      });

      loadedCache = {
        templates,
        templateTerms,
        verbs,
        verbMap,
        normMap,
        templateSuffixes,
      };
      return loadedCache;
    });
  }
  return loadPromise;
}

/**
 * Strip leading reflexive pronoun (se / s') if present.
 */
export function stripReflexivePrefix(raw: string): { base: string; reflexive: boolean } {
  const cleaned = raw.trim().replace(/[’‘`]/g, "'");
  const lower = cleaned.toLowerCase();
  if (lower.startsWith("se ") && lower.length > 3) {
    return { base: cleaned.slice(3).trim(), reflexive: true };
  }
  if (lower.startsWith("s'") && lower.length > 2) {
    return { base: cleaned.slice(2).trim(), reflexive: true };
  }
  return { base: cleaned, reflexive: false };
}

/**
 * Autocomplete search for French verbs (supports diacritic-insensitive input like "etre" -> "être",
 * "etudier" -> "étudier", "se lever", etc.).
 */
export async function searchVerbs(query: string, limit = 15): Promise<VerbIndexEntry[]> {
  const data = await loadVerbisteData();
  const { base } = stripReflexivePrefix(query);
  const qRaw = base.toLowerCase().trim();
  const qNorm = normalizeFrench(base);
  if (!qNorm) {
    return data.verbs.slice(0, limit);
  }

  const buckets: VerbIndexEntry[][] = [[], [], [], [], [], []];
  for (let i = 0; i < data.verbs.length; i++) {
    const v = data.verbs[i];
    const score = scoreFrenchMatch(v.infinitive, v.norm, qRaw, qNorm);
    if (score >= 0) {
      buckets[score].push(v);
      if (score <= 1 && buckets[0].length + buckets[1].length >= limit) {
        // Still collect prefix matches briefly, don't break too early
      }
    }
  }

  const results: VerbIndexEntry[] = [];
  for (const b of buckets) {
    for (const item of b) {
      results.push(item);
      if (results.length >= limit) return results;
    }
  }
  return results;
}

/**
 * Reverse lookup: given any conjugated form (e.g., "suis", "vont", "mangeait", "ete", "faisons"),
 * find matching verb infinitive(s) and tense/person info.
 */
export async function deconjugateVerb(query: string, limit = 12): Promise<DeconjugationMatch[]> {
  const data = await loadVerbisteData();
  const { base } = stripReflexivePrefix(query);
  const qRaw = base.toLowerCase().trim();
  const qNorm = normalizeFrench(base);
  if (!qNorm || qNorm.length < 1) return [];

  const matches: (DeconjugationMatch & { rank: number })[] = [];
  const seen = new Set<string>();

  for (const tmpl of data.templateSuffixes) {
    for (const entry of tmpl.entries) {
      if (!qNorm.endsWith(entry.suffixNorm)) continue;
      const stemNormLen = qNorm.length - entry.suffixNorm.length;
      if (stemNormLen < 0) continue;
      const stemNorm = qNorm.slice(0, stemNormLen);
      const candInfNorm = stemNorm + normalizeFrench(tmpl.term);
      const candidates = data.normMap.get(candInfNorm);
      if (!candidates) continue;

      for (const verb of candidates) {
        if (verb.templateIdx !== tmpl.templateIdx) continue;
        const verbStem = verb.infinitive.slice(0, verb.infinitive.length - tmpl.term.length);
        const fullForm = verbStem + entry.suffix;
        const fullFormNorm = normalizeFrench(fullForm);
        if (fullFormNorm !== qNorm) continue;

        const key = `${verb.infinitive}|${entry.tenseId}|${entry.personLabel}`;
        if (seen.has(key)) continue;
        seen.add(key);

        matches.push({
          infinitive: verb.infinitive,
          matchedForm: fullForm,
          tenseId: entry.tenseId,
          tenseLabelFr: entry.tenseLabelFr,
          tenseLabelZh: entry.tenseLabelZh,
          tenseLabelEn: entry.tenseLabelEn,
          personLabel: entry.personLabel,
          exact: fullForm.toLowerCase() === qRaw,
          rank: verb.rank,
        });
      }
    }
  }

  matches.sort((a, b) => {
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    return a.rank - b.rank;
  });

  return matches.slice(0, limit).map(({ rank: _r, ...rest }) => rest);
}

function formatPronounAndForm(
  pronoun: string,
  form: string,
  aspirateH: boolean,
  reflexive: boolean,
  personIdx: number,
  isSubjunctive: boolean,
): { pronoun: string; full: string } {
  if (!form) return { pronoun, full: "—" };

  if (reflexive) {
    const refl = REFLEXIVE_PRONOUNS_6[personIdx] ?? "se";
    const elideRefl = (refl === "me" || refl === "te" || refl === "se") && takesElision(form, aspirateH);
    const reflStr = elideRefl ? `${refl[0]}'${form}` : `${refl} ${form}`;
    return { pronoun, full: reflStr };
  }

  if (personIdx === 0 && takesElision(form, aspirateH)) {
    const elidedPronoun = isSubjunctive ? "que j'" : "j'";
    return { pronoun: elidedPronoun, full: form };
  }

  return { pronoun, full: form };
}

/**
 * Conjugate a verb by infinitive (or normalized infinitive, e.g., "etre", "se lever").
 */
export async function conjugateVerb(
  query: string,
  forceReflexive = false,
): Promise<ConjugationResult | null> {
  const data = await loadVerbisteData();
  const { base, reflexive: queryReflexive } = stripReflexivePrefix(query);
  const reflexive = forceReflexive || queryReflexive;
  const qRaw = base.toLowerCase().trim();
  const qNorm = normalizeFrench(base);

  let verb = data.verbMap.get(qRaw);
  if (!verb) {
    const normMatches = data.normMap.get(qNorm);
    if (normMatches && normMatches.length > 0) {
      verb = normMatches[0];
    }
  }
  if (!verb) return null;

  const [templateName, rawTenses] = data.templates[verb.templateIdx];
  const term = data.templateTerms[verb.templateIdx];
  const stem = verb.infinitive.slice(0, verb.infinitive.length - term.length);
  const aux: "avoir" | "être" = reflexive ? "être" : verb.auxiliary;

  const expand = (slot: RawSlot | undefined): string[] => {
    const suffixes = slotToArray(slot);
    return suffixes.map((s) => stem + s);
  };

  const infinitivePresent = expand(rawTenses[0]?.[0])[0] ?? verb.infinitive;
  const presentParticiple = expand(rawTenses[9]?.[0])[0] ?? "";
  const pastPartSlots = rawTenses[10] ?? [];
  const pastParticiples = [0, 1, 2, 3].map((i) => expand(pastPartSlots[i])[0] ?? "");
  const ppMs = pastParticiples[0] || "";
  const ppMp = pastParticiples[1] || ppMs;
  const ppFs = pastParticiples[2] || ppMs;

  const tenses: ConjugatedTense[] = [];

  for (const meta of TENSE_META) {
    const rawSlots = rawTenses[meta.idx] ?? [];
    const slots: ConjugatedSlot[] = [];

    if (meta.mood === "imperatif") {
      for (let i = 0; i < 3; i++) {
        const forms = expand(rawSlots[i]);
        const formattedForms = forms.map((f) =>
          reflexive ? `${f}${IMPERATIVE_REFLEXIVE_3[i]}` : f,
        );
        slots.push({
          pronoun: IMPERATIVE_PRONOUNS_3[i],
          forms: formattedForms,
          display: formattedForms.length > 0 ? formattedForms.join(" / ") : "—",
        });
      }
    } else {
      const isSubj = meta.mood === "subjonctif";
      const pronouns = isSubj ? SUBJ_PRONOUNS_6 : SUBJECT_PRONOUNS_6;
      for (let i = 0; i < 6; i++) {
        const forms = expand(rawSlots[i]);
        if (forms.length === 0) {
          slots.push({ pronoun: pronouns[i], forms: [], display: "—" });
        } else {
          const first = formatPronounAndForm(
            pronouns[i],
            forms[0],
            verb.aspirateH,
            reflexive,
            i,
            isSubj,
          );
          const allFormatted = forms.map(
            (f) => formatPronounAndForm(pronouns[i], f, verb.aspirateH, reflexive, i, isSubj).full,
          );
          slots.push({
            pronoun: first.pronoun,
            forms: allFormatted,
            display: allFormatted.join(" / "),
          });
        }
      }
    }

    tenses.push({
      id: meta.id,
      mood: meta.mood,
      labelFr: meta.labelFr,
      labelZh: meta.labelZh,
      labelEn: meta.labelEn,
      slots,
    });

    // Inject Passé composé right after Indicatif Présent
    if (meta.id === "ind-pres" && ppMs) {
      const auxList = aux === "être" ? ETRE_PRESENT : AVOIR_PRESENT;
      const pcSlots: ConjugatedSlot[] = SUBJECT_PRONOUNS_6.map((p, i) => {
        const auxForm = auxList[i];
        const ppDisplay =
          aux === "être"
            ? i < 3
              ? ppFs && ppFs !== ppMs
                ? `${ppMs}(e)`
                : ppMs
              : ppMp && ppMp !== ppMs
                ? `${ppMp}(es)`
                : `${ppMs}(e)s`
            : ppMs;

        if (reflexive) {
          const refl = REFLEXIVE_PRONOUNS_6[i];
          const elide = (refl === "me" || refl === "te" || refl === "se") && takesElision(auxForm, false);
          const formStr = elide ? `${refl[0]}'${auxForm} ${ppDisplay}` : `${refl} ${auxForm} ${ppDisplay}`;
          return { pronoun: p, forms: [formStr], display: formStr };
        }
        const pron = i === 0 && takesElision(auxForm, false) ? "j'" : p;
        const formStr = `${auxForm} ${ppDisplay}`;
        return { pronoun: pron, forms: [formStr], display: formStr };
      });

      tenses.push({
        id: "ind-pc",
        mood: "indicatif",
        labelFr: "Passé composé",
        labelZh: "复合过去时",
        labelEn: "Compound Past",
        slots: pcSlots,
      });
    }

    // Inject Conditionnel passé right after Conditionnel présent
    if (meta.id === "cond-pres" && ppMs) {
      const auxList = aux === "être" ? ETRE_COND : AVOIR_COND;
      const cpSlots: ConjugatedSlot[] = SUBJECT_PRONOUNS_6.map((p, i) => {
        const auxForm = auxList[i];
        const ppDisplay =
          aux === "être"
            ? i < 3
              ? ppFs && ppFs !== ppMs
                ? `${ppMs}(e)`
                : ppMs
              : ppMp && ppMp !== ppMs
                ? `${ppMp}(es)`
                : `${ppMs}(e)s`
            : ppMs;

        if (reflexive) {
          const refl = REFLEXIVE_PRONOUNS_6[i];
          const elide = (refl === "me" || refl === "te" || refl === "se") && takesElision(auxForm, false);
          const formStr = elide ? `${refl[0]}'${auxForm} ${ppDisplay}` : `${refl} ${auxForm} ${ppDisplay}`;
          return { pronoun: p, forms: [formStr], display: formStr };
        }
        const pron = i === 0 && takesElision(auxForm, false) ? "j'" : p;
        const formStr = `${auxForm} ${ppDisplay}`;
        return { pronoun: pron, forms: [formStr], display: formStr };
      });

      tenses.push({
        id: "cond-past",
        mood: "conditionnel",
        labelFr: "Passé",
        labelZh: "条件式过去时",
        labelEn: "Conditional Past",
        slots: cpSlots,
      });
    }
  }

  const displayInfinitive = reflexive
    ? takesElision(verb.infinitive, verb.aspirateH)
      ? `s'${verb.infinitive}`
      : `se ${verb.infinitive}`
    : verb.infinitive;

  return {
    infinitive: verb.infinitive,
    displayInfinitive,
    reflexive,
    templateName,
    group: verb.group,
    auxiliary: aux,
    aspirateH: verb.aspirateH,
    tenses,
    infinitivePresent,
    presentParticiple,
    pastParticiples,
  };
}

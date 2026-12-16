<script lang="ts">
  import { onMount } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    FRENCH_ACCENT_CHARS,
    isSpeechSupported,
    speakFrench,
  } from "./french-normalize";
  import {
    COMMON_VERBS,
    conjugateVerb,
    deconjugateVerb,
    isVerbisteLoaded,
    loadVerbisteData,
    searchVerbs,
    type ConjugationResult,
    type DeconjugationMatch,
    type VerbIndexEntry,
  } from "./verbiste-engine";
  import {
    IPA_REFERENCE_GROUPS,
    IPA_SAMPLES,
    isIpaLexiconLoaded,
    loadIpaLexicon,
    quickWordIpa,
    transcribeFrenchText,
    type IpaTranscriptionResult,
  } from "./french-ipa";
  import {
    NOUN_SHOWCASE_GROUPS,
    isNounsLoaded,
    loadNounsData,
    lookupNoun,
    searchNouns,
    type NounEntry,
    type PluralRuleKind,
  } from "./noun-engine";
  import {
    numberToFrench,
    toFrenchOrdinal,
    type NumberVariant,
  } from "./french-numbers";

  type MainTab = "verb" | "ipa" | "noun" | "number";
  type MoodFilter = "all" | "indicatif" | "conditionnel" | "subjonctif" | "imperatif";

  const params = createToolParams<{
    tab: MainTab;
    verb: string;
    reflexive: boolean;
    ipaText: string;
    liaison: boolean;
    noun: string;
    numberInput: string;
    numberVariant: NumberVariant;
  }>({
    tab: "verb",
    verb: "",
    reflexive: false,
    ipaText: "",
    liaison: true,
    noun: "",
    numberInput: "",
    numberVariant: "fr",
  });

  const speechAvailable = isSpeechSupported();

  // Loading states for split-bundled static data
  let loadingVerbiste = $state(false);
  let verbisteReady = $state(isVerbisteLoaded());
  let loadingIpa = $state(false);
  let ipaReady = $state(isIpaLexiconLoaded());
  let loadingNouns = $state(false);
  let nounsReady = $state(isNounsLoaded());
  let loadError = $state("");

  // --- Verb Tab State ---
  let verbInputEl = $state<HTMLInputElement | null>(null);
  let verbSuggestions = $state<VerbIndexEntry[]>([]);
  let verbDeconjMatches = $state<DeconjugationMatch[]>([]);
  let verbDropdownOpen = $state(false);
  let verbActiveIdx = $state(-1);
  let conjugation = $state<ConjugationResult | null>(null);
  let moodFilter = $state<MoodFilter>("all");
  let showVerbIpa = $state(false);
  let verbNotFound = $state(false);

  // --- IPA Tab State ---
  let ipaTextareaEl = $state<HTMLTextAreaElement | null>(null);
  let ipaResult = $state<IpaTranscriptionResult | null>(null);
  let showIpaChart = $state(false);
  let ipaDebounce: ReturnType<typeof setTimeout> | null = null;

  // --- Noun Tab State ---
  let nounInputEl = $state<HTMLInputElement | null>(null);
  let nounSuggestions = $state<NounEntry[]>([]);
  let nounDropdownOpen = $state(false);
  let nounActiveIdx = $state(-1);
  let nounResult = $state<NounEntry | null>(null);
  let activeShowcaseGroup = $state(NOUN_SHOWCASE_GROUPS[0].id);

  // --- Number Tab State ---
  let numberWords = $state("");
  let numberIpa = $state("");
  let numberOrdinal = $state<{ masc: string; fem: string; abbr: string } | null>(null);

  let isZh = $derived(i18n.locale === "zh-CN");

  let filteredTenses = $derived.by(() => {
    if (!conjugation) return [];
    if (moodFilter === "all") return conjugation.tenses;
    return conjugation.tenses.filter((item) => item.mood === moodFilter);
  });

  let currentShowcaseWords = $derived.by(() => {
    return (
      NOUN_SHOWCASE_GROUPS.find((g) => g.id === activeShowcaseGroup)?.words ??
      NOUN_SHOWCASE_GROUPS[0].words
    );
  });

  async function ensureVerbiste() {
    if (verbisteReady) return;
    loadingVerbiste = true;
    loadError = "";
    try {
      await loadVerbisteData();
      verbisteReady = true;
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    } finally {
      loadingVerbiste = false;
    }
  }

  async function ensureIpa() {
    if (ipaReady) return;
    loadingIpa = true;
    loadError = "";
    try {
      await loadIpaLexicon();
      ipaReady = true;
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    } finally {
      loadingIpa = false;
    }
  }

  async function ensureNouns() {
    if (nounsReady) return;
    loadingNouns = true;
    loadError = "";
    try {
      await loadNounsData();
      nounsReady = true;
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    } finally {
      loadingNouns = false;
    }
  }

  function insertAccent(ch: string) {
    if (params.state.tab === "verb" && verbInputEl) {
      const start = verbInputEl.selectionStart ?? params.state.verb.length;
      const end = verbInputEl.selectionEnd ?? params.state.verb.length;
      const nextVal = params.state.verb.slice(0, start) + ch + params.state.verb.slice(end);
      params.state.verb = nextVal;
      params.syncToUrl();
      void handleVerbInputChange(nextVal);
      requestAnimationFrame(() => {
        verbInputEl?.focus();
        verbInputEl?.setSelectionRange(start + ch.length, start + ch.length);
      });
    } else if (params.state.tab === "ipa" && ipaTextareaEl) {
      const start = ipaTextareaEl.selectionStart ?? params.state.ipaText.length;
      const end = ipaTextareaEl.selectionEnd ?? params.state.ipaText.length;
      const nextVal = params.state.ipaText.slice(0, start) + ch + params.state.ipaText.slice(end);
      params.state.ipaText = nextVal;
      params.syncToUrl();
      scheduleIpaTranscribe();
      requestAnimationFrame(() => {
        ipaTextareaEl?.focus();
        ipaTextareaEl?.setSelectionRange(start + ch.length, start + ch.length);
      });
    } else if (params.state.tab === "noun" && nounInputEl) {
      const start = nounInputEl.selectionStart ?? params.state.noun.length;
      const end = nounInputEl.selectionEnd ?? params.state.noun.length;
      const nextVal = params.state.noun.slice(0, start) + ch + params.state.noun.slice(end);
      params.state.noun = nextVal;
      params.syncToUrl();
      void handleNounInputChange(nextVal);
      requestAnimationFrame(() => {
        nounInputEl?.focus();
        nounInputEl?.setSelectionRange(start + ch.length, start + ch.length);
      });
    }
  }

  // ======================== VERB LOGIC ========================

  async function handleVerbInputChange(val: string) {
    await ensureVerbiste();
    verbNotFound = false;
    if (!val.trim()) {
      verbSuggestions = await searchVerbs("", 12);
      verbDeconjMatches = [];
      verbActiveIdx = -1;
      return;
    }
    const [sugs, deconj] = await Promise.all([searchVerbs(val, 12), deconjugateVerb(val, 6)]);
    verbSuggestions = sugs;
    verbDeconjMatches = deconj;
    verbDropdownOpen = true;
    verbActiveIdx = sugs.length > 0 ? 0 : -1;
  }

  async function runVerbLookup(queryOverride?: string, recordHistory = true) {
    await ensureVerbiste();
    const raw = (queryOverride ?? params.state.verb).trim();
    if (!raw) {
      conjugation = null;
      verbDeconjMatches = [];
      verbNotFound = false;
      return;
    }

    let res = await conjugateVerb(raw, params.state.reflexive);
    const deconj = await deconjugateVerb(raw, 8);
    verbDeconjMatches = deconj;

    if (!res && deconj.length > 0) {
      // Automatically conjugate the best deconjugation match
      res = await conjugateVerb(deconj[0].infinitive, params.state.reflexive);
    }

    if (res) {
      conjugation = res;
      verbNotFound = false;
      verbDropdownOpen = false;
      if (showVerbIpa && !ipaReady) {
        void ensureIpa();
      }
      if (recordHistory) {
        const pres = res.tenses.find((x) => x.id === "ind-pres");
        const preview = pres
          ? pres.slots
              .slice(0, 3)
              .map((s) => `${s.pronoun}${s.pronoun.endsWith("'") ? "" : " "}${s.display}`)
              .join(", ")
          : res.infinitive;
        historyStore.recordDebounced(
          "french-assistant",
          {
            summary: `${t("fr.tabVerb")}: ${res.displayInfinitive}`,
            inputPreview: raw,
            outputPreview: preview,
            params: { ...params.state, tab: "verb", verb: res.displayInfinitive },
          },
          800,
        );
      }
    } else {
      conjugation = null;
      verbNotFound = true;
    }
  }

  function selectVerbSuggestion(infinitive: string) {
    params.state.verb = infinitive;
    params.syncToUrl();
    verbDropdownOpen = false;
    void runVerbLookup(infinitive, true);
  }

  function handleVerbKeydown(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      if (!verbDropdownOpen && verbSuggestions.length > 0) {
        verbDropdownOpen = true;
        verbActiveIdx = 0;
        e.preventDefault();
        return;
      }
      if (verbSuggestions.length > 0) {
        e.preventDefault();
        verbActiveIdx = (verbActiveIdx + 1) % verbSuggestions.length;
      }
    } else if (e.key === "ArrowUp") {
      if (verbSuggestions.length > 0) {
        e.preventDefault();
        verbActiveIdx = (verbActiveIdx - 1 + verbSuggestions.length) % verbSuggestions.length;
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (verbDropdownOpen && verbActiveIdx >= 0 && verbSuggestions[verbActiveIdx]) {
        selectVerbSuggestion(verbSuggestions[verbActiveIdx].infinitive);
      } else {
        verbDropdownOpen = false;
        void runVerbLookup(undefined, true);
      }
    } else if (e.key === "Escape") {
      verbDropdownOpen = false;
    }
  }

  function groupLabel(group: VerbIndexEntry["group"]): string {
    if (group === "aux") return t("fr.verb.groupAux");
    if (group === "1") return t("fr.verb.group1");
    if (group === "2") return t("fr.verb.group2");
    return t("fr.verb.group3");
  }

  // ======================== IPA LOGIC ========================

  function scheduleIpaTranscribe() {
    if (ipaDebounce) clearTimeout(ipaDebounce);
    ipaDebounce = setTimeout(() => {
      void runIpaTranscribe(true);
    }, 220);
  }

  async function runIpaTranscribe(recordHistory = true) {
    await ensureIpa();
    const text = params.state.ipaText;
    if (!text.trim()) {
      ipaResult = null;
      return;
    }
    const res = await transcribeFrenchText(text, { enableLiaison: params.state.liaison });
    ipaResult = res;
    if (recordHistory && res.fullIpa) {
      historyStore.recordDebounced(
        "french-assistant",
        {
          summary: `${t("fr.tabIpa")}: ${res.wordCount} ${t("fr.ipa.wordsUnit")}`,
          inputPreview: text,
          outputPreview: res.fullIpa,
          params: { ...params.state, tab: "ipa" },
        },
        1200,
      );
    }
  }

  // ======================== NOUN LOGIC ========================

  async function handleNounInputChange(val: string) {
    await ensureNouns();
    if (!val.trim()) {
      nounSuggestions = await searchNouns("", 14);
      nounActiveIdx = -1;
      return;
    }
    const sugs = await searchNouns(val, 14);
    nounSuggestions = sugs;
    nounDropdownOpen = true;
    nounActiveIdx = sugs.length > 0 ? 0 : -1;
  }

  async function runNounLookup(queryOverride?: string, recordHistory = true) {
    await ensureNouns();
    const raw = (queryOverride ?? params.state.noun).trim();
    if (!raw) {
      nounResult = null;
      return;
    }
    const res = await lookupNoun(raw);
    nounResult = res;
    nounDropdownOpen = false;
    if (res && recordHistory) {
      const genderTag =
        res.gender === "m" ? "m." : res.gender === "f" ? "f." : "m./f.";
      historyStore.recordDebounced(
        "french-assistant",
        {
          summary: `${t("fr.tabNoun")}: ${res.word} (${genderTag})`,
          inputPreview: raw,
          outputPreview: `${res.definiteSg} · pl. ${res.definitePl} /${res.ipa}/`,
          params: { ...params.state, tab: "noun", noun: res.word },
        },
        800,
      );
    }
  }

  function selectNounSuggestion(word: string) {
    params.state.noun = word;
    params.syncToUrl();
    nounDropdownOpen = false;
    void runNounLookup(word, true);
  }

  function handleNounKeydown(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      if (!nounDropdownOpen && nounSuggestions.length > 0) {
        nounDropdownOpen = true;
        nounActiveIdx = 0;
        e.preventDefault();
        return;
      }
      if (nounSuggestions.length > 0) {
        e.preventDefault();
        nounActiveIdx = (nounActiveIdx + 1) % nounSuggestions.length;
      }
    } else if (e.key === "ArrowUp") {
      if (nounSuggestions.length > 0) {
        e.preventDefault();
        nounActiveIdx = (nounActiveIdx - 1 + nounSuggestions.length) % nounSuggestions.length;
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (nounDropdownOpen && nounActiveIdx >= 0 && nounSuggestions[nounActiveIdx]) {
        selectNounSuggestion(nounSuggestions[nounActiveIdx].word);
      } else {
        nounDropdownOpen = false;
        void runNounLookup(undefined, true);
      }
    } else if (e.key === "Escape") {
      nounDropdownOpen = false;
    }
  }

  function pluralRuleLabel(rule: PluralRuleKind): string {
    switch (rule) {
      case "regular":
        return t("fr.noun.ruleRegular");
      case "al-aux":
        return t("fr.noun.ruleAlAux");
      case "eau-x":
        return t("fr.noun.ruleEauX");
      case "ou-oux":
        return t("fr.noun.ruleOuOux");
      case "ail-aux":
        return t("fr.noun.ruleAilAux");
      case "invariable":
        return t("fr.noun.ruleInvariable");
      case "irregular":
        return t("fr.noun.ruleIrregular");
      case "plural-only":
        return t("fr.noun.rulePluralOnly");
    }
  }

  // ======================== NUMBER LOGIC ========================

  async function runNumberConvert(recordHistory = true) {
    const raw = params.state.numberInput.trim();
    if (!raw) {
      numberWords = "";
      numberIpa = "";
      numberOrdinal = null;
      return;
    }
    const words = numberToFrench(raw, params.state.numberVariant);
    numberWords = words;
    const asInt = Number(raw.replace(/\s+/g, ""));
    numberOrdinal =
      /^\d+$/.test(raw.replace(/\s+/g, "")) && asInt >= 1
        ? toFrenchOrdinal(asInt, params.state.numberVariant)
        : null;

    if (words) {
      await ensureIpa();
      const ipaRes = await transcribeFrenchText(words, { enableLiaison: true });
      numberIpa = ipaRes.fullIpa;
      if (recordHistory) {
        historyStore.recordDebounced(
          "french-assistant",
          {
            summary: `${t("fr.tabNumber")}: ${raw}`,
            inputPreview: raw,
            outputPreview: `${words} ${ipaRes.fullIpa}`,
            params: { ...params.state, tab: "number" },
          },
          1000,
        );
      }
    } else {
      numberIpa = "";
    }
  }

  // ======================== TAB SWITCH & LIFECYCLE ========================

  function switchTab(nextTab: MainTab) {
    params.state.tab = nextTab;
    params.syncToUrl();
    if (nextTab === "verb") {
      void ensureVerbiste();
    } else if (nextTab === "ipa") {
      void ensureIpa().then(() => {
        if (params.state.ipaText.trim()) void runIpaTranscribe(false);
      });
    } else if (nextTab === "noun") {
      void ensureNouns().then(() => {
        if (params.state.noun.trim()) void runNounLookup(undefined, false);
      });
    } else if (nextTab === "number") {
      if (params.state.numberInput.trim()) void runNumberConvert(false);
    }
  }

  function sendToIpa(text: string) {
    params.state.ipaText = text;
    params.state.tab = "ipa";
    params.syncToUrl();
    void runIpaTranscribe(true);
  }

  onMount(() => {
    const tab = params.state.tab;
    if (tab === "verb") {
      void ensureVerbiste().then(() => {
        if (params.state.verb.trim()) {
          void runVerbLookup(undefined, false);
        } else {
          void runVerbLookup("être", false);
          params.state.verb = "être";
        }
      });
    } else if (tab === "ipa") {
      void ensureIpa().then(() => {
        if (params.state.ipaText.trim()) {
          void runIpaTranscribe(false);
        }
      });
    } else if (tab === "noun") {
      void ensureNouns().then(() => {
        if (params.state.noun.trim()) {
          void runNounLookup(undefined, false);
        }
      });
    } else if (tab === "number") {
      if (params.state.numberInput.trim()) {
        void runNumberConvert(false);
      }
    }
  });
</script>

<div class="fr-tool">
  <!-- Main Tabs -->
  <div class="tabs-bar">
    <div class="tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="tab-btn"
        class:active={params.state.tab === "verb"}
        aria-selected={params.state.tab === "verb"}
        onclick={() => switchTab("verb")}
      >
        <Icon name="book-open" size={15} />
        <span>{t("fr.tabVerb")}</span>
      </button>
      <button
        type="button"
        role="tab"
        class="tab-btn"
        class:active={params.state.tab === "ipa"}
        aria-selected={params.state.tab === "ipa"}
        onclick={() => switchTab("ipa")}
      >
        <Icon name="volume-2" size={15} />
        <span>{t("fr.tabIpa")}</span>
      </button>
      <button
        type="button"
        role="tab"
        class="tab-btn"
        class:active={params.state.tab === "noun"}
        aria-selected={params.state.tab === "noun"}
        onclick={() => switchTab("noun")}
      >
        <Icon name="languages" size={15} />
        <span>{t("fr.tabNoun")}</span>
      </button>
      <button
        type="button"
        role="tab"
        class="tab-btn"
        class:active={params.state.tab === "number"}
        aria-selected={params.state.tab === "number"}
        onclick={() => switchTab("number")}
      >
        <Icon name="list-ordered" size={15} />
        <span>{t("fr.tabNumber")}</span>
      </button>
    </div>

    <!-- Quick French accent character bar -->
    {#if params.state.tab !== "number"}
      <div class="accent-bar" aria-label={t("fr.accentBar")}>
        {#each FRENCH_ACCENT_CHARS as ch}
          <button
            type="button"
            class="accent-key"
            onmousedown={(e) => e.preventDefault()}
            onclick={() => insertAccent(ch)}
            title={ch}
          >
            {ch}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if loadError}
    <div class="alert alert-danger">{loadError}</div>
  {/if}

  <!-- ======================== TAB 1: VERB CONJUGATION ======================== -->
  {#if params.state.tab === "verb"}
    <div class="panel search-panel">
      <div class="search-row">
        <div class="autocomplete-wrap">
          <div class="search-input-box">
            <Icon name="search" size={16} class="search-icon" />
            <input
              bind:this={verbInputEl}
              type="text"
              class="search-input"
              placeholder={t("fr.verb.placeholder")}
              value={params.state.verb}
              oninput={(e) => {
                params.state.verb = e.currentTarget.value;
                params.syncToUrl();
                void handleVerbInputChange(params.state.verb);
              }}
              onfocus={() => {
                if (!verbisteReady) void ensureVerbiste();
                if (verbSuggestions.length > 0) verbDropdownOpen = true;
              }}
              onblur={() => {
                setTimeout(() => {
                  verbDropdownOpen = false;
                }, 150);
              }}
              onkeydown={handleVerbKeydown}
              autocomplete="off"
              spellcheck="false"
            />
            {#if params.state.verb}
              <button
                type="button"
                class="clear-btn"
                aria-label={t("common.clear")}
                onclick={() => {
                  params.state.verb = "";
                  params.syncToUrl();
                  conjugation = null;
                  verbDeconjMatches = [];
                  verbNotFound = false;
                  verbInputEl?.focus();
                }}
              >
                <Icon name="x" size={14} />
              </button>
            {/if}
          </div>

          {#if verbDropdownOpen && (verbSuggestions.length > 0 || verbDeconjMatches.length > 0)}
            <div class="autocomplete-menu" role="listbox">
              {#if verbSuggestions.length > 0}
                {#each verbSuggestions as item, idx (item.infinitive)}
                  <button
                    type="button"
                    role="option"
                    aria-selected={idx === verbActiveIdx}
                    class="ac-item"
                    class:active={idx === verbActiveIdx}
                    onmousedown={(e) => {
                      e.preventDefault();
                      selectVerbSuggestion(item.infinitive);
                    }}
                  >
                    <span class="ac-word">{item.infinitive}</span>
                    <span class="ac-meta">
                      <span class="mini-badge">{groupLabel(item.group)}</span>
                      <span class="ac-aux">{item.auxiliary}</span>
                    </span>
                  </button>
                {/each}
              {/if}

              {#if verbDeconjMatches.length > 0}
                <div class="ac-section-title">{t("fr.verb.deconjHeading")}</div>
                {#each verbDeconjMatches.slice(0, 5) as m}
                  <button
                    type="button"
                    class="ac-item ac-deconj"
                    onmousedown={(e) => {
                      e.preventDefault();
                      selectVerbSuggestion(m.infinitive);
                    }}
                  >
                    <span class="ac-word">
                      {m.matchedForm} → <strong>{m.infinitive}</strong>
                    </span>
                    <span class="ac-meta">
                      {isZh ? m.tenseLabelZh : m.tenseLabelFr}
                      {#if m.personLabel} · {m.personLabel}{/if}
                    </span>
                  </button>
                {/each}
              {/if}
            </div>
          {/if}
        </div>

        <button
          type="button"
          class="btn btn-primary"
          onclick={() => void runVerbLookup(undefined, true)}
          disabled={loadingVerbiste}
        >
          {t("fr.searchBtn")}
        </button>
      </div>

      <div class="options-row">
        <label class="toggle-check">
          <input
            type="checkbox"
            checked={params.state.reflexive}
            onchange={(e) => {
              params.state.reflexive = e.currentTarget.checked;
              params.syncToUrl();
              if (params.state.verb.trim()) void runVerbLookup(undefined, false);
            }}
          />
          <span>{t("fr.verb.reflexive")}</span>
        </label>

        <label class="toggle-check">
          <input
            type="checkbox"
            checked={showVerbIpa}
            onchange={(e) => {
              showVerbIpa = e.currentTarget.checked;
              if (showVerbIpa && !ipaReady) void ensureIpa();
            }}
          />
          <span>{t("fr.verb.showIpa")}</span>
        </label>

        <span class="hint-text">{t("fr.diacriticHint")}</span>
      </div>

      <div class="quick-chips">
        <span class="chips-label">{t("fr.verb.commonLabel")}</span>
        {#each COMMON_VERBS.slice(0, 14) as v}
          <button
            type="button"
            class="chip-btn"
            class:active={conjugation?.displayInfinitive === v || conjugation?.infinitive === v}
            onclick={() => selectVerbSuggestion(v)}
          >
            {v}
          </button>
        {/each}
      </div>
    </div>

    {#if loadingVerbiste}
      <div class="panel loading-box">{t("fr.loadingData")}</div>
    {:else if verbNotFound}
      <div class="panel empty-box">
        <p>{t("fr.verb.notFound")}</p>
      </div>
    {:else if conjugation}
      <!-- Deconjugation banner if user searched a conjugated form -->
      {#if verbDeconjMatches.length > 0 && params.state.verb.trim().toLowerCase() !== conjugation.infinitive && params.state.verb.trim().toLowerCase() !== conjugation.displayInfinitive}
        <div class="deconj-banner">
          <Icon name="info" size={15} />
          <div class="deconj-list">
            <span>{t("fr.verb.deconjMatched")}:</span>
            {#each verbDeconjMatches.slice(0, 5) as m}
              <button
                type="button"
                class="deconj-pill"
                class:active={m.infinitive === conjugation.infinitive}
                onclick={() => selectVerbSuggestion(m.infinitive)}
              >
                <strong>{m.infinitive}</strong>
                ({m.matchedForm} · {isZh ? m.tenseLabelZh : m.tenseLabelFr}
                {#if m.personLabel} · {m.personLabel}{/if})
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Verb Summary Header -->
      <div class="panel verb-header-card">
        <div class="verb-title-block">
          <div class="verb-title-row">
            <h2 class="verb-title">{conjugation.displayInfinitive}</h2>
            {#if speechAvailable}
              <button
                type="button"
                class="icon-btn"
                title={t("fr.speak")}
                onclick={() => speakFrench(conjugation?.displayInfinitive ?? "")}
              >
                <Icon name="volume-2" size={16} />
              </button>
            {/if}
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              onclick={() => sendToIpa(conjugation?.displayInfinitive ?? "")}
            >
              IPA
            </button>
          </div>
          <div class="verb-badges">
            <span class="badge badge-primary">{groupLabel(conjugation.group)}</span>
            <span class="badge">
              {t("fr.verb.auxiliary")}: <strong>{conjugation.auxiliary}</strong>
            </span>
            <span class="badge">
              {t("fr.verb.template")}: <code class="mono">{conjugation.templateName}</code>
            </span>
            {#if conjugation.aspirateH}
              <span class="badge badge-warn">{t("fr.aspirateH")}</span>
            {/if}
          </div>
        </div>

        <div class="verb-participles">
          <div class="part-item">
            <span class="part-label">{t("fr.verb.presentParticiple")}</span>
            <span class="part-val">{conjugation.presentParticiple || "—"}</span>
          </div>
          <div class="part-item">
            <span class="part-label">{t("fr.verb.pastParticiple")}</span>
            <span class="part-val">
              {conjugation.pastParticiples.filter(Boolean).join(" / ") || "—"}
            </span>
          </div>
        </div>
      </div>

      <!-- Mood Filter -->
      <div class="mood-bar">
        {#each [
          ["all", t("fr.verb.moodAll")],
          ["indicatif", "Indicatif"],
          ["conditionnel", "Conditionnel"],
          ["subjonctif", "Subjonctif"],
          ["imperatif", "Impératif"],
        ] as [id, label]}
          <button
            type="button"
            class="mood-btn"
            class:active={moodFilter === id}
            onclick={() => (moodFilter = id as MoodFilter)}
          >
            {label}
          </button>
        {/each}
      </div>

      <!-- Conjugation Grid -->
      <div class="conj-grid">
        {#each filteredTenses as tense (tense.id)}
          <div class="panel tense-card">
            <div class="tense-header">
              <div>
                <div class="tense-title">{tense.labelFr}</div>
                <div class="tense-sub">
                  {tense.mood.toUpperCase()} · {isZh ? tense.labelZh : tense.labelEn}
                </div>
              </div>
              <CopyButton
                text={tense.slots
                  .map((s) =>
                    s.pronoun.endsWith("'")
                      ? `${s.pronoun}${s.display}`
                      : `${s.pronoun} ${s.display}`,
                  )
                  .join("\n")}
              />
            </div>

            <div class="tense-rows">
              {#each tense.slots as slot}
                <div class="tense-row">
                  <span class="tense-pronoun">{slot.pronoun}</span>
                  <span class="tense-form">
                    {slot.display}
                    {#if showVerbIpa && slot.forms[0]}
                      <span class="tense-ipa">/{quickWordIpa(slot.forms[0])}/</span>
                    {/if}
                  </span>
                  {#if speechAvailable && slot.forms[0]}
                    <button
                      type="button"
                      class="mini-speak-btn"
                      title={t("fr.speak")}
                      onclick={() => {
                        const cleanPron = slot.pronoun.replace(/[()]/g, "").split("/")[0].trim();
                        const phrase = cleanPron.endsWith("'")
                          ? `${cleanPron}${slot.forms[0]}`
                          : `${cleanPron} ${slot.forms[0]}`;
                        speakFrench(phrase);
                      }}
                    >
                      <Icon name="volume-2" size={13} />
                    </button>
                  {/if}
                </div>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}

  <!-- ======================== TAB 2: PRONUNCIATION / IPA ======================== -->
  {:else if params.state.tab === "ipa"}
    <div class="panel search-panel">
      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="fr-ipa-input">{t("fr.ipa.inputLabel")}</label>
          <div class="field-actions">
            {#if speechAvailable && params.state.ipaText.trim()}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => speakFrench(params.state.ipaText, 1.0)}
              >
                <Icon name="volume-2" size={14} />
                <span>{t("fr.speak")}</span>
              </button>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => speakFrench(params.state.ipaText, 0.7)}
              >
                <span>0.7×</span>
              </button>
            {/if}
            {#if params.state.ipaText}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => {
                  params.state.ipaText = "";
                  params.syncToUrl();
                  ipaResult = null;
                }}
              >
                {t("common.clear")}
              </button>
            {/if}
          </div>
        </div>
        <textarea
          id="fr-ipa-input"
          bind:this={ipaTextareaEl}
          class="ipa-textarea"
          rows="3"
          placeholder={t("fr.ipa.placeholder")}
          value={params.state.ipaText}
          oninput={(e) => {
            params.state.ipaText = e.currentTarget.value;
            params.syncToUrl();
            scheduleIpaTranscribe();
          }}
        ></textarea>
      </div>

      <div class="options-row">
        <label class="toggle-check">
          <input
            type="checkbox"
            checked={params.state.liaison}
            onchange={(e) => {
              params.state.liaison = e.currentTarget.checked;
              params.syncToUrl();
              void runIpaTranscribe(false);
            }}
          />
          <span>{t("fr.ipa.enableLiaison")}</span>
        </label>

        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => (showIpaChart = !showIpaChart)}
        >
          <Icon name={showIpaChart ? "chevron-down" : "chevron-right"} size={14} />
          <span>{t("fr.ipa.refChart")}</span>
        </button>
      </div>

      <div class="quick-chips">
        <span class="chips-label">{t("fr.ipa.samplesLabel")}</span>
        {#each IPA_SAMPLES as sample}
          <button
            type="button"
            class="chip-btn"
            onclick={() => {
              params.state.ipaText = sample.text;
              params.syncToUrl();
              void runIpaTranscribe(true);
            }}
          >
            {sample.label}
          </button>
        {/each}
      </div>
    </div>

    {#if loadingIpa}
      <div class="panel loading-box">{t("fr.loadingData")}</div>
    {:else if ipaResult && ipaResult.fullIpa}
      <div class="panel ipa-output-card">
        <div class="ipa-output-header">
          <div class="ipa-output-meta">
            <span class="field-label">{t("fr.ipa.resultLabel")}</span>
            <span class="badge">{ipaResult.wordCount} {t("fr.ipa.wordsUnit")}</span>
            <span class="badge badge-soft">
              {t("fr.ipa.lexiconHits")}: {ipaResult.lexiconHits} · {t("fr.ipa.ruleHits")}: {ipaResult.ruleHits}
            </span>
          </div>
          <CopyButton text={ipaResult.fullIpa} />
        </div>
        <div class="ipa-big-result mono">{ipaResult.fullIpa}</div>

        <!-- Word-by-word breakdown -->
        <div class="ipa-token-grid">
          {#each ipaResult.tokens as tok}
            {#if tok.source !== "punct"}
              <div class="ipa-token-card">
                <div class="ipa-token-top">
                  <span class="ipa-token-word">{tok.raw}</span>
                  {#if speechAvailable}
                    <button
                      type="button"
                      class="mini-speak-btn"
                      title={t("fr.speak")}
                      onclick={() => speakFrench(tok.raw)}
                    >
                      <Icon name="volume-2" size={12} />
                    </button>
                  {/if}
                </div>
                <div class="ipa-token-phon mono">
                  /{tok.ipa}{#if tok.liaisonWithNext}<span class="liaison-mark">.{tok.liaisonWithNext}‿</span>{/if}/
                </div>
                <div class="ipa-token-src">
                  {tok.source === "lexicon"
                    ? t("fr.ipa.srcLexicon")
                    : tok.source === "number"
                      ? t("fr.ipa.srcNumber")
                      : t("fr.ipa.srcRules")}
                </div>
              </div>
            {/if}
          {/each}
        </div>
      </div>
    {/if}

    {#if showIpaChart}
      <div class="panel ipa-chart-panel">
        <h3 class="section-heading">{t("fr.ipa.refChart")}</h3>
        <div class="ipa-ref-groups">
          {#each IPA_REFERENCE_GROUPS as grp (grp.id)}
            <div class="ipa-ref-group">
              <h4>{isZh ? grp.titleZh : grp.titleEn}</h4>
              <div class="ipa-ref-table">
                {#each grp.items as item}
                  <div class="ipa-ref-row">
                    <span class="ipa-sym mono">/{item.ipa}/</span>
                    <span class="ipa-spell">{item.spellings}</span>
                    <span class="ipa-ex">{item.example}</span>
                  </div>
                {/each}
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}

  <!-- ======================== TAB 3: NOUNS (GENDER & PLURAL) ======================== -->
  {:else if params.state.tab === "noun"}
    <div class="panel search-panel">
      <div class="search-row">
        <div class="autocomplete-wrap">
          <div class="search-input-box">
            <Icon name="search" size={16} class="search-icon" />
            <input
              bind:this={nounInputEl}
              type="text"
              class="search-input"
              placeholder={t("fr.noun.placeholder")}
              value={params.state.noun}
              oninput={(e) => {
                params.state.noun = e.currentTarget.value;
                params.syncToUrl();
                void handleNounInputChange(params.state.noun);
              }}
              onfocus={() => {
                if (!nounsReady) void ensureNouns();
                if (nounSuggestions.length > 0) nounDropdownOpen = true;
              }}
              onblur={() => {
                setTimeout(() => {
                  nounDropdownOpen = false;
                }, 150);
              }}
              onkeydown={handleNounKeydown}
              autocomplete="off"
              spellcheck="false"
            />
            {#if params.state.noun}
              <button
                type="button"
                class="clear-btn"
                aria-label={t("common.clear")}
                onclick={() => {
                  params.state.noun = "";
                  params.syncToUrl();
                  nounResult = null;
                  nounInputEl?.focus();
                }}
              >
                <Icon name="x" size={14} />
              </button>
            {/if}
          </div>

          {#if nounDropdownOpen && nounSuggestions.length > 0}
            <div class="autocomplete-menu" role="listbox">
              {#each nounSuggestions as item, idx (item.word)}
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === nounActiveIdx}
                  class="ac-item"
                  class:active={idx === nounActiveIdx}
                  onmousedown={(e) => {
                    e.preventDefault();
                    selectNounSuggestion(item.word);
                  }}
                >
                  <span class="ac-word">
                    {item.word}
                    {#if item.pluralRule !== "regular" && !item.isPluralOnly}
                      <span class="ac-pl">→ {item.plural}</span>
                    {/if}
                  </span>
                  <span class="ac-meta">
                    <span
                      class="gender-pill"
                      class:masc={item.gender === "m"}
                      class:fem={item.gender === "f"}
                      class:dual={item.gender === "mf"}
                    >
                      {item.gender === "m" ? "m." : item.gender === "f" ? "f." : "m./f."}
                    </span>
                    <span class="mono ac-ipa">/{item.ipa}/</span>
                  </span>
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <button
          type="button"
          class="btn btn-primary"
          onclick={() => void runNounLookup(undefined, true)}
          disabled={loadingNouns}
        >
          {t("fr.searchBtn")}
        </button>
      </div>

      <div class="options-row">
        <span class="hint-text">{t("fr.noun.searchHint")}</span>
      </div>
    </div>

    {#if loadingNouns}
      <div class="panel loading-box">{t("fr.loadingData")}</div>
    {:else if nounResult}
      <div class="panel noun-result-card">
        <div class="noun-hero">
          <div class="noun-hero-left">
            <div class="noun-word-row">
              <h2 class="noun-word">{nounResult.word}</h2>
              <span
                class="gender-badge"
                class:masc={nounResult.gender === "m"}
                class:fem={nounResult.gender === "f"}
                class:dual={nounResult.gender === "mf"}
              >
                {#if nounResult.gender === "m"}
                  {t("fr.noun.masculine")}
                {:else if nounResult.gender === "f"}
                  {t("fr.noun.feminine")}
                {:else}
                  {t("fr.noun.dualGender")}
                {/if}
              </span>
              {#if nounResult.aspirateH}
                <span class="badge badge-warn">{t("fr.aspirateH")}</span>
              {/if}
              {#if !nounResult.fromLexicon}
                <span class="badge badge-warn">{t("fr.noun.ruleEstimated")}</span>
              {/if}
            </div>

            <div class="noun-ipa-row">
              <span class="mono noun-ipa">/{nounResult.ipa}/</span>
              {#if speechAvailable}
                <button
                  type="button"
                  class="icon-btn"
                  title={t("fr.speak")}
                  onclick={() =>
                    speakFrench(
                      nounResult?.isPluralOnly
                        ? nounResult.definitePl
                        : nounResult?.definiteSg.replace("le / la ", "le ") ?? "",
                    )}
                >
                  <Icon name="volume-2" size={16} />
                </button>
              {/if}
              <CopyButton text={`${nounResult.definiteSg} /${nounResult.ipa}/`} />
            </div>
          </div>

          <div class="noun-rule-pill" class:special={nounResult.pluralRule !== "regular"}>
            {pluralRuleLabel(nounResult.pluralRule)}
          </div>
        </div>

        {#if nounResult.noteZh || nounResult.noteEn}
          <div class="noun-note">
            <Icon name="info" size={15} />
            <span>{isZh ? nounResult.noteZh : nounResult.noteEn}</span>
          </div>
        {/if}

        <div class="noun-forms-grid">
          <div class="noun-form-box">
            <div class="noun-form-title">{t("fr.noun.singular")}</div>
            {#if nounResult.isPluralOnly}
              <div class="noun-form-empty">{t("fr.noun.pluralOnlyDesc")}</div>
            {:else}
              <div class="noun-form-line">
                <span class="form-tag">{t("fr.noun.definite")}</span>
                <strong>{nounResult.definiteSg}</strong>
              </div>
              <div class="noun-form-line">
                <span class="form-tag">{t("fr.noun.indefinite")}</span>
                <strong>{nounResult.indefiniteSg}</strong>
              </div>
              <div class="noun-form-line">
                <span class="form-tag">IPA</span>
                <span class="mono">/{nounResult.ipa}/</span>
              </div>
            {/if}
          </div>

          <div class="noun-form-box" class:highlight-box={nounResult.pluralRule !== "regular"}>
            <div class="noun-form-title">
              <span>{t("fr.noun.plural")}</span>
              {#if speechAvailable}
                <button
                  type="button"
                  class="mini-speak-btn"
                  title={t("fr.speak")}
                  onclick={() => speakFrench(nounResult?.definitePl ?? "")}
                >
                  <Icon name="volume-2" size={13} />
                </button>
              {/if}
            </div>
            <div class="noun-form-line">
              <span class="form-tag">{t("fr.noun.definite")}</span>
              <strong>{nounResult.definitePl}</strong>
            </div>
            <div class="noun-form-line">
              <span class="form-tag">{t("fr.noun.indefinite")}</span>
              <strong>{nounResult.indefinitePl}</strong>
            </div>
            <div class="noun-form-line">
              <span class="form-tag">IPA</span>
              <span class="mono">
                /{nounResult.pluralIpa}/
                {#if nounResult.pluralIpa !== nounResult.ipa}
                  <span class="ipa-diff-tag">{t("fr.noun.pronChanged")}</span>
                {/if}
              </span>
            </div>
          </div>
        </div>
      </div>
    {/if}

    <!-- Special Plural & Gender Showcase -->
    <div class="panel showcase-panel">
      <div class="showcase-header">
        <h3 class="section-heading">{t("fr.noun.showcaseTitle")}</h3>
        <div class="showcase-tabs">
          {#each NOUN_SHOWCASE_GROUPS as grp (grp.id)}
            <button
              type="button"
              class="chip-btn"
              class:active={activeShowcaseGroup === grp.id}
              onclick={() => (activeShowcaseGroup = grp.id)}
            >
              {isZh ? grp.labelZh : grp.labelEn}
            </button>
          {/each}
        </div>
      </div>

      <div class="showcase-words">
        {#each currentShowcaseWords as w}
          <button
            type="button"
            class="showcase-word-btn"
            class:active={nounResult?.word === w}
            onclick={() => selectNounSuggestion(w)}
          >
            {w}
          </button>
        {/each}
      </div>
    </div>

  <!-- ======================== TAB 4: FRENCH NUMBERS ======================== -->
  {:else if params.state.tab === "number"}
    <div class="panel search-panel">
      <div class="search-row">
        <input
          type="text"
          class="search-input number-input"
          placeholder={t("fr.number.placeholder")}
          value={params.state.numberInput}
          oninput={(e) => {
            params.state.numberInput = e.currentTarget.value;
            params.syncToUrl();
            void runNumberConvert(true);
          }}
        />
        <select
          class="select-input"
          value={params.state.numberVariant}
          onchange={(e) => {
            params.state.numberVariant = e.currentTarget.value as NumberVariant;
            params.syncToUrl();
            void runNumberConvert(false);
          }}
        >
          <option value="fr">{t("fr.number.variantFr")}</option>
          <option value="be">{t("fr.number.variantBe")}</option>
          <option value="ch">{t("fr.number.variantCh")}</option>
        </select>
      </div>

      <div class="quick-chips">
        <span class="chips-label">{t("fr.number.examplesLabel")}</span>
        {#each ["21", "70", "71", "80", "91", "99", "200", "1999", "2026", "3.14"] as num}
          <button
            type="button"
            class="chip-btn"
            class:active={params.state.numberInput === num}
            onclick={() => {
              params.state.numberInput = num;
              params.syncToUrl();
              void runNumberConvert(true);
            }}
          >
            {num}
          </button>
        {/each}
      </div>
    </div>

    {#if numberWords}
      <div class="panel number-result-card">
        <div class="number-res-header">
          <span class="field-label">{t("fr.number.cardinal")}</span>
          <div class="field-actions">
            {#if speechAvailable}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => speakFrench(numberWords)}
              >
                <Icon name="volume-2" size={14} />
                <span>{t("fr.speak")}</span>
              </button>
            {/if}
            <CopyButton text={numberWords} />
          </div>
        </div>
        <div class="number-words-big">{numberWords}</div>
        {#if numberIpa}
          <div class="number-ipa mono">{numberIpa}</div>
        {/if}

        {#if numberOrdinal}
          <div class="ordinal-box">
            <span class="form-tag">{t("fr.number.ordinal")}</span>
            <strong>
              {numberOrdinal.masc}
              {#if numberOrdinal.fem !== numberOrdinal.masc}
                / {numberOrdinal.fem}
              {/if}
            </strong>
            <span class="badge">{numberOrdinal.abbr}</span>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .fr-tool {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .tabs-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .tabs {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }

  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 12px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-weight: 500;
    font-size: 13px;
    transition: background 0.15s, color 0.15s;
  }

  .tab-btn:hover {
    color: var(--text);
    background: var(--bg-hover);
  }

  .tab-btn.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .accent-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
  }

  .accent-key {
    min-width: 28px;
    height: 28px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 13px;
    font-weight: 500;
    transition: background 0.12s, border-color 0.12s;
  }

  .accent-key:hover {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .search-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .search-row {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .autocomplete-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .search-input-box {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-input-box :global(.search-icon) {
    position: absolute;
    left: 12px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-input {
    width: 100%;
    padding: 10px 34px 10px 36px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text);
    font-size: 15px;
    outline: none;
    transition: border-color 0.15s, box-shadow 0.15s;
  }

  .search-input.number-input {
    padding-left: 14px;
    flex: 1;
  }

  .search-input:focus {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .clear-btn {
    position: absolute;
    right: 8px;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .clear-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .autocomplete-menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    z-index: 40;
    max-height: 340px;
    overflow-y: auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 4px;
  }

  .ac-item {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    text-align: left;
    color: var(--text);
  }

  .ac-item:hover,
  .ac-item.active {
    background: var(--primary-soft);
  }

  .ac-word {
    font-weight: 500;
    font-size: 14px;
  }

  .ac-pl {
    color: var(--text-muted);
    font-weight: 400;
    margin-left: 6px;
    font-size: 12.5px;
  }

  .ac-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .ac-section-title {
    padding: 6px 10px 4px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    border-top: 1px solid var(--border);
    margin-top: 4px;
  }

  .mini-badge {
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 11px;
  }

  .options-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
  }

  .toggle-check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .hint-text {
    font-size: 12px;
    color: var(--text-muted);
  }

  .quick-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .chips-label {
    font-size: 12px;
    color: var(--text-muted);
    margin-right: 2px;
  }

  .chip-btn {
    padding: 4px 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 12.5px;
    transition: all 0.12s;
  }

  .chip-btn:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .chip-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .loading-box,
  .empty-box {
    text-align: center;
    color: var(--text-muted);
    padding: 28px 16px;
  }

  /* Verb Header & Conjugation Cards */
  .deconj-banner {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 10px 14px;
    background: var(--primary-soft);
    border: 1px solid var(--primary);
    border-radius: var(--radius-md);
    font-size: 13px;
  }

  .deconj-list {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .deconj-pill {
    padding: 2px 8px;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    background: var(--bg-elevated);
    font-size: 12px;
  }

  .deconj-pill.active {
    border-color: var(--primary);
    color: var(--primary);
  }

  .verb-header-card {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
  }

  .verb-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .verb-title {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
  }

  .verb-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }

  .verb-participles {
    display: flex;
    flex-wrap: wrap;
    gap: 16px;
  }

  .part-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .part-label {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .part-val {
    font-size: 14px;
    font-weight: 600;
  }

  .mood-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .mood-btn {
    padding: 6px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 500;
  }

  .mood-btn.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .conj-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
    gap: 12px;
  }

  .tense-card {
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .tense-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--border);
  }

  .tense-title {
    font-weight: 700;
    font-size: 15px;
  }

  .tense-sub {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .tense-rows {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .tense-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 3px 4px;
    border-radius: 4px;
  }

  .tense-row:hover {
    background: var(--bg-subtle);
  }

  .tense-pronoun {
    min-width: 82px;
    font-size: 12.5px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .tense-form {
    flex: 1;
    font-size: 14px;
    font-weight: 500;
  }

  .tense-ipa {
    display: inline-block;
    margin-left: 6px;
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 400;
    color: var(--text-muted);
  }

  .icon-btn,
  .mini-speak-btn {
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 4px;
  }

  .icon-btn:hover,
  .mini-speak-btn:hover {
    background: var(--primary-soft);
    color: var(--primary);
  }

  /* IPA Tab */
  .field-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .field-label {
    font-weight: 600;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .field-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .ipa-textarea {
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text);
    font-size: 15px;
    resize: vertical;
    outline: none;
  }

  .ipa-textarea:focus {
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .ipa-output-card {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .ipa-output-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .ipa-output-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .ipa-big-result {
    font-size: 20px;
    line-height: 1.7;
    padding: 14px 16px;
    background: var(--bg-subtle);
    border-radius: var(--radius-md);
    word-break: break-word;
    color: var(--primary);
  }

  .ipa-token-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 8px;
  }

  .ipa-token-card {
    padding: 9px 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .ipa-token-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .ipa-token-word {
    font-weight: 600;
    font-size: 14px;
  }

  .ipa-token-phon {
    font-size: 13.5px;
    color: var(--primary);
  }

  .liaison-mark {
    color: var(--warning);
    font-weight: 700;
  }

  .ipa-token-src {
    font-size: 11px;
    color: var(--text-muted);
  }

  .ipa-chart-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .section-heading {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
  }

  .ipa-ref-groups {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
    gap: 14px;
  }

  .ipa-ref-group h4 {
    margin: 0 0 8px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .ipa-ref-table {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .ipa-ref-row {
    display: grid;
    grid-template-columns: 44px 1fr 1.2fr;
    gap: 8px;
    font-size: 12.5px;
    padding: 4px 6px;
    border-radius: 4px;
    background: var(--bg-subtle);
  }

  .ipa-sym {
    font-weight: 700;
    color: var(--primary);
  }

  .ipa-spell {
    color: var(--text-secondary);
  }

  .ipa-ex {
    color: var(--text-muted);
  }

  /* Noun Tab */
  .gender-pill {
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 700;
  }

  .gender-pill.masc,
  .gender-badge.masc {
    background: rgba(37, 99, 235, 0.14);
    color: #2563eb;
  }

  .gender-pill.fem,
  .gender-badge.fem {
    background: rgba(219, 39, 119, 0.14);
    color: #db2777;
  }

  .gender-pill.dual,
  .gender-badge.dual {
    background: rgba(147, 51, 234, 0.14);
    color: #9333ea;
  }

  :global([data-theme="dark"]) .gender-pill.masc,
  :global([data-theme="dark"]) .gender-badge.masc {
    color: #60a5fa;
  }

  :global([data-theme="dark"]) .gender-pill.fem,
  :global([data-theme="dark"]) .gender-badge.fem {
    color: #f472b6;
  }

  :global([data-theme="dark"]) .gender-pill.dual,
  :global([data-theme="dark"]) .gender-badge.dual {
    color: #c084fc;
  }

  .noun-result-card {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .noun-hero {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }

  .noun-word-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .noun-word {
    margin: 0;
    font-size: 26px;
    font-weight: 700;
  }

  .gender-badge {
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 700;
  }

  .noun-ipa-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
  }

  .noun-ipa {
    font-size: 16px;
    color: var(--primary);
  }

  .noun-rule-pill {
    padding: 5px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 600;
  }

  .noun-rule-pill.special {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .noun-note {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 9px 12px;
    background: var(--bg-subtle);
    border-radius: var(--radius-sm);
    font-size: 13px;
    color: var(--text-secondary);
  }

  .noun-forms-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 12px;
  }

  .noun-form-box {
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .noun-form-box.highlight-box {
    border-color: var(--warning);
  }

  .noun-form-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 700;
    font-size: 13.5px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border);
  }

  .noun-form-line {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 14px;
  }

  .noun-form-empty {
    font-size: 13px;
    color: var(--text-muted);
  }

  .form-tag {
    min-width: 56px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .ipa-diff-tag {
    margin-left: 6px;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--warning-soft);
    color: var(--warning);
    font-family: var(--font-sans);
    font-size: 11px;
  }

  .showcase-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .showcase-header {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .showcase-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .showcase-words {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .showcase-word-btn {
    padding: 6px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text);
    font-size: 13.5px;
    font-weight: 500;
  }

  .showcase-word-btn:hover,
  .showcase-word-btn.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  /* Number Tab */
  .select-input {
    padding: 10px 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text);
    font-size: 13.5px;
  }

  .number-result-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .number-res-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .number-words-big {
    font-size: 22px;
    font-weight: 700;
    color: var(--text);
  }

  .number-ipa {
    font-size: 16px;
    color: var(--primary);
  }

  .ordinal-box {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    font-size: 14px;
  }

  .badge-primary {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .badge-warn {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .badge-soft {
    background: var(--bg-subtle);
    color: var(--text-muted);
  }
</style>

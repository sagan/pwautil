<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { createToolParams, router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import {
    checkDictCacheStatus,
    clearDictCache,
    getLoadedJaDict,
    getLoadedZhDict,
    hydrateCachedDictionaries,
    loadJaDictionary,
    loadZhDictionary,
    type DictCacheStatus,
    type DictDownloadProgress,
    type DictLang,
  } from "./ime-dict";
  import {
    lookupImeCandidates,
    mapImePunctuation,
    recordImeSelection,
    type ImeCandidate,
    type ImeLang,
  } from "./ime-engine";
  import { romajiToHiragana, hiraganaToKatakana } from "./ime-core-data";
  import {
    decodeShuangpin,
    schemeUsesSemicolon,
    ZH_SCHEME_OPTIONS,
    type ZhPinyinScheme,
  } from "./shuangpin";
  import { SPECIAL_CHAR_CATEGORIES } from "./special-chars";
  import VirtualKeyboard, { type VirtualImeMode } from "./VirtualKeyboard.svelte";
  import VoiceInputPanel from "./VoiceInputPanel.svelte";
  import SpecialCharsPanel from "./SpecialCharsPanel.svelte";
  import HandwritingPanel from "./HandwritingPanel.svelte";
  import type { HwFilterMode } from "./handwriting-engine";

  type InputMode = "default" | "ime" | "virtual" | "handwriting" | "voice" | "special";

  const PAGE_SIZE = 9;

  const IME_LANG_OPTIONS: { id: ImeLang; labelKey: string; badge: string }[] = [
    { id: "zh-CN", labelKey: "textInput.ime.zhCN", badge: "简" },
    { id: "zh-TW", labelKey: "textInput.ime.zhTW", badge: "繁" },
    { id: "ja-kanji", labelKey: "textInput.ime.jaKanji", badge: "漢字" },
    { id: "ja-hiragana", labelKey: "textInput.ime.jaHira", badge: "ひら" },
    { id: "ja-katakana", labelKey: "textInput.ime.jaKata", badge: "カタ" },
  ];

  const VALID_IME_LANGS = new Set<string>(["zh-CN", "zh-TW", "ja-kanji", "ja-hiragana", "ja-katakana"]);
  const VALID_ZH_SCHEMES = new Set<string>(ZH_SCHEME_OPTIONS.map((o) => o.id));
  const VALID_CHAR_CATS = new Set<string>(["recent", ...SPECIAL_CHAR_CATEGORIES.map((c) => c.id)]);

  const params = createToolParams({
    mode: "ime",
    ime: "zh-CN",
    vime: "zh-CN",
    zhScheme: "quanpin",
    fullPunct: true as boolean,
    voiceLang: "zh-CN",
    voiceCont: true as boolean,
    charCat: SPECIAL_CHAR_CATEGORIES[0].id,
    hwScript: "auto",
    hwAuto: false as boolean,
  });

  function normalizeMode(raw: string): InputMode {
    if (
      raw === "default" ||
      raw === "ime" ||
      raw === "virtual" ||
      raw === "handwriting" ||
      raw === "voice" ||
      raw === "special"
    ) {
      return raw;
    }
    return "ime";
  }

  function normalizeHwScript(raw: string): HwFilterMode {
    if (raw === "auto" || raw === "cjk" || raw === "kana" || raw === "latin") {
      return raw;
    }
    return "auto";
  }

  function normalizeImeLang(raw: string): ImeLang {
    return VALID_IME_LANGS.has(raw) ? (raw as ImeLang) : "zh-CN";
  }

  function normalizeVirtualIme(raw: string): VirtualImeMode {
    if (raw === "en") return "en";
    return normalizeImeLang(raw);
  }

  function normalizeZhScheme(raw: string): ZhPinyinScheme {
    return VALID_ZH_SCHEMES.has(raw) ? (raw as ZhPinyinScheme) : "quanpin";
  }

  function normalizeCharCat(raw: string): string {
    return VALID_CHAR_CATS.has(raw) ? raw : SPECIAL_CHAR_CATEGORIES[0].id;
  }

  const initialQuery = router.getQueryParams();
  let textareaEl = $state<HTMLTextAreaElement | null>(null);
  let text = $state(initialQuery.get("text") ?? "");
  let savedToast = $state(false);
  let osImeWarning = $state(false);

  let inputMode = $derived<InputMode>(normalizeMode(params.state.mode));
  let imeLang = $derived<ImeLang>(normalizeImeLang(params.state.ime));
  let virtualImeMode = $derived<VirtualImeMode>(normalizeVirtualIme(params.state.vime));
  let zhScheme = $derived<ZhPinyinScheme>(normalizeZhScheme(params.state.zhScheme));
  let fullWidthPunct = $derived<boolean>(params.state.fullPunct);
  let voiceLang = $derived<string>(params.state.voiceLang || "zh-CN");
  let voiceCont = $derived<boolean>(params.state.voiceCont);
  let charCat = $derived<string>(normalizeCharCat(params.state.charCat));
  let hwScript = $derived<HwFilterMode>(normalizeHwScript(params.state.hwScript));
  let hwAuto = $derived<boolean>(params.state.hwAuto);

  // Composition state
  let compositionRaw = $state("");
  let candidatePage = $state(0);
  let selectedIdx = $state(0);
  let quoteState = { doubleOpen: false, singleOpen: false };

  // Cursor position tracking (for virtual keyboard & panels)
  let selStart = $state(0);
  let selEnd = $state(0);

  // Dictionary status
  let dictVersion = $state(0); // bumped when a dict loads or clears to trigger reactive lookup
  let cacheStatus = $state<DictCacheStatus>({
    supported: false,
    zhCached: false,
    zhBytes: 0,
    jaCached: false,
    jaBytes: 0,
  });
  let dictProgress = $state<DictDownloadProgress | null>(null);
  let dictError = $state("");

  let activeImeLang = $derived.by((): ImeLang | null => {
    if (inputMode === "ime") return imeLang;
    if (inputMode === "virtual" && virtualImeMode !== "en") return virtualImeMode;
    return null;
  });

  let activeDictFamily = $derived.by((): DictLang | null => {
    if (!activeImeLang) return null;
    return activeImeLang.startsWith("zh") ? "zh" : "ja";
  });

  let zhDictLoaded = $derived.by(() => {
    void dictVersion;
    return getLoadedZhDict();
  });

  let jaDictLoaded = $derived.by(() => {
    void dictVersion;
    return getLoadedJaDict();
  });

  let lookup = $derived.by(() => {
    void dictVersion;
    if (!activeImeLang || !compositionRaw) {
      return { preedit: "", candidates: [] as ImeCandidate[] };
    }
    return lookupImeCandidates(compositionRaw, activeImeLang, zhScheme);
  });

  let totalPages = $derived(Math.max(1, Math.ceil(lookup.candidates.length / PAGE_SIZE)));
  let pageCandidates = $derived(
    lookup.candidates.slice(candidatePage * PAGE_SIZE, (candidatePage + 1) * PAGE_SIZE)
  );

  // Text statistics
  let stats = $derived.by(() => {
    const chars = text.length;
    const cjkMatches = text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g);
    const cjk = cjkMatches ? cjkMatches.length : 0;
    const lines = text ? text.split(/\r?\n/).length : 0;
    // Compute cursor line/col
    const before = text.slice(0, selStart);
    const lineParts = before.split("\n");
    const cursorLine = lineParts.length;
    const cursorCol = lineParts[lineParts.length - 1].length + 1;
    return { chars, cjk, lines, cursorLine, cursorCol };
  });

  onMount(async () => {
    cacheStatus = await checkDictCacheStatus();
    await hydrateCachedDictionaries();
    dictVersion += 1;
  });

  function syncSelectionFromEl() {
    if (!textareaEl) return;
    selStart = textareaEl.selectionStart ?? text.length;
    selEnd = textareaEl.selectionEnd ?? text.length;
  }

  function insertAtCursor(inserted: string) {
    if (!inserted) return;
    const start = textareaEl ? (textareaEl.selectionStart ?? selStart) : selStart;
    const end = textareaEl ? (textareaEl.selectionEnd ?? selEnd) : selEnd;
    text = text.slice(0, start) + inserted + text.slice(end);
    const nextPos = start + inserted.length;
    selStart = nextPos;
    selEnd = nextPos;
    requestAnimationFrame(() => {
      if (textareaEl) {
        textareaEl.setSelectionRange(nextPos, nextPos);
      }
    });
  }

  function deleteBackwardAtCursor() {
    const start = textareaEl ? (textareaEl.selectionStart ?? selStart) : selStart;
    const end = textareaEl ? (textareaEl.selectionEnd ?? selEnd) : selEnd;
    if (start !== end) {
      text = text.slice(0, start) + text.slice(end);
      selStart = start;
      selEnd = start;
      requestAnimationFrame(() => textareaEl?.setSelectionRange(start, start));
      return;
    }
    if (start <= 0) return;
    // Handle surrogate pairs (e.g. emoji) cleanly
    const prevSlice = text.slice(0, start);
    const chars: string[] = Array.from(prevSlice);
    const lastChar = chars.pop() ?? "";
    const nextPos = start - lastChar.length;
    text = text.slice(0, nextPos) + text.slice(end);
    selStart = nextPos;
    selEnd = nextPos;
    requestAnimationFrame(() => textareaEl?.setSelectionRange(nextPos, nextPos));
  }

  function moveCursor(delta: number) {
    const base = textareaEl ? (textareaEl.selectionStart ?? selStart) : selStart;
    const nextPos = Math.max(0, Math.min(text.length, base + delta));
    selStart = nextPos;
    selEnd = nextPos;
    requestAnimationFrame(() => {
      textareaEl?.focus();
      textareaEl?.setSelectionRange(nextPos, nextPos);
    });
  }

  function clearComposition() {
    compositionRaw = "";
    candidatePage = 0;
    selectedIdx = 0;
  }

  function commitCandidate(cand: ImeCandidate) {
    if (!activeImeLang) return;
    insertAtCursor(cand.text);
    const consumedKey = compositionRaw.slice(0, cand.consumeChars);
    if (activeImeLang.startsWith("zh")) {
      const freqKey =
        zhScheme === "quanpin"
          ? consumedKey.replace(/'/g, "")
          : decodeShuangpin(consumedKey, zhScheme)
              .map((s) => s.syllable)
              .join("");
      recordImeSelection(activeImeLang, freqKey, cand.text);
    } else if (activeImeLang === "ja-kanji") {
      const { kana } = romajiToHiragana(consumedKey, true);
      recordImeSelection("ja-kanji", kana, cand.text);
    }

    const remaining = compositionRaw.slice(cand.consumeChars);
    compositionRaw = remaining;
    candidatePage = 0;
    selectedIdx = 0;
  }

  function commitRawComposition() {
    if (!compositionRaw) return;
    if (activeImeLang === "ja-hiragana" || activeImeLang === "ja-kanji") {
      const { kana } = romajiToHiragana(compositionRaw, true);
      insertAtCursor(kana || compositionRaw);
    } else if (activeImeLang === "ja-katakana") {
      const { kana } = romajiToHiragana(compositionRaw, true);
      insertAtCursor(hiraganaToKatakana(kana) || compositionRaw);
    } else {
      insertAtCursor(compositionRaw);
    }
    clearComposition();
  }

  function prevPage() {
    if (candidatePage > 0) {
      candidatePage -= 1;
      selectedIdx = 0;
    }
  }

  function nextPage() {
    if (candidatePage + 1 < totalPages) {
      candidatePage += 1;
      selectedIdx = 0;
    }
  }

  /**
   * Unified key processor for both physical Keyboard IME and Virtual Keyboard.
   * Returns true if the event was handled (caller should preventDefault).
   */
  function processKey(key: string, fromVirtual: boolean): boolean {
    const lang = activeImeLang;

    // Virtual keyboard in direct English mode
    if (!lang) {
      if (!fromVirtual) return false;
      if (key === "Backspace") {
        deleteBackwardAtCursor();
      } else if (key === "Enter") {
        insertAtCursor("\n");
      } else if (key === "ArrowLeft") {
        moveCursor(-1);
      } else if (key === "ArrowRight") {
        moveCursor(1);
      } else if (key.length === 1) {
        insertAtCursor(key);
      }
      return true;
    }

    const isComposing = compositionRaw.length > 0;

    if (isComposing) {
      if (key === "Escape") {
        clearComposition();
        return true;
      }
      if (key === "Backspace") {
        compositionRaw = compositionRaw.slice(0, -1);
        candidatePage = 0;
        selectedIdx = 0;
        return true;
      }
      if (key === "Enter") {
        commitRawComposition();
        return true;
      }
      if (key === " ") {
        const chosen = pageCandidates[selectedIdx] ?? pageCandidates[0];
        if (chosen) {
          commitCandidate(chosen);
        } else {
          commitRawComposition();
        }
        return true;
      }
      if (key >= "1" && key <= "9") {
        const idx = Number(key) - 1;
        if (idx < pageCandidates.length) {
          commitCandidate(pageCandidates[idx]);
          return true;
        }
      }
      if (key === "ArrowLeft" || key === "ArrowUp") {
        if (selectedIdx > 0) {
          selectedIdx -= 1;
        } else if (candidatePage > 0) {
          candidatePage -= 1;
          selectedIdx = PAGE_SIZE - 1;
        }
        return true;
      }
      if (key === "ArrowRight" || key === "ArrowDown") {
        if (selectedIdx + 1 < pageCandidates.length) {
          selectedIdx += 1;
        } else if (candidatePage + 1 < totalPages) {
          candidatePage += 1;
          selectedIdx = 0;
        }
        return true;
      }
      if (key === "-" || key === "PageUp") {
        // In Japanese mode, '-' is long vowel 'ー' if not paging; use PageUp or ',' for paging
        if (key === "-" && lang.startsWith("ja")) {
          compositionRaw += "-";
          candidatePage = 0;
          selectedIdx = 0;
          return true;
        }
        prevPage();
        return true;
      }
      if (key === "=" || key === "PageDown") {
        nextPage();
        return true;
      }
      if (
        /^[a-z]$/.test(key) ||
        (key === "'" && lang.startsWith("zh")) ||
        (key === ";" && lang.startsWith("zh") && schemeUsesSemicolon(zhScheme))
      ) {
        compositionRaw += key;
        candidatePage = 0;
        selectedIdx = 0;
        return true;
      }

      // Any other single character while composing: commit top candidate first, then insert char/punct
      if (key.length === 1) {
        const chosen = pageCandidates[selectedIdx] ?? pageCandidates[0];
        if (chosen) {
          commitCandidate(chosen);
        } else {
          commitRawComposition();
        }
        const mapped = mapImePunctuation(key, lang, fullWidthPunct, quoteState);
        insertAtCursor(mapped ?? key);
        return true;
      }
      return false;
    }

    // Not currently composing
    if (/^[a-z]$/.test(key)) {
      compositionRaw = key;
      candidatePage = 0;
      selectedIdx = 0;
      return true;
    }

    if (key.length === 1) {
      const mapped = mapImePunctuation(key, lang, fullWidthPunct, quoteState);
      if (mapped) {
        insertAtCursor(mapped);
        return true;
      }
      if (fromVirtual) {
        insertAtCursor(key);
        return true;
      }
      return false;
    }

    if (fromVirtual) {
      if (key === "Backspace") {
        deleteBackwardAtCursor();
        return true;
      }
      if (key === "Enter") {
        insertAtCursor("\n");
        return true;
      }
      if (key === "ArrowLeft") {
        moveCursor(-1);
        return true;
      }
      if (key === "ArrowRight") {
        moveCursor(1);
        return true;
      }
    }

    return false;
  }

  function handleTextareaKeydown(e: KeyboardEvent) {
    if (!activeImeLang) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    // Detect OS IME interference
    if (e.isComposing || e.key === "Process" || e.keyCode === 229) {
      osImeWarning = true;
      return;
    }

    const handled = processKey(e.key, false);
    if (handled) {
      e.preventDefault();
    }
  }

  function switchInputMode(mode: InputMode) {
    if (compositionRaw) {
      commitRawComposition();
    }
    params.state.mode = mode;
    params.syncToUrl();
    osImeWarning = false;
  }

  function switchImeLang(next: ImeLang) {
    if (compositionRaw) {
      commitRawComposition();
    }
    params.state.ime = next;
    params.syncToUrl();
  }

  function switchVirtualImeMode(next: VirtualImeMode) {
    if (compositionRaw) {
      commitRawComposition();
    }
    params.state.vime = next;
    params.syncToUrl();
  }

  function switchZhScheme(next: ZhPinyinScheme) {
    if (compositionRaw) {
      commitRawComposition();
    }
    params.state.zhScheme = next;
    params.syncToUrl();
  }

  function toggleFullWidthPunct() {
    params.state.fullPunct = !params.state.fullPunct;
    params.syncToUrl();
  }

  function setVoiceLang(next: string) {
    params.state.voiceLang = next;
    params.syncToUrl();
  }

  function setVoiceCont(next: boolean) {
    params.state.voiceCont = next;
    params.syncToUrl();
  }

  function setCharCat(next: string) {
    params.state.charCat = next;
    params.syncToUrl();
  }

  function setHwScript(next: HwFilterMode) {
    params.state.hwScript = next;
    params.syncToUrl();
  }

  function setHwAuto(next: boolean) {
    params.state.hwAuto = next;
    params.syncToUrl();
  }

  async function handleDownloadDict(lang: DictLang) {
    dictError = "";
    try {
      if (lang === "zh") {
        await loadZhDictionary((p) => {
          dictProgress = p;
        });
      } else {
        await loadJaDictionary((p) => {
          dictProgress = p;
        });
      }
      cacheStatus = await checkDictCacheStatus();
      dictVersion += 1;
      setTimeout(() => {
        if (dictProgress?.phase === "ready") {
          dictProgress = null;
        }
      }, 1200);
    } catch (err) {
      dictError = err instanceof Error ? err.message : String(err);
      dictProgress = null;
    }
  }

  async function handleClearDict(lang: DictLang) {
    await clearDictCache(lang);
    cacheStatus = await checkDictCacheStatus();
    dictVersion += 1;
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function downloadText() {
    if (!text) return;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `text-input-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function clearText() {
    clearComposition();
    text = "";
    selStart = 0;
    selEnd = 0;
  }

  async function saveHistory() {
    if (!text.trim()) return;
    const preview = text.trim().slice(0, 120);
    await historyStore.add("text-input", {
      summary: preview,
      inputPreview: preview,
      outputPreview: preview,
      params: {
        text,
        mode: inputMode,
        ime: imeLang,
        vime: virtualImeMode,
        zhScheme,
        fullPunct: fullWidthPunct,
        voiceLang,
        voiceCont,
        charCat,
        hwScript,
        hwAuto,
      },
    });
    savedToast = true;
    setTimeout(() => (savedToast = false), 1500);
  }
</script>

<div class="text-input-root" class:has-vkb={inputMode === "virtual"}>
  <!-- Mode Selector Bar -->
  <div class="panel mode-bar">
    <div class="mode-tabs" role="tablist" aria-label={t("textInput.modeLabel")}>
      <button
        type="button"
        class="mode-btn"
        class:active={inputMode === "default"}
        onclick={() => switchInputMode("default")}
      >
        <Icon name="type" size={15} />
        <span>{t("textInput.mode.default")}</span>
      </button>
      <button
        type="button"
        class="mode-btn"
        class:active={inputMode === "ime"}
        onclick={() => switchInputMode("ime")}
      >
        <Icon name="languages" size={15} />
        <span>{t("textInput.mode.ime")}</span>
      </button>
      <button
        type="button"
        class="mode-btn"
        class:active={inputMode === "virtual"}
        onclick={() => switchInputMode("virtual")}
      >
        <Icon name="keyboard" size={15} />
        <span>{t("textInput.mode.virtual")}</span>
      </button>
      <button
        type="button"
        class="mode-btn"
        class:active={inputMode === "handwriting"}
        onclick={() => switchInputMode("handwriting")}
      >
        <Icon name="pencil" size={15} />
        <span>{t("textInput.mode.handwriting")}</span>
      </button>
      <button
        type="button"
        class="mode-btn"
        class:active={inputMode === "voice"}
        onclick={() => switchInputMode("voice")}
      >
        <Icon name="mic" size={15} />
        <span>{t("textInput.mode.voice")}</span>
      </button>
      <button
        type="button"
        class="mode-btn"
        class:active={inputMode === "special"}
        onclick={() => switchInputMode("special")}
      >
        <Icon name="smile" size={15} />
        <span>{t("textInput.mode.special")}</span>
      </button>
    </div>

    <div class="mode-actions">
      <CopyButton {text} />
      <button type="button" class="btn btn-sm" onclick={downloadText} disabled={!text} title={t("common.download")}>
        <Icon name="download" size={14} />
        <span class="hide-xs">{t("common.download")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={saveHistory} disabled={!text.trim()}>
        <Icon name={savedToast ? "check" : "history"} size={14} />
        <span class="hide-xs">{savedToast ? t("common.saved") : t("common.saveHistory")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={clearText} disabled={!text && !compositionRaw}>
        <Icon name="trash" size={14} />
        <span class="hide-xs">{t("common.clear")}</span>
      </button>
    </div>
  </div>

  <!-- IME Sub-bar (shown in Keyboard IME mode or when Virtual Keyboard has CJK IME enabled) -->
  {#if activeImeLang}
    <div class="panel ime-control-bar">
      {#if inputMode === "ime"}
        <div class="ime-langs">
          {#each IME_LANG_OPTIONS as opt}
            <button
              type="button"
              class="ime-lang-btn"
              class:active={imeLang === opt.id}
              onclick={() => switchImeLang(opt.id)}
            >
              <span class="ime-badge">{opt.badge}</span>
              <span>{t(opt.labelKey)}</span>
            </button>
          {/each}
        </div>
      {/if}

      <div class="ime-right-controls">
        {#if activeDictFamily === "zh"}
          <select
            class="select scheme-select"
            value={zhScheme}
            onchange={(e) => switchZhScheme((e.currentTarget as HTMLSelectElement).value as ZhPinyinScheme)}
            aria-label={t("textInput.zhScheme.label")}
            title={t("textInput.zhScheme.label")}
          >
            {#each ZH_SCHEME_OPTIONS as opt}
              <option value={opt.id}>{t(opt.labelKey)}</option>
            {/each}
          </select>
        {/if}

        <button
          type="button"
          class="btn btn-sm"
          class:punct-active={fullWidthPunct}
          onclick={toggleFullWidthPunct}
          title={t("textInput.ime.punctTooltip")}
        >
          {fullWidthPunct ? "，。" : ",."}
          <span>{fullWidthPunct ? t("textInput.ime.fullPunct") : t("textInput.ime.halfPunct")}</span>
        </button>

        <!-- On-demand dictionary status & download button -->
        {#if activeDictFamily === "zh"}
          {#if zhDictLoaded}
            <span class="dict-ready-pill" title={t("textInput.dict.zhReadyHint")}>
              <Icon name="check" size={13} />
              <span>{t("textInput.dict.zhFullReady", { count: zhDictLoaded.wordCount.toLocaleString() })}</span>
              {#if cacheStatus.zhCached}
                <button
                  type="button"
                  class="dict-clear-x"
                  onclick={() => handleClearDict("zh")}
                  title={t("textInput.dict.clearCache")}
                  aria-label={t("textInput.dict.clearCache")}
                >
                  ×
                </button>
              {/if}
            </span>
          {:else}
            <button
              type="button"
              class="btn btn-sm btn-dict"
              onclick={() => handleDownloadDict("zh")}
              disabled={dictProgress !== null && dictProgress.lang === "zh"}
            >
              <Icon name="download" size={13} />
              <span>
                {#if dictProgress && dictProgress.lang === "zh"}
                  {dictProgress.phase === "parsing"
                    ? t("textInput.dict.parsing")
                    : `${t("textInput.dict.downloading")} ${dictProgress.percent}%`}
                {:else}
                  {t("textInput.dict.downloadZh")}
                {/if}
              </span>
            </button>
          {/if}
        {:else if activeDictFamily === "ja"}
          {#if jaDictLoaded}
            <span class="dict-ready-pill" title={t("textInput.dict.jaReadyHint")}>
              <Icon name="check" size={13} />
              <span>{t("textInput.dict.jaFullReady", { count: jaDictLoaded.wordCount.toLocaleString() })}</span>
              {#if cacheStatus.jaCached}
                <button
                  type="button"
                  class="dict-clear-x"
                  onclick={() => handleClearDict("ja")}
                  title={t("textInput.dict.clearCache")}
                  aria-label={t("textInput.dict.clearCache")}
                >
                  ×
                </button>
              {/if}
            </span>
          {:else}
            <button
              type="button"
              class="btn btn-sm btn-dict"
              onclick={() => handleDownloadDict("ja")}
              disabled={dictProgress !== null && dictProgress.lang === "ja"}
            >
              <Icon name="download" size={13} />
              <span>
                {#if dictProgress && dictProgress.lang === "ja"}
                  {dictProgress.phase === "parsing"
                    ? t("textInput.dict.parsing")
                    : `${t("textInput.dict.downloading")} ${dictProgress.percent}%`}
                {:else}
                  {t("textInput.dict.downloadJa")}
                {/if}
              </span>
            </button>
          {/if}
        {/if}
      </div>
    </div>

    {#if dictProgress}
      <div class="dict-progress-wrap">
        <div class="dict-progress-bar">
          <div class="dict-progress-fill" style="width: {dictProgress.percent}%"></div>
        </div>
        <span class="dict-progress-meta">
          {formatBytes(dictProgress.loadedBytes)} / {formatBytes(dictProgress.totalBytes)}
        </span>
      </div>
    {/if}

    {#if dictError}
      <div class="alert alert-error">{dictError}</div>
    {/if}

    {#if osImeWarning}
      <div class="alert alert-warning os-ime-banner">
        <span>{t("textInput.ime.osWarning")}</span>
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (osImeWarning = false)}>
          <Icon name="x" size={14} />
        </button>
      </div>
    {/if}
  {/if}

  <!-- Main Multi-line Textarea -->
  <div class="panel editor-panel">
    <textarea
      bind:this={textareaEl}
      class="textarea editor-textarea"
      bind:value={text}
      inputmode={inputMode === "virtual" || inputMode === "handwriting" ? "none" : undefined}
      placeholder={activeImeLang ? t("textInput.placeholderIme") : t("textInput.placeholderDefault")}
      onkeydown={handleTextareaKeydown}
      onclick={syncSelectionFromEl}
      onkeyup={syncSelectionFromEl}
      onselect={syncSelectionFromEl}
    ></textarea>

    <!-- IME Composition & Candidate Bar -->
    {#if activeImeLang}
      <div class="ime-candidate-bar" class:composing={compositionRaw.length > 0}>
        {#if compositionRaw}
          <div class="preedit-row">
            <span class="preedit-text">{lookup.preedit || compositionRaw}</span>
            <span class="preedit-raw">({compositionRaw})</span>
            <div class="preedit-spacer"></div>
            <span class="page-info">{candidatePage + 1} / {totalPages}</span>
            <button
              type="button"
              class="cand-nav-btn"
              disabled={candidatePage === 0}
              onmousedown={(e) => e.preventDefault()}
              onclick={prevPage}
              aria-label="Previous page"
            >
              ‹
            </button>
            <button
              type="button"
              class="cand-nav-btn"
              disabled={candidatePage + 1 >= totalPages}
              onmousedown={(e) => e.preventDefault()}
              onclick={nextPage}
              aria-label="Next page"
            >
              ›
            </button>
            <button
              type="button"
              class="cand-nav-btn"
              onmousedown={(e) => e.preventDefault()}
              onclick={clearComposition}
              title="Esc"
              aria-label="Cancel composition"
            >
              ×
            </button>
          </div>

          <div class="cand-list">
            {#each pageCandidates as cand, idx (cand.text + idx)}
              <button
                type="button"
                class="cand-chip"
                class:selected={idx === selectedIdx}
                onmousedown={(e) => e.preventDefault()}
                onclick={() => commitCandidate(cand)}
              >
                <span class="cand-num">{idx + 1}</span>
                <span class="cand-word">{cand.text}</span>
                {#if cand.tag}
                  <span class="cand-tag">{cand.tag}</span>
                {/if}
              </button>
            {/each}
            {#if pageCandidates.length === 0}
              <span class="cand-empty">{t("textInput.ime.noCandidates")}</span>
            {/if}
          </div>
        {:else}
          <div class="ime-idle-hint">
            <span class="ime-status-dot"></span>
            <span>{t("textInput.ime.shortcutsHint")}</span>
          </div>
        {/if}
      </div>
    {/if}

    <!-- Status / Stats Footer -->
    <div class="editor-footer">
      <span>{t("textInput.stats.chars")}: <strong>{stats.chars}</strong></span>
      <span>{t("textInput.stats.cjk")}: <strong>{stats.cjk}</strong></span>
      <span>{t("textInput.stats.lines")}: <strong>{stats.lines}</strong></span>
      <span class="footer-spacer"></span>
      <span class="mono">Ln {stats.cursorLine}, Col {stats.cursorCol}</span>
    </div>
  </div>

  <!-- Mode-specific Panels -->
  {#if inputMode === "handwriting"}
    <HandwritingPanel
      scriptFilter={hwScript}
      autoCommit={hwAuto}
      onchangescript={setHwScript}
      onchangeautocommit={setHwAuto}
      oncommit={(chunk) => insertAtCursor(chunk)}
      onbackspace={deleteBackwardAtCursor}
    />
  {:else if inputMode === "voice"}
    <VoiceInputPanel
      lang={voiceLang}
      continuous={voiceCont}
      onchangelang={setVoiceLang}
      onchangecontinuous={setVoiceCont}
      oncommit={(chunk) => insertAtCursor(chunk)}
    />
  {:else if inputMode === "special"}
    <SpecialCharsPanel
      activeCat={charCat}
      onchangecat={setCharCat}
      oninsert={(ch) => insertAtCursor(ch)}
    />
  {:else if inputMode === "virtual"}
    <div class="vkb-dock">
      <VirtualKeyboard
        imeMode={virtualImeMode}
        {zhScheme}
        onkey={(k) => {
          processKey(k, true);
        }}
        onchangemode={switchVirtualImeMode}
      />
    </div>
  {/if}
</div>

<style>
  .text-input-root {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .mode-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
  }

  .mode-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .mode-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 500;
    transition: all 0.15s;
  }

  .mode-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .mode-btn.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .mode-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .ime-control-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
  }

  .ime-langs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .ime-lang-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    transition: all 0.12s;
  }

  .ime-lang-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .ime-lang-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .ime-badge {
    font-weight: 700;
    font-size: 11px;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-subtle);
  }

  .ime-lang-btn.active .ime-badge {
    background: var(--primary);
    color: var(--primary-text);
  }

  .ime-right-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .scheme-select {
    width: auto;
    padding: 5px 10px;
    font-size: 12px;
    font-weight: 500;
  }

  .punct-active {
    border-color: var(--primary);
    color: var(--primary);
    background: var(--primary-soft);
  }

  .btn-dict {
    border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
    color: var(--primary);
  }

  .dict-ready-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 999px;
    background: var(--success-soft);
    color: var(--success);
    font-size: 12px;
    font-weight: 500;
  }

  .dict-clear-x {
    border: none;
    background: transparent;
    color: inherit;
    font-size: 15px;
    line-height: 1;
    padding: 0 2px;
    opacity: 0.75;
  }

  .dict-clear-x:hover {
    opacity: 1;
  }

  .dict-progress-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 4px;
  }

  .dict-progress-bar {
    flex: 1;
    height: 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .dict-progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.15s ease-out;
  }

  .dict-progress-meta {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .os-ime-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    font-size: 13px;
  }

  .editor-panel {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .editor-textarea {
    min-height: 220px;
    font-size: 16px;
    line-height: 1.65;
    padding: 12px 14px;
  }

  .has-vkb .editor-textarea {
    min-height: 150px;
  }

  .ime-candidate-bar {
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .ime-candidate-bar.composing {
    border-color: var(--primary);
    background: color-mix(in srgb, var(--primary-soft) 55%, var(--bg-elevated));
  }

  .preedit-row {
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 6px;
  }

  .preedit-text {
    font-size: 16px;
    font-weight: 700;
    color: var(--primary);
    letter-spacing: 0.02em;
  }

  .preedit-raw {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .preedit-spacer {
    flex: 1;
  }

  .page-info {
    font-size: 12px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .cand-nav-btn {
    width: 24px;
    height: 24px;
    border-radius: 5px;
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    line-height: 1;
  }

  .cand-nav-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .cand-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .cand-chip {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 15px;
    transition: all 0.1s;
  }

  .cand-chip:hover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .cand-chip.selected {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .cand-num {
    font-size: 11px;
    font-family: var(--font-mono);
    opacity: 0.7;
  }

  .cand-word {
    font-weight: 500;
  }

  .cand-tag {
    font-size: 10px;
    padding: 0 4px;
    border-radius: 3px;
    background: rgba(127, 127, 127, 0.18);
  }

  .cand-empty {
    font-size: 13px;
    color: var(--text-muted);
  }

  .ime-idle-hint {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .ime-status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--success);
    flex-shrink: 0;
  }

  .editor-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    font-size: 12px;
    color: var(--text-muted);
    padding-top: 2px;
  }

  .footer-spacer {
    flex: 1;
  }

  .vkb-dock {
    position: sticky;
    bottom: 0;
    z-index: 20;
  }

  @media (max-width: 640px) {
    .hide-xs {
      display: none;
    }
  }
</style>

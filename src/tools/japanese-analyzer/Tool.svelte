<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import {
    KUROMOJI_DICT_ESTIMATED_BYTES,
    checkKuromojiDictStatus,
    type KuromojiDictProgress,
    type KuromojiDictStatus,
  } from "./kuromoji-dict";
  import {
    JAPANESE_SAMPLES,
    analyzeJapaneseText,
    computeJapaneseStats,
    ensureJapaneseEngine,
    getPosMeta,
    isJapaneseEngineReady,
    resetJapaneseEngineAndCache,
    type JapaneseAnalysisResult,
    type KuroshiroRomajiSystem,
    type KuroshiroTarget,
    type MorphemeToken,
  } from "./japanese-engine";

  type OutputTab = "annotation" | "convert" | "morphemes";
  type AnnotationMode = "furigana" | "okurigana";
  type DelimPreset = "paren" | "fullparen" | "bracket" | "guillemet";

  const DELIM_PRESETS: Record<DelimPreset, { start: string; end: string; label: string }> = {
    paren: { start: "(", end: ")", label: "( )" },
    fullparen: { start: "（", end: "）", label: "（ ）" },
    bracket: { start: "[", end: "]", label: "[ ]" },
    guillemet: { start: "《", end: "》", label: "《 》" },
  };

  const params = createToolParams<{
    input: string;
    tab: OutputTab;
    annotationMode: AnnotationMode;
    rubyTarget: KuroshiroTarget;
    romajiSystem: KuroshiroRomajiSystem;
    delim: DelimPreset;
  }>({
    input: "",
    tab: "annotation",
    annotationMode: "furigana",
    rubyTarget: "hiragana",
    romajiSystem: "hepburn",
    delim: "paren",
  });

  // Dictionary & engine status
  let dictStatus = $state<KuromojiDictStatus | null>(null);
  let engineReady = $state(isJapaneseEngineReady());
  let loadingEngine = $state(false);
  let loadProgress = $state<KuromojiDictProgress | null>(null);
  let errorMsg = $state("");
  let abortController: AbortController | null = null;

  // Analysis state
  let analyzing = $state(false);
  let result = $state<JapaneseAnalysisResult | null>(null);
  let rubyFontSize = $state(22);
  let showRawRubyHtml = $state(false);
  let posFilter = $state<string>("all");
  let hideSymbols = $state(false);
  let selectedTokenIndex = $state<number | null>(null);

  let analyzeSeq = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  let stats = $derived.by(() => computeJapaneseStats(params.state.input));
  let delimPair = $derived(DELIM_PRESETS[params.state.delim] ?? DELIM_PRESETS.paren);

  let posCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    if (!result) return counts;
    for (const tok of result.morphemes) {
      if (hideSymbols && tok.isSymbol) continue;
      counts.set(tok.pos, (counts.get(tok.pos) ?? 0) + 1);
    }
    return counts;
  });

  let posList = $derived.by(() =>
    Array.from(posCounts.entries()).sort((a, b) => b[1] - a[1]),
  );

  let filteredMorphemes = $derived.by(() => {
    if (!result) return [] as MorphemeToken[];
    return result.morphemes.filter((tok) => {
      if (hideSymbols && tok.isSymbol) return false;
      if (posFilter !== "all" && tok.pos !== posFilter) return false;
      return true;
    });
  });

  let selectedToken = $derived.by(() => {
    if (!result || selectedTokenIndex === null) return null;
    return result.morphemes.find((m) => m.index === selectedTokenIndex) ?? null;
  });

  let morphemesJson = $derived.by(() => {
    if (!result) return "";
    return JSON.stringify(
      filteredMorphemes.map((m) => ({
        index: m.index,
        surface: m.surface_form,
        reading: m.reading,
        readingHiragana: m.readingHiragana,
        romaji: m.readingRomaji,
        pronunciation: m.pronunciation,
        basicForm: m.basic_form,
        pos: m.pos,
        posDetails: m.posDetails,
        conjugatedType: m.conjugated_type,
        conjugatedForm: m.conjugated_form,
        wordType: m.word_type,
      })),
      null,
      2,
    );
  });

  let morphemesCsv = $derived.by(() => {
    if (!result) return "";
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const header = [
      "index",
      "surface_form",
      "reading_hiragana",
      "reading_katakana",
      "romaji",
      "basic_form",
      "pos",
      "pos_details",
      "conjugated_type",
      "conjugated_form",
    ].join(",");
    const rows = filteredMorphemes.map((m) =>
      [
        String(m.index),
        esc(m.surface_form),
        esc(m.readingHiragana),
        esc(m.reading),
        esc(m.readingRomaji),
        esc(m.basic_form),
        esc(m.pos),
        esc(m.posDetails.join("/")),
        esc(m.conjugated_type),
        esc(m.conjugated_form),
      ].join(","),
    );
    return [header, ...rows].join("\n");
  });

  function posLabel(pos: string): string {
    const meta = getPosMeta(pos);
    if (i18n.locale === "zh-CN") {
      return meta.ja === meta.zh ? meta.ja : `${meta.ja} (${meta.zh})`;
    }
    return `${meta.ja} (${meta.en})`;
  }

  async function refreshDictStatus() {
    dictStatus = await checkKuromojiDictStatus();
  }

  async function runAnalysis(allowDownload: boolean) {
    const text = params.state.input;
    if (!text.trim()) {
      result = null;
      selectedTokenIndex = null;
      return;
    }

    if (!engineReady && !allowDownload) {
      return;
    }

    const seq = ++analyzeSeq;
    errorMsg = "";

    if (!engineReady) {
      loadingEngine = true;
      abortController?.abort();
      abortController = new AbortController();
    } else {
      analyzing = true;
    }

    try {
      const res = await analyzeJapaneseText(
        text,
        {
          rubyTarget: params.state.rubyTarget,
          romajiSystem: params.state.romajiSystem,
          delimiterStart: delimPair.start,
          delimiterEnd: delimPair.end,
        },
        (progress) => {
          loadProgress = progress;
        },
        abortController?.signal,
      );

      if (seq !== analyzeSeq) return;

      engineReady = true;
      loadingEngine = false;
      analyzing = false;
      loadProgress = null;
      result = res;

      if (selectedTokenIndex !== null && !res.morphemes.some((m) => m.index === selectedTokenIndex)) {
        selectedTokenIndex = null;
      }

      refreshDictStatus();

      historyStore.recordDebounced("japanese-analyzer", {
        summary: `${res.morphemes.length} ${t("ja.historyTokens")}`,
        inputPreview: text,
        outputPreview: res.hiraganaNormal,
        params: { ...params.state },
      });
    } catch (err) {
      if (seq !== analyzeSeq) return;
      loadingEngine = false;
      analyzing = false;
      loadProgress = null;
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleDownloadDict() {
    if (loadingEngine) return;
    errorMsg = "";
    loadingEngine = true;
    abortController?.abort();
    abortController = new AbortController();

    try {
      await ensureJapaneseEngine((progress) => {
        loadProgress = progress;
      }, abortController.signal);
      engineReady = true;
      loadingEngine = false;
      loadProgress = null;
      await refreshDictStatus();
      if (params.state.input.trim()) {
        await runAnalysis(false);
      }
    } catch (err) {
      loadingEngine = false;
      loadProgress = null;
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function handleCancelDownload() {
    abortController?.abort();
    abortController = null;
    loadingEngine = false;
    loadProgress = null;
  }

  async function handleClearCache() {
    if (loadingEngine) return;
    await resetJapaneseEngineAndCache();
    engineReady = false;
    result = null;
    selectedTokenIndex = null;
    await refreshDictStatus();
  }

  function loadSample(text: string) {
    params.state.input = text;
    posFilter = "all";
    selectedTokenIndex = null;
    if (engineReady) {
      runAnalysis(false);
    }
  }

  $effect(() => {
    params.syncToUrl();
    const input = params.state.input;
    // Track option dependencies so changing options re-runs when engine is ready
    void params.state.rubyTarget;
    void params.state.romajiSystem;
    void params.state.delim;

    if (!input.trim()) {
      result = null;
      selectedTokenIndex = null;
      return;
    }

    if (!engineReady) return;

    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      runAnalysis(false);
    }, 180);
  });

  onMount(async () => {
    await refreshDictStatus();
    // If dictionary is already cached locally, warm up engine silently with zero network requests
    if (!engineReady && dictStatus?.cached) {
      handleDownloadDict();
    }
  });

  onDestroy(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
    abortController?.abort();
  });
</script>

<div class="panel">
  <!-- Dictionary status & on-demand download bar -->
  <div class="dict-banner" class:dict-ready={engineReady}>
    <div class="dict-info">
      <div class="dict-title-row">
        <span class="dict-dot" class:dot-ready={engineReady} class:dot-cached={!engineReady && dictStatus?.cached}></span>
        <strong>{t("ja.dict.title")}</strong>
        {#if engineReady}
          <span class="badge badge-success">{t("ja.dict.ready")}</span>
          {#if dictStatus?.cached && dictStatus.sizeBytes > 0}
            <span class="dict-meta">{t("ja.dict.cachedSize").replace("{size}", formatBytes(dictStatus.sizeBytes))}</span>
          {/if}
        {:else if loadingEngine}
          <span class="badge badge-primary">
            {#if loadProgress?.phase === "initializing"}
              {t("ja.dict.initializing")}
            {:else}
              {t("ja.dict.downloading").replace("{percent}", String(loadProgress?.percent ?? 0))}
            {/if}
          </span>
        {:else if dictStatus?.cached}
          <span class="badge">{t("ja.dict.cachedNotLoaded")}</span>
        {:else}
          <span class="badge">{t("ja.dict.notDownloaded")}</span>
          <span class="dict-meta">{t("ja.dict.sizeEstimate").replace("{size}", formatBytes(KUROMOJI_DICT_ESTIMATED_BYTES))}</span>
        {/if}
      </div>
      {#if !engineReady && !loadingEngine}
        <p class="dict-desc">{t("ja.dict.desc")}</p>
      {/if}
      {#if loadingEngine && loadProgress}
        <div class="progress-wrap">
          <div class="progress-track">
            <div class="progress-fill" style="width: {loadProgress.percent}%"></div>
          </div>
          <div class="progress-meta">
            <span>
              {#if loadProgress.phase === "initializing"}
                {t("ja.dict.buildingTrie")}
              {:else if loadProgress.currentFile}
                {loadProgress.currentFile}
              {:else}
                {t("ja.dict.checking")}
              {/if}
            </span>
            <span class="mono">
              {formatBytes(loadProgress.loadedBytes)} / {formatBytes(loadProgress.totalBytes)} ({loadProgress.percent}%)
            </span>
          </div>
        </div>
      {/if}
    </div>

    <div class="dict-actions">
      {#if loadingEngine}
        <button type="button" class="btn btn-sm" onclick={handleCancelDownload}>
          {t("common.cancel")}
        </button>
      {:else if !engineReady}
        <button type="button" class="btn btn-primary btn-sm" onclick={handleDownloadDict}>
          <Icon name="download" size={14} />
          <span>{dictStatus?.cached ? t("ja.dict.loadCached") : t("ja.dict.downloadBtn")}</span>
        </button>
      {:else}
        <button type="button" class="btn btn-sm" onclick={handleClearCache} title={t("ja.dict.clearCache")}>
          <Icon name="trash" size={14} />
          <span>{t("ja.dict.clearCache")}</span>
        </button>
      {/if}
    </div>
  </div>

  {#if errorMsg}
    <div class="error-box" role="alert">
      <Icon name="x" size={15} />
      <span>{errorMsg}</span>
    </div>
  {/if}

  <!-- Character stats -->
  <div class="stat-grid" style="margin-bottom: 14px">
    <div class="stat-card">
      <div class="stat-value">{stats.total}</div>
      <div class="stat-label">{t("ja.stat.total")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.kanji}</div>
      <div class="stat-label">{t("ja.stat.kanji")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.hiragana}</div>
      <div class="stat-label">{t("ja.stat.hiragana")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{stats.katakana}</div>
      <div class="stat-label">{t("ja.stat.katakana")}</div>
    </div>
    <div class="stat-card">
      <div class="stat-value">{result ? result.morphemes.length : "—"}</div>
      <div class="stat-label">{t("ja.stat.morphemes")}</div>
    </div>
  </div>

  <!-- Input toolbar + samples -->
  <div class="toolbar">
    <span class="field-label">{t("ja.samples")}:</span>
    {#each JAPANESE_SAMPLES as sample (sample.id)}
      <button type="button" class="btn btn-sm" onclick={() => loadSample(sample.text)}>
        {t(sample.labelKey)}
      </button>
    {/each}
    <div class="toolbar-spacer"></div>
    <CopyButton text={params.state.input} />
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        params.state.input = "";
        result = null;
        selectedTokenIndex = null;
      }}
    >
      {t("common.clear")}
    </button>
  </div>

  <textarea
    class="textarea ja-input"
    rows="5"
    lang="ja"
    placeholder={t("ja.placeholder")}
    bind:value={params.state.input}
  ></textarea>

  <div class="analyze-bar">
    <button
      type="button"
      class="btn btn-primary"
      disabled={loadingEngine || !params.state.input.trim()}
      onclick={() => runAnalysis(true)}
    >
      <Icon name="sparkles" size={15} />
      <span>
        {#if loadingEngine}
          {t("ja.btn.loading")}
        {:else if !engineReady}
          {t("ja.btn.downloadAndAnalyze")}
        {:else}
          {t("ja.btn.analyze")}
        {/if}
      </span>
    </button>
    {#if result}
      <span class="analyze-meta">
        {t("ja.analyzedMeta")
          .replace("{tokens}", String(result.morphemes.length))
          .replace("{ms}", String(result.durationMs))}
      </span>
    {:else if analyzing}
      <span class="analyze-meta">{t("ja.analyzing")}</span>
    {/if}
  </div>

  <!-- Output Tabs -->
  <div class="tabs-bar">
    <button
      type="button"
      class="tab-btn"
      class:active={params.state.tab === "annotation"}
      onclick={() => (params.state.tab = "annotation")}
    >
      {t("ja.tab.annotation")}
    </button>
    <button
      type="button"
      class="tab-btn"
      class:active={params.state.tab === "convert"}
      onclick={() => (params.state.tab = "convert")}
    >
      {t("ja.tab.convert")}
    </button>
    <button
      type="button"
      class="tab-btn"
      class:active={params.state.tab === "morphemes"}
      onclick={() => (params.state.tab = "morphemes")}
    >
      {t("ja.tab.morphemes")}
      {#if result}
        <span class="tab-count">{result.morphemes.length}</span>
      {/if}
    </button>
  </div>

  {#if !result}
    <div class="empty-state">
      {#if !params.state.input.trim()}
        <p>{t("ja.empty.noInput")}</p>
      {:else if !engineReady}
        <p>{t("ja.empty.needDict")}</p>
      {:else}
        <p>{t("ja.analyzing")}</p>
      {/if}
    </div>
  {:else if params.state.tab === "annotation"}
    <!-- TAB 1: Furigana / Okurigana Annotation -->
    <div class="options-row">
      <div class="option-group">
        <span class="field-label">{t("ja.opt.mode")}:</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.annotationMode === "furigana"}
            onclick={() => (params.state.annotationMode = "furigana")}
          >
            {t("ja.mode.furigana")}
          </button>
          <button
            type="button"
            class:active={params.state.annotationMode === "okurigana"}
            onclick={() => (params.state.annotationMode = "okurigana")}
          >
            {t("ja.mode.okurigana")}
          </button>
        </div>
      </div>

      <div class="option-group">
        <span class="field-label">{t("ja.opt.target")}:</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.rubyTarget === "hiragana"}
            onclick={() => (params.state.rubyTarget = "hiragana")}
          >
            {t("ja.script.hiragana")}
          </button>
          <button
            type="button"
            class:active={params.state.rubyTarget === "katakana"}
            onclick={() => (params.state.rubyTarget = "katakana")}
          >
            {t("ja.script.katakana")}
          </button>
          <button
            type="button"
            class:active={params.state.rubyTarget === "romaji"}
            onclick={() => (params.state.rubyTarget = "romaji")}
          >
            {t("ja.script.romaji")}
          </button>
        </div>
      </div>

      {#if params.state.rubyTarget === "romaji"}
        <div class="option-group">
          <span class="field-label">{t("ja.opt.romajiSystem")}:</span>
          <select class="select-sm" bind:value={params.state.romajiSystem}>
            <option value="hepburn">Hepburn (ヘボン式)</option>
            <option value="nippon">Nippon (日本式)</option>
            <option value="passport">Passport (パスポート式)</option>
          </select>
        </div>
      {/if}

      <div class="option-group">
        <span class="field-label">{t("ja.opt.delimiter")}:</span>
        <select class="select-sm" bind:value={params.state.delim}>
          {#each Object.entries(DELIM_PRESETS) as [key, preset] (key)}
            <option value={key}>{preset.label}</option>
          {/each}
        </select>
      </div>
    </div>

    {#if params.state.annotationMode === "furigana"}
      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.furiganaPreview")}</span>
          <div class="result-card-actions">
            <label class="font-size-control">
              <span>{rubyFontSize}px</span>
              <input type="range" min="16" max="34" step="1" bind:value={rubyFontSize} />
            </label>
            <button
              type="button"
              class="btn btn-sm"
              class:btn-primary={showRawRubyHtml}
              onclick={() => (showRawRubyHtml = !showRawRubyHtml)}
            >
              {t("ja.showHtml")}
            </button>
            <CopyButton text={result.furiganaHtml} label={t("ja.copyHtml")} />
          </div>
        </div>

        <div class="furigana-preview" lang="ja" style="font-size: {rubyFontSize}px">
          {#each result.furiganaLines as line, lineIdx (lineIdx)}
            <div class="furigana-line">
              {#if line.length === 0}
                <br />
              {:else}
                {#each line as seg, segIdx (segIdx)}
                  {#if seg.type === "ruby"}
                    <ruby>{seg.base}<rp>{delimPair.start}</rp><rt>{seg.rt}</rt><rp>{delimPair.end}</rp></ruby>
                  {:else}
                    <span>{seg.text}</span>
                  {/if}
                {/each}
              {/if}
            </div>
          {/each}
        </div>

        {#if showRawRubyHtml}
          <div class="raw-html-box">
            <pre class="mono">{result.furiganaHtml}</pre>
          </div>
        {/if}
      </div>
    {:else}
      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.okuriganaOutput")}</span>
          <CopyButton text={result.okuriganaText} />
        </div>
        <div class="okurigana-output" lang="ja">{result.okuriganaText}</div>
      </div>
    {/if}
  {:else if params.state.tab === "convert"}
    <!-- TAB 2: Hiragana / Katakana / Romaji Conversions -->
    <div class="options-row">
      <div class="option-group">
        <span class="field-label">{t("ja.opt.romajiSystem")}:</span>
        <div class="segmented">
          <button
            type="button"
            class:active={params.state.romajiSystem === "hepburn"}
            onclick={() => (params.state.romajiSystem = "hepburn")}
          >
            Hepburn
          </button>
          <button
            type="button"
            class:active={params.state.romajiSystem === "nippon"}
            onclick={() => (params.state.romajiSystem = "nippon")}
          >
            Nippon
          </button>
          <button
            type="button"
            class:active={params.state.romajiSystem === "passport"}
            onclick={() => (params.state.romajiSystem = "passport")}
          >
            Passport
          </button>
        </div>
      </div>
    </div>

    <div class="convert-grid">
      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.conv.hiragana")}</span>
          <CopyButton text={result.hiraganaNormal} />
        </div>
        <div class="convert-value" lang="ja">{result.hiraganaNormal}</div>
      </div>

      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.conv.hiraganaSpaced")}</span>
          <CopyButton text={result.hiraganaSpaced} />
        </div>
        <div class="convert-value" lang="ja">{result.hiraganaSpaced}</div>
      </div>

      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.conv.katakana")}</span>
          <CopyButton text={result.katakanaNormal} />
        </div>
        <div class="convert-value" lang="ja">{result.katakanaNormal}</div>
      </div>

      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.conv.katakanaSpaced")}</span>
          <CopyButton text={result.katakanaSpaced} />
        </div>
        <div class="convert-value" lang="ja">{result.katakanaSpaced}</div>
      </div>

      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.conv.romaji")}</span>
          <CopyButton text={result.romajiNormal} />
        </div>
        <div class="convert-value mono">{result.romajiNormal}</div>
      </div>

      <div class="result-card">
        <div class="result-card-header">
          <span class="result-card-title">{t("ja.conv.romajiSpaced")}</span>
          <CopyButton text={result.romajiSpaced} />
        </div>
        <div class="convert-value mono">{result.romajiSpaced}</div>
      </div>
    </div>
  {:else}
    <!-- TAB 3: Morphological Analysis -->
    <div class="morph-toolbar">
      <div class="pos-filter-bar">
        <button
          type="button"
          class="btn btn-sm"
          class:btn-primary={posFilter === "all"}
          onclick={() => (posFilter = "all")}
        >
          {t("ja.morph.all")} ({hideSymbols ? result.morphemes.filter((m) => !m.isSymbol).length : result.morphemes.length})
        </button>
        {#each posList as [pos, count] (pos)}
          {@const meta = getPosMeta(pos)}
          <button
            type="button"
            class="pos-filter-chip pos-{meta.color}"
            class:active={posFilter === pos}
            onclick={() => (posFilter = posFilter === pos ? "all" : pos)}
          >
            <span>{posLabel(pos)}</span>
            <span class="chip-count">{count}</span>
          </button>
        {/each}
      </div>

      <div class="morph-actions">
        <label class="checkbox-label">
          <input type="checkbox" bind:checked={hideSymbols} />
          <span>{t("ja.morph.hideSymbols")}</span>
        </label>
        <CopyButton text={morphemesJson} label="JSON" />
        <CopyButton text={morphemesCsv} label="CSV" />
      </div>
    </div>

    <!-- Visual color-coded token flow -->
    <div class="token-flow" lang="ja">
      {#each filteredMorphemes as tok (tok.index)}
        {@const meta = getPosMeta(tok.pos)}
        <button
          type="button"
          class="token-chip pos-{meta.color}"
          class:selected={selectedTokenIndex === tok.index}
          onclick={() => (selectedTokenIndex = selectedTokenIndex === tok.index ? null : tok.index)}
        >
          {#if tok.readingHiragana && tok.readingHiragana !== tok.surface_form}
            <span class="token-reading">{tok.readingHiragana}</span>
          {/if}
          <span class="token-surface">{tok.surface_form}</span>
          <span class="token-pos">{tok.pos}</span>
        </button>
      {/each}
    </div>

    <!-- Selected token detail card -->
    {#if selectedToken}
      {@const meta = getPosMeta(selectedToken.pos)}
      <div class="token-inspector">
        <div class="inspector-header">
          <div class="inspector-title">
            <span class="inspector-surface" lang="ja">{selectedToken.surface_form}</span>
            <span class="pos-badge pos-{meta.color}">{posLabel(selectedToken.pos)}</span>
            {#if selectedToken.posDetails.length > 0}
              <span class="inspector-sub">{selectedToken.posDetails.join(" · ")}</span>
            {/if}
          </div>
          <button type="button" class="btn btn-sm" onclick={() => (selectedTokenIndex = null)}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <div class="inspector-grid">
          <div class="inspector-item">
            <span class="inspector-label">{t("ja.col.basicForm")}</span>
            <span class="inspector-val" lang="ja">{selectedToken.basic_form}</span>
          </div>
          <div class="inspector-item">
            <span class="inspector-label">{t("ja.col.reading")}</span>
            <span class="inspector-val" lang="ja">
              {selectedToken.readingHiragana || "—"}
              {#if selectedToken.reading}
                <span class="muted">({selectedToken.reading})</span>
              {/if}
            </span>
          </div>
          <div class="inspector-item">
            <span class="inspector-label">{t("ja.col.pronunciation")}</span>
            <span class="inspector-val" lang="ja">{selectedToken.pronunciation || "—"}</span>
          </div>
          <div class="inspector-item">
            <span class="inspector-label">{t("ja.col.romaji")}</span>
            <span class="inspector-val mono">{selectedToken.readingRomaji || "—"}</span>
          </div>
          <div class="inspector-item">
            <span class="inspector-label">{t("ja.col.conjugatedType")}</span>
            <span class="inspector-val">{selectedToken.conjugated_type || "—"}</span>
          </div>
          <div class="inspector-item">
            <span class="inspector-label">{t("ja.col.conjugatedForm")}</span>
            <span class="inspector-val">{selectedToken.conjugated_form || "—"}</span>
          </div>
        </div>
      </div>
    {/if}

    <!-- Morpheme detail table -->
    <div class="table-wrap">
      <table class="morph-table">
        <thead>
          <tr>
            <th>#</th>
            <th>{t("ja.col.surface")}</th>
            <th>{t("ja.col.reading")}</th>
            <th>{t("ja.col.romaji")}</th>
            <th>{t("ja.col.basicForm")}</th>
            <th>{t("ja.col.pos")}</th>
            <th>{t("ja.col.conjugation")}</th>
          </tr>
        </thead>
        <tbody>
          {#each filteredMorphemes as tok (tok.index)}
            {@const meta = getPosMeta(tok.pos)}
            <tr
              class:row-selected={selectedTokenIndex === tok.index}
              onclick={() => (selectedTokenIndex = selectedTokenIndex === tok.index ? null : tok.index)}
            >
              <td class="col-idx mono">{tok.index}</td>
              <td class="col-surface" lang="ja">{tok.surface_form}</td>
              <td class="col-reading" lang="ja">
                {#if tok.readingHiragana}
                  <span>{tok.readingHiragana}</span>
                  {#if tok.reading && tok.reading !== tok.readingHiragana}
                    <span class="sub-reading">({tok.reading})</span>
                  {/if}
                {:else}
                  <span class="muted">—</span>
                {/if}
              </td>
              <td class="col-romaji mono">{tok.readingRomaji || "—"}</td>
              <td class="col-basic" lang="ja">
                {#if tok.basic_form !== tok.surface_form}
                  <strong class="basic-diff">{tok.basic_form}</strong>
                {:else}
                  <span>{tok.basic_form}</span>
                {/if}
              </td>
              <td class="col-pos">
                <span class="pos-badge pos-{meta.color}">{posLabel(tok.pos)}</span>
                {#if tok.posDetails.length > 0}
                  <span class="pos-details">{tok.posDetails.join(" / ")}</span>
                {/if}
              </td>
              <td class="col-conj">
                {#if tok.conjugated_type || tok.conjugated_form}
                  <span>{[tok.conjugated_type, tok.conjugated_form].filter(Boolean).join(" · ")}</span>
                {:else}
                  <span class="muted">—</span>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .dict-banner {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    margin-bottom: 14px;
    flex-wrap: wrap;
  }

  .dict-banner.dict-ready {
    align-items: center;
    padding: 9px 14px;
  }

  .dict-info {
    flex: 1;
    min-width: 220px;
  }

  .dict-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 13px;
  }

  .dict-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--warning);
    flex-shrink: 0;
  }

  .dict-dot.dot-cached {
    background: var(--primary);
  }

  .dict-dot.dot-ready {
    background: var(--success);
  }

  .dict-meta {
    font-size: 12px;
    color: var(--text-muted);
  }

  .dict-desc {
    margin: 5px 0 0;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .dict-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: var(--bg-hover);
    color: var(--text-secondary);
  }

  .badge-success {
    background: var(--success-soft);
    color: var(--success);
  }

  .badge-primary {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .progress-wrap {
    margin-top: 8px;
  }

  .progress-track {
    height: 6px;
    border-radius: 999px;
    background: var(--bg-hover);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.15s ease;
  }

  .progress-meta {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .error-box {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 13px;
    margin-bottom: 12px;
  }

  .ja-input {
    font-size: 15px;
    line-height: 1.7;
  }

  .analyze-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 10px;
    flex-wrap: wrap;
  }

  .analyze-meta {
    font-size: 12px;
    color: var(--text-muted);
  }

  .tabs-bar {
    display: flex;
    gap: 4px;
    margin-top: 16px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
  }

  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 14px;
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    color: var(--text-secondary);
    font-weight: 500;
    font-size: 13px;
    white-space: nowrap;
    transition: color 0.15s, border-color 0.15s;
  }

  .tab-btn:hover {
    color: var(--text);
  }

  .tab-btn.active {
    color: var(--primary);
    border-bottom-color: var(--primary);
  }

  .tab-count {
    padding: 0 6px;
    border-radius: 999px;
    font-size: 11px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .tab-btn.active .tab-count {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .empty-state {
    padding: 36px 16px;
    text-align: center;
    color: var(--text-muted);
    border: 1px dashed var(--border);
    border-radius: var(--radius-md);
    font-size: 13px;
  }

  .options-row {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }

  .option-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .segmented {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: var(--bg-subtle);
  }

  .segmented button {
    border: none;
    background: transparent;
    padding: 4px 10px;
    font-size: 12px;
    color: var(--text-secondary);
    transition: background 0.12s, color 0.12s;
  }

  .segmented button:hover {
    color: var(--text);
  }

  .segmented button.active {
    background: var(--primary);
    color: var(--primary-text);
  }

  .select-sm {
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    font-size: 12px;
  }

  .result-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    overflow: hidden;
  }

  .result-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-wrap: wrap;
  }

  .result-card-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .result-card-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .font-size-control {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .font-size-control input[type="range"] {
    width: 72px;
    accent-color: var(--primary);
  }

  .furigana-preview {
    padding: 18px 16px;
    line-height: 2.35;
    word-break: break-word;
  }

  .furigana-line {
    min-height: 1.2em;
  }

  .furigana-preview ruby {
    ruby-align: center;
    margin: 0 1px;
  }

  .furigana-preview rt {
    font-size: 0.48em;
    color: var(--primary);
    font-weight: 500;
    user-select: text;
  }

  .raw-html-box {
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    padding: 10px 12px;
    max-height: 220px;
    overflow: auto;
  }

  .raw-html-box pre {
    margin: 0;
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-all;
    color: var(--text-secondary);
  }

  .okurigana-output {
    padding: 16px;
    font-size: 17px;
    line-height: 1.9;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .convert-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px;
  }

  .convert-value {
    padding: 12px 14px;
    font-size: 15px;
    line-height: 1.75;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .morph-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }

  .pos-filter-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .pos-filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid var(--pos-border, var(--border));
    background: var(--pos-bg, var(--bg-subtle));
    color: var(--pos-fg, var(--text));
    font-size: 12px;
    transition: transform 0.1s, box-shadow 0.1s;
  }

  .pos-filter-chip.active {
    box-shadow: 0 0 0 2px var(--pos-fg, var(--primary));
    font-weight: 600;
  }

  .chip-count {
    font-size: 11px;
    opacity: 0.8;
  }

  .morph-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
    user-select: none;
  }

  .token-flow {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    margin-bottom: 12px;
  }

  .token-chip {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--pos-border, var(--border));
    background: var(--pos-bg, var(--bg-subtle));
    color: var(--text);
    line-height: 1.25;
    transition: transform 0.1s, box-shadow 0.1s;
  }

  .token-chip:hover {
    transform: translateY(-1px);
  }

  .token-chip.selected {
    box-shadow: 0 0 0 2px var(--pos-fg, var(--primary));
  }

  .token-reading {
    font-size: 10px;
    color: var(--pos-fg, var(--text-muted));
  }

  .token-surface {
    font-size: 15px;
    font-weight: 500;
  }

  .token-pos {
    font-size: 9px;
    color: var(--pos-fg, var(--text-muted));
    opacity: 0.85;
  }

  .token-inspector {
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    padding: 12px 14px;
    margin-bottom: 12px;
  }

  .inspector-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 10px;
  }

  .inspector-title {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .inspector-surface {
    font-size: 20px;
    font-weight: 700;
  }

  .inspector-sub {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .inspector-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 8px 14px;
  }

  .inspector-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .inspector-label {
    font-size: 11px;
    color: var(--text-muted);
  }

  .inspector-val {
    font-size: 13px;
    font-weight: 500;
  }

  .table-wrap {
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
  }

  .morph-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .morph-table th {
    text-align: left;
    padding: 8px 10px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }

  .morph-table td {
    padding: 7px 10px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }

  .morph-table tbody tr {
    cursor: pointer;
    transition: background 0.1s;
  }

  .morph-table tbody tr:hover {
    background: var(--bg-subtle);
  }

  .morph-table tbody tr.row-selected {
    background: var(--primary-soft);
  }

  .morph-table tbody tr:last-child td {
    border-bottom: none;
  }

  .col-idx {
    color: var(--text-muted);
    width: 36px;
  }

  .col-surface {
    font-size: 15px;
    font-weight: 600;
    white-space: nowrap;
  }

  .col-reading {
    white-space: nowrap;
  }

  .sub-reading {
    font-size: 11px;
    color: var(--text-muted);
    margin-left: 4px;
  }

  .col-romaji {
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .col-basic {
    white-space: nowrap;
  }

  .basic-diff {
    color: var(--primary);
  }

  .col-pos {
    white-space: nowrap;
  }

  .pos-details {
    font-size: 11px;
    color: var(--text-muted);
    margin-left: 6px;
  }

  .col-conj {
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .muted {
    color: var(--text-muted);
  }

  .pos-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    background: var(--pos-bg, var(--bg-subtle));
    color: var(--pos-fg, var(--text-secondary));
    border: 1px solid var(--pos-border, var(--border));
  }

  /* POS Color Palette (works cleanly in light & dark themes) */
  .pos-blue {
    --pos-bg: rgba(59, 130, 246, 0.12);
    --pos-border: rgba(59, 130, 246, 0.32);
    --pos-fg: #2563eb;
  }
  .pos-green {
    --pos-bg: rgba(22, 163, 74, 0.12);
    --pos-border: rgba(22, 163, 74, 0.32);
    --pos-fg: #15803d;
  }
  .pos-purple {
    --pos-bg: rgba(147, 51, 234, 0.12);
    --pos-border: rgba(147, 51, 234, 0.32);
    --pos-fg: #7e22ce;
  }
  .pos-amber {
    --pos-bg: rgba(217, 119, 6, 0.12);
    --pos-border: rgba(217, 119, 6, 0.32);
    --pos-fg: #b45309;
  }
  .pos-teal {
    --pos-bg: rgba(13, 148, 136, 0.12);
    --pos-border: rgba(13, 148, 136, 0.32);
    --pos-fg: #0f766e;
  }
  .pos-cyan {
    --pos-bg: rgba(8, 145, 178, 0.12);
    --pos-border: rgba(8, 145, 178, 0.32);
    --pos-fg: #0e7490;
  }
  .pos-pink {
    --pos-bg: rgba(219, 39, 119, 0.12);
    --pos-border: rgba(219, 39, 119, 0.32);
    --pos-fg: #be185d;
  }
  .pos-indigo {
    --pos-bg: rgba(79, 70, 229, 0.12);
    --pos-border: rgba(79, 70, 229, 0.32);
    --pos-fg: #4338ca;
  }
  .pos-rose {
    --pos-bg: rgba(225, 29, 72, 0.12);
    --pos-border: rgba(225, 29, 72, 0.32);
    --pos-fg: #be123c;
  }
  .pos-orange {
    --pos-bg: rgba(234, 88, 12, 0.12);
    --pos-border: rgba(234, 88, 12, 0.32);
    --pos-fg: #c2410c;
  }
  .pos-slate,
  .pos-gray {
    --pos-bg: rgba(100, 116, 139, 0.12);
    --pos-border: rgba(100, 116, 139, 0.28);
    --pos-fg: var(--text-muted);
  }

  :global([data-theme="dark"]) .pos-blue {
    --pos-fg: #60a5fa;
  }
  :global([data-theme="dark"]) .pos-green {
    --pos-fg: #4ade80;
  }
  :global([data-theme="dark"]) .pos-purple {
    --pos-fg: #c084fc;
  }
  :global([data-theme="dark"]) .pos-amber {
    --pos-fg: #fbbf24;
  }
  :global([data-theme="dark"]) .pos-teal {
    --pos-fg: #2dd4bf;
  }
  :global([data-theme="dark"]) .pos-cyan {
    --pos-fg: #22d3ee;
  }
  :global([data-theme="dark"]) .pos-pink {
    --pos-fg: #f472b6;
  }
  :global([data-theme="dark"]) .pos-indigo {
    --pos-fg: #818cf8;
  }
  :global([data-theme="dark"]) .pos-rose {
    --pos-fg: #fb7185;
  }
  :global([data-theme="dark"]) .pos-orange {
    --pos-fg: #fb923c;
  }
</style>

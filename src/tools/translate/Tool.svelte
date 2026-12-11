<script lang="ts">
  import { onDestroy } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import {
    LANGUAGE_CODES,
    attachDownloadMonitor,
    formatLanguageName,
    getLanguageDetectorAPI,
    getTranslatorAPI,
    isAbortError,
    type AIAvailability,
    type BrowserLanguageDetectorInstance,
    type BrowserTranslatorInstance,
    type LanguageDetectionResult,
  } from "./translator-api";
  import {
    isSpeechCancelError,
    isSpeechSynthesisSupported,
    normalizeSpeechLang,
    pickVoiceForLang,
  } from "./tts-api";

  const SAMPLE_TEXT =
    "PWAUtil is a 100% local, offline-capable web toolbox. Your text is translated directly on your device without leaving the browser.";

  const params = createToolParams({
    input: "",
    sourceLang: "auto",
    targetLang: "zh",
    autoTranslate: true,
  });

  const translatorApi = getTranslatorAPI();
  const detectorApi = getLanguageDetectorAPI();

  let output = $state("");
  let errorMsg = $state("");
  let isDetecting = $state(false);
  let isTranslating = $state(false);
  let isDownloading = $state(false);
  let downloadProgress = $state<number | null>(null);
  let downloadStage = $state<"detector" | "translator" | null>(null);
  let downloadPair = $state<{ src: string; tgt: string } | null>(null);

  let detectorStatus = $state<AIAvailability | "unsupported">(detectorApi ? "available" : "unsupported");
  let translatorStatus = $state<AIAvailability | "unsupported" | "checking" | "same" | "idle">(
    translatorApi ? "idle" : "unsupported"
  );

  let detectionResults = $state<LanguageDetectionResult[]>([]);
  let detectedForText = $state("");
  let detectedLang = $derived.by(() => {
    const top = detectionResults[0];
    if (!top || top.detectedLanguage === "und") return "";
    return top.detectedLanguage;
  });
  let detectedConfidence = $derived.by(() => {
    const top = detectionResults[0];
    if (!top || top.detectedLanguage === "und") return 0;
    return Math.round(top.confidence * 100);
  });

  let languageOptions = $derived.by(() => {
    const locale = i18n.locale;
    const codes = new Set<string>(LANGUAGE_CODES);
    if (params.state.sourceLang && params.state.sourceLang !== "auto") {
      codes.add(params.state.sourceLang);
    }
    if (params.state.targetLang) {
      codes.add(params.state.targetLang);
    }
    return Array.from(codes).map((code) => ({
      code,
      label: formatLanguageName(code, locale),
    }));
  });

  // Cached AI instances (bound to component lifecycle, NOT per-request abort signals)
  const lifecycleAbort = new AbortController();
  let detectorInstance: BrowserLanguageDetectorInstance | null = null;
  let detectorPromise: Promise<BrowserLanguageDetectorInstance> | null = null;
  const translatorCache = new Map<string, BrowserTranslatorInstance>();
  const translatorPromiseCache = new Map<string, Promise<BrowserTranslatorInstance>>();

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let activeAbort: AbortController | null = null;
  let skipNextEffectDebounce = false;
  const DOWNLOAD_BANNER_DELAY_MS = 150;
  let downloadBannerTimer: ReturnType<typeof setTimeout> | null = null;

  function beginDownloadIndicator(
    stage: "detector" | "translator",
    pair: { src: string; tgt: string } | null
  ) {
    let shown = false;
    let finished = false;
    let latestPct: number | null = 0;

    const show = () => {
      if (shown || finished) return;
      shown = true;
      if (downloadBannerTimer) {
        clearTimeout(downloadBannerTimer);
        downloadBannerTimer = null;
      }
      isDownloading = true;
      downloadStage = stage;
      downloadPair = pair;
      downloadProgress = latestPct;
      if (stage === "translator") {
        translatorStatus = "downloading";
      }
    };

    if (downloadBannerTimer) clearTimeout(downloadBannerTimer);
    downloadBannerTimer = setTimeout(show, DOWNLOAD_BANNER_DELAY_MS);

    return {
      onProgress(pct: number | null) {
        if (finished) return;
        latestPct = pct;
        if (shown) {
          downloadProgress = pct;
        } else if (pct !== null && pct > 0 && pct < 100) {
          show();
        }
      },
      finish() {
        finished = true;
        if (downloadBannerTimer) {
          clearTimeout(downloadBannerTimer);
          downloadBannerTimer = null;
        }
        if (shown) {
          isDownloading = false;
          downloadStage = null;
          downloadPair = null;
          downloadProgress = null;
        }
      },
    };
  }

  function getPrimaryLang(code: string): string {
    return code.trim().replace(/_/g, "-").toLowerCase().split("-")[0] || "";
  }

  function isSameLanguage(a: string, b: string): boolean {
    if (!a || !b) return false;
    return getPrimaryLang(a) === getPrimaryLang(b);
  }

  function adjustTargetForSource(src: string, options?: { skipDebounce?: boolean }): string {
    if (src && src !== "auto" && isSameLanguage(src, params.state.targetLang)) {
      const nextTarget = getPrimaryLang(src) === "zh" ? "en" : "zh";
      if (options?.skipDebounce) {
        skipNextEffectDebounce = true;
      }
      params.state.targetLang = nextTarget;
      return nextTarget;
    }
    return params.state.targetLang;
  }

  const ttsSupported = isSpeechSynthesisSupported();
  let speakingTarget = $state<"input" | "output" | null>(null);
  let ttsError = $state("");
  let speechVoices: SpeechSynthesisVoice[] = [];
  let speechRunId = 0;

  function loadSpeechVoices() {
    if (!ttsSupported) return;
    speechVoices = window.speechSynthesis.getVoices();
  }

  if (ttsSupported) {
    loadSpeechVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadSpeechVoices);
  }

  function stopSpeaking() {
    speechRunId += 1;
    speakingTarget = null;
    if (ttsSupported) {
      window.speechSynthesis.cancel();
    }
  }

  function resolveSpeakLang(target: "input" | "output"): string {
    if (target === "output") {
      return normalizeSpeechLang(params.state.targetLang);
    }
    if (params.state.sourceLang !== "auto") {
      return normalizeSpeechLang(params.state.sourceLang);
    }
    if (detectedLang) {
      return normalizeSpeechLang(detectedLang);
    }
    return "";
  }

  function toggleSpeak(target: "input" | "output") {
    if (!ttsSupported) return;
    ttsError = "";

    if (speakingTarget === target) {
      stopSpeaking();
      return;
    }

    const text = (target === "input" ? params.state.input : output).trim();
    if (!text) return;

    stopSpeaking();
    const runId = speechRunId;

    const utterance = new SpeechSynthesisUtterance(text);
    const lang = resolveSpeakLang(target);
    if (lang) {
      utterance.lang = lang;
      if (speechVoices.length === 0) {
        loadSpeechVoices();
      }
      const voice = pickVoiceForLang(speechVoices, lang);
      if (voice) {
        utterance.voice = voice;
      }
    }

    utterance.onend = () => {
      if (speechRunId === runId) {
        speakingTarget = null;
      }
    };

    utterance.onerror = (event) => {
      if (speechRunId !== runId) return;
      speakingTarget = null;
      if (!isSpeechCancelError(event.error)) {
        ttsError = t("tr.ttsFailed", { reason: event.error || "unknown" });
      }
    };

    speakingTarget = target;
    window.speechSynthesis.speak(utterance);
  }

  onDestroy(() => {
    stopSpeaking();
    if (ttsSupported) {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadSpeechVoices);
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    if (downloadBannerTimer) clearTimeout(downloadBannerTimer);
    activeAbort?.abort();
    lifecycleAbort.abort();
    detectorInstance?.destroy?.();
    for (const inst of translatorCache.values()) {
      inst.destroy?.();
    }
    translatorCache.clear();
    translatorPromiseCache.clear();
  });

  async function ensureDetector(allowDownload: boolean, signal?: AbortSignal): Promise<BrowserLanguageDetectorInstance | null> {
    if (!detectorApi) {
      detectorStatus = "unsupported";
      if (allowDownload) errorMsg = t("tr.detectorUnsupported");
      return null;
    }
    if (detectorInstance) {
      detectorStatus = "available";
      return detectorInstance;
    }
    if (detectorPromise) {
      return await detectorPromise;
    }

    const avail = await detectorApi.availability();
    if (signal?.aborted) return null;
    console.info(`[Translate] LanguageDetector.availability(): ${avail}`);
    detectorStatus = avail;
    if (avail === "unavailable") {
      if (allowDownload) errorMsg = t("tr.detectorUnavailable");
      return null;
    }
    const needsDownload = avail === "downloadable" || avail === "downloading";
    if (needsDownload && !allowDownload) {
      return null;
    }

    const indicator = needsDownload ? beginDownloadIndicator("detector", null) : null;

    const creating = (async () => {
      try {
        console.info(`[Translate] Creating LanguageDetector (availability=${avail})...`);
        const instance = await detectorApi.create({
          signal: lifecycleAbort.signal,
          monitor: indicator
            ? (m) => {
                attachDownloadMonitor(m, "LanguageDetector", (pct) => {
                  indicator.onProgress(pct);
                });
              }
            : undefined,
        });
        console.info("[Translate] LanguageDetector ready");
        detectorInstance = instance;
        detectorStatus = "available";
        return instance;
      } finally {
        detectorPromise = null;
        indicator?.finish();
      }
    })();

    detectorPromise = creating;
    return await creating;
  }

  async function runDetection(text: string, allowDownload: boolean, signal?: AbortSignal): Promise<string> {
    if (!text.trim()) {
      detectionResults = [];
      return "";
    }
    if (!detectorApi) {
      detectorStatus = "unsupported";
      detectionResults = [];
      if (allowDownload) errorMsg = t("tr.detectorUnsupported");
      return "";
    }

    isDetecting = true;
    try {
      const detector = await ensureDetector(allowDownload, signal);
      if (signal?.aborted) return "";
      if (!detector) {
        detectionResults = [];
        return "";
      }
      const results = await detector.detect(text, { signal });
      if (signal?.aborted) return "";
      console.info("[Translate] LanguageDetector.detect():", results);
      detectionResults = results.slice(0, 4);
      const top = results[0];
      const lang = top && top.detectedLanguage !== "und" ? top.detectedLanguage : "";
      detectedForText = lang ? text : "";
      return lang;
    } catch (err) {
      if (isAbortError(err) && signal?.aborted) {
        return "";
      }
      if (isAbortError(err) && !lifecycleAbort.signal.aborted) {
        // Cached detector was unexpectedly invalidated; drop it so the next attempt recreates it
        detectorInstance = null;
      }
      console.error("[Translate] LanguageDetector error:", err);
      detectionResults = [];
      detectedForText = "";
      if (allowDownload) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
      return "";
    } finally {
      if (!signal || activeAbort?.signal === signal) {
        isDetecting = false;
      }
    }
  }

  async function checkPairAvailability(src: string, tgt: string): Promise<AIAvailability | "unsupported" | "same" | "idle"> {
    if (!translatorApi) return "unsupported";
    if (!src || !tgt) return "idle";
    if (isSameLanguage(src, tgt)) return "same";
    try {
      const avail = await translatorApi.availability({
        sourceLanguage: src,
        targetLanguage: tgt,
      });
      console.info(`[Translate] Translator.availability(${src} -> ${tgt}): ${avail}`);
      return avail;
    } catch (err) {
      console.error(`[Translate] Translator.availability(${src} -> ${tgt}) error:`, err);
      return "unavailable";
    }
  }

  async function executeTranslation(text: string, src: string, tgt: string, allowDownload: boolean, signal?: AbortSignal) {
    if (!translatorApi) {
      translatorStatus = "unsupported";
      return;
    }
    if (!text.trim()) {
      output = "";
      errorMsg = "";
      return;
    }
    if (!src) return;
    if (isSameLanguage(src, tgt)) {
      translatorStatus = "same";
      output = text;
      errorMsg = "";
      return;
    }

    const pairKey = `${src}->${tgt}`;
    let translator = translatorCache.get(pairKey) ?? null;

    if (!translator) {
      let creating = translatorPromiseCache.get(pairKey);
      if (!creating) {
        const avail = await checkPairAvailability(src, tgt);
        if (signal?.aborted) return;
        translatorStatus = avail;
        if (avail === "unavailable" || avail === "unsupported" || avail === "same" || avail === "idle") {
          return;
        }
        const needsDownload = avail === "downloadable" || avail === "downloading";
        if (needsDownload && !allowDownload) {
          return;
        }

        const indicator = needsDownload ? beginDownloadIndicator("translator", { src, tgt }) : null;

        creating = (async () => {
          try {
            console.info(`[Translate] Creating Translator (${pairKey}, availability=${avail})...`);
            const instance = await translatorApi.create({
              sourceLanguage: src,
              targetLanguage: tgt,
              signal: lifecycleAbort.signal,
              monitor: indicator
                ? (m) => {
                    attachDownloadMonitor(m, `Translator(${pairKey})`, (pct) => {
                      indicator.onProgress(pct);
                    });
                  }
                : undefined,
            });
            console.info(`[Translate] Translator ready (${pairKey})`);
            translatorCache.set(pairKey, instance);
            translatorStatus = "available";
            return instance;
          } finally {
            translatorPromiseCache.delete(pairKey);
            indicator?.finish();
          }
        })();

        translatorPromiseCache.set(pairKey, creating);
      }

      try {
        translator = await creating;
        if (signal?.aborted) return;
      } catch (err) {
        if (!isAbortError(err) || !signal?.aborted) {
          console.error(`[Translate] Translator.create(${pairKey}) error:`, err);
          errorMsg = err instanceof Error ? err.message : String(err);
        }
        return;
      }
    }

    isTranslating = true;
    errorMsg = "";
    try {
      if (typeof translator.translateStreaming === "function") {
        const stream = translator.translateStreaming(text, { signal });
        const reader = stream.getReader();
        let accumulated = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done || signal?.aborted) break;
          if (typeof value === "string") {
            accumulated += value;
            output = accumulated;
          }
        }
      } else {
        const result = await translator.translate(text, { signal });
        if (!signal?.aborted) {
          output = result;
        }
      }

      if (!signal?.aborted && output) {
        historyStore.recordDebounced("translate", {
          summary: `${src} → ${tgt}`,
          inputPreview: text,
          outputPreview: output,
          params: { ...params.state },
        });
      }
    } catch (err) {
      if (isAbortError(err) && signal?.aborted) {
        return;
      }
      if (isAbortError(err) && !lifecycleAbort.signal.aborted) {
        // Cached translator was unexpectedly invalidated; drop it so the next attempt recreates it
        translatorCache.delete(pairKey);
      }
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      if (!signal || activeAbort?.signal === signal) {
        isTranslating = false;
      }
    }
  }

  async function processInputChange() {
    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    const { signal } = controller;

    const text = params.state.input;
    const srcParam = params.state.sourceLang;
    const tgt = params.state.targetLang;
    const autoTr = params.state.autoTranslate;

    errorMsg = "";

    if (!text.trim()) {
      output = "";
      detectionResults = [];
      detectedForText = "";
      if (srcParam === "auto") {
        translatorStatus = translatorApi ? "idle" : "unsupported";
      } else {
        const avail = await checkPairAvailability(srcParam, tgt);
        if (signal.aborted) return;
        translatorStatus = avail;
      }
      return;
    }

    let src = srcParam;
    let tgtResolved = tgt;
    if (srcParam === "auto") {
      if (detectedLang && detectedForText === text) {
        src = detectedLang;
      } else {
        src = await runDetection(text, false, signal);
        if (signal.aborted) return;
        if (src) {
          tgtResolved = adjustTargetForSource(src, { skipDebounce: true });
        }
      }
    } else {
      detectionResults = [];
      detectedForText = "";
    }

    if (!src) {
      translatorStatus = translatorApi ? "idle" : "unsupported";
      return;
    }

    const avail = await checkPairAvailability(src, tgtResolved);
    if (signal.aborted) return;
    translatorStatus = avail;

    if (autoTr && (avail === "available" || avail === "same")) {
      await executeTranslation(text, src, tgtResolved, false, signal);
    }
  }

  async function handleTranslateClick() {
    if (!params.state.input.trim()) return;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    const { signal } = controller;

    errorMsg = "";
    let src = params.state.sourceLang;
    let detectedNow = false;
    if (src === "auto") {
      if (detectedLang && detectedForText === params.state.input) {
        src = detectedLang;
      } else {
        src = await runDetection(params.state.input, true, signal);
        if (signal.aborted) return;
        if (!src) {
          if (!errorMsg) {
            errorMsg = t("tr.detectFailed");
          }
          return;
        }
        detectedNow = true;
      }
    }

    const tgt = detectedNow ? adjustTargetForSource(src, { skipDebounce: true }) : params.state.targetLang;
    await executeTranslation(params.state.input, src, tgt, true, signal);
  }

  function swapLanguages() {
    stopSpeaking();
    const nextSource = params.state.targetLang;
    const nextTarget =
      params.state.sourceLang === "auto"
        ? detectedLang || (params.state.targetLang === "en" ? "zh" : "en")
        : params.state.sourceLang;

    params.state.sourceLang = nextSource;
    params.state.targetLang = nextTarget;

    if (output.trim()) {
      params.state.input = output;
      output = "";
    }
  }

  $effect(() => {
    // Track reactive dependencies
    const _input = params.state.input;
    const _src = params.state.sourceLang;
    const _tgt = params.state.targetLang;
    const _auto = params.state.autoTranslate;
    void _input;
    void _src;
    void _tgt;
    void _auto;

    params.syncToUrl();

    if (skipNextEffectDebounce) {
      skipNextEffectDebounce = false;
      return;
    }

    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      processInputChange();
    }, 300);
  });
</script>

<div class="panel">
  {#if !translatorApi}
    <div class="alert alert-error" style="margin-top: 0; margin-bottom: 14px">
      <strong>{t("tr.apiUnsupportedTitle")}</strong>
      <div style="margin-top: 4px">{t("tr.apiUnsupportedDesc")}</div>
    </div>
  {/if}

  <div class="toolbar">
    <div class="lang-pair">
      <label class="lang-select-wrap">
        <span class="field-label">{t("tr.sourceLang")}</span>
        <select
          class="select select-sm"
          bind:value={params.state.sourceLang}
          onchange={() => adjustTargetForSource(params.state.sourceLang)}
          aria-label={t("tr.sourceLang")}
        >
          <option value="auto">{t("tr.autoDetect")}</option>
          {#each languageOptions as opt (opt.code)}
            <option value={opt.code}>{opt.label}</option>
          {/each}
        </select>
      </label>

      <button type="button" class="btn btn-sm" onclick={swapLanguages} title={t("tr.swap")} aria-label={t("tr.swap")}>
        ⇄
      </button>

      <label class="lang-select-wrap">
        <span class="field-label">{t("tr.targetLang")}</span>
        <select class="select select-sm" bind:value={params.state.targetLang} aria-label={t("tr.targetLang")}>
          {#each languageOptions as opt (opt.code)}
            <option value={opt.code}>{opt.label}</option>
          {/each}
        </select>
      </label>
    </div>

    <div class="toolbar-spacer"></div>

    <label class="checkbox-label">
      <input type="checkbox" bind:checked={params.state.autoTranslate} />
      <span>{t("tr.autoTranslate")}</span>
    </label>

    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        params.state.input = SAMPLE_TEXT;
        if (params.state.sourceLang === "zh" || params.state.targetLang === "en") {
          params.state.sourceLang = "auto";
          params.state.targetLang = "zh";
        }
      }}
    >
      {t("common.sample")}
    </button>
    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        stopSpeaking();
        params.reset();
        output = "";
        errorMsg = "";
        ttsError = "";
        detectionResults = [];
        detectedForText = "";
      }}
    >
      {t("common.clear")}
    </button>
    <button
      type="button"
      class="btn btn-sm btn-primary"
      disabled={!translatorApi || !params.state.input.trim() || isTranslating || isDownloading || translatorStatus === "unavailable"}
      onclick={handleTranslateClick}
    >
      <Icon name="languages" size={14} />
      {#if isDownloading}
        {downloadProgress !== null
          ? t("tr.statusDownloading", { pct: downloadProgress })
          : t("tr.statusDownloadingIndeterminate")}
      {:else if isTranslating}
        {t("tr.translating")}
      {:else if translatorStatus === "downloadable" || (params.state.sourceLang === "auto" && detectorStatus === "downloadable")}
        {t("tr.downloadAndTranslate")}
      {:else}
        {t("tr.translate")}
      {/if}
    </button>
  </div>

  {#if isDownloading}
    <div class="download-banner" role="status" aria-live="polite">
      <div class="download-banner-head">
        <span>
          {#if downloadStage === "detector"}
            {t("tr.downloadingDetector")}
          {:else if downloadStage === "translator" && downloadPair}
            {t("tr.downloadingTranslator", { src: downloadPair.src, tgt: downloadPair.tgt })}
          {:else}
            {t("tr.statusDownloadingIndeterminate")}
          {/if}
        </span>
        <span class="mono">{downloadProgress !== null ? `${downloadProgress}%` : "..."}</span>
      </div>
      <div class="progress-track">
        <div
          class="progress-fill"
          class:indeterminate={downloadProgress === null || downloadProgress === 0}
          style={downloadProgress !== null && downloadProgress > 0 ? `width: ${downloadProgress}%` : ""}
        ></div>
      </div>
    </div>
  {:else if params.state.sourceLang === "auto" && detectorStatus === "unsupported"}
    <div class="alert alert-warning" style="margin-top: 0; margin-bottom: 12px">
      {t("tr.detectorUnsupported")}
    </div>
  {:else if params.state.sourceLang === "auto" && detectorStatus === "unavailable"}
    <div class="alert alert-warning" style="margin-top: 0; margin-bottom: 12px">
      {t("tr.detectorUnavailable")}
    </div>
  {:else if params.state.sourceLang === "auto" && detectorStatus === "downloadable" && params.state.input.trim()}
    <div class="alert alert-warning" style="margin-top: 0; margin-bottom: 12px">
      {t("tr.detectorDownloadable")}
    </div>
  {/if}

  <div class="split-grid">
    <div class="field-group">
      <div class="field-header">
        <div class="header-left">
          <span class="field-label">{t("common.input")}</span>
          {#if params.state.sourceLang === "auto"}
            {#if isDetecting}
              <span class="badge">{t("tr.detecting")}</span>
            {:else if detectedLang}
              <span class="badge badge-primary">
                {t("tr.detected", {
                  lang: formatLanguageName(detectedLang, i18n.locale),
                  pct: detectedConfidence,
                })}
              </span>
            {:else if params.state.input.trim() && detectionResults.length > 0}
              <span class="badge badge-warning">{t("tr.undetermined")}</span>
            {/if}
          {/if}
        </div>
        <div class="header-right">
          <span class="char-count">{t("tr.chars", { count: params.state.input.length })}</span>
          <button
            type="button"
            class="btn btn-sm"
            class:tts-active={speakingTarget === "input"}
            disabled={!ttsSupported || !params.state.input.trim()}
            onclick={() => toggleSpeak("input")}
            title={!ttsSupported
              ? t("tr.ttsUnsupported")
              : speakingTarget === "input"
                ? t("tr.ttsStop")
                : t("tr.ttsSpeakInput")}
            aria-label={!ttsSupported
              ? t("tr.ttsUnsupported")
              : speakingTarget === "input"
                ? t("tr.ttsStop")
                : t("tr.ttsSpeakInput")}
          >
            <Icon name={speakingTarget === "input" ? "square" : "volume-2"} size={14} />
            <span>{speakingTarget === "input" ? t("tr.ttsStop") : t("tr.ttsSpeak")}</span>
          </button>
        </div>
      </div>
      <textarea
        class="textarea"
        rows="9"
        placeholder={t("tr.inputPlaceholder")}
        bind:value={params.state.input}
      ></textarea>
    </div>

    <div class="field-group">
      <div class="field-header">
        <div class="header-left">
          <span class="field-label">{t("common.output")}</span>
          {#if translatorStatus === "available"}
            <span class="badge badge-success">{t("tr.statusAvailable")}</span>
          {:else if translatorStatus === "downloadable"}
            <span class="badge badge-warning">{t("tr.statusDownloadable")}</span>
          {:else if translatorStatus === "downloading"}
            <span class="badge badge-primary">
              {downloadProgress !== null
                ? t("tr.statusDownloading", { pct: downloadProgress })
                : t("tr.statusDownloadingIndeterminate")}
            </span>
          {:else if translatorStatus === "unavailable"}
            <span class="badge badge-danger">{t("tr.statusUnavailable")}</span>
          {:else if translatorStatus === "same"}
            <span class="badge">{t("tr.sameLanguage")}</span>
          {/if}
        </div>
        <div class="header-right">
          <span class="char-count">{t("tr.chars", { count: output.length })}</span>
          <button
            type="button"
            class="btn btn-sm"
            class:tts-active={speakingTarget === "output"}
            disabled={!ttsSupported || !output.trim()}
            onclick={() => toggleSpeak("output")}
            title={!ttsSupported
              ? t("tr.ttsUnsupported")
              : speakingTarget === "output"
                ? t("tr.ttsStop")
                : t("tr.ttsSpeakOutput")}
            aria-label={!ttsSupported
              ? t("tr.ttsUnsupported")
              : speakingTarget === "output"
                ? t("tr.ttsStop")
                : t("tr.ttsSpeakOutput")}
          >
            <Icon name={speakingTarget === "output" ? "square" : "volume-2"} size={14} />
            <span>{speakingTarget === "output" ? t("tr.ttsStop") : t("tr.ttsSpeak")}</span>
          </button>
          <CopyButton text={output} />
        </div>
      </div>
      <textarea
        class="textarea"
        rows="9"
        readonly
        placeholder={t("tr.outputPlaceholder")}
        value={output}
      ></textarea>
    </div>
  </div>

  {#if detectionResults.length > 1 && params.state.sourceLang === "auto"}
    <div class="candidates-row">
      <span class="field-label">{t("tr.candidates")}:</span>
      {#each detectionResults.filter((r) => r.detectedLanguage !== "und") as cand (cand.detectedLanguage)}
        <button
          type="button"
          class="badge candidate-btn"
          onclick={() => {
            params.state.sourceLang = cand.detectedLanguage;
            adjustTargetForSource(cand.detectedLanguage);
          }}
          title={cand.detectedLanguage}
        >
          {formatLanguageName(cand.detectedLanguage, i18n.locale)} · {Math.round(cand.confidence * 100)}%
        </button>
      {/each}
    </div>
  {/if}

  {#if errorMsg}
    <div class="alert alert-error">{errorMsg}</div>
  {/if}

  {#if ttsError}
    <div class="alert alert-error">{ttsError}</div>
  {/if}
</div>

<style>
  .lang-pair {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .lang-select-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .select-sm {
    width: auto;
    min-width: 148px;
    padding: 5px 9px;
    font-size: 13px;
  }

  .header-left,
  .header-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .char-count {
    font-size: 12px;
    color: var(--text-muted);
  }

  .tts-active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .candidates-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .candidate-btn {
    border: 1px solid var(--border);
    cursor: pointer;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .candidate-btn:hover {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .alert-warning {
    background: var(--warning-soft);
    color: var(--warning);
    border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
  }

  .download-banner {
    background: var(--primary-soft);
    border: 1px solid color-mix(in srgb, var(--primary) 30%, transparent);
    border-radius: var(--radius-sm);
    padding: 10px 12px;
    margin-bottom: 12px;
    color: var(--text);
    font-size: 13px;
  }

  .download-banner-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
    font-weight: 500;
  }

  .progress-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.2s ease;
  }

  .progress-fill.indeterminate {
    width: 35%;
    animation: translate-progress-indeterminate 1.2s ease-in-out infinite;
  }

  @keyframes translate-progress-indeterminate {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(320%);
    }
  }
</style>

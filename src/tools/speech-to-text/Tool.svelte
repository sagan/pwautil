<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import {
    WHISPER_LANGUAGES,
    WHISPER_MODELS,
    getWhisperModel,
    type ComputeDevice,
    type ModelLoadProgress,
    type QuantizationMode,
    type TranscriptSegment,
    type TranscriptionResult,
    type WhisperModelId,
    type WhisperModelSpec,
    type WhisperTask,
  } from "./models";
  import {
    clearAllWhisperCache,
    deleteWhisperModelCache,
    inspectWhisperCache,
    type WhisperCacheSummary,
  } from "./opfs-cache";
  import {
    LiveMicCapturer,
    decodeAudioBlobTo16kMono,
    formatTimestamp,
    hasWebGPUAdapter,
    segmentsToSrt,
    segmentsToVtt,
  } from "./audio-utils";
  import { whisperClient, type LoadedModelInfo } from "./whisper-client";

  type InputMode = "file" | "mic";
  type OutputTab = "text" | "segments" | "srt" | "vtt" | "json";

  const TOOL_ID = "speech-to-text";

  const params = createToolParams<{
    model: WhisperModelId;
    lang: string;
    task: WhisperTask;
    device: ComputeDevice;
    quant: QuantizationMode;
    mode: InputMode;
  }>({
    model: "whisper-base",
    lang: "",
    task: "transcribe",
    device: "auto",
    quant: "hybrid",
    mode: "file",
  });

  // Environment & model cache state
  let webgpuAvailable = $state<boolean | null>(null);
  let cacheSummary = $state<WhisperCacheSummary | null>(null);
  let loadedModel = $state<LoadedModelInfo | null>(whisperClient.getLoadedModel());
  let showCacheManager = $state(false);
  let showAdvanced = $state(false);
  let busyCacheModel = $state<WhisperModelId | "all" | null>(null);

  // Loading & error state
  let loadingModel = $state(false);
  let loadProgress = $state<ModelLoadProgress | null>(null);
  let errorMsg = $state("");

  // File input state
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let audioPlayerEl = $state<HTMLAudioElement | null>(null);
  let isDragOver = $state(false);
  let selectedFile = $state<File | null>(null);
  let audioPreviewUrl = $state("");
  let decodedAudioDuration = $state(0);
  let decodingFile = $state(false);
  let transcribingFile = $state(false);

  // Microphone live input state
  let micDevices = $state<MediaDeviceInfo[]>([]);
  let selectedMicId = $state("");
  let micActive = $state(false);
  let micStarting = $state(false);
  let micLevel = $state(0);
  let micSpeechDetected = $state(false);
  let vadThreshold = $state(0.015);
  let micElapsedSec = $state(0);
  let micQueueCount = $state(0);
  let micTranscribing = $state(false);
  let micCapturer: LiveMicCapturer | null = null;
  let micTimer: ReturnType<typeof setInterval> | null = null;
  let micStartPerf = 0;
  let micSegmentCounter = 0;
  let micQueue: Array<{ samples: Float32Array; startSec: number; endSec: number }> = [];
  let micWorkerBusy = false;

  // Output state
  let result = $state<TranscriptionResult | null>(null);
  let editableText = $state("");
  let liveSegments = $state<TranscriptSegment[]>([]);
  let outputTab = $state<OutputTab>("text");

  let selectedModelSpec = $derived(getWhisperModel(params.state.model));
  let isCurrentModelLoaded = $derived.by(() => {
    if (!loadedModel) return false;
    if (loadedModel.modelId !== params.state.model) return false;
    if (loadedModel.quantization !== params.state.quant) return false;
    if (params.state.device !== "auto" && loadedModel.device !== params.state.device) return false;
    return true;
  });

  let cachedModelCount = $derived.by(() => {
    if (!cacheSummary) return 0;
    return WHISPER_MODELS.filter((m) => cacheSummary?.models[m.id]?.cached).length;
  });

  let activeSegments = $derived<TranscriptSegment[]>(
    params.state.mode === "mic" ? liveSegments : (result?.segments ?? []),
  );

  let srtOutput = $derived.by(() => {
    if (activeSegments.length > 0) return segmentsToSrt(activeSegments);
    if (!editableText.trim()) return "";
    const dur = result?.audioDurationSec || micElapsedSec || 5;
    return segmentsToSrt([{ id: 0, start: 0, end: dur, text: editableText.trim() }]);
  });

  let vttOutput = $derived.by(() => {
    if (activeSegments.length > 0) return segmentsToVtt(activeSegments);
    if (!editableText.trim()) return "";
    const dur = result?.audioDurationSec || micElapsedSec || 5;
    return segmentsToVtt([{ id: 0, start: 0, end: dur, text: editableText.trim() }]);
  });

  let jsonOutput = $derived.by(() => {
    if (!editableText.trim() && activeSegments.length === 0) return "";
    return JSON.stringify(
      {
        model: loadedModel?.modelId ?? params.state.model,
        device: loadedModel?.device ?? params.state.device,
        language: selectedModelSpec.multilingual ? params.state.lang || "auto" : "english",
        task: selectedModelSpec.multilingual ? params.state.task : "transcribe",
        durationMs: result?.durationMs ?? null,
        audioDurationSec: Number((result?.audioDurationSec ?? micElapsedSec).toFixed(2)),
        text: editableText.trim(),
        segments: activeSegments.map((s) => ({
          start: Number(s.start.toFixed(2)),
          end: Number(s.end.toFixed(2)),
          text: s.text,
        })),
      },
      null,
      2,
    );
  });

  let currentCopyText = $derived.by(() => {
    switch (outputTab) {
      case "srt":
        return srtOutput;
      case "vtt":
        return vttOutput;
      case "json":
        return jsonOutput;
      default:
        return editableText;
    }
  });

  let charCount = $derived(editableText.trim().length);

  function modelDesc(spec: WhisperModelSpec): string {
    return i18n.locale === "zh-CN" ? spec.zhDesc : spec.enDesc;
  }

  function revokeAudioPreview() {
    if (audioPreviewUrl && audioPreviewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(audioPreviewUrl);
    }
    audioPreviewUrl = "";
  }

  async function refreshCacheStatus() {
    cacheSummary = await inspectWhisperCache();
  }

  async function refreshMicDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      micDevices = devices.filter((d) => d.kind === "audioinput");
    } catch {
      // ignore
    }
  }

  async function ensureModelLoaded(): Promise<LoadedModelInfo> {
    if (isCurrentModelLoaded && loadedModel) {
      return loadedModel;
    }

    loadingModel = true;
    errorMsg = "";
    loadProgress = {
      status: "loading",
      percent: 0,
      loadedBytes: 0,
      totalBytes: selectedModelSpec.estimatedBytes,
      currentFile: "",
    };

    try {
      const info = await whisperClient.loadModel(
        params.state.model,
        params.state.device,
        params.state.quant,
        (progress) => {
          loadProgress = progress;
        },
      );
      loadedModel = info;
      await refreshCacheStatus();
      return info;
    } finally {
      loadingModel = false;
    }
  }

  async function handlePreloadModel() {
    if (loadingModel || transcribingFile || micActive) return;
    try {
      await ensureModelLoaded();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        errorMsg = "";
      } else {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    }
  }

  function handleCancelOperation() {
    whisperClient.cancel();
    loadedModel = null;
    loadingModel = false;
    transcribingFile = false;
    decodingFile = false;
    loadProgress = null;
  }

  function acceptAudioFile(file: File | null) {
    if (!file) return;
    revokeAudioPreview();
    selectedFile = file;
    audioPreviewUrl = URL.createObjectURL(file);
    decodedAudioDuration = 0;
    errorMsg = "";
  }

  function handleFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    acceptAudioFile(file);
    input.value = "";
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    isDragOver = false;
    const file = event.dataTransfer?.files?.[0] ?? null;
    acceptAudioFile(file);
  }

  function handleClearFile() {
    revokeAudioPreview();
    selectedFile = null;
    decodedAudioDuration = 0;
    errorMsg = "";
  }

  async function handleTranscribeFile() {
    if (!selectedFile || loadingModel || decodingFile || transcribingFile) return;
    errorMsg = "";

    try {
      await ensureModelLoaded();

      decodingFile = true;
      const { samples, durationSec } = await decodeAudioBlobTo16kMono(selectedFile);
      decodedAudioDuration = durationSec;
      decodingFile = false;

      transcribingFile = true;
      const res = await whisperClient.transcribe(samples, {
        audioDurationSec: durationSec,
        language: selectedModelSpec.multilingual ? params.state.lang : "",
        task: selectedModelSpec.multilingual ? params.state.task : "transcribe",
        returnTimestamps: true,
      });

      result = res;
      editableText = res.text;
      if (res.text.trim()) {
        historyStore.add(TOOL_ID, {
          summary: `${selectedFile.name} (${res.modelId})`,
          inputPreview: `${selectedFile.name} · ${formatTimestamp(durationSec)}`,
          outputPreview: res.text.slice(0, 500),
          params: {
            model: params.state.model,
            lang: params.state.lang,
            task: params.state.task,
            mode: "file",
          },
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        errorMsg = "";
      } else {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } finally {
      decodingFile = false;
      transcribingFile = false;
    }
  }

  async function drainMicQueue() {
    if (micWorkerBusy) return;
    micWorkerBusy = true;
    micTranscribing = true;

    try {
      while (micQueue.length > 0) {
        const item = micQueue.shift()!;
        micQueueCount = micQueue.length;
        try {
          const segDuration = Math.max(0.1, item.endSec - item.startSec);
          const res = await whisperClient.transcribe(item.samples, {
            audioDurationSec: segDuration,
            language: selectedModelSpec.multilingual ? params.state.lang : "",
            task: selectedModelSpec.multilingual ? params.state.task : "transcribe",
            returnTimestamps: false,
          });

          const text = res.text.trim();
          if (text) {
            const newSeg: TranscriptSegment = {
              id: micSegmentCounter++,
              start: item.startSec,
              end: item.endSec,
              text,
            };
            liveSegments = [...liveSegments, newSeg];
            editableText = editableText ? `${editableText}\n${text}` : text;
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            micQueue = [];
            break;
          }
          errorMsg = err instanceof Error ? err.message : String(err);
        }
      }
    } finally {
      micWorkerBusy = false;
      micTranscribing = false;
      micQueueCount = micQueue.length;
    }
  }

  async function handleStartMic() {
    if (micActive || micStarting || loadingModel) return;
    errorMsg = "";
    micStarting = true;

    try {
      await ensureModelLoaded();

      micQueue = [];
      micQueueCount = 0;
      micElapsedSec = 0;
      micStartPerf = performance.now();

      micCapturer = new LiveMicCapturer(
        {
          onLevel: (level, isSpeech) => {
            micLevel = level;
            micSpeechDetected = isSpeech;
          },
          onSpeechSegment: (samples, startSec, endSec) => {
            micQueue.push({ samples, startSec, endSec });
            micQueueCount = micQueue.length;
            void drainMicQueue();
          },
        },
        {
          speechThreshold: vadThreshold,
          silenceMs: 900,
          maxSegmentSec: 12,
          minSegmentSec: 0.45,
        },
      );

      await micCapturer.start(selectedMicId || undefined);
      await refreshMicDevices();
      micActive = true;

      micTimer = setInterval(() => {
        micElapsedSec = (performance.now() - micStartPerf) / 1000;
      }, 250);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
      micCapturer?.stop();
      micCapturer = null;
      micActive = false;
    } finally {
      micStarting = false;
    }
  }

  function handleStopMic() {
    if (micTimer) {
      clearInterval(micTimer);
      micTimer = null;
    }
    micCapturer?.stop();
    micCapturer = null;
    micActive = false;
    micLevel = 0;
    micSpeechDetected = false;

    if (editableText.trim()) {
      historyStore.add(TOOL_ID, {
        summary: `${t("tool.stt.modeMic")} (${params.state.model})`,
        inputPreview: `${t("tool.stt.modeMic")} · ${formatTimestamp(micElapsedSec)}`,
        outputPreview: editableText.trim().slice(0, 500),
        params: {
          model: params.state.model,
          lang: params.state.lang,
          task: params.state.task,
          mode: "mic",
        },
      });
    }
  }

  function handleVadThresholdChange(event: Event) {
    const val = Number((event.currentTarget as HTMLInputElement).value);
    vadThreshold = val;
    micCapturer?.setThreshold(val);
  }

  function handleSwitchMode(nextMode: InputMode) {
    if (params.state.mode === nextMode) return;
    if (micActive) handleStopMic();
    params.state.mode = nextMode;
  }

  function seekAudioTo(sec: number) {
    if (!audioPlayerEl) return;
    audioPlayerEl.currentTime = Math.max(0, sec);
    void audioPlayerEl.play().catch(() => undefined);
  }

  function handleClearResult() {
    result = null;
    editableText = "";
    liveSegments = [];
    micSegmentCounter = 0;
  }

  function downloadOutput(ext: "txt" | "srt" | "vtt" | "json") {
    let content = editableText;
    let mime = "text/plain;charset=utf-8";
    if (ext === "srt") content = srtOutput;
    else if (ext === "vtt") content = vttOutput;
    else if (ext === "json") {
      content = jsonOutput;
      mime = "application/json;charset=utf-8";
    }
    if (!content.trim()) return;

    const baseName = selectedFile
      ? selectedFile.name.replace(/\.[^.]+$/, "")
      : `transcript-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}`;
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleDeleteCachedModel(modelId: WhisperModelId) {
    if (busyCacheModel) return;
    busyCacheModel = modelId;
    try {
      if (loadedModel?.modelId === modelId) {
        await whisperClient.dispose();
        loadedModel = null;
      }
      await deleteWhisperModelCache(modelId);
      await refreshCacheStatus();
    } finally {
      busyCacheModel = null;
    }
  }

  async function handleClearAllCache() {
    if (busyCacheModel) return;
    busyCacheModel = "all";
    try {
      await whisperClient.dispose();
      loadedModel = null;
      await clearAllWhisperCache();
      await refreshCacheStatus();
    } finally {
      busyCacheModel = null;
    }
  }

  onMount(async () => {
    webgpuAvailable = await hasWebGPUAdapter();
    await Promise.all([refreshCacheStatus(), refreshMicDevices()]);
  });

  onDestroy(() => {
    if (micActive) {
      handleStopMic();
    }
    revokeAudioPreview();
  });
</script>

<div class="stt-page">
  <!-- Model & Configuration Panel -->
  <section class="panel stt-config-panel">
    <div class="config-grid">
      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="stt-model-select">{t("tool.stt.model")}</label>
          {#if webgpuAvailable !== null}
            <span class="badge {webgpuAvailable ? 'badge-success' : ''}">
              {webgpuAvailable ? "WebGPU" : "WASM"}
            </span>
          {/if}
        </div>
        <select
          id="stt-model-select"
          class="select"
          bind:value={params.state.model}
          disabled={loadingModel || transcribingFile || micActive}
        >
          {#each WHISPER_MODELS as m}
            {@const isCached = cacheSummary?.models[m.id]?.cached}
            <option value={m.id}>
              {m.label} (~{formatBytes(m.estimatedBytes)}){isCached ? " ✓" : ""}
            </option>
          {/each}
        </select>
        <div class="model-hint">{modelDesc(selectedModelSpec)}</div>
      </div>

      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="stt-lang-select">{t("tool.stt.language")}</label>
          {#if !selectedModelSpec.multilingual}
            <span class="badge">{t("tool.stt.englishOnly")}</span>
          {/if}
        </div>
        <select
          id="stt-lang-select"
          class="select"
          bind:value={params.state.lang}
          disabled={!selectedModelSpec.multilingual || transcribingFile || micActive}
        >
          {#each WHISPER_LANGUAGES as lang}
            <option value={lang.code}>
              {i18n.locale === "zh-CN" ? lang.zhName : lang.enName}
            </option>
          {/each}
        </select>
      </div>

      <div class="field-group">
        <div class="field-header">
          <label class="field-label" for="stt-task-select">{t("tool.stt.task")}</label>
        </div>
        <select
          id="stt-task-select"
          class="select"
          bind:value={params.state.task}
          disabled={!selectedModelSpec.multilingual || transcribingFile || micActive}
        >
          <option value="transcribe">{t("tool.stt.taskTranscribe")}</option>
          <option value="translate">{t("tool.stt.taskTranslate")}</option>
        </select>
      </div>
    </div>

    <div class="config-actions">
      <div class="status-cluster">
        {#if isCurrentModelLoaded && loadedModel}
          <span class="badge badge-success">
            <Icon name="check" size={13} />
            {t("tool.stt.modelReady", { device: loadedModel.device.toUpperCase() })}
          </span>
        {:else if cacheSummary?.models[params.state.model]?.cached}
          <span class="badge badge-primary">
            {t("tool.stt.modelCached")} ({formatBytes(cacheSummary.models[params.state.model].sizeBytes)})
          </span>
        {:else}
          <span class="badge">
            {t("tool.stt.modelNotDownloaded")}
          </span>
        {/if}
      </div>

      <div class="action-buttons">
        {#if loadingModel}
          <button type="button" class="btn btn-danger btn-sm" onclick={handleCancelOperation}>
            <Icon name="x" size={14} />
            {t("common.cancel")}
          </button>
        {:else if !isCurrentModelLoaded}
          <button
            type="button"
            class="btn btn-sm"
            onclick={handlePreloadModel}
            disabled={transcribingFile || micActive}
          >
            <Icon name="download" size={14} />
            {cacheSummary?.models[params.state.model]?.cached
              ? t("tool.stt.loadModel")
              : t("tool.stt.downloadLoadModel")}
          </button>
        {/if}

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          onclick={() => (showAdvanced = !showAdvanced)}
        >
          <Icon name="settings" size={14} />
          {t("tool.stt.advanced")}
        </button>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          onclick={() => {
            showCacheManager = !showCacheManager;
            if (showCacheManager) void refreshCacheStatus();
          }}
        >
          <Icon name="hard-drive" size={14} />
          {t("tool.stt.cacheManager")} ({cachedModelCount})
        </button>
      </div>
    </div>

    {#if showAdvanced}
      <div class="advanced-row">
        <div class="field-group">
          <label class="field-label" for="stt-device-select">{t("tool.stt.device")}</label>
          <select
            id="stt-device-select"
            class="select"
            bind:value={params.state.device}
            disabled={loadingModel || transcribingFile || micActive}
          >
            <option value="auto">{t("tool.stt.deviceAuto")}</option>
            <option value="webgpu" disabled={webgpuAvailable === false}>WebGPU (GPU)</option>
            <option value="wasm">WebAssembly (CPU)</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="stt-quant-select">{t("tool.stt.quantization")}</label>
          <select
            id="stt-quant-select"
            class="select"
            bind:value={params.state.quant}
            disabled={loadingModel || transcribingFile || micActive}
          >
            <option value="hybrid">{t("tool.stt.quantHybrid")}</option>
            <option value="q8">Q8 (8-bit)</option>
            <option value="q4">Q4 (4-bit)</option>
            <option value="fp16">FP16</option>
            <option value="fp32">FP32</option>
          </select>
        </div>
      </div>
    {/if}

    {#if loadingModel && loadProgress}
      <div class="progress-box">
        <div class="progress-header">
          <span class="progress-title">
            {t("tool.stt.loadingModel", { model: selectedModelSpec.label })}
            {#if loadProgress.currentFile}
              <span class="progress-file">({loadProgress.currentFile.split("/").pop()})</span>
            {/if}
          </span>
          <span class="mono progress-pct">
            {loadProgress.percent}%
            {#if loadProgress.totalBytes > 0}
              · {formatBytes(loadProgress.loadedBytes)} / {formatBytes(loadProgress.totalBytes)}
            {/if}
          </span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: {Math.max(4, loadProgress.percent)}%"></div>
        </div>
      </div>
    {/if}

    {#if showCacheManager && cacheSummary}
      <div class="cache-drawer">
        <div class="cache-drawer-head">
          <div>
            <strong>{t("tool.stt.cacheTitle")}</strong>
            <span class="cache-total">
              {t("tool.stt.cacheTotal", { size: formatBytes(cacheSummary.totalSizeBytes) })}
            </span>
          </div>
          {#if cacheSummary.totalSizeBytes > 0}
            <button
              type="button"
              class="btn btn-danger btn-sm"
              disabled={busyCacheModel !== null || loadingModel || transcribingFile || micActive}
              onclick={handleClearAllCache}
            >
              <Icon name="trash" size={13} />
              {t("tool.stt.clearAllCache")}
            </button>
          {/if}
        </div>
        {#if !cacheSummary.supported}
          <div class="model-hint">{t("tool.stt.opfsUnsupported")}</div>
        {:else}
          <div class="cache-list">
            {#each WHISPER_MODELS as m}
              {@const st = cacheSummary.models[m.id]}
              <div class="cache-row">
                <div class="cache-row-info">
                  <span class="cache-model-name">{m.label}</span>
                  <span class="cache-model-meta">
                    {#if st.cached}
                      <span class="badge badge-success">{formatBytes(st.sizeBytes)}</span>
                    {:else}
                      <span class="badge">~{formatBytes(m.estimatedBytes)}</span>
                    {/if}
                  </span>
                </div>
                {#if st.cached}
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    disabled={busyCacheModel !== null || loadingModel || transcribingFile || micActive}
                    onclick={() => handleDeleteCachedModel(m.id)}
                  >
                    <Icon name="trash" size={13} />
                    {t("common.delete")}
                  </button>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    {#if errorMsg}
      <div class="alert alert-error">{errorMsg}</div>
    {/if}
  </section>

  <!-- Main Workspace: Input & Output -->
  <div class="stt-workspace">
    <!-- Left / Top: Input Panel -->
    <section class="panel stt-input-panel">
      <div class="toolbar">
        <div class="segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={params.state.mode === "file"}
            class:active={params.state.mode === "file"}
            onclick={() => handleSwitchMode("file")}
          >
            <Icon name="upload" size={14} />
            {t("tool.stt.modeFile")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={params.state.mode === "mic"}
            class:active={params.state.mode === "mic"}
            onclick={() => handleSwitchMode("mic")}
          >
            <Icon name="mic" size={14} />
            {t("tool.stt.modeMic")}
          </button>
        </div>
      </div>

      {#if params.state.mode === "file"}
        <input
          bind:this={fileInputEl}
          type="file"
          accept="audio/*,video/*"
          class="hidden-file-input"
          onchange={handleFileChange}
        />

        {#if !selectedFile}
          <div
            class="dropzone"
            class:dragover={isDragOver}
            role="button"
            tabindex="0"
            onclick={() => fileInputEl?.click()}
            onkeydown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputEl?.click();
              }
            }}
            ondragover={(e) => {
              e.preventDefault();
              isDragOver = true;
            }}
            ondragleave={() => (isDragOver = false)}
            ondrop={handleDrop}
          >
            <Icon name="music" size={32} class="dropzone-icon" />
            <div class="dropzone-title">{t("tool.stt.dropTitle")}</div>
            <div class="dropzone-sub">{t("tool.stt.dropSub")}</div>
            <button type="button" class="btn btn-primary btn-sm" style="margin-top: 6px;">
              <Icon name="upload" size={14} />
              {t("tool.stt.selectFile")}
            </button>
          </div>
        {:else}
          <div class="file-card">
            <div class="file-card-header">
              <div class="file-meta">
                <Icon name="music" size={18} />
                <div class="file-meta-text">
                  <div class="file-name" title={selectedFile.name}>{selectedFile.name}</div>
                  <div class="file-sub">
                    {formatBytes(selectedFile.size)}
                    {#if decodedAudioDuration > 0}
                      · {formatTimestamp(decodedAudioDuration)}
                    {/if}
                  </div>
                </div>
              </div>
              <div class="file-card-actions">
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  onclick={() => fileInputEl?.click()}
                  disabled={transcribingFile || decodingFile}
                >
                  {t("tool.stt.changeFile")}
                </button>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  onclick={handleClearFile}
                  disabled={transcribingFile || decodingFile}
                  aria-label={t("common.clear")}
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            </div>

            {#if audioPreviewUrl}
              <audio
                bind:this={audioPlayerEl}
                src={audioPreviewUrl}
                controls
                class="audio-preview"
              ></audio>
            {/if}

            <div class="file-run-row">
              {#if transcribingFile || decodingFile}
                <button type="button" class="btn btn-danger" onclick={handleCancelOperation}>
                  <Icon name="square" size={14} />
                  {t("common.cancel")}
                </button>
                <span class="running-status">
                  <span class="spinner"></span>
                  {decodingFile ? t("tool.stt.decodingAudio") : t("tool.stt.transcribing")}
                </span>
              {:else}
                <button
                  type="button"
                  class="btn btn-primary"
                  onclick={handleTranscribeFile}
                  disabled={loadingModel}
                >
                  <Icon name="audio-lines" size={15} />
                  {t("tool.stt.startTranscribe")}
                </button>
              {/if}
            </div>
          </div>
        {/if}
      {:else}
        <!-- Live Microphone Mode -->
        <div class="mic-panel">
          <div class="mic-controls-row">
            <div class="field-group" style="flex: 1; min-width: 180px;">
              <label class="field-label" for="stt-mic-select">{t("tool.stt.micDevice")}</label>
              <select
                id="stt-mic-select"
                class="select"
                bind:value={selectedMicId}
                disabled={micActive}
              >
                <option value="">{t("tool.stt.micDefault")}</option>
                {#each micDevices as dev, idx}
                  <option value={dev.deviceId}>
                    {dev.label || `${t("tool.stt.micDevice")} ${idx + 1}`}
                  </option>
                {/each}
              </select>
            </div>

            <div class="field-group vad-group">
              <div class="field-header">
                <label class="field-label" for="stt-vad-range">{t("tool.stt.vadSensitivity")}</label>
                <span class="mono" style="font-size: 11px; color: var(--text-muted);">
                  {vadThreshold.toFixed(3)}
                </span>
              </div>
              <input
                id="stt-vad-range"
                type="range"
                min="0.005"
                max="0.06"
                step="0.002"
                value={vadThreshold}
                oninput={handleVadThresholdChange}
              />
            </div>
          </div>

          <div class="mic-visualizer" class:active={micActive} class:speech={micSpeechDetected}>
            <div class="mic-status-row">
              <span class="mic-dot" class:recording={micActive}></span>
              <span class="mic-status-text">
                {#if micStarting}
                  {t("tool.stt.micStarting")}
                {:else if micActive}
                  {#if micSpeechDetected}
                    {t("tool.stt.micSpeechDetected")}
                  {:else}
                    {t("tool.stt.micListening")}
                  {/if}
                {:else}
                  {t("tool.stt.micIdle")}
                {/if}
              </span>
              <span class="mono mic-timer">{formatTimestamp(micElapsedSec)}</span>
            </div>

            <div class="level-track">
              <div
                class="level-fill"
                class:speech={micSpeechDetected}
                style="width: {Math.round(micLevel * 100)}%"
              ></div>
            </div>

            {#if micTranscribing || micQueueCount > 0}
              <div class="mic-queue-status">
                <span class="spinner"></span>
                <span>
                  {t("tool.stt.micTranscribing")}
                  {#if micQueueCount > 0}
                    ({t("tool.stt.micQueued", { count: micQueueCount })})
                  {/if}
                </span>
              </div>
            {/if}
          </div>

          <div class="mic-action-row">
            {#if micActive}
              <button type="button" class="btn btn-danger" onclick={handleStopMic}>
                <Icon name="square" size={14} />
                {t("tool.stt.stopMic")}
              </button>
            {:else}
              <button
                type="button"
                class="btn btn-primary"
                onclick={handleStartMic}
                disabled={micStarting || loadingModel || transcribingFile}
              >
                <Icon name="mic" size={15} />
                {t("tool.stt.startMic")}
              </button>
            {/if}
            <span class="model-hint">{t("tool.stt.micHint")}</span>
          </div>
        </div>
      {/if}
    </section>

    <!-- Right / Bottom: Output Panel -->
    <section class="panel stt-output-panel">
      <div class="toolbar">
        <div class="segmented" role="tablist">
          <button
            type="button"
            class:active={outputTab === "text"}
            onclick={() => (outputTab = "text")}
          >
            {t("tool.stt.tabText")}
          </button>
          <button
            type="button"
            class:active={outputTab === "segments"}
            onclick={() => (outputTab = "segments")}
          >
            {t("tool.stt.tabSegments")} ({activeSegments.length})
          </button>
          <button
            type="button"
            class:active={outputTab === "srt"}
            onclick={() => (outputTab = "srt")}
          >
            SRT
          </button>
          <button
            type="button"
            class:active={outputTab === "vtt"}
            onclick={() => (outputTab = "vtt")}
          >
            VTT
          </button>
          <button
            type="button"
            class:active={outputTab === "json"}
            onclick={() => (outputTab = "json")}
          >
            JSON
          </button>
        </div>

        <div class="toolbar-spacer"></div>

        <CopyButton text={currentCopyText} />

        <button
          type="button"
          class="btn btn-sm"
          disabled={!currentCopyText.trim()}
          onclick={() =>
            downloadOutput(
              outputTab === "srt"
                ? "srt"
                : outputTab === "vtt"
                  ? "vtt"
                  : outputTab === "json"
                    ? "json"
                    : "txt",
            )}
        >
          <Icon name="download" size={14} />
          {t("common.download")}
        </button>

        <button
          type="button"
          class="btn btn-ghost btn-sm"
          disabled={!editableText.trim() && activeSegments.length === 0}
          onclick={handleClearResult}
        >
          <Icon name="trash" size={14} />
          {t("common.clear")}
        </button>
      </div>

      {#if outputTab === "text"}
        <textarea
          class="textarea stt-textarea"
          bind:value={editableText}
          placeholder={t("tool.stt.outputPlaceholder")}
        ></textarea>
      {:else if outputTab === "segments"}
        {#if activeSegments.length === 0}
          <div class="empty-segments">{t("tool.stt.noSegments")}</div>
        {:else}
          <div class="segments-list">
            {#each activeSegments as seg (seg.id)}
              <div class="segment-item">
                <button
                  type="button"
                  class="segment-time mono"
                  disabled={!audioPreviewUrl || params.state.mode !== "file"}
                  onclick={() => seekAudioTo(seg.start)}
                  title={params.state.mode === "file" ? t("tool.stt.seekAudio") : ""}
                >
                  {formatTimestamp(seg.start)} – {formatTimestamp(seg.end)}
                </button>
                <div class="segment-text">{seg.text}</div>
              </div>
            {/each}
          </div>
        {/if}
      {:else if outputTab === "srt"}
        <textarea
          class="textarea mono stt-textarea"
          readonly
          value={srtOutput}
          placeholder={t("tool.stt.outputPlaceholder")}
        ></textarea>
      {:else if outputTab === "vtt"}
        <textarea
          class="textarea mono stt-textarea"
          readonly
          value={vttOutput}
          placeholder={t("tool.stt.outputPlaceholder")}
        ></textarea>
      {:else}
        <textarea
          class="textarea mono stt-textarea"
          readonly
          value={jsonOutput}
          placeholder={t("tool.stt.outputPlaceholder")}
        ></textarea>
      {/if}

      {#if result || charCount > 0}
        <div class="output-footer">
          <span>{t("tool.stt.chars", { count: charCount })}</span>
          {#if result}
            <span>·</span>
            <span>{t("tool.stt.elapsed", { ms: (result.durationMs / 1000).toFixed(2) })}</span>
            {#if result.audioDurationSec > 0}
              <span>·</span>
              <span>
                RTF {(result.durationMs / 1000 / result.audioDurationSec).toFixed(2)}x
              </span>
            {/if}
            <span>·</span>
            <span>{result.modelId} ({result.device.toUpperCase()})</span>
          {/if}
        </div>
      {/if}
    </section>
  </div>
</div>

<style>
  .stt-page {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .stt-config-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .config-grid {
    display: grid;
    grid-template-columns: minmax(220px, 1.4fr) minmax(160px, 1fr) minmax(150px, 0.9fr);
    gap: 12px;
  }

  @media (max-width: 820px) {
    .config-grid {
      grid-template-columns: 1fr;
    }
  }

  .model-hint {
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.4;
  }

  .config-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }

  .status-cluster,
  .action-buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .advanced-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    padding: 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  @media (max-width: 640px) {
    .advanced-row {
      grid-template-columns: 1fr;
    }
  }

  .progress-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .progress-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 12px;
  }

  .progress-title {
    font-weight: 500;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .progress-file {
    color: var(--text-muted);
    font-weight: 400;
    margin-left: 4px;
  }

  .progress-pct {
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .progress-track {
    height: 6px;
    border-radius: 999px;
    background: var(--border);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.2s ease;
  }

  .cache-drawer {
    padding: 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .cache-drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .cache-total {
    font-size: 12px;
    color: var(--text-muted);
    margin-left: 8px;
  }

  .cache-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .cache-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .cache-row-info {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .cache-model-name {
    font-size: 13px;
    font-weight: 500;
  }

  .stt-workspace {
    display: grid;
    grid-template-columns: minmax(300px, 1fr) minmax(340px, 1.25fr);
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 960px) {
    .stt-workspace {
      grid-template-columns: 1fr;
    }
  }

  .hidden-file-input {
    display: none;
  }

  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 36px 20px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg);
    text-align: center;
    cursor: pointer;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .dropzone:hover,
  .dropzone.dragover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .dropzone-title {
    font-weight: 600;
    color: var(--text);
  }

  .dropzone-sub {
    font-size: 12px;
    color: var(--text-muted);
  }

  .file-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: var(--radius-md);
    background: var(--bg);
    border: 1px solid var(--border);
  }

  .file-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .file-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .file-meta-text {
    min-width: 0;
  }

  .file-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-sub {
    font-size: 12px;
    color: var(--text-muted);
  }

  .file-card-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .audio-preview {
    width: 100%;
    height: 38px;
  }

  .file-run-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .running-status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .mic-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .mic-controls-row {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: end;
  }

  .vad-group {
    width: 170px;
  }

  .vad-group input[type="range"] {
    width: 100%;
    accent-color: var(--primary);
  }

  .mic-visualizer {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border-radius: var(--radius-md);
    background: var(--bg);
    border: 1px solid var(--border);
    transition: border-color 0.2s;
  }

  .mic-visualizer.active {
    border-color: var(--primary);
  }

  .mic-visualizer.speech {
    border-color: var(--success);
  }

  .mic-status-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .mic-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--border-strong);
    flex-shrink: 0;
  }

  .mic-dot.recording {
    background: var(--danger);
    animation: pulse 1.2s ease-in-out infinite;
  }

  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.45;
      transform: scale(0.85);
    }
  }

  .mic-status-text {
    font-size: 13px;
    font-weight: 500;
    flex: 1;
  }

  .mic-timer {
    font-size: 13px;
    color: var(--text-secondary);
  }

  .level-track {
    height: 8px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .level-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.08s linear;
  }

  .level-fill.speech {
    background: var(--success);
  }

  .mic-queue-status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .mic-action-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }

  .stt-textarea {
    min-height: 300px;
  }

  .segments-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 360px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .segment-item {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    border: 1px solid var(--border);
  }

  .segment-time {
    flex-shrink: 0;
    font-size: 12px;
    padding: 2px 7px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: var(--bg-subtle);
    color: var(--primary);
  }

  .segment-time:disabled {
    color: var(--text-muted);
    cursor: default;
  }

  .segment-text {
    font-size: 14px;
    line-height: 1.5;
    word-break: break-word;
  }

  .empty-segments {
    padding: 40px 16px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
  }

  .output-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid var(--border-strong);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.75s linear infinite;
    display: inline-block;
    flex-shrink: 0;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>

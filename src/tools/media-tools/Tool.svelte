<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type { LogEvent, ProgressEvent } from "@ffmpeg/ffmpeg";
  import Icon from "../../lib/components/Icon.svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import {
    checkEngineCache,
    clearEngineCache,
    isFFmpegLoaded,
    loadFFmpeg,
    terminateFFmpeg,
    type EngineCacheInfo,
    type EngineDownloadProgress,
  } from "./ffmpeg-engine";
  import {
    OUTPUT_FORMATS,
    buildConvertArgs,
    buildTrimArgs,
    computeFixedDurationSegments,
    computePointSegments,
    detectMediaKind,
    formatCommandPreview,
    formatTime,
    getBaseName,
    getFileExtension,
    getFormatSpec,
    guessMimeFromExt,
    parseTime,
    type AudioBitrateOption,
    type EncodeOptions,
    type MediaKind,
    type OutputFormatId,
    type QualityPreset,
    type ResolutionOption,
  } from "./media-helpers";
  import {
    buildMediaInfoSections,
    formatMediaInfoText,
    type FFProbeResult,
    type MediaInfoSection,
  } from "./mediainfo-format";

  type OperationMode = "convert" | "trim" | "split" | "info";
  type SplitStrategy = "duration" | "points";
  type InfoViewMode = "structured" | "text" | "json";

  interface OutputItem {
    id: string;
    name: string;
    url: string;
    blob: Blob;
    size: number;
    mime: string;
    kind: "video" | "audio" | "image";
    durationSec?: number;
  }

  const params = createToolParams<{
    mode: OperationMode;
    format: OutputFormatId;
    quality: QualityPreset;
    resolution: ResolutionOption;
    audioBitrate: AudioBitrateOption;
  }>({
    mode: "convert",
    format: "mp4",
    quality: "balanced",
    resolution: "original",
    audioBitrate: "192k",
  });

  // Engine & cache state
  let cacheInfo = $state<EngineCacheInfo>({ supported: true, cached: false, sizeBytes: 0 });
  let engineLoaded = $state(isFFmpegLoaded());
  let engineLoading = $state(false);
  let engineProgress = $state<EngineDownloadProgress | null>(null);
  let engineError = $state("");
  let loadAbortController: AbortController | null = null;

  // Source file & player state
  let fileInputEl = $state<HTMLInputElement | null>(null);
  let mediaEl = $state<HTMLVideoElement | HTMLAudioElement | null>(null);
  let isDragOver = $state(false);
  let sourceFile = $state<File | null>(null);
  let sourceUrl = $state("");
  let mediaKind = $state<MediaKind>("video");
  let mediaDuration = $state(0);
  let mediaDims = $state({ w: 0, h: 0 });
  let currentTime = $state(0);
  let isPlaying = $state(false);
  let previewingRange = $state(false);

  // Convert options
  let streamCopy = $state(false);
  let gifFps = $state(12);
  let gifWidth = $state(480);

  // Trim options
  let trimStart = $state(0);
  let trimEnd = $state(0);
  let trimStartText = $state("00:00.0");
  let trimEndText = $state("00:00.0");
  let trimFastCopy = $state(true);
  let timelineEl = $state<HTMLDivElement | null>(null);
  let draggingHandle = $state<"start" | "end" | null>(null);

  // Split options
  let splitStrategy = $state<SplitStrategy>("duration");
  let splitChunkSec = $state(30);
  let splitPoints = $state<number[]>([]);
  let splitPointInput = $state("");
  let splitFastCopy = $state(true);

  // Execution state
  let processing = $state(false);
  let cancelling = $state(false);
  let processProgress = $state(0);
  let processStatus = $state("");
  let elapsedMs = $state(0);
  let elapsedTimer: ReturnType<typeof setInterval> | null = null;
  let errorMsg = $state("");
  let commandHistory = $state<string[]>([]);
  let logs = $state<string[]>([]);
  let showLogs = $state(false);

  // Output state
  let outputs = $state<OutputItem[]>([]);

  // MediaInfo state
  let infoView = $state<InfoViewMode>("structured");
  let probing = $state(false);
  let probeError = $state("");
  let probeRawJson = $state("");
  let mediaInfoSections = $state<MediaInfoSection[]>([]);
  let mediaInfoText = $state("");
  let probedFileKey = $state("");

  let activeInfoCopyText = $derived(infoView === "json" ? probeRawJson : mediaInfoText);

  let availableFormats = $derived(
    mediaKind === "audio" ? OUTPUT_FORMATS.filter((f) => f.kind === "audio") : OUTPUT_FORMATS,
  );
  let selectedFormat = $derived(getFormatSpec(params.state.format));

  let splitSegments = $derived(
    mediaDuration > 0
      ? splitStrategy === "duration"
        ? computeFixedDurationSegments(mediaDuration, splitChunkSec)
        : computePointSegments(mediaDuration, splitPoints)
      : [],
  );

  let trimDuration = $derived(Math.max(0, trimEnd - trimStart));
  let trimStartPct = $derived(mediaDuration > 0 ? Math.min(100, Math.max(0, (trimStart / mediaDuration) * 100)) : 0);
  let trimEndPct = $derived(mediaDuration > 0 ? Math.min(100, Math.max(0, (trimEnd / mediaDuration) * 100)) : 100);
  let playheadPct = $derived(mediaDuration > 0 ? Math.min(100, Math.max(0, (currentTime / mediaDuration) * 100)) : 0);

  let commandPreview = $derived.by(() => {
    if (!sourceFile) return "";
    const inExt = getFileExtension(sourceFile.name) || (mediaKind === "audio" ? "mp3" : "mp4");
    const inName = `input.${inExt}`;
    const encodeOpts = getEncodeOptions();

    if (params.state.mode === "convert") {
      return formatCommandPreview(buildConvertArgs(inName, `output.${selectedFormat.ext}`, encodeOpts));
    }
    if (params.state.mode === "trim") {
      const outExt = trimFastCopy ? inExt : selectedFormat.ext;
      return formatCommandPreview(
        buildTrimArgs(inName, `trimmed.${outExt}`, trimStart, trimEnd, trimFastCopy, encodeOpts),
      );
    }
    const seg = splitSegments[0];
    const outExt = splitFastCopy ? inExt : selectedFormat.ext;
    if (!seg) return "";
    const preview = formatCommandPreview(
      buildTrimArgs(inName, `part_01.${outExt}`, seg.start, seg.end, splitFastCopy, encodeOpts),
    );
    return splitSegments.length > 1 ? `${preview}  (# ×${splitSegments.length})` : preview;
  });

  function getEncodeOptions(): EncodeOptions {
    return {
      formatId: params.state.format,
      quality: params.state.quality,
      resolution: params.state.resolution,
      audioBitrate: params.state.audioBitrate,
      gifFps,
      gifWidth,
      streamCopy,
    };
  }

  function revokeUrl(url: string) {
    if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
  }

  function clearOutputs() {
    for (const item of outputs) {
      revokeUrl(item.url);
    }
    outputs = [];
  }

  onMount(() => {
    void refreshCacheInfo();
  });

  onDestroy(() => {
    if (elapsedTimer) clearInterval(elapsedTimer);
    if (loadAbortController) loadAbortController.abort();
    if (processing) {
      terminateFFmpeg();
    }
    revokeUrl(sourceUrl);
    clearOutputs();
  });

  async function refreshCacheInfo() {
    cacheInfo = await checkEngineCache();
    engineLoaded = isFFmpegLoaded();
  }

  async function ensureEngineReady(): Promise<Awaited<ReturnType<typeof loadFFmpeg>>> {
    if (isFFmpegLoaded()) {
      engineLoaded = true;
      return loadFFmpeg();
    }
    engineLoading = true;
    engineError = "";
    loadAbortController = new AbortController();
    try {
      const ff = await loadFFmpeg((p) => {
        engineProgress = p;
      }, loadAbortController.signal);
      engineLoaded = true;
      await refreshCacheInfo();
      return ff;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        engineError = t("media.downloadCancelled");
      } else {
        engineError = err instanceof Error ? err.message : String(err);
      }
      throw err;
    } finally {
      engineLoading = false;
      loadAbortController = null;
    }
  }

  async function handlePreloadEngine() {
    if (engineLoading || engineLoaded) return;
    try {
      await ensureEngineReady();
    } catch {
      // Error already surfaced via engineError
    }
  }

  async function handleClearCache() {
    if (processing || engineLoading) return;
    await clearEngineCache();
    engineLoaded = false;
    engineProgress = null;
    await refreshCacheInfo();
  }

  function getFileKey(file: File | null): string {
    return file ? `${file.name}:${file.size}:${file.lastModified}` : "";
  }

  function resetMediaInfo() {
    probeError = "";
    probeRawJson = "";
    mediaInfoSections = [];
    mediaInfoText = "";
    probedFileKey = "";
  }

  function selectMode(mode: OperationMode) {
    params.state.mode = mode;
    if (
      mode === "info" &&
      sourceFile &&
      !probing &&
      !processing &&
      probedFileKey !== getFileKey(sourceFile) &&
      (engineLoaded || cacheInfo.cached)
    ) {
      void runMediaInfoProbe();
    }
  }

  async function runMediaInfoProbe() {
    if (!sourceFile || probing || processing) return;

    const targetFile = sourceFile;
    const fileKey = getFileKey(targetFile);
    probing = true;
    probeError = "";

    let ffmpeg: Awaited<ReturnType<typeof loadFFmpeg>>;
    try {
      ffmpeg = await ensureEngineReady();
    } catch (err) {
      probing = false;
      probeError = err instanceof Error ? err.message : String(err);
      return;
    }

    const inExt = getFileExtension(targetFile.name) || (mediaKind === "audio" ? "mp3" : "mp4");
    const stamp = Date.now();
    const inputPath = `probe_in_${stamp}.${inExt}`;
    const outputPath = `probe_out_${stamp}.json`;
    const stdoutChunks: string[] = [];

    const onProbeLog = ({ type, message }: LogEvent) => {
      if (type === "stdout" && message) {
        stdoutChunks.push(message);
      }
      if (message) {
        logs = logs.length > 200 ? [...logs.slice(-199), message] : [...logs, message];
      }
    };

    ffmpeg.on("log", onProbeLog);

    try {
      const fileBytes = new Uint8Array(await targetFile.arrayBuffer());
      await ffmpeg.writeFile(inputPath, fileBytes);

      const args = [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        "-show_chapters",
        inputPath,
        "-o",
        outputPath,
      ];
      commandHistory = [`ffprobe ${args.join(" ")}`];

      // Note: @ffmpeg/core 0.12.10 has a known bug where ffprobe() returns -1
      // even when it succeeds and writes the output file cleanly. Always attempt
      // to read the output file before treating a non-zero exit code as failure.
      let exitCode = 0;
      try {
        exitCode = await ffmpeg.ffprobe(args);
      } catch (probeExecErr) {
        exitCode = -1;
        logs = [...logs, probeExecErr instanceof Error ? probeExecErr.message : String(probeExecErr)];
      }

      let rawText = "";
      try {
        const data = await ffmpeg.readFile(outputPath, "utf8");
        rawText = typeof data === "string" ? data : new TextDecoder().decode(data);
      } catch {
        rawText = stdoutChunks.join("\n").trim();
      }

      if (!rawText.trim()) {
        rawText = stdoutChunks.join("\n").trim();
      }

      if (!rawText.trim()) {
        throw new Error(t("media.ffmpegExitError", { code: exitCode }));
      }

      const parsed = JSON.parse(rawText) as FFProbeResult;
      const sections = buildMediaInfoSections(parsed, targetFile);
      mediaInfoSections = sections;
      mediaInfoText = formatMediaInfoText(sections);
      probeRawJson = JSON.stringify(parsed, null, 2);
      probedFileKey = fileKey;
    } catch (err) {
      probeError = err instanceof Error ? err.message : String(err);
    } finally {
      ffmpeg.off("log", onProbeLog);
      if (isFFmpegLoaded()) {
        for (const p of [inputPath, outputPath]) {
          try {
            await ffmpeg.deleteFile(p);
          } catch {
            // Ignore cleanup failure
          }
        }
      }
      probing = false;
    }
  }

  function downloadMediaInfoText() {
    if (!sourceFile || !activeInfoCopyText) return;
    const isJson = infoView === "json";
    const blob = new Blob([activeInfoCopyText], {
      type: isJson ? "application/json;charset=utf-8" : "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${getBaseName(sourceFile.name)}_mediainfo.${isJson ? "json" : "txt"}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleFile(file: File) {
    errorMsg = "";
    clearOutputs();
    resetMediaInfo();
    revokeUrl(sourceUrl);

    sourceFile = file;
    sourceUrl = URL.createObjectURL(file);
    mediaKind = detectMediaKind(file);
    mediaDuration = 0;
    mediaDims = { w: 0, h: 0 };
    currentTime = 0;
    isPlaying = false;
    previewingRange = false;
    trimStart = 0;
    trimEnd = 0;
    trimStartText = "00:00.0";
    trimEndText = "00:00.0";
    splitPoints = [];

    // Pick a sensible default output format for the uploaded file kind
    if (mediaKind === "audio" && getFormatSpec(params.state.format).kind !== "audio") {
      params.state.format = "mp3";
    }

    if (params.state.mode === "info" && (engineLoaded || cacheInfo.cached)) {
      void runMediaInfoProbe();
    }
  }

  function onFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) handleFile(file);
    input.value = "";
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    isDragOver = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  }

  function resetFile() {
    if (processing || probing) return;
    revokeUrl(sourceUrl);
    clearOutputs();
    resetMediaInfo();
    sourceFile = null;
    sourceUrl = "";
    mediaDuration = 0;
    mediaDims = { w: 0, h: 0 };
    currentTime = 0;
    errorMsg = "";
    logs = [];
    commandHistory = [];
  }

  function onLoadedMetadata() {
    if (!mediaEl) return;
    const dur = mediaEl.duration;
    if (Number.isFinite(dur) && dur > 0) {
      mediaDuration = dur;
      trimStart = 0;
      trimEnd = dur;
      trimStartText = formatTime(0);
      trimEndText = formatTime(dur);
    }
    if (mediaEl instanceof HTMLVideoElement && mediaEl.videoWidth > 0) {
      mediaDims = { w: mediaEl.videoWidth, h: mediaEl.videoHeight };
    }
  }

  function onTimeUpdate() {
    if (!mediaEl) return;
    currentTime = mediaEl.currentTime;
    if (previewingRange && trimEnd > trimStart && currentTime >= trimEnd) {
      mediaEl.pause();
      previewingRange = false;
    }
  }

  function seekTo(sec: number) {
    if (!mediaEl || mediaDuration <= 0) return;
    const clamped = Math.max(0, Math.min(mediaDuration, sec));
    mediaEl.currentTime = clamped;
    currentTime = clamped;
  }

  function previewTrimRange() {
    if (!mediaEl || mediaDuration <= 0) return;
    if (previewingRange && !mediaEl.paused) {
      mediaEl.pause();
      previewingRange = false;
      return;
    }
    previewingRange = true;
    mediaEl.currentTime = trimStart;
    void mediaEl.play();
  }

  function updateTrimStart(val: number) {
    const clamped = Math.max(0, Math.min(val, Math.max(0, trimEnd - 0.1)));
    trimStart = clamped;
    trimStartText = formatTime(clamped);
  }

  function updateTrimEnd(val: number) {
    const maxDur = mediaDuration > 0 ? mediaDuration : Math.max(val, trimStart + 0.1);
    const clamped = Math.min(maxDur, Math.max(val, trimStart + 0.1));
    trimEnd = clamped;
    trimEndText = formatTime(clamped);
  }

  function commitTrimStartText() {
    const parsed = parseTime(trimStartText);
    if (parsed !== null) {
      updateTrimStart(parsed);
      seekTo(trimStart);
    } else {
      trimStartText = formatTime(trimStart);
    }
  }

  function commitTrimEndText() {
    const parsed = parseTime(trimEndText);
    if (parsed !== null) {
      updateTrimEnd(parsed);
    } else {
      trimEndText = formatTime(trimEnd);
    }
  }

  function pointerToTime(clientX: number): number {
    if (!timelineEl || mediaDuration <= 0) return 0;
    const rect = timelineEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return ratio * mediaDuration;
  }

  function onHandlePointerDown(handle: "start" | "end", e: PointerEvent) {
    e.stopPropagation();
    draggingHandle = handle;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onHandlePointerMove(e: PointerEvent) {
    if (!draggingHandle) return;
    const time = pointerToTime(e.clientX);
    if (draggingHandle === "start") {
      updateTrimStart(time);
      seekTo(trimStart);
    } else {
      updateTrimEnd(time);
      seekTo(trimEnd);
    }
  }

  function onHandlePointerUp() {
    draggingHandle = null;
  }

  function onTimelineClick(e: MouseEvent) {
    if (draggingHandle) return;
    seekTo(pointerToTime(e.clientX));
  }

  function addSplitPointAtCurrent() {
    if (mediaDuration <= 0) return;
    addSplitPointValue(currentTime);
  }

  function addSplitPointFromInput() {
    const parsed = parseTime(splitPointInput);
    if (parsed === null) return;
    addSplitPointValue(parsed);
    splitPointInput = "";
  }

  function addSplitPointValue(sec: number) {
    if (mediaDuration <= 0) return;
    if (sec <= 0.1 || sec >= mediaDuration - 0.1) return;
    if (splitPoints.some((p) => Math.abs(p - sec) < 0.15)) return;
    splitPoints = [...splitPoints, Number(sec.toFixed(2))].sort((a, b) => a - b);
  }

  function removeSplitPoint(index: number) {
    splitPoints = splitPoints.filter((_, i) => i !== index);
  }

  function startElapsedTimer() {
    const startedAt = Date.now();
    elapsedMs = 0;
    if (elapsedTimer) clearInterval(elapsedTimer);
    elapsedTimer = setInterval(() => {
      elapsedMs = Date.now() - startedAt;
    }, 200);
  }

  function stopElapsedTimer() {
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  function handleCancelProcess() {
    if (!processing) return;
    cancelling = true;
    terminateFFmpeg();
    engineLoaded = false;
  }

  async function runProcessing() {
    if (!sourceFile || processing) return;

    errorMsg = "";
    clearOutputs();
    logs = [];
    commandHistory = [];
    cancelling = false;
    processing = true;
    processProgress = 0;
    processStatus = t("media.statusLoadingEngine");

    let ffmpeg: Awaited<ReturnType<typeof loadFFmpeg>>;
    try {
      ffmpeg = await ensureEngineReady();
    } catch (err) {
      processing = false;
      processStatus = "";
      errorMsg = err instanceof Error ? err.message : String(err);
      return;
    }

    startElapsedTimer();

    const inExt = getFileExtension(sourceFile.name) || (mediaKind === "audio" ? "mp3" : "mp4");
    const baseName = getBaseName(sourceFile.name);
    const inputPath = `input_${Date.now()}.${inExt}`;
    const createdPaths: string[] = [inputPath];

    let activeSegIdx = 0;
    let totalSegs = 1;

    const onLog = ({ message }: LogEvent) => {
      if (message) {
        logs = logs.length > 200 ? [...logs.slice(-199), message] : [...logs, message];
      }
    };

    const onProgress = ({ progress }: ProgressEvent) => {
      const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
      processProgress = Math.round(((activeSegIdx + clamped) / totalSegs) * 100);
    };

    ffmpeg.on("log", onLog);
    ffmpeg.on("progress", onProgress);

    try {
      processStatus = t("media.statusReadingFile");
      const fileBytes = new Uint8Array(await sourceFile.arrayBuffer());
      await ffmpeg.writeFile(inputPath, fileBytes);

      const encodeOpts = getEncodeOptions();
      const results: OutputItem[] = [];

      if (params.state.mode === "convert") {
        const outPath = `output.${selectedFormat.ext}`;
        createdPaths.push(outPath);
        const args = buildConvertArgs(inputPath, outPath, encodeOpts);
        commandHistory = [formatCommandPreview(args)];
        processStatus = t("media.statusProcessing");

        const exitCode = await ffmpeg.exec(args);
        if (exitCode !== 0) {
          throw new Error(t("media.ffmpegExitError", { code: exitCode }));
        }

        const outData = await ffmpeg.readFile(outPath);
        const bytes = outData instanceof Uint8Array ? new Uint8Array(outData) : new TextEncoder().encode(outData);
        const blob = new Blob([bytes], { type: selectedFormat.mime });
        results.push({
          id: `${Date.now()}-0`,
          name: `${baseName}_converted.${selectedFormat.ext}`,
          url: URL.createObjectURL(blob),
          blob,
          size: blob.size,
          mime: selectedFormat.mime,
          kind: selectedFormat.kind,
          durationSec: mediaDuration || undefined,
        });
      } else if (params.state.mode === "trim") {
        if (trimEnd <= trimStart + 0.05) {
          throw new Error(t("media.invalidRange"));
        }
        const outExt = trimFastCopy ? inExt : selectedFormat.ext;
        const outMime = trimFastCopy ? sourceFile.type || guessMimeFromExt(inExt, mediaKind) : selectedFormat.mime;
        const outKind = trimFastCopy ? mediaKind : selectedFormat.kind;
        const outPath = `trimmed.${outExt}`;
        createdPaths.push(outPath);

        const args = buildTrimArgs(inputPath, outPath, trimStart, trimEnd, trimFastCopy, encodeOpts);
        commandHistory = [formatCommandPreview(args)];
        processStatus = t("media.statusProcessing");

        const exitCode = await ffmpeg.exec(args);
        if (exitCode !== 0) {
          throw new Error(t("media.ffmpegExitError", { code: exitCode }));
        }

        const outData = await ffmpeg.readFile(outPath);
        const bytes = outData instanceof Uint8Array ? new Uint8Array(outData) : new TextEncoder().encode(outData);
        const blob = new Blob([bytes], { type: outMime });
        results.push({
          id: `${Date.now()}-0`,
          name: `${baseName}_trim.${outExt}`,
          url: URL.createObjectURL(blob),
          blob,
          size: blob.size,
          mime: outMime,
          kind: outKind,
          durationSec: trimEnd - trimStart,
        });
      } else {
        // Split mode
        if (splitSegments.length === 0) {
          throw new Error(t("media.noSegments"));
        }
        totalSegs = splitSegments.length;
        const outExt = splitFastCopy ? inExt : selectedFormat.ext;
        const outMime = splitFastCopy ? sourceFile.type || guessMimeFromExt(inExt, mediaKind) : selectedFormat.mime;
        const outKind = splitFastCopy ? mediaKind : selectedFormat.kind;

        for (let i = 0; i < splitSegments.length; i++) {
          const seg = splitSegments[i];
          activeSegIdx = i;
          processStatus = t("media.statusSplitting", { current: i + 1, total: splitSegments.length });

          const padded = String(seg.index).padStart(2, "0");
          const outPath = `part_${padded}.${outExt}`;
          createdPaths.push(outPath);

          const args = buildTrimArgs(inputPath, outPath, seg.start, seg.end, splitFastCopy, encodeOpts);
          commandHistory = [...commandHistory, formatCommandPreview(args)];

          const exitCode = await ffmpeg.exec(args);
          if (exitCode !== 0) {
            throw new Error(t("media.ffmpegExitError", { code: exitCode }));
          }

          const outData = await ffmpeg.readFile(outPath);
          const bytes = outData instanceof Uint8Array ? new Uint8Array(outData) : new TextEncoder().encode(outData);
          const blob = new Blob([bytes], { type: outMime });
          results.push({
            id: `${Date.now()}-${i}`,
            name: `${baseName}_part${padded}.${outExt}`,
            url: URL.createObjectURL(blob),
            blob,
            size: blob.size,
            mime: outMime,
            kind: outKind,
            durationSec: seg.end - seg.start,
          });

          // Free output file from MEMFS immediately after reading
          try {
            await ffmpeg.deleteFile(outPath);
          } catch {
            // Ignore cleanup failure
          }
        }
      }

      processProgress = 100;
      outputs = results;

      // Record summary in local history
      const totalOutSize = results.reduce((sum, item) => sum + item.size, 0);
      const outLabel = results.length > 1 ? `${results.length} files` : (results[0]?.name ?? "");
      historyStore.recordDebounced("media-tools", {
        summary: `${params.state.mode.toUpperCase()} · ${sourceFile.name} → ${outLabel} (${formatBytes(totalOutSize)})`,
        inputPreview: `${sourceFile.name} (${formatBytes(sourceFile.size)})`,
        outputPreview: `${outLabel} (${formatBytes(totalOutSize)})`,
        params: { ...params.state },
      });
    } catch (err) {
      if (cancelling) {
        errorMsg = t("media.processCancelled");
      } else {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } finally {
      ffmpeg.off("log", onLog);
      ffmpeg.off("progress", onProgress);
      if (!cancelling && isFFmpegLoaded()) {
        for (const p of createdPaths) {
          try {
            await ffmpeg.deleteFile(p);
          } catch {
            // Ignore cleanup failure
          }
        }
      }
      stopElapsedTimer();
      processing = false;
      processStatus = "";
      cancelling = false;
    }
  }

  function downloadItem(item: OutputItem) {
    const a = document.createElement("a");
    a.href = item.url;
    a.download = item.name;
    a.click();
  }

  function downloadAllOutputs() {
    outputs.forEach((item, idx) => {
      setTimeout(() => downloadItem(item), idx * 250);
    });
  }
</script>

<!-- FFmpeg Engine Cache & Status Banner -->
<div class="panel engine-bar">
  <div class="engine-info">
    <div class="engine-title-row">
      <Icon name="film" size={16} />
      <span class="engine-title">FFmpeg.wasm</span>
      {#if engineLoaded}
        <span class="badge badge-success">{t("media.engineReady")}</span>
      {:else if engineLoading}
        <span class="badge badge-primary">
          {engineProgress?.phase === "initializing"
            ? t("media.engineInitializing")
            : t("media.engineDownloading", { percent: engineProgress?.percent ?? 0 })}
        </span>
      {:else if cacheInfo.cached}
        <span class="badge badge-success">{t("media.engineCached", { size: formatBytes(cacheInfo.sizeBytes) })}</span>
      {:else}
        <span class="badge">{t("media.engineNotCached")}</span>
      {/if}
    </div>
    <p class="engine-hint">
      {#if engineLoading && engineProgress}
        {#if engineProgress.phase === "initializing"}
          {t("media.engineInitHint")}
        {:else}
          {formatBytes(engineProgress.loadedBytes)} / {formatBytes(engineProgress.totalBytes)}
        {/if}
      {:else if cacheInfo.cached || engineLoaded}
        {t("media.engineCachedHint")}
      {:else}
        {t("media.engineOnDemandHint")}
      {/if}
    </p>
  </div>

  <div class="engine-actions">
    {#if !engineLoaded && !engineLoading}
      <button type="button" class="btn btn-sm" onclick={handlePreloadEngine}>
        <Icon name="download" size={14} />
        <span>{cacheInfo.cached ? t("media.loadFromCache") : t("media.preloadEngine")}</span>
      </button>
    {/if}
    {#if cacheInfo.cached && !processing && !engineLoading}
      <button type="button" class="btn btn-sm btn-ghost" onclick={handleClearCache} title={t("media.clearCache")}>
        <Icon name="trash" size={14} />
        <span>{t("media.clearCache")}</span>
      </button>
    {/if}
  </div>

  {#if engineLoading}
    <div class="engine-progress-track">
      <div class="engine-progress-fill" style:width="{engineProgress?.percent ?? 5}%"></div>
    </div>
  {/if}
</div>

{#if engineError}
  <div class="alert alert-error">{engineError}</div>
{/if}

<!-- Main Tool Panel -->
<div class="panel main-panel">
  <input
    bind:this={fileInputEl}
    type="file"
    accept="video/*,audio/*,.mp4,.webm,.mov,.mkv,.avi,.flv,.wmv,.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus"
    class="sr-only"
    onchange={onFileInputChange}
  />

  {#if !sourceFile}
    <div
      class="dropzone"
      class:drag-over={isDragOver}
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
      ondrop={onDrop}
    >
      <div class="dropzone-icon">
        <Icon name="upload" size={28} />
      </div>
      <div class="dropzone-title">{t("media.dropTitle")}</div>
      <div class="dropzone-sub">{t("media.dropSub")}</div>
    </div>
  {:else}
    <!-- Source File Header -->
    <div class="toolbar source-toolbar">
      <div class="segmented">
        <button
          type="button"
          class:active={params.state.mode === "convert"}
          onclick={() => selectMode("convert")}
          disabled={processing || probing}
        >
          {t("media.modeConvert")}
        </button>
        <button
          type="button"
          class:active={params.state.mode === "trim"}
          onclick={() => selectMode("trim")}
          disabled={processing || probing}
        >
          {t("media.modeTrim")}
        </button>
        <button
          type="button"
          class:active={params.state.mode === "split"}
          onclick={() => selectMode("split")}
          disabled={processing || probing}
        >
          {t("media.modeSplit")}
        </button>
        <button
          type="button"
          class:active={params.state.mode === "info"}
          onclick={() => selectMode("info")}
          disabled={processing || probing}
        >
          {t("media.modeInfo")}
        </button>
      </div>

      <div class="toolbar-spacer"></div>

      <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()} disabled={processing || probing}>
        <Icon name="upload" size={14} />
        <span>{t("media.changeFile")}</span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={resetFile} disabled={processing || probing}>
        <Icon name="trash" size={14} />
        <span>{t("common.clear")}</span>
      </button>
    </div>

    {#if params.state.mode === "info"}
      <!-- MediaInfo Tab -->
      <div class="mediainfo-panel">
        <div class="media-meta">
          <span class="badge badge-primary">{mediaKind === "video" ? t("media.typeVideo") : t("media.typeAudio")}</span>
          <span class="file-name mono" title={sourceFile.name}>{sourceFile.name}</span>
          <span class="badge">{formatBytes(sourceFile.size)}</span>
          {#if mediaDuration > 0}
            <span class="badge mono">{formatTime(mediaDuration)}</span>
          {/if}
          {#if mediaDims.w > 0}
            <span class="badge mono">{mediaDims.w}×{mediaDims.h}</span>
          {/if}
        </div>

        {#if probing}
          <div class="mediainfo-empty">
            <div class="spinner"></div>
            <span>{t("media.infoProbing")}</span>
          </div>
        {:else if mediaInfoSections.length === 0}
          <div class="mediainfo-empty">
            <p class="mediainfo-empty-hint">{t("media.infoPrompt")}</p>
            <button type="button" class="btn btn-primary" onclick={runMediaInfoProbe} disabled={processing || probing}>
              <Icon name="file-text" size={15} />
              <span>{t("media.infoAnalyze")}</span>
            </button>
          </div>
        {:else}
          <div class="toolbar mediainfo-toolbar">
            <div class="segmented">
              <button
                type="button"
                class:active={infoView === "structured"}
                onclick={() => (infoView = "structured")}
              >
                {t("media.infoViewStructured")}
              </button>
              <button type="button" class:active={infoView === "text"} onclick={() => (infoView = "text")}>
                {t("media.infoViewText")}
              </button>
              <button type="button" class:active={infoView === "json"} onclick={() => (infoView = "json")}>
                JSON
              </button>
            </div>

            <div class="toolbar-spacer"></div>

            <CopyButton
              text={activeInfoCopyText}
              label={infoView === "json" ? t("media.infoCopyJson") : t("media.infoCopyText")}
              variant="primary"
            />
            <button type="button" class="btn btn-sm" onclick={downloadMediaInfoText}>
              <Icon name="download" size={14} />
              <span>{t("common.download")}</span>
            </button>
            <button type="button" class="btn btn-sm btn-ghost" onclick={runMediaInfoProbe} disabled={probing}>
              <Icon name="refresh" size={14} />
              <span>{t("media.infoRefresh")}</span>
            </button>
          </div>

          {#if infoView === "structured"}
            <div class="mediainfo-sections">
              {#each mediaInfoSections as sec (sec.title)}
                <div class="mediainfo-card">
                  <div class="mediainfo-card-head">
                    <span class="mediainfo-card-title">{sec.title}</span>
                    <span class="badge">{sec.fields.length}</span>
                  </div>
                  <table class="kv-table mediainfo-table">
                    <tbody>
                      {#each sec.fields as field (field.label + field.value)}
                        <tr>
                          <th>{field.label}</th>
                          <td class="mono">{field.value}</td>
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/each}
            </div>
          {:else if infoView === "text"}
            <pre class="mediainfo-pre mono">{mediaInfoText}</pre>
          {:else}
            <pre class="mediainfo-pre mono">{probeRawJson}</pre>
          {/if}
        {/if}

        {#if probeError}
          <div class="alert alert-error">{probeError}</div>
        {/if}
      </div>
    {:else}
    <!-- Workspace Split Grid -->
    <div class="workspace-grid">
      <!-- Left: Media Preview & Timeline -->
      <div class="preview-col">
        <div class="media-meta">
          <span class="badge badge-primary">{mediaKind === "video" ? t("media.typeVideo") : t("media.typeAudio")}</span>
          <span class="file-name mono" title={sourceFile.name}>{sourceFile.name}</span>
          <span class="badge">{formatBytes(sourceFile.size)}</span>
          {#if mediaDuration > 0}
            <span class="badge mono">{formatTime(mediaDuration)}</span>
          {/if}
          {#if mediaDims.w > 0}
            <span class="badge mono">{mediaDims.w}×{mediaDims.h}</span>
          {/if}
        </div>

        <div class="player-box" class:audio-box={mediaKind === "audio"}>
          {#if mediaKind === "video"}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video
              bind:this={mediaEl}
              src={sourceUrl}
              controls
              playsinline
              class="media-player"
              onloadedmetadata={onLoadedMetadata}
              ontimeupdate={onTimeUpdate}
              onplay={() => (isPlaying = true)}
              onpause={() => {
                isPlaying = false;
                previewingRange = false;
              }}
            ></video>
          {:else}
            <div class="audio-visual">
              <Icon name="volume-2" size={32} />
              <div class="audio-title">{sourceFile.name}</div>
            </div>
            <audio
              bind:this={mediaEl}
              src={sourceUrl}
              controls
              class="audio-player"
              onloadedmetadata={onLoadedMetadata}
              ontimeupdate={onTimeUpdate}
              onplay={() => (isPlaying = true)}
              onpause={() => {
                isPlaying = false;
                previewingRange = false;
              }}
            ></audio>
          {/if}
        </div>

        <!-- Interactive Timeline (Trim / Split) -->
        {#if mediaDuration > 0 && (params.state.mode === "trim" || params.state.mode === "split")}
          <div class="timeline-card">
            <div class="timeline-header">
              <span class="field-label">
                {params.state.mode === "trim" ? t("media.trimTimeline") : t("media.splitTimeline")}
              </span>
              <span class="mono time-readout">
                {formatTime(currentTime)} / {formatTime(mediaDuration)}
              </span>
            </div>

            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="timeline-track" bind:this={timelineEl} onclick={onTimelineClick}>
              {#if params.state.mode === "trim"}
                <div
                  class="timeline-selection"
                  style:left="{trimStartPct}%"
                  style:width="{Math.max(0.5, trimEndPct - trimStartPct)}%"
                ></div>
                <button
                  type="button"
                  class="timeline-handle handle-start"
                  style:left="{trimStartPct}%"
                  aria-label={t("media.startTime")}
                  onpointerdown={(e) => onHandlePointerDown("start", e)}
                  onpointermove={onHandlePointerMove}
                  onpointerup={onHandlePointerUp}
                  onpointercancel={onHandlePointerUp}
                ></button>
                <button
                  type="button"
                  class="timeline-handle handle-end"
                  style:left="{trimEndPct}%"
                  aria-label={t("media.endTime")}
                  onpointerdown={(e) => onHandlePointerDown("end", e)}
                  onpointermove={onHandlePointerMove}
                  onpointerup={onHandlePointerUp}
                  onpointercancel={onHandlePointerUp}
                ></button>
              {:else}
                {#each splitSegments as seg, idx (seg.index)}
                  {@const leftPct = (seg.start / mediaDuration) * 100}
                  {@const widthPct = ((seg.end - seg.start) / mediaDuration) * 100}
                  <div
                    class="timeline-seg"
                    class:alt={idx % 2 === 1}
                    style:left="{leftPct}%"
                    style:width="{widthPct}%"
                    title={`#${seg.index}: ${formatTime(seg.start)} - ${formatTime(seg.end)}`}
                  >
                    {#if widthPct > 8}
                      <span class="seg-label">#{seg.index}</span>
                    {/if}
                  </div>
                {/each}
              {/if}

              <div class="timeline-playhead" style:left="{playheadPct}%"></div>
            </div>

            {#if params.state.mode === "trim"}
              <div class="timeline-footer">
                <span class="badge badge-primary mono">
                  {t("media.selectedDuration")}: {formatTime(trimDuration)}
                </span>
                <button type="button" class="btn btn-sm" onclick={previewTrimRange}>
                  <Icon name={previewingRange && isPlaying ? "square" : "play"} size={12} />
                  <span>{previewingRange && isPlaying ? t("media.stopPreview") : t("media.previewRange")}</span>
                </button>
              </div>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Right: Operation Options -->
      <div class="controls-col">
        {#if params.state.mode === "convert"}
          <div class="options-stack">
            <div class="field-group">
              <label class="field-label" for="media-format">{t("media.outputFormat")}</label>
              <select id="media-format" class="select" bind:value={params.state.format} disabled={processing}>
                {#if mediaKind === "video"}
                  <optgroup label={t("media.groupVideo")}>
                    {#each availableFormats.filter((f) => f.kind === "video" || f.kind === "image") as fmt (fmt.id)}
                      <option value={fmt.id}>{fmt.label}</option>
                    {/each}
                  </optgroup>
                {/if}
                <optgroup label={t("media.groupAudio")}>
                  {#each availableFormats.filter((f) => f.kind === "audio") as fmt (fmt.id)}
                    <option value={fmt.id}>{fmt.label}</option>
                  {/each}
                </optgroup>
              </select>
            </div>

            {#if selectedFormat.kind === "video"}
              <label class="checkbox-label">
                <input type="checkbox" bind:checked={streamCopy} disabled={processing} />
                <span>{t("media.streamCopy")}</span>
              </label>

              {#if !streamCopy}
                <div class="option-row">
                  <div class="field-group">
                    <label class="field-label" for="media-quality">{t("media.quality")}</label>
                    <select id="media-quality" class="select" bind:value={params.state.quality} disabled={processing}>
                      <option value="high">{t("media.qualityHigh")}</option>
                      <option value="balanced">{t("media.qualityBalanced")}</option>
                      <option value="compact">{t("media.qualityCompact")}</option>
                    </select>
                  </div>

                  <div class="field-group">
                    <label class="field-label" for="media-res">{t("media.resolution")}</label>
                    <select id="media-res" class="select" bind:value={params.state.resolution} disabled={processing}>
                      <option value="original">{t("media.resOriginal")}</option>
                      <option value="1080">1080p</option>
                      <option value="720">720p</option>
                      <option value="480">480p</option>
                      <option value="360">360p</option>
                    </select>
                  </div>
                </div>

                <div class="field-group">
                  <label class="field-label" for="media-abitrate">{t("media.audioTrack")}</label>
                  <select
                    id="media-abitrate"
                    class="select"
                    bind:value={params.state.audioBitrate}
                    disabled={processing}
                  >
                    <option value="320k">320 kbps</option>
                    <option value="192k">192 kbps ({t("media.recommended")})</option>
                    <option value="128k">128 kbps</option>
                    <option value="96k">96 kbps</option>
                    <option value="mute">{t("media.removeAudio")}</option>
                  </select>
                </div>
              {/if}
            {:else if selectedFormat.kind === "image"}
              <div class="option-row">
                <div class="field-group">
                  <label class="field-label" for="gif-fps">{t("media.gifFps")}</label>
                  <select id="gif-fps" class="select" bind:value={gifFps} disabled={processing}>
                    <option value={8}>8 fps</option>
                    <option value={12}>12 fps</option>
                    <option value={15}>15 fps</option>
                    <option value={20}>20 fps</option>
                  </select>
                </div>
                <div class="field-group">
                  <label class="field-label" for="gif-width">{t("media.gifWidth")}</label>
                  <select id="gif-width" class="select" bind:value={gifWidth} disabled={processing}>
                    <option value={320}>320 px</option>
                    <option value={480}>480 px</option>
                    <option value={640}>640 px</option>
                    <option value={0}>{t("media.resOriginal")}</option>
                  </select>
                </div>
              </div>
            {:else if !selectedFormat.losslessAudio}
              <div class="field-group">
                <label class="field-label" for="media-audio-br">{t("media.audioBitrate")}</label>
                <select
                  id="media-audio-br"
                  class="select"
                  bind:value={params.state.audioBitrate}
                  disabled={processing}
                >
                  <option value="320k">320 kbps</option>
                  <option value="192k">192 kbps ({t("media.recommended")})</option>
                  <option value="128k">128 kbps</option>
                  <option value="96k">96 kbps</option>
                </select>
              </div>
            {/if}
          </div>
        {:else if params.state.mode === "trim"}
          <div class="options-stack">
            <div class="option-row">
              <div class="field-group">
                <div class="field-header">
                  <label class="field-label" for="trim-start">{t("media.startTime")}</label>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    onclick={() => updateTrimStart(currentTime)}
                    disabled={processing || mediaDuration <= 0}
                  >
                    {t("media.setCurrent")}
                  </button>
                </div>
                <input
                  id="trim-start"
                  type="text"
                  class="input mono"
                  bind:value={trimStartText}
                  onblur={commitTrimStartText}
                  onkeydown={(e) => e.key === "Enter" && commitTrimStartText()}
                  disabled={processing}
                />
              </div>

              <div class="field-group">
                <div class="field-header">
                  <label class="field-label" for="trim-end">{t("media.endTime")}</label>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    onclick={() => updateTrimEnd(currentTime)}
                    disabled={processing || mediaDuration <= 0}
                  >
                    {t("media.setCurrent")}
                  </button>
                </div>
                <input
                  id="trim-end"
                  type="text"
                  class="input mono"
                  bind:value={trimEndText}
                  onblur={commitTrimEndText}
                  onkeydown={(e) => e.key === "Enter" && commitTrimEndText()}
                  disabled={processing}
                />
              </div>
            </div>

            <label class="checkbox-label">
              <input type="checkbox" bind:checked={trimFastCopy} disabled={processing} />
              <span>{t("media.fastCopyMode")}</span>
            </label>
            <p class="option-note">
              {trimFastCopy ? t("media.fastCopyHint") : t("media.reencodeTrimHint")}
            </p>

            {#if !trimFastCopy}
              <div class="field-group">
                <label class="field-label" for="trim-format">{t("media.outputFormat")}</label>
                <select id="trim-format" class="select" bind:value={params.state.format} disabled={processing}>
                  {#each availableFormats as fmt (fmt.id)}
                    <option value={fmt.id}>{fmt.label}</option>
                  {/each}
                </select>
              </div>
            {/if}
          </div>
        {:else}
          <!-- Split Mode -->
          <div class="options-stack">
            <div class="segmented full-width">
              <button
                type="button"
                class:active={splitStrategy === "duration"}
                onclick={() => (splitStrategy = "duration")}
                disabled={processing}
              >
                {t("media.splitByDuration")}
              </button>
              <button
                type="button"
                class:active={splitStrategy === "points"}
                onclick={() => (splitStrategy = "points")}
                disabled={processing}
              >
                {t("media.splitByPoints")}
              </button>
            </div>

            {#if splitStrategy === "duration"}
              <div class="field-group">
                <label class="field-label" for="split-chunk">{t("media.segmentDurationSec")}</label>
                <div class="inline-row">
                  <input
                    id="split-chunk"
                    type="number"
                    min="1"
                    max="3600"
                    class="input mono"
                    bind:value={splitChunkSec}
                    disabled={processing}
                  />
                  <div class="preset-chips">
                    {#each [15, 30, 60, 120] as sec (sec)}
                      <button
                        type="button"
                        class="btn btn-sm"
                        class:btn-primary={splitChunkSec === sec}
                        onclick={() => (splitChunkSec = sec)}
                        disabled={processing}
                      >
                        {sec}s
                      </button>
                    {/each}
                  </div>
                </div>
              </div>
            {:else}
              <div class="field-group">
                <span class="field-label">{t("media.splitPointsLabel")}</span>
                <div class="inline-row">
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={addSplitPointAtCurrent}
                    disabled={processing || mediaDuration <= 0}
                  >
                    <Icon name="scissors" size={14} />
                    <span>{t("media.addAtCurrent", { time: formatTime(currentTime) })}</span>
                  </button>
                </div>
                <div class="inline-row">
                  <input
                    type="text"
                    class="input mono"
                    placeholder="00:15.0"
                    bind:value={splitPointInput}
                    onkeydown={(e) => e.key === "Enter" && addSplitPointFromInput()}
                    disabled={processing}
                  />
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={addSplitPointFromInput}
                    disabled={processing || !splitPointInput.trim()}
                  >
                    {t("media.addPoint")}
                  </button>
                </div>

                {#if splitPoints.length > 0}
                  <div class="point-chips">
                    {#each splitPoints as pt, idx (pt)}
                      <span class="badge mono point-chip">
                        {formatTime(pt)}
                        <button
                          type="button"
                          class="chip-remove"
                          aria-label={t("common.delete")}
                          onclick={() => removeSplitPoint(idx)}
                          disabled={processing}
                        >
                          ×
                        </button>
                      </span>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}

            <label class="checkbox-label">
              <input type="checkbox" bind:checked={splitFastCopy} disabled={processing} />
              <span>{t("media.fastCopyMode")}</span>
            </label>

            {#if !splitFastCopy}
              <div class="field-group">
                <label class="field-label" for="split-format">{t("media.outputFormat")}</label>
                <select id="split-format" class="select" bind:value={params.state.format} disabled={processing}>
                  {#each availableFormats as fmt (fmt.id)}
                    <option value={fmt.id}>{fmt.label}</option>
                  {/each}
                </select>
              </div>
            {/if}

            {#if splitSegments.length > 0}
              <div class="segment-preview">
                <div class="field-label">
                  {t("media.segmentsPreview", { count: splitSegments.length })}
                </div>
                <div class="segment-list">
                  {#each splitSegments.slice(0, 12) as seg (seg.index)}
                    <div class="segment-row mono">
                      <span>#{String(seg.index).padStart(2, "0")}</span>
                      <span>{formatTime(seg.start)} → {formatTime(seg.end)}</span>
                      <span class="seg-dur">{formatTime(seg.end - seg.start)}</span>
                    </div>
                  {/each}
                  {#if splitSegments.length > 12}
                    <div class="segment-more">+{splitSegments.length - 12} ...</div>
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        {/if}

        <!-- Action Bar -->
        <div class="action-box">
          {#if commandPreview}
            <div class="cmd-preview mono" title={commandPreview}>{commandPreview}</div>
          {/if}

          <div class="action-buttons">
            <button
              type="button"
              class="btn btn-primary run-btn"
              onclick={runProcessing}
              disabled={processing || (params.state.mode === "split" && splitSegments.length === 0)}
            >
              <Icon name={params.state.mode === "convert" ? "film" : "scissors"} size={16} />
              <span>
                {#if processing}
                  {processStatus || t("media.statusProcessing")} ({processProgress}%)
                {:else if params.state.mode === "convert"}
                  {t("media.startConvert")}
                {:else if params.state.mode === "trim"}
                  {t("media.startTrim")}
                {:else}
                  {t("media.startSplit", { count: splitSegments.length })}
                {/if}
              </span>
            </button>

            {#if processing}
              <button type="button" class="btn btn-danger" onclick={handleCancelProcess} disabled={cancelling}>
                {t("media.cancel")}
              </button>
            {/if}
          </div>

          {#if processing}
            <div class="process-progress">
              <div class="progress-track">
                <div class="progress-fill" style:width="{Math.max(3, processProgress)}%"></div>
              </div>
              <div class="progress-meta mono">
                <span>{processStatus}</span>
                <span>{processProgress}% · {(elapsedMs / 1000).toFixed(1)}s</span>
              </div>
            </div>
          {/if}
        </div>
      </div>
    </div>
    {/if}

    {#if errorMsg}
      <div class="alert alert-error">{errorMsg}</div>
    {/if}

    <!-- Outputs Section -->
    {#if outputs.length > 0}
      <div class="outputs-section">
        <div class="outputs-header">
          <div class="outputs-title">
            <Icon name="check" size={16} />
            <span>{t("media.outputReady", { count: outputs.length })}</span>
          </div>
          {#if outputs.length > 1}
            <button type="button" class="btn btn-sm btn-primary" onclick={downloadAllOutputs}>
              <Icon name="download" size={14} />
              <span>{t("media.downloadAll")}</span>
            </button>
          {/if}
        </div>

        <div class="outputs-grid">
          {#each outputs as item (item.id)}
            <div class="output-card">
              <div class="output-card-head">
                <span class="mono output-name" title={item.name}>{item.name}</span>
                <div class="output-badges">
                  <span class="badge">{formatBytes(item.size)}</span>
                  {#if item.durationSec}
                    <span class="badge mono">{formatTime(item.durationSec)}</span>
                  {/if}
                </div>
              </div>

              {#if item.kind === "video"}
                <!-- svelte-ignore a11y_media_has_caption -->
                <video src={item.url} controls playsinline class="output-media"></video>
              {:else if item.kind === "image"}
                <img src={item.url} alt={item.name} class="output-media output-gif" />
              {:else}
                <audio src={item.url} controls class="output-audio"></audio>
              {/if}

              <div class="output-card-actions">
                <button type="button" class="btn btn-sm btn-primary" onclick={() => downloadItem(item)}>
                  <Icon name="download" size={14} />
                  <span>{t("common.download")}</span>
                </button>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Collapsible FFmpeg Logs -->
    {#if logs.length > 0 || commandHistory.length > 0}
      <div class="logs-section">
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showLogs = !showLogs)}>
          <Icon name="chevron-down" size={14} />
          <span>{showLogs ? t("media.hideLogs") : t("media.showLogs")} ({logs.length})</span>
        </button>

        {#if showLogs}
          <pre class="logs-box mono">{commandHistory.map((c) => `$ ${c}`).join("\n")}{commandHistory.length ? "\n\n" : ""}{logs.join("\n")}</pre>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    border: 0;
  }

  .engine-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 14px;
    margin-bottom: 14px;
    padding: 12px 16px;
  }

  .engine-info {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .engine-title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .engine-title {
    font-weight: 600;
    font-size: 13px;
  }

  .engine-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .engine-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .engine-progress-track {
    width: 100%;
    height: 5px;
    background: var(--bg-subtle);
    border-radius: 999px;
    overflow: hidden;
  }

  .engine-progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.2s ease;
  }

  .main-panel {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .dropzone {
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    padding: 48px 20px;
    text-align: center;
    cursor: pointer;
    background: var(--bg);
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .dropzone:hover,
  .dropzone.drag-over {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .dropzone-icon {
    width: 52px;
    height: 52px;
    margin: 0 auto 12px;
    border-radius: 12px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .dropzone-title {
    font-weight: 600;
    font-size: 15px;
    margin-bottom: 4px;
  }

  .dropzone-sub {
    font-size: 12px;
    color: var(--text-muted);
  }

  .source-toolbar {
    margin-bottom: 0;
  }

  .workspace-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }

  @media (max-width: 900px) {
    .workspace-grid {
      grid-template-columns: 1fr;
    }
  }

  .preview-col,
  .controls-col {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .media-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .file-name {
    font-size: 13px;
    font-weight: 500;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .player-box {
    background: #0b1120;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }

  .player-box.audio-box {
    background: var(--bg);
    padding: 24px 16px;
    gap: 14px;
  }

  .media-player {
    width: 100%;
    max-height: 360px;
    display: block;
    background: #000;
  }

  .audio-visual {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    color: var(--primary);
  }

  .audio-title {
    font-size: 13px;
    color: var(--text-secondary);
    word-break: break-all;
    text-align: center;
  }

  .audio-player {
    width: 100%;
  }

  .timeline-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .timeline-header,
  .timeline-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .time-readout {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .timeline-track {
    position: relative;
    height: 32px;
    background: var(--bg-subtle);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    cursor: pointer;
    user-select: none;
    touch-action: none;
  }

  .timeline-selection {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--primary) 28%, transparent);
    border-top: 2px solid var(--primary);
    border-bottom: 2px solid var(--primary);
    pointer-events: none;
  }

  .timeline-handle {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 14px;
    margin-left: -7px;
    border-radius: 4px;
    background: var(--primary);
    border: 2px solid var(--bg-elevated);
    box-shadow: var(--shadow-sm);
    cursor: ew-resize;
    padding: 0;
    z-index: 3;
  }

  .timeline-seg {
    position: absolute;
    top: 0;
    bottom: 0;
    background: color-mix(in srgb, var(--primary) 20%, transparent);
    border-right: 1px solid var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    pointer-events: none;
  }

  .timeline-seg.alt {
    background: color-mix(in srgb, var(--success) 18%, transparent);
  }

  .seg-label {
    font-size: 10px;
    font-weight: 600;
    color: var(--text);
  }

  .timeline-playhead {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 2px;
    background: var(--danger);
    pointer-events: none;
    z-index: 4;
  }

  .options-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
  }

  .option-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  @media (max-width: 520px) {
    .option-row {
      grid-template-columns: 1fr;
    }
  }

  .option-note {
    margin: -4px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .segmented.full-width {
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
  }

  .inline-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .inline-row .input {
    flex: 1;
    min-width: 90px;
  }

  .preset-chips,
  .point-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .point-chip {
    padding-right: 4px;
  }

  .chip-remove {
    border: none;
    background: transparent;
    color: inherit;
    font-size: 14px;
    line-height: 1;
    padding: 0 3px;
    opacity: 0.7;
  }

  .chip-remove:hover {
    opacity: 1;
    color: var(--danger);
  }

  .segment-preview {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .segment-list {
    max-height: 150px;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
  }

  .segment-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 5px 9px;
    font-size: 12px;
    border-bottom: 1px solid var(--border);
  }

  .segment-row:last-child {
    border-bottom: none;
  }

  .seg-dur {
    color: var(--text-muted);
  }

  .segment-more {
    padding: 5px 9px;
    font-size: 12px;
    color: var(--text-muted);
    text-align: center;
  }

  .action-box {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .cmd-preview {
    font-size: 11px;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 7px 10px;
    overflow-x: auto;
    white-space: nowrap;
  }

  .action-buttons {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .run-btn {
    flex: 1;
    padding: 10px 14px;
    font-size: 14px;
  }

  .process-progress {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .progress-track {
    width: 100%;
    height: 8px;
    background: var(--bg-subtle);
    border-radius: 999px;
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.2s ease;
  }

  .progress-meta {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-muted);
  }

  .outputs-section {
    border-top: 1px solid var(--border);
    padding-top: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .outputs-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .outputs-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--success);
  }

  .outputs-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: 12px;
  }

  .output-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .output-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .output-name {
    font-size: 12px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .output-badges {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .output-media {
    width: 100%;
    max-height: 220px;
    border-radius: var(--radius-sm);
    background: #000;
    object-fit: contain;
  }

  .output-gif {
    background: var(--bg-subtle);
  }

  .output-audio {
    width: 100%;
  }

  .output-card-actions {
    display: flex;
    justify-content: flex-end;
  }

  .logs-section {
    border-top: 1px solid var(--border);
    padding-top: 10px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .logs-box {
    width: 100%;
    max-height: 220px;
    overflow: auto;
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    border: 1px solid var(--border);
    font-size: 11px;
    line-height: 1.45;
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-all;
  }

  .mediainfo-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .mediainfo-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 36px 20px;
    background: var(--bg);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-md);
    text-align: center;
    color: var(--text-secondary);
  }

  .mediainfo-empty-hint {
    margin: 0;
    font-size: 13px;
    color: var(--text-muted);
    max-width: 480px;
  }

  .mediainfo-toolbar {
    margin-bottom: 0;
  }

  .mediainfo-sections {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    gap: 12px;
    align-items: start;
  }

  @media (max-width: 520px) {
    .mediainfo-sections {
      grid-template-columns: 1fr;
    }
  }

  .mediainfo-card {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .mediainfo-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .mediainfo-card-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .mediainfo-table th {
    width: 40%;
    white-space: nowrap;
    background: transparent;
  }

  .mediainfo-table tr:last-child th,
  .mediainfo-table tr:last-child td {
    border-bottom: none;
  }

  .mediainfo-pre {
    margin: 0;
    padding: 14px 16px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    font-size: 12px;
    line-height: 1.55;
    color: var(--text);
    overflow-x: auto;
    max-height: 560px;
    overflow-y: auto;
    white-space: pre;
  }

  .spinner {
    width: 18px;
    height: 18px;
    border: 2px solid var(--border-strong);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>

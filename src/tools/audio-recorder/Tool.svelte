<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import {
    downsamplePeaks,
    encodeBlobToWav,
    extensionForMimeType,
    extractPeaksFromBlob,
    formatDuration,
    formatPreciseDuration,
    getSupportedAudioFormats,
    sanitizeFileName,
    shortLabelForMimeType,
    supportsMediaRecorder,
    triggerBlobDownload,
    type AudioFormatOption,
  } from "./audio-formats";
  import {
    getRecordingRecord,
    listRecordingRecords,
    loadRecorderSettings,
    readRecordingBlob,
    saveNewRecording,
    saveRecorderSettings,
    supportsOpfs,
    updateRecordingRecord,
    type RecorderSettings,
    type RecordingRecord,
  } from "./recorder-storage";

  const TOOL_ID = "audio-recorder";
  const BITRATE_OPTIONS = [64000, 128000, 192000, 256000];
  const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

  type RecorderState = "idle" | "recording" | "paused" | "saving";

  const mediaSupported = supportsMediaRecorder();
  const opfsSupported = supportsOpfs();
  const supportedFormats: AudioFormatOption[] = getSupportedAudioFormats();

  // Settings & devices
  let settings = $state<RecorderSettings>(loadRecorderSettings());
  let settingsOpen = $state(false);
  let audioDevices = $state<MediaDeviceInfo[]>([]);
  let selectedDeviceId = $state("");

  // Recording state
  let recorderState = $state<RecorderState>("idle");
  let elapsedMs = $state(0);
  let liveBytes = $state(0);
  let activeMimeType = $state("");
  let inputLevel = $state(0);
  let errorMsg = $state("");
  let toastMsg = $state("");

  // Saved recordings list & active playback
  let recordings = $state<RecordingRecord[]>([]);
  let loadingList = $state(true);
  let activeRecord = $state<RecordingRecord | null>(null);
  let activeBlob = $state<Blob | null>(null);
  let activeAudioUrl = $state<string | null>(null);
  let loadingPlayback = $state(false);

  // Audio player state
  let audioEl: HTMLAudioElement | undefined = $state();
  let isPlaying = $state(false);
  let currentTimeSec = $state(0);
  let durationSec = $state(0);
  let playbackRate = $state(1);
  let exportingWav = $state(false);
  let isScrubbing = $state(false);

  // Inline title rename
  let editingTitle = $state(false);
  let titleDraft = $state("");
  let titleInputEl: HTMLInputElement | undefined = $state();

  // Canvases
  let liveCanvasEl: HTMLCanvasElement | undefined = $state();
  let playbackCanvasEl: HTMLCanvasElement | undefined = $state();

  // Non-reactive runtime handles
  let mediaStream: MediaStream | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let recordedChunks: Blob[] = [];
  let discardOnStop = false;
  let audioCtx: AudioContext | null = null;
  let analyserNode: AnalyserNode | null = null;
  let timeDomainBuf: Uint8Array<ArrayBuffer> | null = null;
  let animFrameId: number | null = null;
  let lastSamplePerf = 0;
  let accumulatedMs = 0;
  let segmentStartPerf = 0;
  let liveSamples: number[] = [];
  let recordedPeaks: number[] = [];
  let currentSampleRate: number | undefined = undefined;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let liveResizeObserver: ResizeObserver | null = null;
  let playbackResizeObserver: ResizeObserver | null = null;
  let isMounted = false;
  let lastHistorySignature = "";

  // Derived values
  let toolHistoryEntries = $derived(historyStore.forTool(TOOL_ID));
  let isViewingPlayback = $derived(activeRecord !== null && recorderState === "idle");
  let effectiveDurationSec = $derived.by(() => {
    if (Number.isFinite(durationSec) && durationSec > 0) return durationSec;
    if (activeRecord && activeRecord.durationMs > 0) return activeRecord.durationMs / 1000;
    return 0;
  });
  let playbackProgress = $derived(
    effectiveDurationSec > 0 ? Math.max(0, Math.min(1, currentTimeSec / effectiveDurationSec)) : 0,
  );
  let totalStoredBytes = $derived(recordings.reduce((sum, r) => sum + r.fileSize, 0));

  function showToast(msg: string) {
    toastMsg = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = "";
    }, 2600);
  }

  function updateSettings(patch: Partial<RecorderSettings>) {
    settings = { ...settings, ...patch };
    saveRecorderSettings(settings);
  }

  function buildDefaultTitle(ts: number): string {
    const d = new Date(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    const sec = String(d.getSeconds()).padStart(2, "0");
    const prefix = i18n.locale === "zh-CN" ? "录音" : "Recording";
    return `${prefix} ${yyyy}-${mm}-${dd} ${hh}:${min}:${sec}`;
  }

  function formatDateTime(ts: number): string {
    try {
      return new Intl.DateTimeFormat(i18n.locale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ts));
    } catch {
      return new Date(ts).toLocaleString();
    }
  }

  async function syncRecordToHistory(record: RecordingRecord) {
    const storageTag = record.storageMode === "opfs" ? "OPFS" : "IndexedDB";
    const fmt = shortLabelForMimeType(record.mimeType);
    await historyStore.upsert({
      id: record.id,
      toolId: TOOL_ID,
      timestamp: record.createdAt,
      summary: record.title,
      inputPreview: `${formatDuration(record.durationMs)} · ${fmt} · ${formatByteSize(record.fileSize)} · ${storageTag}`,
      outputPreview: formatDateTime(record.createdAt),
      params: { recId: record.id },
    });
  }

  async function refreshRecordings() {
    recordings = await listRecordingRecords();
  }

  async function enumerateAudioInputs() {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      audioDevices = devices.filter((d) => d.kind === "audioinput");
      if (selectedDeviceId && !audioDevices.some((d) => d.deviceId === selectedDeviceId)) {
        selectedDeviceId = "";
      }
    } catch {
      // Ignore enumeration errors
    }
  }

  function resolvePreferredMimeType(): string {
    if (settings.preferredMimeType && MediaRecorder.isTypeSupported(settings.preferredMimeType)) {
      return settings.preferredMimeType;
    }
    if (supportedFormats.length > 0) {
      return supportedFormats[0].mimeType;
    }
    return "";
  }

  function cleanupAudioStream() {
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyserNode = null;
    timeDomainBuf = null;
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      mediaStream = null;
    }
    inputLevel = 0;
  }

  function revokeActiveAudioUrl() {
    if (activeAudioUrl) {
      URL.revokeObjectURL(activeAudioUrl);
      activeAudioUrl = null;
    }
  }

  function formatMicError(err: unknown): string {
    if (err instanceof DOMException) {
      if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
        return t("recorder.errPermission");
      }
      if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
        return t("recorder.errNoMic");
      }
      if (err.name === "NotReadableError" || err.name === "TrackStartError") {
        return t("recorder.errMicBusy");
      }
    }
    return err instanceof Error ? err.message : String(err);
  }

  async function startRecording() {
    if (!mediaSupported) {
      errorMsg = t("recorder.errUnsupported");
      return;
    }
    if (recorderState !== "idle") return;

    errorMsg = "";
    stopPlayback();
    activeRecord = null;
    activeBlob = null;
    revokeActiveAudioUrl();
    router.replaceQuery({});

    try {
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: settings.echoCancellation,
        noiseSuppression: settings.noiseSuppression,
        autoGainControl: settings.autoGainControl,
      };
      if (selectedDeviceId) {
        audioConstraints.deviceId = { exact: selectedDeviceId };
      }

      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      void enumerateAudioInputs();

      const chosenMime = resolvePreferredMimeType();
      const options: MediaRecorderOptions = {};
      if (chosenMime) options.mimeType = chosenMime;
      if (settings.audioBitsPerSecond > 0) {
        options.audioBitsPerSecond = settings.audioBitsPerSecond;
      }

      const recorder = new MediaRecorder(mediaStream, options);
      mediaRecorder = recorder;
      activeMimeType = recorder.mimeType || chosenMime || "audio/webm";
      recordedChunks = [];
      discardOnStop = false;
      liveBytes = 0;
      accumulatedMs = 0;
      elapsedMs = 0;
      liveSamples = [];
      recordedPeaks = [];
      lastSamplePerf = 0;

      // Setup Web Audio analyser for live waveform
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        currentSampleRate = audioCtx.sampleRate;
        const source = audioCtx.createMediaStreamSource(mediaStream);
        analyserNode = audioCtx.createAnalyser();
        analyserNode.fftSize = 256;
        analyserNode.smoothingTimeConstant = 0.55;
        source.connect(analyserNode);
        timeDomainBuf = new Uint8Array(new ArrayBuffer(analyserNode.fftSize));
      } else {
        currentSampleRate = undefined;
      }

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunks.push(ev.data);
          liveBytes += ev.data.size;
        }
      };

      recorder.onerror = () => {
        errorMsg = t("recorder.errRecordingFailed");
        cleanupAudioStream();
        mediaRecorder = null;
        recorderState = "idle";
      };

      recorder.onstop = () => {
        const wasDiscarded = discardOnStop;
        const chunks = recordedChunks;
        const finalMime = recorder.mimeType || activeMimeType || "audio/webm";
        const finalDurationMs = Math.max(100, Math.round(elapsedMs));
        const peaks = downsamplePeaks(recordedPeaks, 160);
        const sampleRate = currentSampleRate;

        cleanupAudioStream();
        mediaRecorder = null;
        recordedChunks = [];

        if (wasDiscarded || chunks.length === 0) {
          recorderState = "idle";
          elapsedMs = 0;
          liveBytes = 0;
          liveSamples = [];
          recordedPeaks = [];
          if (wasDiscarded) showToast(t("recorder.discarded"));
          return;
        }

        void finalizeAndSaveRecording({
          chunks,
          mimeType: finalMime,
          durationMs: finalDurationMs,
          peaks,
          sampleRate,
        });
      };

      recorder.start(250);
      segmentStartPerf = performance.now();
      recorderState = "recording";
      await tick();
      drawLiveWaveform();
      startAnimationLoop();
    } catch (err) {
      cleanupAudioStream();
      mediaRecorder = null;
      recorderState = "idle";
      errorMsg = formatMicError(err);
    }
  }

  function pauseRecording() {
    if (!mediaRecorder || recorderState !== "recording") return;
    if (typeof mediaRecorder.pause !== "function") {
      errorMsg = t("recorder.errPauseUnsupported");
      return;
    }
    try {
      mediaRecorder.pause();
      accumulatedMs += performance.now() - segmentStartPerf;
      elapsedMs = accumulatedMs;
      recorderState = "paused";
      inputLevel = 0;
      if (animFrameId !== null) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
      drawLiveWaveform();
    } catch (err) {
      errorMsg = formatMicError(err);
    }
  }

  function resumeRecording() {
    if (!mediaRecorder || recorderState !== "paused") return;
    if (typeof mediaRecorder.resume !== "function") return;
    try {
      mediaRecorder.resume();
      segmentStartPerf = performance.now();
      recorderState = "recording";
      startAnimationLoop();
    } catch (err) {
      errorMsg = formatMicError(err);
    }
  }

  function togglePauseResume() {
    if (recorderState === "recording") {
      pauseRecording();
    } else if (recorderState === "paused") {
      resumeRecording();
    }
  }

  function stopAndSaveRecording() {
    if (!mediaRecorder || (recorderState !== "recording" && recorderState !== "paused")) return;
    if (recorderState === "recording") {
      accumulatedMs += performance.now() - segmentStartPerf;
      elapsedMs = accumulatedMs;
    }
    discardOnStop = false;
    recorderState = "saving";
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    try {
      mediaRecorder.stop();
    } catch {
      cleanupAudioStream();
      mediaRecorder = null;
      recorderState = "idle";
    }
  }

  function discardRecording() {
    if (!mediaRecorder || (recorderState !== "recording" && recorderState !== "paused")) return;
    if (elapsedMs > 3000 && !confirm(t("recorder.discardConfirm"))) {
      return;
    }
    discardOnStop = true;
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    try {
      mediaRecorder.stop();
    } catch {
      cleanupAudioStream();
      mediaRecorder = null;
      recorderState = "idle";
    }
  }

  async function finalizeAndSaveRecording(params: {
    chunks: Blob[];
    mimeType: string;
    durationMs: number;
    peaks: number[];
    sampleRate?: number;
  }) {
    try {
      const blob = new Blob(params.chunks, { type: params.mimeType });
      const ext = extensionForMimeType(params.mimeType);
      const title = buildDefaultTitle(Date.now());
      const saved = await saveNewRecording({
        title,
        blob,
        mimeType: params.mimeType,
        extension: ext,
        durationMs: params.durationMs,
        sampleRate: params.sampleRate,
        peaks: params.peaks,
      });
      await syncRecordToHistory(saved);
      await refreshRecordings();
      recorderState = "idle";
      elapsedMs = 0;
      liveBytes = 0;
      liveSamples = [];
      recordedPeaks = [];
      await openRecordingForPlayback(saved, blob);
      showToast(
        saved.storageMode === "opfs" ? t("recorder.savedOpfs") : t("recorder.savedIdb"),
      );
    } catch (err) {
      recorderState = "idle";
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function startAnimationLoop() {
    if (animFrameId !== null) cancelAnimationFrame(animFrameId);
    const loop = (now: number) => {
      if (recorderState !== "recording") {
        animFrameId = null;
        return;
      }
      elapsedMs = accumulatedMs + (now - segmentStartPerf);

      if (analyserNode && timeDomainBuf) {
        analyserNode.getByteTimeDomainData(timeDomainBuf);
        let sumSq = 0;
        for (let i = 0; i < timeDomainBuf.length; i++) {
          const normalized = (timeDomainBuf[i] - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / timeDomainBuf.length);
        // Apply gentle boost for voice visibility
        const amp = Math.min(1, Math.pow(rms * 3.4, 0.85));
        inputLevel = amp;

        if (now - lastSamplePerf >= 45) {
          lastSamplePerf = now;
          const barVal = Math.max(0.05, amp);
          liveSamples.push(barVal);
          recordedPeaks.push(barVal);
          if (liveSamples.length > 260) {
            liveSamples.shift();
          }
          drawLiveWaveform();
        }
      }
      animFrameId = requestAnimationFrame(loop);
    };
    animFrameId = requestAnimationFrame(loop);
  }

  function getCssColor(varName: string, fallback: string): string {
    if (typeof window === "undefined") return fallback;
    const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    return val || fallback;
  }

  function drawLiveWaveform() {
    const canvas = liveCanvasEl;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    const midY = h / 2;

    ctx.clearRect(0, 0, w, h);

    const borderColor = getCssColor("--border-strong", "#cbd5e1");
    const dangerColor = getCssColor("--danger", "#dc2626");
    const warningColor = getCssColor("--warning", "#d97706");

    // Center baseline
    ctx.strokeStyle = borderColor;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const barWidth = 3;
    const barGap = 3;
    const step = barWidth + barGap;
    const playheadX = w - 24;
    const maxBars = Math.floor(playheadX / step);

    if (liveSamples.length > 0) {
      const visible = liveSamples.slice(-maxBars);
      const barColor = recorderState === "paused" ? warningColor : dangerColor;
      ctx.fillStyle = barColor;
      const maxBarH = h * 0.82;

      for (let i = 0; i < visible.length; i++) {
        const sample = visible[visible.length - 1 - i];
        const x = playheadX - (i + 1) * step;
        if (x < -barWidth) break;
        const barH = Math.max(4, sample * maxBarH);
        const y = midY - barH / 2;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 2);
        ctx.fill();
      }
    }

    // Playhead indicator line
    if (recorderState === "recording" || recorderState === "paused") {
      ctx.strokeStyle = recorderState === "paused" ? warningColor : dangerColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(playheadX, 10);
      ctx.lineTo(playheadX, h - 10);
      ctx.stroke();

      ctx.fillStyle = recorderState === "paused" ? warningColor : dangerColor;
      ctx.beginPath();
      ctx.arc(playheadX, 10, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPlaybackWaveform() {
    const canvas = playbackCanvasEl;
    if (!canvas || !activeRecord) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    const midY = h / 2;

    ctx.clearRect(0, 0, w, h);

    const primaryColor = getCssColor("--primary", "#2563eb");
    const mutedColor = getCssColor("--border-strong", "#cbd5e1");

    const peaks =
      activeRecord.peaks && activeRecord.peaks.length > 0
        ? activeRecord.peaks
        : Array.from({ length: 80 }, () => 0.2);

    const padX = 8;
    const usableW = Math.max(20, w - padX * 2);
    const count = peaks.length;
    const slotW = usableW / count;
    const barW = Math.max(2, Math.min(5, slotW * 0.62));
    const maxBarH = h * 0.8;
    const progressX = padX + playbackProgress * usableW;

    for (let i = 0; i < count; i++) {
      const x = padX + i * slotW + (slotW - barW) / 2;
      const barH = Math.max(4, peaks[i] * maxBarH);
      const y = midY - barH / 2;
      ctx.fillStyle = x + barW / 2 <= progressX ? primaryColor : mutedColor;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 2);
      ctx.fill();
    }

    // Playhead line
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(progressX, 6);
    ctx.lineTo(progressX, h - 6);
    ctx.stroke();

    ctx.fillStyle = primaryColor;
    ctx.beginPath();
    ctx.arc(progressX, 6, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  async function openRecordingForPlayback(
    record: RecordingRecord,
    preloadedBlob?: Blob,
    autoplay = false,
  ) {
    if (recorderState !== "idle") return;
    errorMsg = "";
    stopPlayback();
    editingTitle = false;
    loadingPlayback = true;

    try {
      const blob = preloadedBlob ?? (await readRecordingBlob(record));
      if (!blob) {
        errorMsg = t("recorder.errFileMissing");
        loadingPlayback = false;
        return;
      }

      revokeActiveAudioUrl();
      activeRecord = record;
      activeBlob = blob;
      activeAudioUrl = URL.createObjectURL(blob);
      currentTimeSec = 0;
      durationSec = record.durationMs / 1000;
      isPlaying = false;
      router.replaceQuery({ recId: record.id });

      await tick();
      if (audioEl) {
        audioEl.playbackRate = playbackRate;
        audioEl.load();
        if (autoplay) {
          try {
            await audioEl.play();
          } catch (err) {
            errorMsg = err instanceof Error ? err.message : String(err);
          }
        }
      }
      drawPlaybackWaveform();

      // If peaks were empty (e.g. AudioContext unavailable during recording), decode them lazily
      if (!record.peaks || record.peaks.length === 0) {
        void extractPeaksFromBlob(blob, 140).then(async (decodedPeaks) => {
          if (decodedPeaks.length > 0 && activeRecord?.id === record.id) {
            const updated = await updateRecordingRecord(record.id, { peaks: decodedPeaks });
            if (updated && activeRecord?.id === record.id) {
              activeRecord = updated;
              await refreshRecordings();
              drawPlaybackWaveform();
            }
          }
        });
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      loadingPlayback = false;
    }
  }

  function closePlayback() {
    stopPlayback();
    activeRecord = null;
    activeBlob = null;
    revokeActiveAudioUrl();
    editingTitle = false;
    currentTimeSec = 0;
    durationSec = 0;
    router.replaceQuery({});
  }

  function stopPlayback() {
    if (audioEl) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    isPlaying = false;
    currentTimeSec = 0;
  }

  async function togglePlayPause() {
    if (!audioEl || !activeAudioUrl) return;
    if (audioEl.paused) {
      try {
        audioEl.playbackRate = playbackRate;
        await audioEl.play();
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } else {
      audioEl.pause();
    }
  }

  async function handleListItemPlayClick(record: RecordingRecord) {
    if (recorderState !== "idle") return;
    if (activeRecord?.id === record.id && activeAudioUrl) {
      await togglePlayPause();
      return;
    }
    await openRecordingForPlayback(record, undefined, true);
  }

  function seekBy(deltaSec: number) {
    if (!audioEl || effectiveDurationSec <= 0) return;
    const next = Math.max(0, Math.min(effectiveDurationSec, audioEl.currentTime + deltaSec));
    audioEl.currentTime = next;
    currentTimeSec = next;
    drawPlaybackWaveform();
  }

  function seekToRatio(ratio: number) {
    if (!audioEl || effectiveDurationSec <= 0) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const next = clamped * effectiveDurationSec;
    audioEl.currentTime = next;
    currentTimeSec = next;
    drawPlaybackWaveform();
  }

  function handleWaveformPointerDown(e: PointerEvent) {
    if (!playbackCanvasEl || effectiveDurationSec <= 0) return;
    isScrubbing = true;
    playbackCanvasEl.setPointerCapture(e.pointerId);
    const rect = playbackCanvasEl.getBoundingClientRect();
    const ratio = (e.clientX - rect.left - 8) / Math.max(1, rect.width - 16);
    seekToRatio(ratio);
  }

  function handleWaveformPointerMove(e: PointerEvent) {
    if (!isScrubbing || !playbackCanvasEl) return;
    const rect = playbackCanvasEl.getBoundingClientRect();
    const ratio = (e.clientX - rect.left - 8) / Math.max(1, rect.width - 16);
    seekToRatio(ratio);
  }

  function handleWaveformPointerUp(e: PointerEvent) {
    if (!isScrubbing || !playbackCanvasEl) return;
    isScrubbing = false;
    if (playbackCanvasEl.hasPointerCapture(e.pointerId)) {
      playbackCanvasEl.releasePointerCapture(e.pointerId);
    }
  }

  function cyclePlaybackSpeed() {
    const idx = SPEED_OPTIONS.indexOf(playbackRate);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    playbackRate = next;
    if (audioEl) {
      audioEl.playbackRate = next;
    }
  }

  function startRename() {
    if (!activeRecord) return;
    titleDraft = activeRecord.title;
    editingTitle = true;
    void tick().then(() => {
      titleInputEl?.focus();
      titleInputEl?.select();
    });
  }

  async function commitRename() {
    if (!activeRecord) return;
    const trimmed = titleDraft.trim();
    editingTitle = false;
    if (!trimmed || trimmed === activeRecord.title) return;
    const updated = await updateRecordingRecord(activeRecord.id, { title: trimmed });
    if (updated) {
      activeRecord = updated;
      await syncRecordToHistory(updated);
      await refreshRecordings();
      showToast(t("recorder.renamed"));
    }
  }

  async function exportOriginal(record: RecordingRecord, blobOverride?: Blob | null) {
    try {
      const blob = blobOverride ?? (await readRecordingBlob(record));
      if (!blob) {
        errorMsg = t("recorder.errFileMissing");
        return;
      }
      const ext = record.extension || extensionForMimeType(record.mimeType);
      const fileName = `${sanitizeFileName(record.title)}.${ext}`;
      triggerBlobDownload(blob, fileName);
      showToast(t("recorder.exported", { format: ext.toUpperCase() }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function exportAsWav(record: RecordingRecord, blobOverride?: Blob | null) {
    if (exportingWav) return;
    exportingWav = true;
    errorMsg = "";
    try {
      const blob = blobOverride ?? (await readRecordingBlob(record));
      if (!blob) {
        errorMsg = t("recorder.errFileMissing");
        return;
      }
      const wavBlob = await encodeBlobToWav(blob);
      const fileName = `${sanitizeFileName(record.title)}.wav`;
      triggerBlobDownload(wavBlob, fileName);
      showToast(t("recorder.exported", { format: "WAV" }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      exportingWav = false;
    }
  }

  async function handleDeleteRecording(record: RecordingRecord) {
    if (!confirm(t("recorder.deleteConfirm", { title: record.title }))) return;
    const deletingActive = activeRecord?.id === record.id;
    // historyStore.remove also deletes the OPFS file and IndexedDB record for audio-recorder
    await historyStore.remove(record.id);
    if (deletingActive) {
      closePlayback();
    }
    await refreshRecordings();
    showToast(t("recorder.deleted"));
  }

  // Keep local list & active player in sync when user deletes from the global HistoryDrawer
  $effect(() => {
    const sig = toolHistoryEntries.map((e) => `${e.id}:${e.timestamp}:${e.summary}`).join("|");
    if (!isMounted) {
      lastHistorySignature = sig;
      return;
    }
    if (sig !== lastHistorySignature) {
      lastHistorySignature = sig;
      void refreshRecordings().then(() => {
        if (activeRecord && !recordings.some((r) => r.id === activeRecord?.id)) {
          closePlayback();
        }
      });
    }
  });

  // Redraw playback waveform as currentTime or activeRecord changes
  $effect(() => {
    void activeRecord;
    void playbackProgress;
    if (playbackCanvasEl && activeRecord) {
      drawPlaybackWaveform();
    }
  });

  // Attach ResizeObservers for crisp HiDPI waveforms
  $effect(() => {
    const el = liveCanvasEl;
    if (!el) return;
    drawLiveWaveform();
    liveResizeObserver?.disconnect();
    liveResizeObserver = new ResizeObserver(() => drawLiveWaveform());
    liveResizeObserver.observe(el);
    return () => {
      liveResizeObserver?.disconnect();
      liveResizeObserver = null;
    };
  });

  $effect(() => {
    const el = playbackCanvasEl;
    if (!el) return;
    drawPlaybackWaveform();
    playbackResizeObserver?.disconnect();
    playbackResizeObserver = new ResizeObserver(() => drawPlaybackWaveform());
    playbackResizeObserver.observe(el);
    return () => {
      playbackResizeObserver?.disconnect();
      playbackResizeObserver = null;
    };
  });

  onMount(async () => {
    isMounted = true;
    await Promise.all([refreshRecordings(), enumerateAudioInputs()]);
    loadingList = false;

    const recId = router.getQueryParams().get("recId");
    if (recId) {
      const rec = await getRecordingRecord(recId);
      if (rec) {
        await openRecordingForPlayback(rec);
      }
    }
  });

  onDestroy(() => {
    isMounted = false;
    if (toastTimer) clearTimeout(toastTimer);
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      discardOnStop = true;
      try {
        mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    cleanupAudioStream();
    revokeActiveAudioUrl();
    liveResizeObserver?.disconnect();
    playbackResizeObserver?.disconnect();
  });
</script>

<div class="recorder-page">
  {#if !mediaSupported}
    <div class="alert alert-error">{t("recorder.errUnsupported")}</div>
  {/if}

  {#if errorMsg}
    <div class="alert alert-error banner-row">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  {#if toastMsg}
    <div class="toast-banner" role="status" aria-live="polite">
      <Icon name="check" size={14} />
      <span>{toastMsg}</span>
    </div>
  {/if}

  <!-- Main Stage: Player Mode OR Recorder Mode -->
  {#if isViewingPlayback && activeRecord}
    <section class="panel stage-panel player-panel">
      <div class="stage-topbar">
        <button type="button" class="btn btn-sm btn-ghost" onclick={closePlayback}>
          <Icon name="chevron-left" size={15} />
          <span>{t("recorder.newRecording")}</span>
        </button>

        <div class="stage-badges">
          <span class="badge badge-primary">{shortLabelForMimeType(activeRecord.mimeType)}</span>
          <span class="badge" title={activeRecord.storageMode === "opfs" ? t("recorder.opfsHint") : "IndexedDB"}>
            <Icon name="hard-drive" size={12} />
            <span>{activeRecord.storageMode === "opfs" ? "OPFS" : "IDB"}</span>
          </span>
        </div>
      </div>

      <!-- Editable Title -->
      <div class="player-title-row">
        {#if editingTitle}
          <form
            class="title-edit-form"
            onsubmit={(e) => {
              e.preventDefault();
              void commitRename();
            }}
          >
            <input
              bind:this={titleInputEl}
              type="text"
              class="input title-input"
              bind:value={titleDraft}
              onblur={() => void commitRename()}
              onkeydown={(e) => {
                if (e.key === "Escape") editingTitle = false;
              }}
            />
            <button type="submit" class="btn btn-sm btn-primary" aria-label={t("common.save")}>
              <Icon name="check" size={14} />
            </button>
          </form>
        {:else}
          <h2 class="player-title" title={activeRecord.title}>{activeRecord.title}</h2>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            onclick={startRename}
            title={t("recorder.rename")}
            aria-label={t("recorder.rename")}
          >
            <Icon name="pencil" size={14} />
          </button>
        {/if}
      </div>

      <div class="player-meta">
        <span>{formatDateTime(activeRecord.createdAt)}</span>
        <span class="dot">·</span>
        <span class="mono">{formatDuration(activeRecord.durationMs)}</span>
        <span class="dot">·</span>
        <span class="mono">{formatByteSize(activeRecord.fileSize)}</span>
        {#if activeRecord.sampleRate}
          <span class="dot">·</span>
          <span class="mono">{(activeRecord.sampleRate / 1000).toFixed(1)} kHz</span>
        {/if}
      </div>

      <!-- Interactive Waveform Scrubber -->
      <div class="waveform-box playback-waveform-box">
        {#if loadingPlayback}
          <div class="waveform-loading">{t("recorder.loadingAudio")}</div>
        {:else}
          <canvas
            bind:this={playbackCanvasEl}
            class="waveform-canvas interactive"
            onpointerdown={handleWaveformPointerDown}
            onpointermove={handleWaveformPointerMove}
            onpointerup={handleWaveformPointerUp}
            onpointercancel={handleWaveformPointerUp}
          ></canvas>
        {/if}
      </div>

      <div class="time-row mono">
        <span>{formatDuration(currentTimeSec * 1000)}</span>
        <span>{formatDuration(effectiveDurationSec * 1000)}</span>
      </div>

      {#if activeAudioUrl}
        <audio
          bind:this={audioEl}
          src={activeAudioUrl}
          preload="metadata"
          onloadedmetadata={() => {
            if (audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
              durationSec = audioEl.duration;
            }
          }}
          ontimeupdate={() => {
            if (audioEl && !isScrubbing) {
              currentTimeSec = audioEl.currentTime;
            }
          }}
          onplay={() => (isPlaying = true)}
          onpause={() => (isPlaying = false)}
          onended={() => {
            isPlaying = false;
            currentTimeSec = effectiveDurationSec;
          }}
        ></audio>
      {/if}

      <!-- Android-style Playback Transport -->
      <div class="transport-bar">
        <button
          type="button"
          class="btn btn-sm speed-btn mono"
          onclick={cyclePlaybackSpeed}
          title={t("recorder.playbackSpeed")}
        >
          {playbackRate}x
        </button>

        <div class="transport-center">
          <button
            type="button"
            class="circle-btn circle-btn-sm"
            onclick={() => seekBy(-5)}
            title={t("recorder.rewind5")}
            aria-label={t("recorder.rewind5")}
          >
            <Icon name="skip-back" size={18} />
          </button>

          <button
            type="button"
            class="circle-btn circle-btn-lg circle-btn-primary"
            onclick={() => void togglePlayPause()}
            disabled={!activeAudioUrl || loadingPlayback}
            title={isPlaying ? t("recorder.pause") : t("recorder.play")}
            aria-label={isPlaying ? t("recorder.pause") : t("recorder.play")}
          >
            <Icon name={isPlaying ? "pause" : "play"} size={26} />
          </button>

          <button
            type="button"
            class="circle-btn circle-btn-sm"
            onclick={() => seekBy(5)}
            title={t("recorder.forward5")}
            aria-label={t("recorder.forward5")}
          >
            <Icon name="skip-forward" size={18} />
          </button>
        </div>

        <button
          type="button"
          class="btn btn-sm btn-danger"
          onclick={() => activeRecord && void handleDeleteRecording(activeRecord)}
          title={t("common.delete")}
          aria-label={t("common.delete")}
        >
          <Icon name="trash" size={14} />
        </button>
      </div>

      <!-- Export Actions -->
      <div class="export-bar">
        <button
          type="button"
          class="btn btn-primary"
          onclick={() => activeRecord && void exportOriginal(activeRecord, activeBlob)}
        >
          <Icon name="download" size={15} />
          <span>
            {t("recorder.exportOriginal", {
              ext: (activeRecord.extension || extensionForMimeType(activeRecord.mimeType)).toUpperCase(),
            })}
          </span>
        </button>

        <button
          type="button"
          class="btn"
          onclick={() => activeRecord && void exportAsWav(activeRecord, activeBlob)}
          disabled={exportingWav}
        >
          <Icon name="download" size={15} />
          <span>{exportingWav ? t("recorder.exportingWav") : t("recorder.exportWav")}</span>
        </button>
      </div>
    </section>
  {:else}
    <!-- Recorder Mode -->
    <section class="panel stage-panel recorder-panel">
      <div class="stage-topbar">
        <div class="status-pill" class:is-recording={recorderState === "recording"} class:is-paused={recorderState === "paused"}>
          <span class="status-dot"></span>
          <span>
            {#if recorderState === "recording"}
              {t("recorder.statusRecording")}
            {:else if recorderState === "paused"}
              {t("recorder.statusPaused")}
            {:else if recorderState === "saving"}
              {t("recorder.statusSaving")}
            {:else}
              {t("recorder.statusReady")}
            {/if}
          </span>
        </div>

        <div class="stage-badges">
          <span class="badge" title={opfsSupported ? t("recorder.opfsHint") : "IndexedDB"}>
            <Icon name="hard-drive" size={12} />
            <span>{opfsSupported ? "OPFS" : "IndexedDB"}</span>
          </span>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            class:active-toggle={settingsOpen}
            onclick={() => (settingsOpen = !settingsOpen)}
            disabled={recorderState !== "idle"}
            title={t("recorder.settings")}
            aria-label={t("recorder.settings")}
          >
            <Icon name="settings" size={15} />
            <span>{t("recorder.settings")}</span>
          </button>
        </div>
      </div>

      {#if settingsOpen && recorderState === "idle"}
        <div class="settings-drawer">
          <div class="settings-grid">
            <div class="field-group">
              <label class="field-label" for="rec-mic-select">{t("recorder.microphone")}</label>
              <select id="rec-mic-select" class="select" bind:value={selectedDeviceId}>
                <option value="">{t("recorder.defaultMic")}</option>
                {#each audioDevices as dev, i (dev.deviceId || i)}
                  <option value={dev.deviceId}>
                    {dev.label || `${t("recorder.microphone")} ${i + 1}`}
                  </option>
                {/each}
              </select>
            </div>

            <div class="field-group">
              <label class="field-label" for="rec-fmt-select">{t("recorder.format")}</label>
              <select
                id="rec-fmt-select"
                class="select"
                value={settings.preferredMimeType}
                onchange={(e) => updateSettings({ preferredMimeType: (e.currentTarget as HTMLSelectElement).value })}
              >
                <option value="">
                  {t("recorder.formatAuto")}{supportedFormats[0] ? ` (${supportedFormats[0].label})` : ""}
                </option>
                {#each supportedFormats as fmt (fmt.mimeType)}
                  <option value={fmt.mimeType}>{fmt.label} (.{fmt.extension})</option>
                {/each}
              </select>
            </div>

            <div class="field-group">
              <label class="field-label" for="rec-bitrate-select">{t("recorder.bitrate")}</label>
              <select
                id="rec-bitrate-select"
                class="select"
                value={settings.audioBitsPerSecond}
                onchange={(e) =>
                  updateSettings({ audioBitsPerSecond: Number((e.currentTarget as HTMLSelectElement).value) })}
              >
                {#each BITRATE_OPTIONS as bps (bps)}
                  <option value={bps}>{bps / 1000} kbps</option>
                {/each}
              </select>
            </div>
          </div>

          <div class="settings-checks">
            <label class="checkbox-label">
              <input
                type="checkbox"
                checked={settings.echoCancellation}
                onchange={(e) => updateSettings({ echoCancellation: (e.currentTarget as HTMLInputElement).checked })}
              />
              <span>{t("recorder.echoCancellation")}</span>
            </label>
            <label class="checkbox-label">
              <input
                type="checkbox"
                checked={settings.noiseSuppression}
                onchange={(e) => updateSettings({ noiseSuppression: (e.currentTarget as HTMLInputElement).checked })}
              />
              <span>{t("recorder.noiseSuppression")}</span>
            </label>
            <label class="checkbox-label">
              <input
                type="checkbox"
                checked={settings.autoGainControl}
                onchange={(e) => updateSettings({ autoGainControl: (e.currentTarget as HTMLInputElement).checked })}
              />
              <span>{t("recorder.autoGainControl")}</span>
            </label>
          </div>
        </div>
      {/if}

      <!-- Timer Display -->
      <div class="timer-block">
        <div
          class="timer-digits mono"
          class:is-recording={recorderState === "recording"}
          class:is-paused={recorderState === "paused"}
        >
          {formatPreciseDuration(elapsedMs)}
        </div>
        <div class="timer-sub">
          {#if recorderState === "recording" || recorderState === "paused"}
            <span>{shortLabelForMimeType(activeMimeType)}</span>
            <span class="dot">·</span>
            <span class="mono">{formatByteSize(liveBytes)}</span>
          {:else}
            <span>{t("recorder.readyHint")}</span>
          {/if}
        </div>
      </div>

      <!-- Live Scrolling Waveform -->
      <div class="waveform-box live-waveform-box">
        <canvas bind:this={liveCanvasEl} class="waveform-canvas"></canvas>
        {#if recorderState === "idle"}
          <div class="waveform-idle-overlay">
            <Icon name="mic" size={22} />
            <span>{t("recorder.waveformIdle")}</span>
          </div>
        {/if}
      </div>

      <!-- Input Level Bar -->
      {#if recorderState === "recording" || recorderState === "paused"}
        <div class="level-meter" aria-hidden="true">
          <div class="level-fill" style="width: {Math.round(inputLevel * 100)}%"></div>
        </div>
      {/if}

      <!-- Android Recorder Transport Controls -->
      <div class="transport-bar recorder-transport">
        {#if recorderState === "idle"}
          <button
            type="button"
            class="record-trigger"
            onclick={() => void startRecording()}
            disabled={!mediaSupported}
            title={t("recorder.start")}
            aria-label={t("recorder.start")}
          >
            <span class="record-core"></span>
          </button>
        {:else if recorderState === "saving"}
          <div class="saving-indicator">
            <div class="spinner"></div>
            <span>{t("recorder.statusSaving")}</span>
          </div>
        {:else}
          <button
            type="button"
            class="circle-btn circle-btn-md circle-btn-ghost-danger"
            onclick={discardRecording}
            title={t("recorder.discard")}
            aria-label={t("recorder.discard")}
          >
            <Icon name="trash" size={20} />
          </button>

          <button
            type="button"
            class="circle-btn circle-btn-lg"
            class:circle-btn-pause={recorderState === "recording"}
            class:circle-btn-resume={recorderState === "paused"}
            onclick={togglePauseResume}
            title={recorderState === "recording" ? t("recorder.pause") : t("recorder.resume")}
            aria-label={recorderState === "recording" ? t("recorder.pause") : t("recorder.resume")}
          >
            <Icon name={recorderState === "recording" ? "pause" : "mic"} size={26} />
          </button>

          <button
            type="button"
            class="circle-btn circle-btn-md circle-btn-save"
            onclick={stopAndSaveRecording}
            title={t("recorder.stopAndSave")}
            aria-label={t("recorder.stopAndSave")}
          >
            <Icon name="square" size={18} />
          </button>
        {/if}
      </div>

      {#if recorderState === "recording" || recorderState === "paused"}
        <div class="transport-labels">
          <span>{t("recorder.discard")}</span>
          <span>{recorderState === "recording" ? t("recorder.pause") : t("recorder.resume")}</span>
          <span>{t("recorder.stopAndSave")}</span>
        </div>
      {/if}
    </section>
  {/if}

  <!-- Saved Recordings List (Synced with OPFS + History) -->
  <section class="panel recordings-panel">
    <div class="recordings-header">
      <div class="recordings-title">
        <Icon name="history" size={17} />
        <h3>{t("recorder.recordingsTitle")}</h3>
        <span class="badge">{recordings.length}</span>
      </div>
      {#if totalStoredBytes > 0}
        <span class="storage-summary mono">
          {opfsSupported ? "OPFS" : "IndexedDB"} · {formatByteSize(totalStoredBytes)}
        </span>
      {/if}
    </div>

    {#if loadingList}
      <div class="list-empty">{t("recorder.loadingList")}</div>
    {:else if recordings.length === 0}
      <div class="list-empty">
        <Icon name="mic" size={28} />
        <p class="empty-main">{t("recorder.emptyTitle")}</p>
        <p class="empty-sub">{t("recorder.emptyHint")}</p>
      </div>
    {:else}
      <div class="recordings-list">
        {#each recordings as rec (rec.id)}
          {@const isSelected = activeRecord?.id === rec.id}
          <div class="rec-item" class:selected={isSelected}>
            <button
              type="button"
              class="rec-play-btn"
              onclick={() => void handleListItemPlayClick(rec)}
              disabled={recorderState !== "idle"}
              title={isSelected && isPlaying ? t("recorder.pause") : t("recorder.play")}
              aria-label={isSelected && isPlaying ? t("recorder.pause") : t("recorder.play")}
            >
              <Icon name={isSelected && isPlaying ? "pause" : "play"} size={15} />
            </button>

            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="rec-info"
              onclick={() => {
                if (recorderState === "idle") void openRecordingForPlayback(rec);
              }}
            >
              <div class="rec-name">{rec.title}</div>
              <div class="rec-meta">
                <span class="mono">{formatDuration(rec.durationMs)}</span>
                <span class="dot">·</span>
                <span>{shortLabelForMimeType(rec.mimeType)}</span>
                <span class="dot">·</span>
                <span class="mono">{formatByteSize(rec.fileSize)}</span>
                <span class="dot">·</span>
                <span>{formatRelativeTime(rec.createdAt, i18n.locale)}</span>
              </div>
            </div>

            <div class="rec-actions">
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => void exportOriginal(rec)}
                title={t("common.download")}
                aria-label={t("common.download")}
              >
                <Icon name="download" size={14} />
              </button>
              <button
                type="button"
                class="btn btn-sm btn-ghost danger-icon"
                onclick={() => void handleDeleteRecording(rec)}
                title={t("common.delete")}
                aria-label={t("common.delete")}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>
</div>

<style>
  .recorder-page {
    max-width: 780px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .banner-row {
    margin-top: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .toast-banner {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    align-self: center;
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 500;
    background: var(--success-soft);
    color: var(--success);
    border: 1px solid color-mix(in srgb, var(--success) 25%, transparent);
  }

  .stage-panel {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 20px;
  }

  .stage-topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .stage-badges {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .active-toggle {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--text-muted);
  }

  .status-pill.is-recording {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .status-pill.is-recording .status-dot {
    background: var(--danger);
    animation: pulse-dot 1.1s ease-in-out infinite;
  }

  .status-pill.is-paused {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .status-pill.is-paused .status-dot {
    background: var(--warning);
  }

  @keyframes pulse-dot {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.35;
      transform: scale(0.8);
    }
  }

  .settings-drawer {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .settings-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }

  @media (max-width: 680px) {
    .settings-grid {
      grid-template-columns: 1fr;
    }
  }

  .settings-checks {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    padding-top: 4px;
    border-top: 1px solid var(--border);
  }

  /* Timer */
  .timer-block {
    text-align: center;
    padding: 6px 0 2px;
  }

  .timer-digits {
    font-size: clamp(42px, 8vw, 60px);
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    transition: color 0.15s;
  }

  .timer-digits.is-recording {
    color: var(--danger);
  }

  .timer-digits.is-paused {
    color: var(--warning);
  }

  .timer-sub {
    margin-top: 6px;
    font-size: 12px;
    color: var(--text-muted);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }

  .dot {
    opacity: 0.55;
  }

  /* Waveform */
  .waveform-box {
    position: relative;
    width: 100%;
    height: 132px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .playback-waveform-box {
    height: 118px;
  }

  .waveform-canvas {
    width: 100%;
    height: 100%;
    display: block;
  }

  .waveform-canvas.interactive {
    cursor: pointer;
    touch-action: none;
  }

  .waveform-idle-overlay,
  .waveform-loading {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    color: var(--text-muted);
    font-size: 13px;
    pointer-events: none;
  }

  .level-meter {
    height: 4px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
    margin-top: -8px;
  }

  .level-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--success), var(--warning), var(--danger));
    transition: width 60ms linear;
  }

  /* Transport Controls (Android Recorder style) */
  .transport-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 8px 0 2px;
  }

  .recorder-transport {
    justify-content: center;
    gap: 28px;
  }

  .transport-center {
    display: flex;
    align-items: center;
    gap: 18px;
  }

  .record-trigger {
    width: 74px;
    height: 74px;
    border-radius: 50%;
    border: 4px solid color-mix(in srgb, var(--danger) 30%, var(--border-strong));
    background: var(--bg-elevated);
    padding: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition:
      transform 0.15s,
      border-color 0.15s,
      box-shadow 0.15s;
    box-shadow: var(--shadow-md);
  }

  .record-trigger:hover:not(:disabled) {
    transform: scale(1.04);
    border-color: var(--danger);
    box-shadow: 0 0 0 6px var(--danger-soft);
  }

  .record-trigger:active:not(:disabled) {
    transform: scale(0.97);
  }

  .record-trigger:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .record-core {
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: var(--danger);
    display: block;
  }

  .circle-btn {
    border-radius: 50%;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition:
      transform 0.12s,
      background 0.15s,
      border-color 0.15s,
      color 0.15s,
      box-shadow 0.15s;
  }

  .circle-btn:hover:not(:disabled) {
    background: var(--bg-subtle);
    transform: scale(1.04);
  }

  .circle-btn:active:not(:disabled) {
    transform: scale(0.96);
  }

  .circle-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .circle-btn-sm {
    width: 42px;
    height: 42px;
  }

  .circle-btn-md {
    width: 52px;
    height: 52px;
  }

  .circle-btn-lg {
    width: 68px;
    height: 68px;
    box-shadow: var(--shadow-md);
  }

  .circle-btn-primary {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .circle-btn-primary:hover:not(:disabled) {
    background: var(--primary-hover);
    border-color: var(--primary-hover);
  }

  .circle-btn-pause {
    background: var(--danger);
    border-color: var(--danger);
    color: #ffffff;
  }

  .circle-btn-pause:hover:not(:disabled) {
    background: var(--danger);
    filter: brightness(0.92);
  }

  .circle-btn-resume {
    background: var(--warning);
    border-color: var(--warning);
    color: #ffffff;
  }

  .circle-btn-resume:hover:not(:disabled) {
    background: var(--warning);
    filter: brightness(0.92);
  }

  .circle-btn-save {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .circle-btn-save:hover:not(:disabled) {
    background: var(--primary-hover);
    border-color: var(--primary-hover);
  }

  .circle-btn-ghost-danger {
    background: var(--danger-soft);
    border-color: transparent;
    color: var(--danger);
  }

  .circle-btn-ghost-danger:hover:not(:disabled) {
    background: var(--danger-soft);
    filter: brightness(0.94);
  }

  .transport-labels {
    display: flex;
    justify-content: center;
    gap: 44px;
    font-size: 12px;
    color: var(--text-muted);
    margin-top: -8px;
  }

  .saving-indicator {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--text-secondary);
    font-size: 14px;
    padding: 18px 0;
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

  /* Player Mode */
  .player-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .player-title {
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title-edit-form {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
  }

  .title-input {
    font-size: 16px;
    font-weight: 600;
    padding: 6px 10px;
  }

  .player-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-muted);
    margin-top: -10px;
  }

  .time-row {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-muted);
    margin-top: -10px;
  }

  .speed-btn {
    min-width: 48px;
  }

  .export-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }

  /* Saved Recordings List */
  .recordings-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .recordings-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .recordings-title {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .recordings-title h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .storage-summary {
    font-size: 12px;
    color: var(--text-muted);
  }

  .list-empty {
    text-align: center;
    padding: 28px 16px;
    color: var(--text-muted);
  }

  .empty-main {
    margin: 8px 0 4px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .empty-sub {
    margin: 0;
    font-size: 12px;
  }

  .recordings-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .rec-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .rec-item:hover {
    border-color: var(--border-strong);
  }

  .rec-item.selected {
    border-color: var(--primary);
    background: color-mix(in srgb, var(--primary-soft) 55%, var(--bg));
  }

  .rec-play-btn {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: none;
    background: var(--primary-soft);
    color: var(--primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .rec-play-btn:hover:not(:disabled),
  .rec-item.selected .rec-play-btn {
    background: var(--primary);
    color: var(--primary-text);
  }

  .rec-play-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .rec-info {
    min-width: 0;
    flex: 1;
    cursor: pointer;
  }

  .rec-name {
    font-weight: 600;
    font-size: 14px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rec-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-muted);
    margin-top: 2px;
  }

  .rec-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .danger-icon:hover {
    color: var(--danger);
    background: var(--danger-soft);
  }
</style>

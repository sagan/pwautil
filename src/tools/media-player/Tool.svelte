<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import type AVPlayer from "@libmedia/avplayer";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import SnapshotsModal from "./SnapshotsModal.svelte";
  import {
    buildPlaylistFromEntries,
    fileProgressKey,
    formatTimeMs,
    getExtension,
    isSubtitleFile,
    normalizeSubtitleFile,
    scanDataTransfer,
    scanDirectoryHandle,
    scanFileList,
    type ScannedEntry,
  } from "./media-files";
  import {
    clearAllSnapshotRecords,
    deleteMediaSession,
    deleteSnapshotRecord,
    ensureHandlePermission,
    findExistingDirSession,
    generateSessionId,
    generateSnapshotId,
    getAllFileProgress,
    getFileProgress,
    getMediaSession,
    listMediaSessions,
    listSnapshotRecords,
    loadPlayerSettings,
    pickDirectoryWithFsa,
    pickMediaFilesWithFsa,
    pickSubtitleFilesWithFsa,
    saveFileProgress,
    saveMediaSession,
    savePlayerSettings,
    saveSnapshotRecord,
    supportsDirectoryPicker,
    supportsOpenFilePicker,
  } from "./player-storage";
  import {
    buildPotPlayerSnapshotFilename,
    captureRawVideoFrame,
  } from "./snapshot-utils";
  import type {
    ChapterInfo,
    LoopMode,
    MediaPlayerSettings,
    MediaSessionRecord,
    PlaylistItem,
    SnapshotRecord,
    TrackOption,
  } from "./types";

  const TOOL_ID = "media-player";
  const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
  const LOOP_ORDER: LoopMode[] = ["sequence", "repeat-all", "repeat-one", "shuffle"];

  const hasDirPicker = supportsDirectoryPicker();
  const hasFilePicker = supportsOpenFilePicker();

  // DOM refs
  let stageEl: HTMLDivElement | undefined = $state();
  let playerMountEl: HTMLDivElement | undefined = $state();
  let folderInputEl: HTMLInputElement | undefined = $state();
  let filesInputEl: HTMLInputElement | undefined = $state();
  let subtitleInputEl: HTMLInputElement | undefined = $state();
  let seekBarEl: HTMLDivElement | undefined = $state();

  // AVPlayer instance (non-reactive)
  let player: AVPlayer | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let loadSeq = 0;

  // Settings & Persistence
  let settings = $state<MediaPlayerSettings>(loadPlayerSettings());
  let recentSessions = $state<MediaSessionRecord[]>([]);
  let currentSession = $state<MediaSessionRecord | null>(null);
  let pendingPermissionSession = $state<MediaSessionRecord | null>(null);
  let snapshots = $state<SnapshotRecord[]>([]);

  // Playlist state
  let playlist = $state<PlaylistItem[]>([]);
  let activeIndex = $state(-1);
  let playlistFilter = $state("");

  // Playback state
  let isLoading = $state(false);
  let isPlaying = $state(false);
  let isPaused = $state(false);
  let isEnded = $state(false);
  let isSeeking = $state(false);
  let isMseMode = $state(false);
  let currentTimeMs = $state(0);
  let durationMs = $state(0);
  let errorMsg = $state("");

  // Scrubbing / Hover preview
  let isScrubbing = $state(false);
  let scrubTimeMs = $state(0);
  let hoverTimeMs = $state<number | null>(null);
  let hoverPercent = $state(0);

  // Tracks & Chapters
  let videoTracks = $state<TrackOption[]>([]);
  let audioTracks = $state<TrackOption[]>([]);
  let subtitleTracks = $state<TrackOption[]>([]);
  let chapters = $state<ChapterInfo[]>([]);
  let selectedVideoId = $state(-1);
  let selectedAudioId = $state(-1);
  let selectedSubtitleId = $state(-1);
  let subtitleEnabled = $state(true);
  let subtitleDelayMs = $state(0);

  // Video transform & A-B Loop
  let videoRotate = $state(0);
  let flipH = $state(false);
  let flipV = $state(false);
  let loopA = $state<number | null>(null);
  let loopB = $state<number | null>(null);

  // Media Stats / Info
  let nativeWidth = $state(0);
  let nativeHeight = $state(0);
  let videoCodecName = $state("");
  let audioCodecName = $state("");
  let audioSampleRate = $state(0);
  let audioChannels = $state(0);
  let videoFps = $state(0);
  let statsOpen = $state(false);

  // UI Overlays & Popovers
  let activePopover = $state<"none" | "url" | "subtitles" | "tracks" | "speed" | "more">("none");
  let urlInput = $state("");
  let snapshotsModalOpen = $state(false);
  let isFullscreen = $state(false);
  let controlsVisible = $state(true);
  let revealOnlyOnClick = false;
  let isDragging = $state(false);
  let flashActive = $state(false);
  let capturingSnapshot = $state(false);
  let osdText = $state("");

  // Timers
  let osdTimer: ReturnType<typeof setTimeout> | null = null;
  let hideControlsTimer: ReturnType<typeof setTimeout> | null = null;
  let progressPersistTimer: ReturnType<typeof setTimeout> | null = null;
  let statsTimer: ReturnType<typeof setInterval> | null = null;
  let lastSavedPosMs = 0;

  let activeItem = $derived(activeIndex >= 0 && activeIndex < playlist.length ? playlist[activeIndex] : null);
  let displayTimeMs = $derived(isScrubbing ? scrubTimeMs : currentTimeMs);
  let progressPercent = $derived(
    durationMs > 0 ? Math.max(0, Math.min(100, (displayTimeMs / durationMs) * 100)) : 0,
  );
  let filteredPlaylist = $derived.by(() => {
    const q = playlistFilter.trim().toLowerCase();
    if (!q) return playlist.map((item, idx) => ({ item, idx }));
    return playlist
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => item.name.toLowerCase().includes(q) || item.relPath.toLowerCase().includes(q));
  });
  let effectiveVolume = $derived(settings.muted ? 0 : settings.volume);
  let isAudioOnlyActive = $derived(
    Boolean(activeItem && (activeItem.isAudioOnly || (videoTracks.length === 0 && audioTracks.length > 0))),
  );

  function showOsd(msg: string, duration = 2000) {
    osdText = msg;
    if (osdTimer) clearTimeout(osdTimer);
    osdTimer = setTimeout(() => {
      osdText = "";
    }, duration);
  }

  function updateSettings(patch: Partial<MediaPlayerSettings>) {
    settings = { ...settings, ...patch };
    savePlayerSettings(settings);
  }

  function bumpControlsActivity() {
    controlsVisible = true;
    if (hideControlsTimer) clearTimeout(hideControlsTimer);
    if (isPlaying && activeItem && !isAudioOnlyActive && activePopover === "none") {
      hideControlsTimer = setTimeout(() => {
        if (isPlaying && activePopover === "none") {
          controlsVisible = false;
        }
      }, 3000);
    }
  }

  async function refreshRecentAndSnapshots() {
    const [sessions, snaps] = await Promise.all([listMediaSessions(), listSnapshotRecords()]);
    recentSessions = sessions;
    snapshots = snaps;
  }

  async function syncSessionToHistory(session: MediaSessionRecord) {
    const countText =
      session.kind === "url"
        ? "URL"
        : `${session.items.length} ${t("mp.itemsCount")}`;
    const posText =
      session.currentDurationMs > 0
        ? `${formatTimeMs(session.currentPositionMs)} / ${formatTimeMs(session.currentDurationMs)}`
        : formatTimeMs(session.currentPositionMs);
    const currentFile =
      session.items.find((i) => i.relPath === session.currentItemPath)?.name || session.name;

    await historyStore.upsert({
      id: session.id,
      toolId: TOOL_ID,
      timestamp: session.lastPlayedAt,
      summary: session.name,
      inputPreview: `${session.kind === "folder" ? t("mp.badgeFolder") : session.kind === "files" ? t("mp.badgeFiles") : "URL"} · ${countText}`,
      outputPreview: `${currentFile} · ${posText}`,
      params: { sessionId: session.id },
    });
  }

  async function persistCurrentProgress(force = false) {
    const item = activeItem;
    if (!item) return;
    const pos = Math.max(0, Math.floor(currentTimeMs));
    const dur = Math.max(0, Math.floor(durationMs));
    if (!force && Math.abs(pos - lastSavedPosMs) < 1500 && dur > 0) return;
    lastSavedPosMs = pos;

    const completed = dur > 0 && pos >= dur * 0.97;
    item.positionMs = pos;
    if (dur > 0) item.durationMs = dur;
    item.completed = completed;

    const key = item.url ? item.url : fileProgressKey(item.name, item.size);
    await saveFileProgress({
      key,
      fileName: item.name,
      positionMs: pos,
      durationMs: dur,
      completed,
      subtitleDelayMs,
      updatedAt: Date.now(),
    });

    if (currentSession) {
      const updatedSession: MediaSessionRecord = {
        ...currentSession,
        currentItemPath: item.relPath,
        currentPositionMs: pos,
        currentDurationMs: dur,
        lastPlayedAt: Date.now(),
        items: playlist.map((p) => ({
          relPath: p.relPath,
          name: p.name,
          size: p.size,
          lastModified: p.lastModified,
          isAudioOnly: p.isAudioOnly,
          durationMs: p.durationMs,
          positionMs: p.positionMs,
          completed: p.completed,
        })),
      };
      currentSession = updatedSession;
      await saveMediaSession(updatedSession);
      await syncSessionToHistory(updatedSession);
    }
  }

  function schedulePersistProgress() {
    if (progressPersistTimer) return;
    progressPersistTimer = setTimeout(() => {
      progressPersistTimer = null;
      void persistCurrentProgress(false);
    }, 3000);
  }

  async function destroyPlayerInstance() {
    if (statsTimer) {
      clearInterval(statsTimer);
      statsTimer = null;
    }
    if (player) {
      const inst = player;
      player = null;
      try {
        await inst.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
    if (playerMountEl) {
      playerMountEl.innerHTML = "";
    }
  }

  async function createPlayerInstance(): Promise<AVPlayer> {
    await destroyPlayerInstance();
    if (!playerMountEl) {
      throw new Error("Player container is not mounted");
    }
    const { default: AVPlayerClass } = await import("@libmedia/avplayer");
    const inst = new AVPlayerClass({
      container: playerMountEl,
      enableHardware: settings.enableHardware,
      enableWebCodecs: settings.enableWebCodecs,
      enableWebGPU: false,
      enableWorker: true,
      loop: settings.loopMode === "repeat-one",
    });

    inst.on("loading", () => {
      isLoading = true;
    });
    inst.on("loaded", () => {
      isLoading = false;
      const d = inst.getDuration();
      durationMs = d > 0n ? Number(d) : 0;
      isMseMode = inst.isMSE();
      extractTracksAndChapters(inst);
    });
    inst.on("playing", () => {
      isLoading = false;
      isPlaying = true;
      isPaused = false;
      isEnded = false;
      bumpControlsActivity();
    });
    inst.on("played", () => {
      isLoading = false;
      isPlaying = true;
      isPaused = false;
      isEnded = false;
      isMseMode = inst.isMSE();
      extractTracksAndChapters(inst);
      bumpControlsActivity();
    });
    inst.on("paused", () => {
      isPlaying = false;
      isPaused = true;
      controlsVisible = true;
      void persistCurrentProgress(true);
    });
    inst.on("stopped", () => {
      isPlaying = false;
      isPaused = false;
    });
    inst.on("seeking", () => {
      isSeeking = true;
    });
    inst.on("seeked", () => {
      isSeeking = false;
    });
    inst.on("ended", () => {
      isPlaying = false;
      isEnded = true;
      controlsVisible = true;
      void persistCurrentProgress(true);
      handleTrackEnded();
    });
    inst.on("time", (pts: bigint) => {
      const ms = Number(pts);
      if (Number.isFinite(ms) && ms >= 0) {
        currentTimeMs = ms;
        if (loopA !== null && loopB !== null && loopB > loopA && ms >= loopB && !isSeeking) {
          void inst.seek(BigInt(Math.floor(loopA)));
        }
        schedulePersistProgress();
      }
    });
    inst.on("firstVideoRendered", () => {
      refreshMediaStats(inst);
    });
    inst.on("error", (err: Error) => {
      isLoading = false;
      isPlaying = false;
      errorMsg = err?.message || String(err);
    });

    player = inst;
    startStatsPoller(inst);
    return inst;
  }

  function startStatsPoller(inst: AVPlayer) {
    if (statsTimer) clearInterval(statsTimer);
    statsTimer = setInterval(() => {
      if (player === inst) {
        refreshMediaStats(inst);
      }
    }, 1000);
  }

  function refreshMediaStats(inst: AVPlayer) {
    try {
      const stats = inst.getStats();
      if (stats) {
        if (stats.width > 0) nativeWidth = stats.width;
        if (stats.height > 0) nativeHeight = stats.height;
        if (stats.videoEncodeFramerate > 0) {
          videoFps = Math.round(stats.videoEncodeFramerate * 100) / 100;
        } else if (stats.videoRenderFramerate > 0) {
          videoFps = Math.round(stats.videoRenderFramerate * 100) / 100;
        }
        if (stats.sampleRate > 0) audioSampleRate = stats.sampleRate;
        if (stats.channels > 0) audioChannels = stats.channels;
      }
    } catch {
      // Ignore stats polling errors
    }
  }

  function extractTracksAndChapters(inst: AVPlayer) {
    try {
      const streams = inst.getStreams() || [];
      const vList: TrackOption[] = [];
      const aList: TrackOption[] = [];
      const sList: TrackOption[] = [];

      for (const s of streams) {
        const typeLower = String(s.mediaType || "").toLowerCase();
        const meta = (s.metadata || {}) as Record<string, string | undefined>;
        const lang = meta.language || meta.lang || "";
        const title = meta.title || meta.handler_name || "";
        const par = s.codecparProxy;

        if (typeLower === "video") {
          const w = par?.width || 0;
          const h = par?.height || 0;
          if (w > 0 && nativeWidth === 0) nativeWidth = w;
          if (h > 0 && nativeHeight === 0) nativeHeight = h;
          const detail = w && h ? `${w}×${h}` : "";
          vList.push({
            id: s.id,
            label: title || `${t("mp.videoTrack")} #${vList.length + 1}`,
            lang,
            detail,
          });
          if (s.id === inst.getSelectedVideoStreamId() && par?.codecId) {
            videoCodecName = `Codec #${par.codecId}`;
          }
        } else if (typeLower === "audio") {
          const sr = par?.sampleRate ? `${Math.round(par.sampleRate / 100) / 10}kHz` : "";
          const ch = par?.chLayout?.nbChannels ? `${par.chLayout.nbChannels}ch` : "";
          const detail = [lang, ch, sr].filter(Boolean).join(" · ");
          aList.push({
            id: s.id,
            label: title || `${t("mp.audioTrack")} #${aList.length + 1}`,
            lang,
            detail,
          });
          if (s.id === inst.getSelectedAudioStreamId() && par?.codecId) {
            audioCodecName = `Codec #${par.codecId}`;
          }
        } else if (typeLower === "subtitle") {
          const detail = [lang, t("mp.embedded")].filter(Boolean).join(" · ");
          sList.push({
            id: s.id,
            label: title || (lang ? `${t("mp.subtitleTrack")} (${lang})` : `${t("mp.subtitleTrack")} #${sList.length + 1}`),
            lang,
            detail,
            isExternal: false,
          });
        }
      }

      videoTracks = vList;
      audioTracks = aList;
      // Preserve any already-added external subtitle options
      const existingExt = subtitleTracks.filter((x) => x.isExternal);
      subtitleTracks = [...sList, ...existingExt];

      selectedVideoId = inst.getSelectedVideoStreamId();
      selectedAudioId = inst.getSelectedAudioStreamId();
      const curSubId = inst.getSelectedSubtitleStreamId();
      if (curSubId !== -1) {
        selectedSubtitleId = curSubId;
      }

      const rawChapters = inst.getChapters() || [];
      chapters = rawChapters.map((ch, idx) => {
        const tb = ch.timeBase && ch.timeBase.den ? ch.timeBase.num / ch.timeBase.den : 0.001;
        const startMs = Math.max(0, Math.round(Number(ch.start) * tb * 1000));
        const endMs = Math.max(startMs, Math.round(Number(ch.end) * tb * 1000));
        const meta = (ch.metadata || {}) as Record<string, string | undefined>;
        return {
          id: Number(ch.id ?? idx),
          title: meta.title || `${t("mp.chapter")} ${idx + 1}`,
          startMs,
          endMs,
        };
      });
    } catch {
      // Ignore stream inspection errors
    }
  }

  async function playItemAt(index: number, resumeOverrideMs?: number) {
    if (index < 0 || index >= playlist.length) return;
    const seq = ++loadSeq;
    await persistCurrentProgress(true);

    activeIndex = index;
    const item = playlist[index];
    errorMsg = "";
    isLoading = true;
    isPlaying = false;
    isPaused = false;
    isEnded = false;
    currentTimeMs = 0;
    durationMs = item.durationMs || 0;
    lastSavedPosMs = 0;
    videoTracks = [];
    audioTracks = [];
    subtitleTracks = [];
    chapters = [];
    selectedVideoId = -1;
    selectedAudioId = -1;
    selectedSubtitleId = -1;
    subtitleDelayMs = 0;
    subtitleEnabled = true;
    nativeWidth = 0;
    nativeHeight = 0;
    videoCodecName = "";
    audioCodecName = "";
    audioSampleRate = 0;
    audioChannels = 0;
    videoFps = 0;
    videoRotate = 0;
    flipH = false;
    flipV = false;
    loopA = null;
    loopB = null;
    activePopover = "none";

    await tick();

    try {
      let source: File | string;
      if (item.url) {
        source = item.url;
      } else if (item.file) {
        source = item.file;
      } else if (item.fileHandle) {
        const ok = await ensureHandlePermission(item.fileHandle, true);
        if (!ok) throw new Error(t("mp.permissionDenied"));
        const f = await item.fileHandle.getFile();
        item.file = f;
        source = f;
      } else {
        throw new Error(t("mp.fileUnavailable"));
      }

      const inst = await createPlayerInstance();
      if (seq !== loadSeq) return;

      await inst.load(source, {
        ext: item.ext || undefined,
      });
      if (seq !== loadSeq) return;

      const d = inst.getDuration();
      durationMs = d > 0n ? Number(d) : 0;
      extractTracksAndChapters(inst);

      // Load auto-matched companion external subtitles (encoding-normalized to UTF-8)
      const loadedExtSubIds: number[] = [];
      for (const sub of item.subtitles) {
        try {
          let rawFile = sub.file;
          if (!rawFile && sub.fileHandle) {
            rawFile = await sub.fileHandle.getFile();
            sub.file = rawFile;
          }
          if (!rawFile) continue;
          const normFile = await normalizeSubtitleFile(rawFile);
          if (seq !== loadSeq) return;
          const streamId = await inst.loadExternalSubtitle({
            source: normFile,
            lang: sub.lang || "und",
            title: sub.label,
          });
          if (typeof streamId === "number" && streamId >= 0) {
            loadedExtSubIds.push(streamId);
            subtitleTracks = [
              ...subtitleTracks,
              {
                id: streamId,
                label: sub.label,
                lang: sub.lang,
                detail: `${sub.ext.toUpperCase()} · ${t("mp.external")}`,
                isExternal: true,
                externalSource: normFile,
              },
            ];
          }
        } catch {
          // Skip unreadable or unsupported external subtitle
        }
      }

      if (seq !== loadSeq) return;

      await inst.play({
        audio: true,
        video: !item.isAudioOnly,
        subtitle: true,
      });
      if (seq !== loadSeq) return;

      // Apply user settings
      inst.setVolume(settings.muted ? 0 : settings.volume, true);
      inst.setPlaybackRate(settings.playbackRate);
      inst.setRenderMode(settings.renderMode as never);
      inst.setLoop(settings.loopMode === "repeat-one");

      // Prefer auto-matched external subtitle if present, else keep embedded subtitle
      if (loadedExtSubIds.length > 0) {
        try {
          await inst.selectSubtitle(loadedExtSubIds[0]);
          selectedSubtitleId = loadedExtSubIds[0];
          subtitleEnabled = true;
          inst.setSubtitleEnable(true);
        } catch {
          // Ignore subtitle selection error
        }
      } else {
        selectedSubtitleId = inst.getSelectedSubtitleStreamId();
      }

      // Auto-resume playback position from IndexedDB
      const key = item.url ? item.url : fileProgressKey(item.name, item.size);
      const saved = await getFileProgress(key);
      const targetResume =
        typeof resumeOverrideMs === "number"
          ? resumeOverrideMs
          : settings.autoResume && saved && !saved.completed && saved.positionMs > 2500
            ? saved.positionMs
            : 0;

      if (targetResume > 0 && (durationMs === 0 || targetResume < durationMs * 0.97)) {
        try {
          await inst.seek(BigInt(Math.floor(targetResume)));
          currentTimeMs = targetResume;
          showOsd(`${t("mp.resumedFrom")} ${formatTimeMs(targetResume)}`);
        } catch {
          // Ignore seek error on non-seekable streams
        }
      }

      if (saved?.subtitleDelayMs) {
        subtitleDelayMs = saved.subtitleDelayMs;
        inst.setSubtitleDelay(subtitleDelayMs);
      }

      await persistCurrentProgress(true);
      await refreshRecentAndSnapshots();
    } catch (err) {
      if (seq !== loadSeq) return;
      isLoading = false;
      isPlaying = false;
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function handleTrackEnded() {
    if (playlist.length === 0) return;
    if (settings.loopMode === "repeat-one") {
      void playItemAt(activeIndex, 0);
      return;
    }
    if (settings.loopMode === "shuffle" && playlist.length > 1) {
      let next = activeIndex;
      while (next === activeIndex) {
        next = Math.floor(Math.random() * playlist.length);
      }
      void playItemAt(next, 0);
      return;
    }
    if (activeIndex + 1 < playlist.length) {
      void playItemAt(activeIndex + 1, 0);
    } else if (settings.loopMode === "repeat-all") {
      void playItemAt(0, 0);
    }
  }

  /* ===========================
   * Open Folder / Files / URL / Drag & Drop
   * =========================== */

  async function applyScannedSession(
    entries: ScannedEntry[],
    meta: {
      kind: "folder" | "files";
      name: string;
      storageMode: "fsa" | "memory";
      dirHandle?: FileSystemDirectoryHandle;
      fileHandles?: FileSystemFileHandle[];
      subtitleHandles?: FileSystemFileHandle[];
      existingSession?: MediaSessionRecord | null;
    },
  ) {
    const { playlist: built } = buildPlaylistFromEntries(entries);
    if (built.length === 0) {
      errorMsg = t("mp.noMediaFound");
      return;
    }

    // Merge saved per-file progress
    const progressMap = await getAllFileProgress();
    for (const item of built) {
      const saved = progressMap.get(fileProgressKey(item.name, item.size));
      if (saved) {
        item.positionMs = saved.positionMs;
        item.durationMs = saved.durationMs;
        item.completed = saved.completed;
      }
    }

    playlist = built;
    pendingPermissionSession = null;
    errorMsg = "";

    // Determine which item to start playing
    let startIdx = 0;
    if (meta.existingSession?.currentItemPath) {
      const found = built.findIndex((i) => i.relPath === meta.existingSession!.currentItemPath);
      if (found >= 0) startIdx = found;
    }

    const session: MediaSessionRecord = {
      id: meta.existingSession?.id || generateSessionId(),
      kind: meta.kind,
      name: meta.name,
      storageMode: meta.storageMode,
      dirHandle: meta.dirHandle,
      fileHandles: meta.fileHandles,
      subtitleHandles: meta.subtitleHandles,
      items: built.map((p) => ({
        relPath: p.relPath,
        name: p.name,
        size: p.size,
        lastModified: p.lastModified,
        isAudioOnly: p.isAudioOnly,
        durationMs: p.durationMs,
        positionMs: p.positionMs,
        completed: p.completed,
      })),
      currentItemPath: built[startIdx].relPath,
      currentPositionMs: built[startIdx].positionMs || 0,
      currentDurationMs: built[startIdx].durationMs || 0,
      createdAt: meta.existingSession?.createdAt || Date.now(),
      lastPlayedAt: Date.now(),
    };

    currentSession = session;
    await saveMediaSession(session);
    await syncSessionToHistory(session);
    router.replaceQuery({ sessionId: session.id });
    await refreshRecentAndSnapshots();
    await playItemAt(startIdx);
  }

  async function handleOpenFolder() {
    errorMsg = "";
    if (hasDirPicker) {
      try {
        const dirHandle = await pickDirectoryWithFsa();
        if (!dirHandle) return;
        isLoading = true;
        const existing = await findExistingDirSession(dirHandle);
        const entries = await scanDirectoryHandle(dirHandle);
        isLoading = false;
        await applyScannedSession(entries, {
          kind: "folder",
          name: dirHandle.name,
          storageMode: "fsa",
          dirHandle,
          existingSession: existing,
        });
      } catch (err) {
        isLoading = false;
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } else {
      folderInputEl?.click();
    }
  }

  async function handleFolderInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    if (!input.files?.length) return;
    const entries = scanFileList(input.files);
    const firstRel = entries[0]?.relPath || "";
    const folderName = firstRel.includes("/") ? firstRel.split("/")[0] : t("mp.untitledFolder");
    input.value = "";
    await applyScannedSession(entries, {
      kind: "folder",
      name: folderName,
      storageMode: "memory",
    });
  }

  async function handleOpenFiles() {
    errorMsg = "";
    if (hasFilePicker) {
      try {
        const handles = await pickMediaFilesWithFsa();
        if (!handles?.length) return;
        const entries: ScannedEntry[] = [];
        const mediaHandles: FileSystemFileHandle[] = [];
        const subHandles: FileSystemFileHandle[] = [];

        for (const h of handles) {
          const f = await h.getFile();
          entries.push({
            relPath: f.name,
            name: f.name,
            file: f,
            fileHandle: h,
            size: f.size,
            lastModified: f.lastModified,
          });
          if (isSubtitleFile(f.name)) {
            subHandles.push(h);
          } else {
            mediaHandles.push(h);
          }
        }

        const firstMedia = entries.find((x) => !isSubtitleFile(x.name)) || entries[0];
        const sessionName =
          mediaHandles.length > 1
            ? `${firstMedia.name} (+${mediaHandles.length - 1})`
            : firstMedia.name;

        await applyScannedSession(entries, {
          kind: "files",
          name: sessionName,
          storageMode: "fsa",
          fileHandles: mediaHandles,
          subtitleHandles: subHandles,
        });
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } else {
      filesInputEl?.click();
    }
  }

  async function handleFilesInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    if (!input.files?.length) return;
    const entries = scanFileList(input.files);
    input.value = "";
    const mediaCount = entries.filter((x) => !isSubtitleFile(x.name)).length;
    const firstMedia = entries.find((x) => !isSubtitleFile(x.name)) || entries[0];
    if (!firstMedia) return;
    const sessionName =
      mediaCount > 1 ? `${firstMedia.name} (+${mediaCount - 1})` : firstMedia.name;
    await applyScannedSession(entries, {
      kind: "files",
      name: sessionName,
      storageMode: "memory",
    });
  }

  async function handleOpenUrlSubmit(e: Event) {
    e.preventDefault();
    const raw = urlInput.trim();
    if (!raw) return;
    activePopover = "none";
    errorMsg = "";

    const ext = getExtension(raw);
    let displayName = raw;
    try {
      const u = new URL(raw);
      const seg = u.pathname.split("/").filter(Boolean).pop();
      if (seg) displayName = decodeURIComponent(seg);
    } catch {
      // Keep raw
    }

    const item: PlaylistItem = {
      id: `url-${Date.now()}`,
      name: displayName,
      relPath: raw,
      dirPath: "",
      ext,
      isAudioOnly: false,
      size: 0,
      lastModified: Date.now(),
      url: raw,
      subtitles: [],
    };

    playlist = [item];
    const session: MediaSessionRecord = {
      id: generateSessionId(),
      kind: "url",
      name: displayName,
      storageMode: "url",
      streamUrl: raw,
      items: [
        {
          relPath: raw,
          name: displayName,
          size: 0,
          lastModified: Date.now(),
          isAudioOnly: false,
        },
      ],
      currentItemPath: raw,
      currentPositionMs: 0,
      currentDurationMs: 0,
      createdAt: Date.now(),
      lastPlayedAt: Date.now(),
    };
    currentSession = session;
    await saveMediaSession(session);
    await syncSessionToHistory(session);
    router.replaceQuery({ sessionId: session.id });
    await refreshRecentAndSnapshots();
    await playItemAt(0);
  }

  async function loadExternalSubtitleFiles(files: File[]) {
    if (!player || !activeItem) {
      errorMsg = t("mp.openMediaFirst");
      return;
    }
    let lastLoadedId = -1;
    for (const rawFile of files) {
      if (!isSubtitleFile(rawFile.name)) continue;
      try {
        const normFile = await normalizeSubtitleFile(rawFile);
        const ext = getExtension(normFile.name).toUpperCase();
        const streamId = await player.loadExternalSubtitle({
          source: normFile,
          lang: "und",
          title: rawFile.name,
        });
        if (typeof streamId === "number" && streamId >= 0) {
          lastLoadedId = streamId;
          subtitleTracks = [
            ...subtitleTracks,
            {
              id: streamId,
              label: rawFile.name,
              detail: `${ext} · ${t("mp.external")}`,
              isExternal: true,
              externalSource: normFile,
            },
          ];
        }
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    }
    if (lastLoadedId >= 0) {
      await handleSelectSubtitle(lastLoadedId);
      showOsd(`${t("mp.subtitleLoaded")}`);
    }
  }

  async function handleAddSubtitleClick() {
    if (hasFilePicker) {
      try {
        const handles = await pickSubtitleFilesWithFsa();
        if (!handles?.length) return;
        const files = await Promise.all(handles.map((h) => h.getFile()));
        await loadExternalSubtitleFiles(files);
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } else {
      subtitleInputEl?.click();
    }
  }

  async function handleSubtitleInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    if (!input.files?.length) return;
    const files = Array.from(input.files);
    input.value = "";
    await loadExternalSubtitleFiles(files);
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    if (!e.dataTransfer) return;

    const entries = await scanDataTransfer(e.dataTransfer);
    if (!entries.length) return;

    // If user dropped ONLY subtitle files onto an already playing video, load them as external subtitles!
    const allSubsOnly = entries.every((x) => isSubtitleFile(x.name));
    if (allSubsOnly && player && activeItem) {
      const files = entries.map((x) => x.file).filter((f): f is File => Boolean(f));
      await loadExternalSubtitleFiles(files);
      return;
    }

    const firstMedia = entries.find((x) => !isSubtitleFile(x.name)) || entries[0];
    const hasSubDirs = entries.some((x) => x.relPath.includes("/"));
    const sessionName = hasSubDirs
      ? entries[0].relPath.split("/")[0]
      : entries.filter((x) => !isSubtitleFile(x.name)).length > 1
        ? `${firstMedia.name} (+${entries.filter((x) => !isSubtitleFile(x.name)).length - 1})`
        : firstMedia.name;

    await applyScannedSession(entries, {
      kind: hasSubDirs ? "folder" : "files",
      name: sessionName,
      storageMode: "memory",
    });
  }

  /* ===========================
   * Session Restoration (IndexedDB + History)
   * =========================== */

  async function restoreSession(session: MediaSessionRecord, requestPermission: boolean) {
    errorMsg = "";
    if (session.kind === "url" && session.streamUrl) {
      urlInput = session.streamUrl;
      const item: PlaylistItem = {
        id: `url-${session.id}`,
        name: session.name,
        relPath: session.streamUrl,
        dirPath: "",
        ext: getExtension(session.streamUrl),
        isAudioOnly: false,
        size: 0,
        lastModified: session.lastPlayedAt,
        url: session.streamUrl,
        subtitles: [],
        positionMs: session.currentPositionMs,
        durationMs: session.currentDurationMs,
      };
      playlist = [item];
      currentSession = session;
      pendingPermissionSession = null;
      await playItemAt(0, session.currentPositionMs);
      return;
    }

    if (session.kind === "folder" && session.dirHandle) {
      const granted = await ensureHandlePermission(session.dirHandle, requestPermission);
      if (!granted) {
        pendingPermissionSession = session;
        return;
      }
      isLoading = true;
      try {
        const entries = await scanDirectoryHandle(session.dirHandle);
        isLoading = false;
        await applyScannedSession(entries, {
          kind: "folder",
          name: session.dirHandle.name || session.name,
          storageMode: "fsa",
          dirHandle: session.dirHandle,
          existingSession: session,
        });
      } catch (err) {
        isLoading = false;
        errorMsg = err instanceof Error ? err.message : String(err);
      }
      return;
    }

    if (session.kind === "files" && session.fileHandles?.length) {
      const allHandles = [...session.fileHandles, ...(session.subtitleHandles || [])];
      for (const h of allHandles) {
        const granted = await ensureHandlePermission(h, requestPermission);
        if (!granted) {
          pendingPermissionSession = session;
          return;
        }
      }
      isLoading = true;
      try {
        const entries: ScannedEntry[] = [];
        for (const h of allHandles) {
          const f = await h.getFile();
          entries.push({
            relPath: f.name,
            name: f.name,
            file: f,
            fileHandle: h,
            size: f.size,
            lastModified: f.lastModified,
          });
        }
        isLoading = false;
        await applyScannedSession(entries, {
          kind: "files",
          name: session.name,
          storageMode: "fsa",
          fileHandles: session.fileHandles,
          subtitleHandles: session.subtitleHandles,
          existingSession: session,
        });
      } catch (err) {
        isLoading = false;
        errorMsg = err instanceof Error ? err.message : String(err);
      }
      return;
    }

    // Memory-only session cannot be re-opened after reload
    errorMsg = t("mp.memorySessionExpired");
  }

  async function handleDeleteRecentSession(id: string) {
    await deleteMediaSession(id);
    await historyStore.remove(id);
    if (currentSession?.id === id) {
      currentSession = null;
    }
    if (pendingPermissionSession?.id === id) {
      pendingPermissionSession = null;
    }
    await refreshRecentAndSnapshots();
  }

  /* ===========================
   * Playback Controls
   * =========================== */

  async function togglePlayPause() {
    if (!player) {
      if (playlist.length > 0 && activeIndex >= 0) {
        await playItemAt(activeIndex);
      }
      return;
    }
    if (isEnded) {
      await playItemAt(activeIndex, 0);
      return;
    }
    if (isPlaying) {
      await player.pause();
      showOsd(t("mp.paused"));
    } else {
      await player.play({
        audio: true,
        video: !activeItem?.isAudioOnly,
        subtitle: subtitleEnabled,
      });
      if (player.isSuspended()) {
        await player.resume();
      }
      showOsd(t("mp.playing"));
    }
  }

  async function seekToMs(targetMs: number) {
    if (!player) return;
    const clamped = Math.max(0, durationMs > 0 ? Math.min(durationMs, targetMs) : targetMs);
    currentTimeMs = clamped;
    try {
      await player.seek(BigInt(Math.floor(clamped)));
    } catch {
      // Ignore seek error
    }
  }

  async function seekRelative(deltaMs: number) {
    if (!player) return;
    const target = Math.max(0, durationMs > 0 ? Math.min(durationMs, currentTimeMs + deltaMs) : currentTimeMs + deltaMs);
    await seekToMs(target);
    const sign = deltaMs >= 0 ? "+" : "";
    showOsd(`${sign}${Math.round(deltaMs / 1000)}s (${formatTimeMs(target)})`);
  }

  async function stepNextFrame() {
    if (!player || isMseMode) {
      if (isMseMode) showOsd(t("mp.frameStepMseUnsupported"));
      return;
    }
    if (isPlaying) {
      await player.pause();
    }
    try {
      await player.playNextFrame();
      showOsd(t("mp.nextFrame"));
    } catch {
      // Ignore
    }
  }

  function setVolumeLevel(vol: number) {
    const clamped = Math.max(0, Math.min(2, Math.round(vol * 100) / 100));
    updateSettings({ volume: clamped, muted: clamped === 0 });
    player?.setVolume(clamped, true);
    showOsd(`${t("mp.volume")} ${Math.round(clamped * 100)}%`);
  }

  function toggleMute() {
    const nextMuted = !settings.muted;
    updateSettings({ muted: nextMuted });
    player?.setVolume(nextMuted ? 0 : settings.volume, true);
    showOsd(nextMuted ? t("mp.muted") : `${t("mp.volume")} ${Math.round(settings.volume * 100)}%`);
  }

  function setSpeed(rate: number) {
    const clamped = Math.max(0.25, Math.min(4, Math.round(rate * 100) / 100));
    updateSettings({ playbackRate: clamped });
    player?.setPlaybackRate(clamped);
    showOsd(`${t("mp.speed")} ${clamped}×`);
  }

  function cycleLoopMode() {
    const idx = LOOP_ORDER.indexOf(settings.loopMode);
    const next = LOOP_ORDER[(idx + 1) % LOOP_ORDER.length];
    updateSettings({ loopMode: next });
    player?.setLoop(next === "repeat-one");
    showOsd(t(`mp.loop.${next}`));
  }

  function setRenderMode(mode: 0 | 1) {
    updateSettings({ renderMode: mode });
    player?.setRenderMode(mode as never);
    showOsd(mode === 0 ? t("mp.aspectFit") : t("mp.aspectFill"));
  }

  function rotateVideo() {
    videoRotate = (videoRotate + 90) % 360;
    player?.setRotate(videoRotate);
    showOsd(`${t("mp.rotate")} ${videoRotate}°`);
  }

  function toggleFlipH() {
    flipH = !flipH;
    player?.enableHorizontalFlip(flipH);
    showOsd(`${t("mp.flipH")}: ${flipH ? "ON" : "OFF"}`);
  }

  function toggleFlipV() {
    flipV = !flipV;
    player?.enableVerticalFlip(flipV);
    showOsd(`${t("mp.flipV")}: ${flipV ? "ON" : "OFF"}`);
  }

  function setLoopPointA() {
    loopA = currentTimeMs;
    if (loopB !== null && loopB <= loopA) loopB = null;
    showOsd(`A-B: A = ${formatTimeMs(loopA)}`);
  }

  function setLoopPointB() {
    if (loopA === null) {
      loopA = 0;
    }
    loopB = Math.max(loopA + 500, currentTimeMs);
    showOsd(`A-B: ${formatTimeMs(loopA)} → ${formatTimeMs(loopB)}`);
  }

  function clearAbLoop() {
    loopA = null;
    loopB = null;
    showOsd(t("mp.abLoopCleared"));
  }

  /* ===========================
   * Subtitles & Tracks
   * =========================== */

  function toggleSubtitleEnabled() {
    subtitleEnabled = !subtitleEnabled;
    player?.setSubtitleEnable(subtitleEnabled);
    showOsd(`${t("mp.subtitles")}: ${subtitleEnabled ? "ON" : "OFF"}`);
  }

  async function handleSelectSubtitle(id: number) {
    if (!player) return;
    if (id === -1) {
      subtitleEnabled = false;
      selectedSubtitleId = -1;
      player.setSubtitleEnable(false);
      showOsd(`${t("mp.subtitles")}: OFF`);
      return;
    }
    try {
      await player.selectSubtitle(id);
      selectedSubtitleId = id;
      subtitleEnabled = true;
      player.setSubtitleEnable(true);
      const track = subtitleTracks.find((x) => x.id === id);
      showOsd(`${t("mp.subtitles")}: ${track?.label || `#${id}`}`);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function adjustSubtitleDelay(deltaMs: number) {
    subtitleDelayMs = deltaMs === 0 ? 0 : subtitleDelayMs + deltaMs;
    player?.setSubtitleDelay(subtitleDelayMs);
    const sign = subtitleDelayMs > 0 ? "+" : "";
    showOsd(`${t("mp.subtitleDelay")}: ${sign}${subtitleDelayMs} ms`);
  }

  async function handleSelectAudio(id: number) {
    if (!player) return;
    try {
      await player.selectAudio(id);
      selectedAudioId = id;
      const track = audioTracks.find((x) => x.id === id);
      showOsd(`${t("mp.audioTrack")}: ${track?.label || `#${id}`}`);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleSelectVideo(id: number) {
    if (!player) return;
    try {
      await player.selectVideo(id);
      selectedVideoId = id;
      const track = videoTracks.find((x) => x.id === id);
      showOsd(`${t("mp.videoTrack")}: ${track?.label || `#${id}`}`);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  /* ===========================
   * Original-Resolution Snapshot
   * =========================== */

  async function handleCaptureSnapshot() {
    if (!player || !playerMountEl || !activeItem || isAudioOnlyActive || capturingSnapshot) {
      return;
    }
    capturingSnapshot = true;
    try {
      const capturedAt = Date.now();
      const mediaTimeMs = currentTimeMs;
      const { blob, width, height } = await captureRawVideoFrame(
        player,
        playerMountEl,
        nativeWidth,
        nativeHeight,
      );
      const fileName = buildPotPlayerSnapshotFilename(activeItem.name, capturedAt, mediaTimeMs);
      const record: SnapshotRecord = {
        id: generateSnapshotId(),
        fileName,
        mediaFileName: activeItem.name,
        mediaTimeMs,
        capturedAt,
        width,
        height,
        sizeBytes: blob.size,
        blob,
      };
      await saveSnapshotRecord(record);
      snapshots = [record, ...snapshots];

      // Camera flash + OSD
      flashActive = true;
      setTimeout(() => {
        flashActive = false;
      }, 220);
      showOsd(`${t("mp.snapshotSaved")} (${width}×${height})`, 2600);
    } catch (err) {
      errorMsg = `${t("mp.snapshotFailed")}: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      capturingSnapshot = false;
    }
  }

  async function handleDeleteSnapshot(id: string) {
    await deleteSnapshotRecord(id);
    snapshots = snapshots.filter((s) => s.id !== id);
  }

  async function handleClearAllSnapshots() {
    await clearAllSnapshotRecords();
    snapshots = [];
  }

  /* ===========================
   * Seek Bar Scrubbing
   * =========================== */

  function calcSeekTimeFromEvent(e: PointerEvent | MouseEvent): number {
    if (!seekBarEl || durationMs <= 0) return 0;
    const rect = seekBarEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    return ratio * durationMs;
  }

  function handleSeekPointerDown(e: PointerEvent) {
    if (!seekBarEl || durationMs <= 0) return;
    seekBarEl.setPointerCapture(e.pointerId);
    isScrubbing = true;
    scrubTimeMs = calcSeekTimeFromEvent(e);
  }

  function handleSeekPointerMove(e: PointerEvent) {
    if (!seekBarEl || durationMs <= 0) return;
    const rect = seekBarEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    hoverPercent = ratio * 100;
    hoverTimeMs = ratio * durationMs;
    if (isScrubbing) {
      scrubTimeMs = hoverTimeMs;
    }
  }

  function handleSeekPointerUp(e: PointerEvent) {
    if (!isScrubbing) return;
    const target = calcSeekTimeFromEvent(e);
    isScrubbing = false;
    void seekToMs(target);
  }

  /* ===========================
   * Fullscreen & PiP
   * =========================== */

  async function toggleFullscreen() {
    if (!stageEl) return;
    try {
      if (document.fullscreenElement === stageEl) {
        await document.exitFullscreen();
      } else {
        await stageEl.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen errors
    }
  }

  async function togglePiP() {
    if (!playerMountEl) return;
    const videoEl = playerMountEl.querySelector("video");
    if (!videoEl || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await videoEl.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP errors
    }
  }

  function handleFullscreenChange() {
    isFullscreen = Boolean(stageEl && document.fullscreenElement === stageEl);
    if (player && playerMountEl) {
      const rect = playerMountEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        player.resize(rect.width, rect.height);
      }
    }
  }

  /* ===========================
   * Keyboard Shortcuts
   * =========================== */

  function handleKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (snapshotsModalOpen) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
      e.preventDefault();
      void handleCaptureSnapshot();
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    switch (e.key) {
      case " ":
        if (activeItem) {
          e.preventDefault();
          void togglePlayPause();
        }
        break;
      case "ArrowLeft":
        if (activeItem) {
          e.preventDefault();
          void seekRelative(e.shiftKey ? -30000 : -5000);
        }
        break;
      case "ArrowRight":
        if (activeItem) {
          e.preventDefault();
          void seekRelative(e.shiftKey ? 30000 : 5000);
        }
        break;
      case "ArrowUp":
        if (activeItem) {
          e.preventDefault();
          setVolumeLevel(effectiveVolume + 0.05);
        }
        break;
      case "ArrowDown":
        if (activeItem) {
          e.preventDefault();
          setVolumeLevel(effectiveVolume - 0.05);
        }
        break;
      case "m":
      case "M":
        if (activeItem) {
          e.preventDefault();
          toggleMute();
        }
        break;
      case "f":
      case "F":
        if (activeItem) {
          e.preventDefault();
          void toggleFullscreen();
        }
        break;
      case "v":
      case "V":
        if (activeItem) {
          e.preventDefault();
          toggleSubtitleEnabled();
        }
        break;
      case "g":
      case "G":
        if (activeItem) {
          e.preventDefault();
          adjustSubtitleDelay(-100);
        }
        break;
      case "h":
      case "H":
        if (activeItem) {
          e.preventDefault();
          adjustSubtitleDelay(100);
        }
        break;
      case ".":
        if (activeItem && !isPlaying) {
          e.preventDefault();
          void stepNextFrame();
        }
        break;
      case "[":
        if (activeItem) {
          e.preventDefault();
          setSpeed(settings.playbackRate - 0.25);
        }
        break;
      case "]":
        if (activeItem) {
          e.preventDefault();
          setSpeed(settings.playbackRate + 0.25);
        }
        break;
      case "\\":
        if (activeItem) {
          e.preventDefault();
          setSpeed(1);
        }
        break;
      case "Tab":
        if (activeItem) {
          e.preventDefault();
          statsOpen = !statsOpen;
        }
        break;
      case "PageUp":
        if (activeIndex > 0) {
          e.preventDefault();
          void playItemAt(activeIndex - 1);
        }
        break;
      case "PageDown":
        if (activeIndex >= 0 && activeIndex + 1 < playlist.length) {
          e.preventDefault();
          void playItemAt(activeIndex + 1);
        }
        break;
      case "Escape":
        if (activePopover !== "none") {
          activePopover = "none";
        }
        break;
    }
  }

  function removePlaylistItem(idx: number) {
    if (idx < 0 || idx >= playlist.length) return;
    const removingActive = idx === activeIndex;
    const nextList = playlist.filter((_, i) => i !== idx);
    playlist = nextList;
    if (nextList.length === 0) {
      activeIndex = -1;
      void destroyPlayerInstance();
    } else if (removingActive) {
      const nextIdx = Math.min(idx, nextList.length - 1);
      void playItemAt(nextIdx);
    } else if (idx < activeIndex) {
      activeIndex -= 1;
    }
  }

  function clearPlaylist() {
    void persistCurrentProgress(true);
    playlist = [];
    activeIndex = -1;
    currentSession = null;
    void destroyPlayerInstance();
  }

  onMount(async () => {
    await refreshRecentAndSnapshots();

    if (playerMountEl && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry || !player || capturingSnapshot) return;
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          player.resize(width, height);
        }
      });
      resizeObserver.observe(playerMountEl);
    }

    // Restore session from URL query (?sessionId=...) if navigated from HistoryDrawer
    const querySessionId = new URLSearchParams(router.search).get("sessionId");
    if (querySessionId) {
      const rec = await getMediaSession(querySessionId);
      if (rec) {
        await restoreSession(rec, false);
      }
    }
  });

  onDestroy(() => {
    void persistCurrentProgress(true);
    if (osdTimer) clearTimeout(osdTimer);
    if (hideControlsTimer) clearTimeout(hideControlsTimer);
    if (progressPersistTimer) clearTimeout(progressPersistTimer);
    if (statsTimer) clearInterval(statsTimer);
    resizeObserver?.disconnect();
    void destroyPlayerInstance();
  });
</script>

<svelte:window
  onkeydown={handleKeydown}
  onfullscreenchange={handleFullscreenChange}
  onclick={() => {
    if (activePopover !== "none") activePopover = "none";
  }}
/>

<!-- Hidden fallback file inputs -->
<input
  bind:this={folderInputEl}
  type="file"
  webkitdirectory
  multiple
  class="hidden-input"
  onchange={handleFolderInputChange}
/>
<input
  bind:this={filesInputEl}
  type="file"
  multiple
  class="hidden-input"
  onchange={handleFilesInputChange}
/>
<input
  bind:this={subtitleInputEl}
  type="file"
  multiple
  accept=".ass,.ssa,.srt,.vtt,.sub,.ttml,.xml"
  class="hidden-input"
  onchange={handleSubtitleInputChange}
/>

<div class="mp-root">
  <!-- Top Toolbar -->
  <div class="mp-toolbar panel">
    <div class="mp-toolbar-left">
      <button type="button" class="btn btn-sm btn-primary" onclick={handleOpenFolder}>
        <Icon name="folder-open" size={15} />
        <span>{t("mp.openFolder")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handleOpenFiles}>
        <Icon name="file-plus" size={15} />
        <span>{t("mp.openFiles")}</span>
      </button>
      <div class="popover-anchor">
        <button
          type="button"
          class="btn btn-sm"
          class:active={activePopover === "url"}
          onclick={(e) => {
            e.stopPropagation();
            activePopover = activePopover === "url" ? "none" : "url";
          }}
        >
          <Icon name="globe" size={15} />
          <span>{t("mp.openUrl")}</span>
        </button>
        {#if activePopover === "url"}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <form class="mp-popover url-popover" onclick={(e) => e.stopPropagation()} onsubmit={handleOpenUrlSubmit}>
            <label class="field-label" for="mp-url-input">{t("mp.streamUrlLabel")}</label>
            <div class="url-row">
              <input
                id="mp-url-input"
                type="url"
                class="input"
                bind:value={urlInput}
                placeholder="https://example.com/video.mkv / .m3u8 / .mpd"
                required
              />
              <button type="submit" class="btn btn-sm btn-primary">{t("mp.play")}</button>
            </div>
          </form>
        {/if}
      </div>
      {#if activeItem}
        <button type="button" class="btn btn-sm" onclick={handleAddSubtitleClick}>
          <Icon name="subtitles" size={15} />
          <span>{t("mp.addSubtitle")}</span>
        </button>
      {/if}
    </div>

    <div class="mp-toolbar-right">
      {#if activeItem && !isAudioOnlyActive}
        <button
          type="button"
          class="btn btn-sm"
          onclick={handleCaptureSnapshot}
          disabled={capturingSnapshot}
          title={`${t("mp.takeSnapshot")} (Ctrl+E)`}
        >
          <Icon name="camera" size={15} />
          <span>{t("mp.snapshot")}</span>
        </button>
      {/if}
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => (snapshotsModalOpen = true)}
        title={t("mp.snapshotsTitle")}
      >
        <Icon name="image" size={15} />
        <span>{t("mp.snapshots")}</span>
        {#if snapshots.length > 0}
          <span class="badge-pill">{snapshots.length}</span>
        {/if}
      </button>
      {#if activeItem}
        <button
          type="button"
          class="btn btn-sm"
          class:active={statsOpen}
          onclick={() => (statsOpen = !statsOpen)}
          title={`${t("mp.mediaInfo")} (Tab)`}
        >
          <Icon name="info" size={15} />
        </button>
      {/if}
      <button
        type="button"
        class="btn btn-sm"
        class:active={settings.playlistOpen}
        onclick={() => updateSettings({ playlistOpen: !settings.playlistOpen })}
        title={t("mp.playlist")}
      >
        <Icon name="list" size={15} />
        <span>{t("mp.playlist")}</span>
        {#if playlist.length > 0}
          <span class="badge-pill">{playlist.length}</span>
        {/if}
      </button>
    </div>
  </div>

  <!-- Pending FSA Permission Banner -->
  {#if pendingPermissionSession}
    <div class="permission-banner panel">
      <div class="permission-info">
        <Icon name="folder-open" size={18} />
        <div>
          <strong>{pendingPermissionSession.name}</strong>
          <p>{t("mp.permissionBannerDesc")}</p>
        </div>
      </div>
      <div class="permission-actions">
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => pendingPermissionSession && restoreSession(pendingPermissionSession, true)}
        >
          {t("mp.authorizeResume")}
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => (pendingPermissionSession = null)}
        >
          {t("nav.close")}
        </button>
      </div>
    </div>
  {/if}

  {#if errorMsg}
    <div class="alert alert-error mp-alert">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <!-- Main Workspace: Video Stage + Playlist Sidebar -->
  <div class="mp-workspace" class:playlist-closed={!settings.playlistOpen}>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={stageEl}
      class="player-stage"
      class:is-empty={!activeItem}
      class:is-audio={Boolean(activeItem && isAudioOnlyActive)}
      class:dragging={isDragging}
      class:hide-cursor={!controlsVisible && isPlaying && activeItem && !isAudioOnlyActive}
      onmousemove={bumpControlsActivity}
      onpointerdown={(e) => {
        if (e.pointerType === "touch" && !controlsVisible && activeItem && !isAudioOnlyActive) {
          revealOnlyOnClick = true;
          bumpControlsActivity();
        } else {
          revealOnlyOnClick = false;
          bumpControlsActivity();
        }
      }}
      ondragover={(e) => {
        e.preventDefault();
        isDragging = true;
      }}
      ondragleave={() => (isDragging = false)}
      ondrop={handleDrop}
    >
      <!-- AVPlayer Mount Layer (strictly raw video/canvas + subtitle overlay) -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        bind:this={playerMountEl}
        class="avplayer-mount"
        onclick={() => {
          if (activePopover !== "none") {
            activePopover = "none";
          } else if (revealOnlyOnClick) {
            revealOnlyOnClick = false;
          } else if (activeItem) {
            void togglePlayPause();
          }
        }}
        ondblclick={() => activeItem && void toggleFullscreen()}
      ></div>

      <!-- Audio-Only Stage Overlay -->
      {#if activeItem && isAudioOnlyActive}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class="audio-stage-overlay" onclick={() => void togglePlayPause()}>
          <div class="audio-disc" class:spinning={isPlaying}>
            <Icon name="music" size={44} />
          </div>
          <div class="audio-title">{activeItem.name}</div>
          <div class="audio-meta">
            <span>{activeItem.ext.toUpperCase()}</span>
            {#if audioSampleRate > 0}
              <span>·</span>
              <span>{Math.round(audioSampleRate / 100) / 10} kHz</span>
            {/if}
            {#if audioChannels > 0}
              <span>·</span>
              <span>{audioChannels} ch</span>
            {/if}
          </div>
        </div>
      {/if}

      <!-- Empty Welcome State -->
      {#if !activeItem}
        <div class="stage-empty">
          <div class="empty-hero">
            <div class="empty-icon">
              <Icon name="play-circle" size={44} />
            </div>
            <h2>{t("mp.emptyTitle")}</h2>
            <p>{t("mp.emptyDesc")}</p>
            <div class="empty-cta">
              <button type="button" class="btn btn-primary" onclick={handleOpenFolder}>
                <Icon name="folder-open" size={16} />
                <span>{t("mp.openFolder")}</span>
              </button>
              <button type="button" class="btn" onclick={handleOpenFiles}>
                <Icon name="file-plus" size={16} />
                <span>{t("mp.openFiles")}</span>
              </button>
            </div>
            <div class="format-badges">
              <span>MP4</span><span>MKV</span><span>HEVC / H.265</span><span>AV1</span>
              <span>WebM</span><span>FLV</span><span>TS</span><span>AVI</span>
              <span>FLAC / MP3</span><span>ASS / SRT / VTT</span>
            </div>
          </div>

          {#if recentSessions.length > 0}
            <div class="recent-box">
              <div class="recent-title">
                <Icon name="history" size={14} />
                <span>{t("mp.recentSessions")}</span>
              </div>
              <div class="recent-list">
                {#each recentSessions.slice(0, 6) as rec (rec.id)}
                  <div class="recent-row">
                    <button
                      type="button"
                      class="recent-open-btn"
                      onclick={() => void restoreSession(rec, true)}
                    >
                      <Icon
                        name={rec.kind === "folder" ? "folder" : rec.kind === "url" ? "globe" : "film"}
                        size={15}
                      />
                      <div class="recent-meta">
                        <span class="recent-name">{rec.name}</span>
                        <span class="recent-sub">
                          {rec.items.length} {t("mp.itemsCount")}
                          {#if rec.currentPositionMs > 0}
                            · {formatTimeMs(rec.currentPositionMs)}
                            {#if rec.currentDurationMs > 0}
                              / {formatTimeMs(rec.currentDurationMs)}
                            {/if}
                          {/if}
                          · {formatRelativeTime(rec.lastPlayedAt, i18n.locale)}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      class="recent-del-btn"
                      onclick={() => void handleDeleteRecentSession(rec.id)}
                      title={t("common.delete")}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      {/if}

      <!-- Drag Drop Overlay -->
      {#if isDragging}
        <div class="drop-overlay">
          <Icon name="upload" size={34} />
          <span>{activeItem ? t("mp.dropHintActive") : t("mp.dropHintEmpty")}</span>
        </div>
      {/if}

      <!-- Loading Spinner -->
      {#if isLoading}
        <div class="stage-loading">
          <div class="mp-spinner"></div>
          <span>{t("mp.loadingMedia")}</span>
        </div>
      {/if}

      <!-- Snapshot Camera Flash -->
      {#if flashActive}
        <div class="snapshot-flash"></div>
      {/if}

      <!-- Top Title & OSD -->
      {#if activeItem && controlsVisible}
        <div class="stage-top-bar">
          <div class="stage-file-title" title={activeItem.relPath}>
            <span class="ext-chip">{activeItem.ext.toUpperCase() || "STREAM"}</span>
            <span class="title-text">{activeItem.name}</span>
          </div>
          <div class="stage-top-badges">
            {#if nativeWidth > 0 && nativeHeight > 0}
              <span class="mode-chip">{nativeWidth}×{nativeHeight}</span>
            {/if}
            <span class="mode-chip mode-chip-engine">{isMseMode ? "MSE" : settings.enableWebCodecs ? "WebCodecs/WASM" : "WASM"}</span>
          </div>
        </div>
      {/if}

      {#if osdText}
        <div class="stage-osd">{osdText}</div>
      {/if}

      <!-- Media Info / Stats HUD (Tab) -->
      {#if statsOpen && activeItem}
        <div class="stats-hud">
          <div class="stats-header">
            <span>{t("mp.mediaInfo")}</span>
            <button type="button" class="stats-close" onclick={() => (statsOpen = false)}>
              <Icon name="x" size={13} />
            </button>
          </div>
          <div class="stats-grid">
            <span class="sk">{t("mp.infoFile")}</span><span class="sv">{activeItem.name}</span>
            {#if activeItem.size > 0}
              <span class="sk">{t("mp.infoSize")}</span><span class="sv">{formatByteSize(activeItem.size)}</span>
            {/if}
            <span class="sk">{t("mp.infoEngine")}</span><span class="sv">{isMseMode ? "MSE (Native)" : "libmedia (WebCodecs + WASM)"}</span>
            {#if nativeWidth > 0 && nativeHeight > 0}
              <span class="sk">{t("mp.infoResolution")}</span><span class="sv">{nativeWidth} × {nativeHeight}{videoFps ? ` @ ${videoFps} fps` : ""}</span>
            {/if}
            {#if videoCodecName}
              <span class="sk">{t("mp.infoVideo")}</span><span class="sv">{videoCodecName} ({videoTracks.length} {t("mp.tracks")})</span>
            {/if}
            {#if audioSampleRate > 0 || audioChannels > 0}
              <span class="sk">{t("mp.infoAudio")}</span><span class="sv">{audioSampleRate ? `${audioSampleRate} Hz` : ""} {audioChannels ? `${audioChannels} ch` : ""} ({audioTracks.length} {t("mp.tracks")})</span>
            {/if}
            <span class="sk">{t("mp.infoSubtitles")}</span><span class="sv">{subtitleTracks.length} ({activeItem.subtitles.length} {t("mp.autoMatched")})</span>
            {#if chapters.length > 0}
              <span class="sk">{t("mp.chapters")}</span><span class="sv">{chapters.length}</span>
            {/if}
          </div>
        </div>
      {/if}

      <!-- Bottom Control Bar -->
      {#if activeItem}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          class="control-bar"
          class:hidden={!controlsVisible}
          onclick={(e) => e.stopPropagation()}
        >
          <!-- Seek Bar -->
          <div
            bind:this={seekBarEl}
            class="seek-bar-wrap"
            role="slider"
            tabindex="0"
            aria-label={t("mp.seek")}
            aria-valuemin={0}
            aria-valuemax={durationMs}
            aria-valuenow={displayTimeMs}
            onpointerdown={handleSeekPointerDown}
            onpointermove={handleSeekPointerMove}
            onpointerup={handleSeekPointerUp}
            onpointerleave={() => {
              hoverTimeMs = null;
            }}
          >
            {#if hoverTimeMs !== null && durationMs > 0}
              <div class="seek-tooltip" style="left: {Math.max(4, Math.min(96, hoverPercent))}%">
                {formatTimeMs(hoverTimeMs)}
              </div>
            {/if}
            <div class="seek-track">
              {#if loopA !== null && loopB !== null && durationMs > 0}
                <div
                  class="seek-ab-range"
                  style="left: {(loopA / durationMs) * 100}%; width: {((loopB - loopA) / durationMs) * 100}%"
                ></div>
              {/if}
              <div class="seek-fill" style="width: {progressPercent}%"></div>
              {#each chapters as ch (ch.id)}
                {#if durationMs > 0 && ch.startMs > 0}
                  <div
                    class="chapter-tick"
                    style="left: {(ch.startMs / durationMs) * 100}%"
                    title={ch.title}
                  ></div>
                {/if}
              {/each}
              <div class="seek-thumb" style="left: {progressPercent}%"></div>
            </div>
          </div>

          <!-- Controls Row -->
          <div class="controls-row">
            <div class="ctrl-group">
              <button
                type="button"
                class="ctrl-btn"
                onclick={() => void togglePlayPause()}
                title={isPlaying ? `${t("mp.pause")} (Space)` : `${t("mp.play")} (Space)`}
              >
                <Icon name={isPlaying ? "pause" : "play"} size={18} />
              </button>
              <button
                type="button"
                class="ctrl-btn"
                disabled={activeIndex <= 0}
                onclick={() => void playItemAt(activeIndex - 1)}
                title={`${t("mp.prev")} (PageUp)`}
              >
                <Icon name="skip-back" size={16} />
              </button>
              <button
                type="button"
                class="ctrl-btn"
                disabled={activeIndex < 0 || activeIndex + 1 >= playlist.length}
                onclick={() => void playItemAt(activeIndex + 1)}
                title={`${t("mp.next")} (PageDown)`}
              >
                <Icon name="skip-forward" size={16} />
              </button>
              {#if !isAudioOnlyActive && !isMseMode}
                <button
                  type="button"
                  class="ctrl-btn ctrl-text-btn ctrl-desktop-only"
                  onclick={() => void stepNextFrame()}
                  title={`${t("mp.nextFrame")} (.)`}
                >
                  +1F
                </button>
              {/if}

              <div class="volume-wrap">
                <button
                  type="button"
                  class="ctrl-btn"
                  onclick={toggleMute}
                  title={`${t("mp.mute")} (M)`}
                >
                  <Icon name={effectiveVolume === 0 ? "volume-x" : "volume-2"} size={16} />
                </button>
                <input
                  type="range"
                  class="volume-slider"
                  min="0"
                  max="2"
                  step="0.05"
                  value={effectiveVolume}
                  oninput={(e) => setVolumeLevel(Number((e.currentTarget as HTMLInputElement).value))}
                  aria-label={t("mp.volume")}
                />
                <span class="vol-pct">{Math.round(effectiveVolume * 100)}%</span>
              </div>

              <span class="time-display">
                {formatTimeMs(displayTimeMs)} / {formatTimeMs(durationMs)}
              </span>
            </div>

            <div class="ctrl-group">
              <!-- Snapshot Button -->
              {#if !isAudioOnlyActive}
                <button
                  type="button"
                  class="ctrl-btn"
                  disabled={capturingSnapshot}
                  onclick={() => void handleCaptureSnapshot()}
                  title={`${t("mp.takeSnapshot")} (Ctrl+E)`}
                >
                  <Icon name="camera" size={16} />
                </button>
              {/if}

              <!-- Subtitles Popover -->
              <div class="popover-anchor">
                <button
                  type="button"
                  class="ctrl-btn"
                  class:ctrl-active={subtitleEnabled && subtitleTracks.length > 0}
                  onclick={(e) => {
                    e.stopPropagation();
                    activePopover = activePopover === "subtitles" ? "none" : "subtitles";
                  }}
                  title={`${t("mp.subtitles")} (V)`}
                >
                  <Icon name="subtitles" size={16} />
                </button>
                {#if activePopover === "subtitles"}
                  <div class="ctrl-popover" onclick={(e) => e.stopPropagation()}>
                    <div class="pop-header">
                      <span>{t("mp.subtitles")}</span>
                      <button type="button" class="pop-link" onclick={handleAddSubtitleClick}>
                        + {t("mp.addSubtitle")}
                      </button>
                    </div>
                    <div class="pop-list">
                      <button
                        type="button"
                        class="pop-item"
                        class:selected={!subtitleEnabled || selectedSubtitleId === -1}
                        onclick={() => void handleSelectSubtitle(-1)}
                      >
                        <span>{t("mp.subtitlesOff")}</span>
                      </button>
                      {#each subtitleTracks as sub (sub.id)}
                        <button
                          type="button"
                          class="pop-item"
                          class:selected={subtitleEnabled && selectedSubtitleId === sub.id}
                          onclick={() => void handleSelectSubtitle(sub.id)}
                        >
                          <span class="pop-item-title">{sub.label}</span>
                          {#if sub.detail}
                            <span class="pop-item-sub">{sub.detail}</span>
                          {/if}
                        </button>
                      {/each}
                    </div>
                    <div class="pop-divider"></div>
                    <div class="delay-row">
                      <span>{t("mp.subtitleDelay")}: {subtitleDelayMs > 0 ? `+${subtitleDelayMs}` : subtitleDelayMs}ms</span>
                      <div class="delay-btns">
                        <button type="button" onclick={() => adjustSubtitleDelay(-500)}>-500</button>
                        <button type="button" onclick={() => adjustSubtitleDelay(-100)}>-100</button>
                        <button type="button" onclick={() => adjustSubtitleDelay(0)}>0</button>
                        <button type="button" onclick={() => adjustSubtitleDelay(100)}>+100</button>
                        <button type="button" onclick={() => adjustSubtitleDelay(500)}>+500</button>
                      </div>
                    </div>
                  </div>
                {/if}
              </div>

              <!-- Audio / Video Tracks & Chapters Popover -->
              {#if audioTracks.length > 1 || videoTracks.length > 1 || chapters.length > 0}
                <div class="popover-anchor">
                  <button
                    type="button"
                    class="ctrl-btn ctrl-text-btn"
                    onclick={(e) => {
                      e.stopPropagation();
                      activePopover = activePopover === "tracks" ? "none" : "tracks";
                    }}
                    title={t("mp.tracksAndChapters")}
                  >
                    {t("mp.tracksShort")}
                  </button>
                  {#if activePopover === "tracks"}
                    <div class="ctrl-popover" onclick={(e) => e.stopPropagation()}>
                      {#if audioTracks.length > 0}
                        <div class="pop-header"><span>{t("mp.audioTracks")}</span></div>
                        <div class="pop-list">
                          {#each audioTracks as tr (tr.id)}
                            <button
                              type="button"
                              class="pop-item"
                              class:selected={selectedAudioId === tr.id}
                              onclick={() => void handleSelectAudio(tr.id)}
                            >
                              <span class="pop-item-title">{tr.label}</span>
                              {#if tr.detail}<span class="pop-item-sub">{tr.detail}</span>{/if}
                            </button>
                          {/each}
                        </div>
                      {/if}
                      {#if videoTracks.length > 1}
                        <div class="pop-divider"></div>
                        <div class="pop-header"><span>{t("mp.videoTracks")}</span></div>
                        <div class="pop-list">
                          {#each videoTracks as tr (tr.id)}
                            <button
                              type="button"
                              class="pop-item"
                              class:selected={selectedVideoId === tr.id}
                              onclick={() => void handleSelectVideo(tr.id)}
                            >
                              <span class="pop-item-title">{tr.label}</span>
                              {#if tr.detail}<span class="pop-item-sub">{tr.detail}</span>{/if}
                            </button>
                          {/each}
                        </div>
                      {/if}
                      {#if chapters.length > 0}
                        <div class="pop-divider"></div>
                        <div class="pop-header"><span>{t("mp.chapters")}</span></div>
                        <div class="pop-list">
                          {#each chapters as ch (ch.id)}
                            <button
                              type="button"
                              class="pop-item"
                              onclick={() => {
                                activePopover = "none";
                                void seekToMs(ch.startMs);
                              }}
                            >
                              <span class="pop-item-title">{ch.title}</span>
                              <span class="pop-item-sub">{formatTimeMs(ch.startMs)}</span>
                            </button>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/if}

              <!-- Playback Speed Popover -->
              <div class="popover-anchor">
                <button
                  type="button"
                  class="ctrl-btn ctrl-text-btn"
                  onclick={(e) => {
                    e.stopPropagation();
                    activePopover = activePopover === "speed" ? "none" : "speed";
                  }}
                  title={t("mp.speed")}
                >
                  {settings.playbackRate}×
                </button>
                {#if activePopover === "speed"}
                  <div class="ctrl-popover speed-popover" onclick={(e) => e.stopPropagation()}>
                    <div class="pop-header"><span>{t("mp.speed")}</span></div>
                    <div class="pop-list">
                      {#each SPEED_OPTIONS as spd}
                        <button
                          type="button"
                          class="pop-item"
                          class:selected={settings.playbackRate === spd}
                          onclick={() => {
                            setSpeed(spd);
                            activePopover = "none";
                          }}
                        >
                          <span>{spd}×</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                {/if}
              </div>

              <!-- Video Transform / A-B Loop / Settings Popover -->
              <div class="popover-anchor">
                <button
                  type="button"
                  class="ctrl-btn"
                  onclick={(e) => {
                    e.stopPropagation();
                    activePopover = activePopover === "more" ? "none" : "more";
                  }}
                  title={t("mp.videoSettings")}
                >
                  <Icon name="settings" size={16} />
                </button>
                {#if activePopover === "more"}
                  <div class="ctrl-popover more-popover" onclick={(e) => e.stopPropagation()}>
                    <div class="pop-header"><span>{t("mp.videoTransform")}</span></div>
                    <div class="more-btn-row">
                      <button
                        type="button"
                        class:active={settings.renderMode === 0}
                        onclick={() => setRenderMode(0)}
                      >
                        {t("mp.aspectFit")}
                      </button>
                      <button
                        type="button"
                        class:active={settings.renderMode === 1}
                        onclick={() => setRenderMode(1)}
                      >
                        {t("mp.aspectFill")}
                      </button>
                    </div>
                    <div class="more-btn-row">
                      <button type="button" onclick={rotateVideo}>
                        <Icon name="rotate-cw" size={13} /> {videoRotate}°
                      </button>
                      <button type="button" class:active={flipH} onclick={toggleFlipH}>
                        <Icon name="flip-h" size={13} /> {t("mp.flipH")}
                      </button>
                      <button type="button" class:active={flipV} onclick={toggleFlipV}>
                        <Icon name="flip-v" size={13} /> {t("mp.flipV")}
                      </button>
                    </div>

                    <div class="pop-divider"></div>
                    <div class="pop-header"><span>{t("mp.abLoop")}</span></div>
                    <div class="more-btn-row">
                      <button type="button" class:active={loopA !== null} onclick={setLoopPointA}>
                        A {loopA !== null ? formatTimeMs(loopA) : ""}
                      </button>
                      <button type="button" class:active={loopB !== null} onclick={setLoopPointB}>
                        B {loopB !== null ? formatTimeMs(loopB) : ""}
                      </button>
                      <button type="button" onclick={clearAbLoop} disabled={loopA === null && loopB === null}>
                        {t("mp.clear")}
                      </button>
                    </div>

                    <div class="pop-divider"></div>
                    <label class="pop-toggle">
                      <input
                        type="checkbox"
                        checked={settings.enableWebCodecs}
                        onchange={(e) =>
                          updateSettings({ enableWebCodecs: (e.currentTarget as HTMLInputElement).checked })}
                      />
                      <span>WebCodecs ({t("mp.nextPlayEffective")})</span>
                    </label>
                    <label class="pop-toggle">
                      <input
                        type="checkbox"
                        checked={settings.autoResume}
                        onchange={(e) =>
                          updateSettings({ autoResume: (e.currentTarget as HTMLInputElement).checked })}
                      />
                      <span>{t("mp.autoResume")}</span>
                    </label>
                  </div>
                {/if}
              </div>

              {#if isMseMode && !isAudioOnlyActive}
                <button
                  type="button"
                  class="ctrl-btn"
                  onclick={() => void togglePiP()}
                  title={t("mp.pip")}
                >
                  <Icon name="monitor" size={16} />
                </button>
              {/if}

              <button
                type="button"
                class="ctrl-btn"
                onclick={() => void toggleFullscreen()}
                title={`${t("mp.fullscreen")} (F)`}
              >
                <Icon name={isFullscreen ? "minimize" : "maximize"} size={16} />
              </button>
            </div>
          </div>
        </div>
      {/if}
    </div>

    <!-- Playlist Sidebar -->
    {#if settings.playlistOpen}
      <aside class="playlist-sidebar panel">
        <div class="pl-header">
          <div class="pl-title-wrap">
            <h3>{currentSession?.name || t("mp.playlist")}</h3>
            <span class="pl-count">{playlist.length}</span>
          </div>
          <div class="pl-header-actions">
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              onclick={cycleLoopMode}
              title={t(`mp.loop.${settings.loopMode}`)}
            >
              <Icon name={settings.loopMode === "shuffle" ? "shuffle" : "repeat"} size={14} />
              <span class="loop-tag">
                {settings.loopMode === "repeat-one"
                  ? "1"
                  : settings.loopMode === "repeat-all"
                    ? "∞"
                    : settings.loopMode === "shuffle"
                      ? "S"
                      : "→"}
              </span>
            </button>
            {#if playlist.length > 0}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={clearPlaylist}
                title={t("mp.clearPlaylist")}
              >
                <Icon name="trash" size={14} />
              </button>
            {/if}
          </div>
        </div>

        {#if playlist.length > 4}
          <div class="pl-search">
            <Icon name="search" size={13} />
            <input
              type="text"
              bind:value={playlistFilter}
              placeholder={t("mp.filterPlaylist")}
            />
          </div>
        {/if}

        <div class="pl-list">
          {#if playlist.length === 0}
            <div class="pl-empty">
              <Icon name="film" size={24} />
              <span>{t("mp.playlistEmpty")}</span>
            </div>
          {:else}
            {#each filteredPlaylist as { item, idx } (item.id)}
              {@const isActive = idx === activeIndex}
              {@const pct =
                item.durationMs && item.durationMs > 0 && item.positionMs
                  ? Math.min(100, Math.round((item.positionMs / item.durationMs) * 100))
                  : 0}
              <div class="pl-item" class:active={isActive}>
                <button
                  type="button"
                  class="pl-item-btn"
                  onclick={() => void playItemAt(idx)}
                  title={item.relPath}
                >
                  <span class="pl-idx">{isActive && isPlaying ? "▶" : idx + 1}</span>
                  <div class="pl-item-body">
                    <div class="pl-item-name">{item.name}</div>
                    <div class="pl-item-meta">
                      <span>{item.ext.toUpperCase()}</span>
                      {#if item.subtitles.length > 0}
                        <span class="sub-chip">CC {item.subtitles.length}</span>
                      {/if}
                      {#if item.durationMs && item.durationMs > 0}
                        <span>{formatTimeMs(item.durationMs)}</span>
                      {/if}
                      {#if pct > 0}
                        <span>{pct}%</span>
                      {/if}
                    </div>
                    {#if pct > 0}
                      <div class="pl-item-bar">
                        <div class="pl-item-bar-fill" style="width: {pct}%"></div>
                      </div>
                    {/if}
                  </div>
                </button>
                <button
                  type="button"
                  class="pl-remove-btn"
                  onclick={() => removePlaylistItem(idx)}
                  title={t("common.delete")}
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            {/each}
          {/if}
        </div>
      </aside>
    {/if}
  </div>
</div>

<SnapshotsModal
  open={snapshotsModalOpen}
  {snapshots}
  onclose={() => (snapshotsModalOpen = false)}
  ondelete={(id) => void handleDeleteSnapshot(id)}
  onclearall={() => void handleClearAllSnapshots()}
/>

<style>
  .hidden-input {
    display: none;
  }

  .mp-root {
    display: flex;
    flex-direction: column;
    gap: 12px;
    height: calc(100vh - var(--header-height) - 36px);
    min-height: 520px;
    min-width: 0;
    max-width: 100%;
  }

  .mp-toolbar {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding: 10px 12px;
    flex-shrink: 0;
  }

  .mp-toolbar-left,
  .mp-toolbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .badge-pill {
    font-size: 11px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .permission-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    border-color: var(--primary);
    background: var(--primary-soft);
    flex-shrink: 0;
  }

  .permission-info {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .permission-info p {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .permission-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .mp-alert {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-shrink: 0;
  }

  .mp-workspace {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 310px;
    gap: 12px;
  }

  .mp-workspace.playlist-closed {
    grid-template-columns: minmax(0, 1fr);
  }

  .player-stage {
    position: relative;
    background: #020617;
    border-radius: var(--radius-lg);
    border: 1px solid var(--border);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 380px;
    user-select: none;
  }

  .player-stage.hide-cursor {
    cursor: none;
  }

  .player-stage.dragging {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .avplayer-mount {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .avplayer-mount :global(canvas),
  .avplayer-mount :global(video) {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }

  /* Audio-only overlay */
  .audio-stage-overlay {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    background: radial-gradient(circle at center, #1e293b 0%, #020617 72%);
    color: #f8fafc;
    padding: 24px;
    text-align: center;
    cursor: pointer;
  }

  .audio-disc {
    width: 112px;
    height: 112px;
    border-radius: 50%;
    background: linear-gradient(135deg, #2563eb, #7c3aed);
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 40px rgba(59, 130, 246, 0.35);
  }

  .audio-disc.spinning {
    animation: mp-spin 12s linear infinite;
  }

  @keyframes mp-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .audio-title {
    font-size: 16px;
    font-weight: 600;
    max-width: 80%;
    word-break: break-word;
  }

  .audio-meta {
    display: flex;
    gap: 8px;
    font-size: 12px;
    color: #94a3b8;
    font-family: var(--font-mono);
  }

  /* Empty Welcome State */
  .stage-empty {
    position: relative;
    z-index: 6;
    width: 100%;
    height: 100%;
    padding: 24px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 20px;
    overflow-y: auto;
    color: #f1f5f9;
    background: radial-gradient(circle at top, #0f172a 0%, #020617 70%);
  }

  .empty-hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 10px;
    max-width: 520px;
  }

  .empty-icon {
    width: 68px;
    height: 68px;
    border-radius: 18px;
    background: rgba(59, 130, 246, 0.16);
    color: #60a5fa;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .empty-hero h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
  }

  .empty-hero p {
    margin: 0;
    font-size: 13px;
    color: #94a3b8;
  }

  .empty-cta {
    display: flex;
    gap: 8px;
    margin-top: 4px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .format-badges {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 5px;
    margin-top: 4px;
  }

  .format-badges span {
    font-size: 11px;
    font-family: var(--font-mono);
    padding: 2px 7px;
    border-radius: 4px;
    background: rgba(148, 163, 184, 0.12);
    color: #cbd5e1;
  }

  .recent-box {
    width: min(520px, 100%);
    background: rgba(15, 23, 42, 0.78);
    border: 1px solid rgba(148, 163, 184, 0.2);
    border-radius: var(--radius-md);
    padding: 10px;
  }

  .recent-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: #94a3b8;
    margin-bottom: 8px;
  }

  .recent-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .recent-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .recent-open-btn {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: #e2e8f0;
    text-align: left;
    transition: background 0.15s;
  }

  .recent-open-btn:hover {
    background: rgba(255, 255, 255, 0.08);
  }

  .recent-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .recent-name {
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .recent-sub {
    font-size: 11px;
    color: #94a3b8;
  }

  .recent-del-btn {
    border: none;
    background: transparent;
    color: #64748b;
    padding: 6px;
    border-radius: 6px;
  }

  .recent-del-btn:hover {
    color: #f87171;
    background: rgba(248, 113, 113, 0.12);
  }

  /* Overlays */
  .drop-overlay {
    position: absolute;
    inset: 0;
    z-index: 30;
    background: rgba(37, 99, 235, 0.85);
    color: #fff;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    font-size: 15px;
    font-weight: 600;
  }

  .stage-loading {
    position: absolute;
    z-index: 15;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.84);
    color: #f8fafc;
    font-size: 13px;
  }

  .mp-spinner {
    width: 16px;
    height: 16px;
    border: 2px solid rgba(255, 255, 255, 0.25);
    border-top-color: #60a5fa;
    border-radius: 50%;
    animation: mp-spin 0.7s linear infinite;
  }

  .snapshot-flash {
    position: absolute;
    inset: 0;
    z-index: 25;
    background: rgba(255, 255, 255, 0.65);
    pointer-events: none;
  }

  .stage-top-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 12;
    padding: 10px 14px 20px;
    background: linear-gradient(to bottom, rgba(0, 0, 0, 0.72), transparent);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    color: #f8fafc;
    pointer-events: none;
  }

  .stage-file-title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: 13px;
    font-weight: 500;
  }

  .title-text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ext-chip,
  .mode-chip {
    font-size: 10px;
    font-family: var(--font-mono);
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.16);
    flex-shrink: 0;
  }

  .stage-top-badges {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .stage-osd {
    position: absolute;
    top: 46px;
    left: 14px;
    z-index: 18;
    padding: 6px 12px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.76);
    color: #f8fafc;
    font-size: 13px;
    font-weight: 500;
    pointer-events: none;
    backdrop-filter: blur(4px);
  }

  .stats-hud {
    position: absolute;
    top: 46px;
    right: 14px;
    z-index: 19;
    width: min(320px, calc(100% - 28px));
    padding: 10px 12px;
    border-radius: 8px;
    background: rgba(2, 6, 23, 0.86);
    border: 1px solid rgba(148, 163, 184, 0.25);
    color: #e2e8f0;
    font-size: 12px;
    backdrop-filter: blur(6px);
  }

  .stats-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 600;
    margin-bottom: 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.2);
  }

  .stats-close {
    border: none;
    background: transparent;
    color: #94a3b8;
    padding: 2px;
  }

  .stats-grid {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 10px;
  }

  .sk {
    color: #94a3b8;
    white-space: nowrap;
  }

  .sv {
    font-family: var(--font-mono);
    word-break: break-all;
  }

  /* Control Bar */
  .control-bar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 16;
    padding: 22px 12px 10px;
    background: linear-gradient(to top, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0.55) 65%, transparent 100%);
    color: #f8fafc;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: opacity 0.22s ease;
  }

  .control-bar.hidden {
    opacity: 0;
    pointer-events: none;
  }

  .seek-bar-wrap {
    position: relative;
    padding: 6px 0;
    cursor: pointer;
    touch-action: none;
  }

  .seek-tooltip {
    position: absolute;
    bottom: 20px;
    transform: translateX(-50%);
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(15, 23, 42, 0.92);
    color: #fff;
    font-size: 11px;
    font-family: var(--font-mono);
    pointer-events: none;
    white-space: nowrap;
  }

  .seek-track {
    position: relative;
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.25);
    transition: height 0.12s;
  }

  .seek-bar-wrap:hover .seek-track {
    height: 6px;
  }

  .seek-ab-range {
    position: absolute;
    top: 0;
    bottom: 0;
    background: rgba(250, 204, 21, 0.55);
    border-radius: 999px;
  }

  .seek-fill {
    position: absolute;
    top: 0;
    left: 0;
    bottom: 0;
    background: #3b82f6;
    border-radius: 999px;
  }

  .chapter-tick {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 2px;
    background: rgba(255, 255, 255, 0.85);
    pointer-events: none;
  }

  .seek-thumb {
    position: absolute;
    top: 50%;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: #fff;
    transform: translate(-50%, -50%) scale(0.85);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
    transition: transform 0.12s;
  }

  .seek-bar-wrap:hover .seek-thumb {
    transform: translate(-50%, -50%) scale(1.1);
  }

  .controls-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .ctrl-group {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ctrl-btn {
    border: none;
    background: transparent;
    color: #f8fafc;
    padding: 5px 7px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    transition: background 0.15s, color 0.15s;
  }

  .ctrl-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.16);
  }

  .ctrl-btn:disabled {
    opacity: 0.38;
    cursor: not-allowed;
  }

  .ctrl-btn.ctrl-active {
    color: #60a5fa;
  }

  .ctrl-text-btn {
    font-size: 12px;
    font-weight: 600;
    font-family: var(--font-mono);
  }

  .volume-wrap {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .volume-slider {
    width: 68px;
    accent-color: #3b82f6;
    cursor: pointer;
  }

  .vol-pct {
    font-size: 11px;
    font-family: var(--font-mono);
    color: #cbd5e1;
    min-width: 34px;
  }

  .time-display {
    font-size: 12px;
    font-family: var(--font-mono);
    color: #e2e8f0;
    margin-left: 4px;
    white-space: nowrap;
  }

  /* Popovers */
  .popover-anchor {
    position: relative;
  }

  .mp-popover {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 60;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 12px;
    min-width: 320px;
  }

  .url-row {
    display: flex;
    gap: 6px;
    margin-top: 6px;
  }

  .url-row .input {
    flex: 1;
    min-width: 0;
  }

  .ctrl-popover {
    position: absolute;
    bottom: calc(100% + 10px);
    right: 0;
    z-index: 40;
    min-width: 220px;
    max-width: 300px;
    background: rgba(15, 23, 42, 0.96);
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    padding: 8px;
    color: #f1f5f9;
    backdrop-filter: blur(8px);
  }

  .speed-popover {
    min-width: 110px;
  }

  .more-popover {
    min-width: 240px;
  }

  .pop-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #94a3b8;
    padding: 4px 6px;
  }

  .pop-link {
    border: none;
    background: transparent;
    color: #60a5fa;
    font-size: 11px;
    font-weight: 600;
    padding: 0;
  }

  .pop-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 200px;
    overflow-y: auto;
  }

  .pop-item {
    border: none;
    background: transparent;
    color: #e2e8f0;
    padding: 6px 8px;
    border-radius: 6px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
  }

  .pop-item:hover {
    background: rgba(255, 255, 255, 0.1);
  }

  .pop-item.selected {
    background: rgba(59, 130, 246, 0.28);
    color: #93c5fd;
    font-weight: 600;
  }

  .pop-item-title {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pop-item-sub {
    font-size: 11px;
    color: #94a3b8;
  }

  .pop-divider {
    height: 1px;
    background: rgba(148, 163, 184, 0.2);
    margin: 6px 0;
  }

  .delay-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 4px 6px;
    font-size: 11px;
    color: #cbd5e1;
  }

  .delay-btns,
  .more-btn-row {
    display: flex;
    gap: 4px;
    padding: 2px 4px;
  }

  .delay-btns button,
  .more-btn-row button {
    flex: 1;
    border: 1px solid rgba(148, 163, 184, 0.25);
    background: rgba(255, 255, 255, 0.06);
    color: #e2e8f0;
    border-radius: 5px;
    padding: 4px 6px;
    font-size: 11px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }

  .delay-btns button:hover,
  .more-btn-row button:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.15);
  }

  .more-btn-row button.active {
    background: rgba(59, 130, 246, 0.35);
    border-color: #60a5fa;
    color: #fff;
  }

  .pop-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 6px;
    font-size: 12px;
    cursor: pointer;
  }

  /* Playlist Sidebar */
  .playlist-sidebar {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 12px;
    gap: 10px;
  }

  .pl-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .pl-title-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .pl-title-wrap h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pl-count {
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
    font-weight: 600;
  }

  .pl-header-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .loop-tag {
    font-size: 11px;
    font-family: var(--font-mono);
    font-weight: 700;
  }

  .pl-search {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-muted);
  }

  .pl-search input {
    border: none;
    background: transparent;
    outline: none;
    width: 100%;
    font-size: 12px;
    color: var(--text);
  }

  .pl-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .pl-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--text-muted);
    font-size: 12px;
    padding: 32px 12px;
    text-align: center;
  }

  .pl-item {
    display: flex;
    align-items: center;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    transition: background 0.15s, border-color 0.15s;
  }

  .pl-item:hover {
    background: var(--bg-subtle);
  }

  .pl-item.active {
    background: var(--primary-soft);
    border-color: var(--primary);
  }

  .pl-item-btn {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    padding: 7px 8px;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    text-align: left;
  }

  .pl-idx {
    font-size: 11px;
    font-family: var(--font-mono);
    color: var(--text-muted);
    min-width: 20px;
    padding-top: 2px;
  }

  .pl-item.active .pl-idx {
    color: var(--primary);
    font-weight: 700;
  }

  .pl-item-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .pl-item-name {
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pl-item-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .sub-chip {
    padding: 0 5px;
    border-radius: 4px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .pl-item-bar {
    height: 3px;
    border-radius: 999px;
    background: var(--border);
    overflow: hidden;
    margin-top: 2px;
  }

  .pl-item-bar-fill {
    height: 100%;
    background: var(--primary);
  }

  .pl-remove-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 6px;
    opacity: 0;
    transition: opacity 0.15s, color 0.15s;
  }

  .pl-item:hover .pl-remove-btn {
    opacity: 1;
  }

  .pl-remove-btn:hover {
    color: var(--danger);
  }

  /* Responsive & Mobile UI */
  @media (hover: none) {
    .pl-remove-btn {
      opacity: 0.72;
    }
  }

  @media (max-width: 960px) {
    .mp-root {
      height: auto;
      min-height: 0;
    }

    .mp-workspace {
      grid-template-columns: minmax(0, 1fr);
    }

    .player-stage {
      width: 100%;
      min-width: 0;
      min-height: 200px;
      aspect-ratio: 16 / 9;
    }

    .player-stage.is-empty {
      aspect-ratio: auto;
      min-height: 0;
      height: auto;
    }

    .player-stage.is-audio {
      aspect-ratio: auto;
      min-height: 280px;
    }

    .stage-empty {
      height: auto;
      overflow-y: visible;
    }

    .playlist-sidebar {
      max-height: 360px;
    }

    .pl-remove-btn {
      opacity: 0.72;
    }
  }

  @media (max-width: 640px) {
    .mp-root {
      gap: 10px;
    }

    .mp-toolbar {
      padding: 8px 10px;
      gap: 6px;
    }

    .mp-toolbar-left,
    .mp-toolbar-right {
      gap: 6px;
    }

    .mp-toolbar .popover-anchor {
      position: static;
    }

    .mp-popover.url-popover {
      left: 8px;
      right: 8px;
      top: calc(100% + 6px);
      min-width: 0;
      width: auto;
    }

    .permission-banner {
      flex-direction: column;
      align-items: stretch;
      gap: 10px;
      padding: 10px 12px;
    }

    .permission-actions {
      justify-content: flex-end;
    }

    .player-stage {
      border-radius: var(--radius-md);
    }

    .player-stage.is-audio {
      min-height: 250px;
    }

    .audio-stage-overlay {
      padding: 18px 14px 76px;
      gap: 10px;
    }

    .audio-disc {
      width: 80px;
      height: 80px;
    }

    .audio-title {
      font-size: 14px;
      max-width: 94%;
    }

    .stage-empty {
      padding: 20px 14px;
      gap: 16px;
    }

    .empty-hero {
      width: 100%;
      gap: 8px;
    }

    .empty-icon {
      width: 54px;
      height: 54px;
      border-radius: 14px;
    }

    .empty-hero h2 {
      font-size: 16px;
    }

    .empty-hero p {
      font-size: 12.5px;
    }

    .empty-cta {
      width: 100%;
    }

    .empty-cta .btn {
      flex: 1;
      min-width: 0;
    }

    .format-badges {
      gap: 4px;
    }

    .format-badges span {
      font-size: 10.5px;
      padding: 2px 6px;
    }

    .recent-box {
      width: 100%;
      padding: 10px;
    }

    .recent-open-btn {
      padding: 8px 6px;
    }

    .recent-sub {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .recent-del-btn {
      padding: 8px;
    }

    .stage-top-bar {
      padding: 8px 10px 14px;
      gap: 6px;
    }

    .stage-file-title {
      font-size: 12px;
      gap: 6px;
    }

    .mode-chip-engine {
      display: none;
    }

    .stage-osd {
      top: 38px;
      left: 10px;
      font-size: 12px;
      padding: 4px 10px;
    }

    .stats-hud {
      top: 38px;
      left: 8px;
      right: 8px;
      width: auto;
      max-height: calc(100% - 92px);
      overflow-y: auto;
      font-size: 11px;
      padding: 8px 10px;
    }

    .control-bar {
      padding: 16px 8px 8px;
      gap: 4px;
    }

    .seek-bar-wrap {
      padding: 9px 0;
    }

    .seek-thumb {
      width: 14px;
      height: 14px;
      transform: translate(-50%, -50%) scale(1);
    }

    .controls-row {
      gap: 4px;
      flex-wrap: nowrap;
    }

    .ctrl-group {
      gap: 2px;
      min-width: 0;
    }

    .ctrl-btn {
      padding: 6px;
      min-width: 30px;
      min-height: 30px;
    }

    .volume-slider,
    .vol-pct {
      display: none;
    }

    .time-display {
      font-size: 11px;
      margin-left: 2px;
    }

    .ctrl-popover {
      position: fixed;
      left: 12px;
      right: 12px;
      bottom: 12px;
      top: auto;
      min-width: 0;
      max-width: none;
      max-height: 68vh;
      overflow-y: auto;
      z-index: 120;
      padding: 10px;
      border-radius: 12px;
    }

    .pop-item {
      padding: 9px 10px;
      font-size: 13px;
    }

    .delay-btns button,
    .more-btn-row button {
      padding: 7px 6px;
      font-size: 12px;
    }

    .pop-toggle {
      padding: 7px 6px;
      font-size: 13px;
    }

    .playlist-sidebar {
      padding: 10px;
      gap: 8px;
    }

    .pl-empty {
      padding: 20px 12px;
    }

    .pl-item-btn {
      padding: 9px 8px;
    }
  }

  @media (max-width: 480px) {
    .ctrl-desktop-only {
      display: none;
    }

    .ctrl-btn {
      padding: 5px;
      min-width: 28px;
      min-height: 28px;
    }

    .ctrl-text-btn {
      font-size: 11px;
    }
  }
</style>

<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import {
    playDrawSound,
    playLoseSound,
    playSelectSound,
    playStoneSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    coordToGomokuNotation,
    createNewGomoku,
    findBestGomokuMove,
    getAllGomokuMoves,
    getCurrentGomokuStep,
    getTotalGomokuMoves,
    GOMOKU_COLS,
    GOMOKU_SIZE,
    isValidGomokuState,
    jumpToGomokuStep,
    placeGomokuStone,
    stepBackGomoku,
    stepForwardGomoku,
    stoneAtMoveIndex,
    truncateGomokuFuture,
    undoGomokuMove,
    type GomokuDifficulty,
    type GomokuMode,
    type GomokuState,
  } from "./engine";
  import {
    downloadGomokuFile,
    exportGomokuToLib,
    exportGomokuToPos,
    exportGomokuToRdf,
    exportGomokuToRif,
    exportGomokuToSgf,
    importGomokuBinary,
    importGomokuText,
  } from "./formats";
  import {
    checkRapfiCacheStatus,
    getLoadedRapfiInfo,
    loadRapfiEngine,
    searchRapfiMove,
    type GomokuAiEngineType,
    type RapfiBackend,
    type RapfiCacheStatus,
    type RapfiProgress,
    type RapfiSearchResult,
  } from "./rapfi-ai";

  const TOOL_ID = "gomoku" as const;

  let game = $state<GomokuState>(createNewGomoku("ai", "medium", 1));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let aiThinking = $state(false);
  let analyzing = $state(false);
  let hintCell = $state<[number, number] | null>(null);
  let showMoveNumbers = $state(false);

  // Rapfi NNUE WASM AI state
  let aiEngine = $state<GomokuAiEngineType>("local");
  let nnLoaded = $state(false);
  let nnLoading = $state(false);
  let nnBackend = $state<RapfiBackend>("wasm");
  let nnProgress = $state<RapfiProgress | null>(null);
  let nnError = $state<string | null>(null);
  let cacheStatus = $state<RapfiCacheStatus | null>(null);
  let lastEval = $state<RapfiSearchResult | null>(null);
  let loadAbort: AbortController | null = null;
  let aiRequestSeq = 0;

  // Replay & Timeline state
  let replaying = $state(false);
  let replaySpeedMs = $state(800);
  let replayTimer: ReturnType<typeof setInterval> | null = null;

  // Import / Export / Toast state
  let fileInput = $state<HTMLInputElement | null>(null);
  let dragActive = $state(false);
  let showIoPanel = $state(false);
  let importText = $state("");
  let toastMsg = $state<string | null>(null);
  let sgfCopied = $state(false);
  let moveListEl = $state<HTMLDivElement | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  let currentStep = $derived(getCurrentGomokuStep(game));
  let totalMoves = $derived(getTotalGomokuMoves(game));
  let isReviewing = $derived((game.futureMoves?.length ?? 0) > 0);
  let allMoves = $derived(getAllGomokuMoves(game));
  let lastMove = $derived(game.moves.length > 0 ? game.moves[game.moves.length - 1] : null);
  let winSet = $derived(new Set(game.winLine.map(([r, c]) => `${r},${c}`)));
  let currentComment = $derived(game.moveComments?.[currentStep] ?? "");

  let moveNumberMap = $derived.by(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < game.moves.length; i++) {
      const [r, c] = game.moves[i];
      map.set(`${r},${c}`, i + 1);
    }
    return map;
  });

  interface MoveRowDisplay {
    moveNumber: number;
    black?: { notation: string; ply: number };
    white?: { notation: string; ply: number };
  }

  let moveRows = $derived.by((): MoveRowDisplay[] => {
    const initTurn = game.initialTurn ?? 1;
    const rows: MoveRowDisplay[] = [];
    let moveNum = 1;

    for (let i = 0; i < allMoves.length; i++) {
      const [r, c] = allMoves[i];
      const ply = i + 1;
      const notation = coordToGomokuNotation(r, c);
      const stone = stoneAtMoveIndex(i, initTurn);

      if (stone === 1) {
        rows.push({ moveNumber: moveNum, black: { notation, ply } });
      } else {
        if (rows.length === 0 || rows[rows.length - 1].white) {
          rows.push({ moveNumber: moveNum, white: { notation, ply } });
        } else {
          rows[rows.length - 1].white = { notation, ply };
        }
        moveNum++;
      }
    }
    return rows;
  });

  function showToast(msg: string) {
    toastMsg = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = null;
    }, 2800);
  }

  function statusSummary(s: GomokuState): string {
    if (s.status === "win") {
      return s.winner === 1 ? t("game.gomoku.blackWins") : t("game.gomoku.whiteWins");
    }
    if (s.status === "draw") return t("game.status.draw");
    return s.turn === 1 ? t("game.gomoku.blackTurn") : t("game.gomoku.whiteTurn");
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatNodes(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(n);
  }

  function buildMeta(s: GomokuState) {
    const modeStr =
      s.mode === "ai"
        ? `${aiEngine === "rapfi" && nnLoaded ? "Rapfi" : "AI"} (${t(`game.ai.${s.difficulty}`)})`
        : t("game.mode.pvp");
    return {
      summary: `${t("tool.gomoku.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${getTotalGomokuMoves(s)}`,
      outputPreview: statusSummary(s),
    };
  }

  function scheduleSave(immediate = false) {
    if (!initialized || !docId) return;
    if (saveTimer) clearTimeout(saveTimer);
    const run = () => {
      saveTimer = null;
      const snap = $state.snapshot(game);
      void persistGameSession(TOOL_ID, docId, createdAt, snap, buildMeta(snap));
    };
    if (immediate) run();
    else saveTimer = setTimeout(run, 350);
  }

  function cancelAi() {
    aiRequestSeq++;
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
    analyzing = false;
  }

  function cancelModelLoad() {
    if (loadAbort) {
      loadAbort.abort();
      loadAbort = null;
    }
    nnLoading = false;
    nnProgress = null;
  }

  async function refreshCacheStatus() {
    cacheStatus = await checkRapfiCacheStatus();
  }

  async function handleLoadRapfi() {
    if (nnLoading) return;
    nnError = null;
    nnLoading = true;
    loadAbort = new AbortController();
    try {
      const info = await loadRapfiEngine((p) => {
        nnProgress = p;
      }, loadAbort.signal);
      nnBackend = info.backend;
      nnLoaded = true;
      aiEngine = "rapfi";
      await refreshCacheStatus();
      maybeTriggerAi();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        nnError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      nnLoading = false;
      loadAbort = null;
    }
  }

  function stopReplay() {
    if (replayTimer) {
      clearInterval(replayTimer);
      replayTimer = null;
    }
    replaying = false;
  }

  async function scrollActiveMoveIntoView() {
    await tick();
    if (!moveListEl) return;
    const active = moveListEl.querySelector(".move-chip.active-move") as HTMLElement | null;
    if (active) {
      active.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } else if (currentStep === 0) {
      moveListEl.scrollTop = 0;
    }
  }

  function playGomokuMoveSound(next: GomokuState) {
    if (next.status === "win") {
      if (next.mode === "ai" && next.winner !== next.playerStone) playLoseSound();
      else playWinSound();
    } else if (next.status === "draw") {
      playDrawSound();
    } else {
      playStoneSound();
    }
  }

  function maybeTriggerAi() {
    cancelAi();
    if (replaying || isReviewing) return;
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerStone) return;

    const reqSeq = ++aiRequestSeq;
    aiThinking = true;

    if (aiEngine === "rapfi" && nnLoaded) {
      const snap = $state.snapshot(game);
      void searchRapfiMove(snap.board, snap.turn, snap.difficulty)
        .then((res) => {
          if (reqSeq !== aiRequestSeq) return;
          aiThinking = false;
          lastEval = res;
          const next = placeGomokuStone(game, res.move[0], res.move[1]);
          if (next) {
            game = next;
            hintCell = null;
            playGomokuMoveSound(next);
            scheduleSave(game.status !== "playing");
            void scrollActiveMoveIntoView();
          }
        })
        .catch((err) => {
          if (reqSeq !== aiRequestSeq) return;
          nnError = err instanceof Error ? err.message : String(err);
          // Graceful fallback to local engine
          const best = findBestGomokuMove(snap.board, snap.turn, snap.difficulty);
          aiThinking = false;
          if (best) {
            const next = placeGomokuStone(game, best[0], best[1]);
            if (next) {
              game = next;
              hintCell = null;
              playGomokuMoveSound(next);
              scheduleSave(game.status !== "playing");
              void scrollActiveMoveIntoView();
            }
          }
        });
      return;
    }

    aiTimer = setTimeout(() => {
      if (reqSeq !== aiRequestSeq) return;
      const snap = $state.snapshot(game);
      const best = findBestGomokuMove(snap.board, snap.turn, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        const next = placeGomokuStone(game, best[0], best[1]);
        if (next) {
          game = next;
          hintCell = null;
          playGomokuMoveSound(next);
          scheduleSave(game.status !== "playing");
          void scrollActiveMoveIntoView();
        }
      }
    }, 70);
  }

  function startNewGame(
    mode: GomokuMode = game.mode,
    difficulty: GomokuDifficulty = game.difficulty,
    playerStone: 1 | 2 = game.playerStone,
  ) {
    stopReplay();
    cancelAi();
    hintCell = null;
    lastEval = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewGomoku(mode, difficulty, playerStone);
    scheduleSave(true);
    maybeTriggerAi();
  }

  // ==================== Timeline & Replay Controls ====================

  function handleStepBack(count = 1) {
    if (currentStep === 0 || aiThinking) return;
    stopReplay();
    cancelAi();
    hintCell = null;
    game = stepBackGomoku(game, count);
    playSelectSound();
    scheduleSave();
    void scrollActiveMoveIntoView();
  }

  function handleStepForward(count = 1, fromReplay = false) {
    if (!game.futureMoves || game.futureMoves.length === 0) {
      if (fromReplay) stopReplay();
      return;
    }
    if (!fromReplay) stopReplay();
    cancelAi();
    hintCell = null;

    const next = stepForwardGomoku(game, count);
    game = next;
    playGomokuMoveSound(next);
    void scrollActiveMoveIntoView();

    if (!next.futureMoves || next.futureMoves.length === 0) {
      if (fromReplay) {
        stopReplay();
        scheduleSave();
      }
    }
    if (!fromReplay) scheduleSave();
  }

  function handleJumpStep(step: number) {
    if (aiThinking) return;
    const clamped = Math.max(0, Math.min(totalMoves, Math.floor(step)));
    if (clamped === currentStep) return;
    stopReplay();
    cancelAi();
    hintCell = null;
    game = jumpToGomokuStep(game, clamped);
    playSelectSound();
    scheduleSave();
    void scrollActiveMoveIntoView();
  }

  function toggleReplay() {
    if (replaying) {
      stopReplay();
      scheduleSave();
      return;
    }
    if (totalMoves === 0 || aiThinking) return;
    cancelAi();
    hintCell = null;

    if (currentStep >= totalMoves) {
      game = jumpToGomokuStep(game, 0);
      void scrollActiveMoveIntoView();
    }

    replaying = true;
    replayTimer = setInterval(() => {
      if (!game.futureMoves || game.futureMoves.length === 0) {
        stopReplay();
        scheduleSave();
        return;
      }
      handleStepForward(1, true);
    }, replaySpeedMs);
  }

  function updateReplaySpeed(nextMs: number) {
    replaySpeedMs = nextMs;
    if (replaying) {
      stopReplay();
      toggleReplay();
    }
  }

  function handleContinueFromHere() {
    stopReplay();
    cancelAi();
    hintCell = null;
    game = truncateGomokuFuture(game);
    scheduleSave(true);
    playSelectSound();
    showToast(t("game.gomoku.continuedFromStep").replace("{step}", String(currentStep)));
    maybeTriggerAi();
  }

  function handleKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
    ) {
      return;
    }
    if (totalMoves === 0) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      handleStepBack(1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      handleStepForward(1);
    } else if (e.key === "Home") {
      e.preventDefault();
      handleJumpStep(0);
    } else if (e.key === "End") {
      e.preventDefault();
      handleJumpStep(totalMoves);
    } else if (e.key === " ") {
      e.preventDefault();
      toggleReplay();
    }
  }

  // ==================== Board Interaction ====================

  function handlePointClick(r: number, c: number) {
    if (aiThinking || game.status !== "playing") return;
    if (replaying) stopReplay();

    const branching = isReviewing;
    if (!branching && game.mode === "ai" && game.turn !== game.playerStone) return;

    const baseState =
      branching && game.mode === "ai" && game.turn !== game.playerStone
        ? { ...game, playerStone: game.turn }
        : game;

    const next = placeGomokuStone(baseState, r, c);
    if (!next) return;
    game = next;
    hintCell = null;
    playGomokuMoveSound(next);
    scheduleSave(game.status !== "playing");
    void scrollActiveMoveIntoView();
    maybeTriggerAi();
  }

  function handleUndo() {
    stopReplay();
    cancelAi();
    hintCell = null;
    const steps =
      !isReviewing && game.mode === "ai" && game.turn === game.playerStone && game.moves.length >= 2
        ? 2
        : 1;
    game = undoGomokuMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  async function handleHintOrAnalyze(deep = false) {
    if (aiThinking || analyzing || game.status !== "playing") return;
    const snap = $state.snapshot(game);

    if (aiEngine === "rapfi" && nnLoaded) {
      const reqSeq = ++aiRequestSeq;
      analyzing = true;
      nnError = null;
      try {
        const res = await searchRapfiMove(
          snap.board,
          snap.turn,
          deep ? "master" : "hard",
          deep ? 1800 : 700,
        );
        if (reqSeq !== aiRequestSeq) return;
        hintCell = res.move;
        lastEval = res;
      } catch (err) {
        if (reqSeq !== aiRequestSeq) return;
        nnError = err instanceof Error ? err.message : String(err);
      } finally {
        if (reqSeq === aiRequestSeq) analyzing = false;
      }
      return;
    }

    hintCell = findBestGomokuMove(snap.board, snap.turn, deep ? "hard" : "medium");
  }

  function handleHint() {
    void handleHintOrAnalyze(false);
  }

  // ==================== SGF / RIF / RDF / POS / LIB Import & Export ====================

  function dateStamp(): string {
    return new Date().toISOString().slice(0, 10).replace(/-/g, "");
  }

  function handleSaveSgf() {
    const snap = $state.snapshot(game);
    const sgf = exportGomokuToSgf(snap);
    downloadGomokuFile(
      sgf,
      `gomoku-${dateStamp()}-${getTotalGomokuMoves(snap)}moves.sgf`,
      "application/x-go-sgf;charset=utf-8",
    );
  }

  function handleSaveRif() {
    const snap = $state.snapshot(game);
    const rif = exportGomokuToRif(snap);
    downloadGomokuFile(
      rif,
      `gomoku-${dateStamp()}-${getTotalGomokuMoves(snap)}moves.rif`,
      "application/xml;charset=utf-8",
    );
  }

  function handleSaveRdf() {
    const snap = $state.snapshot(game);
    const rdf = exportGomokuToRdf(snap);
    downloadGomokuFile(
      rdf,
      `gomoku-${dateStamp()}-${getTotalGomokuMoves(snap)}moves.rdf`,
      "text/plain;charset=utf-8",
    );
  }

  function handleSavePos() {
    const snap = $state.snapshot(game);
    const bytes = exportGomokuToPos(snap);
    downloadGomokuFile(
      bytes,
      `gomoku-${dateStamp()}-${getTotalGomokuMoves(snap)}moves.pos`,
      "application/octet-stream",
    );
  }

  function handleSaveLib() {
    const snap = $state.snapshot(game);
    const bytes = exportGomokuToLib(snap);
    downloadGomokuFile(
      bytes,
      `gomoku-${dateStamp()}-${getTotalGomokuMoves(snap)}moves.lib`,
      "application/octet-stream",
    );
  }

  async function handleCopySgf() {
    const sgf = exportGomokuToSgf($state.snapshot(game));
    try {
      await navigator.clipboard.writeText(sgf);
      sgfCopied = true;
      setTimeout(() => (sgfCopied = false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function applyImportResult(res: ReturnType<typeof importGomokuText>) {
    stopReplay();
    cancelAi();
    hintCell = null;

    const nextState: GomokuState =
      res.state.mode === "ai" ? { ...res.state, playerStone: res.state.turn } : res.state;

    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = nextState;
    scheduleSave(true);
    playSelectSound();
    void scrollActiveMoveIntoView();

    const msg = t("game.gomoku.importSuccess")
      .replace("{format}", res.format.toUpperCase())
      .replace("{moves}", String(res.appliedMoves));
    showToast(msg);
    showIoPanel = false;
    importText = "";
  }

  function applyImportedText(text: string, filename?: string) {
    try {
      const res = importGomokuText(text, filename, {
        mode: game.mode,
        difficulty: game.difficulty,
        playerStone: game.playerStone,
      });
      applyImportResult(res);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      showToast(`${t("game.gomoku.importError")}: ${detail}`);
    }
  }

  async function handleImportFile(file: File) {
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const res = importGomokuBinary(bytes, file.name, {
        mode: game.mode,
        difficulty: game.difficulty,
        playerStone: game.playerStone,
      });
      applyImportResult(res);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      showToast(`${t("game.gomoku.importError")}: ${detail}`);
    }
  }

  function onFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) void handleImportFile(file);
  }

  function onBoardDragOver(e: DragEvent) {
    e.preventDefault();
    dragActive = true;
  }

  function onBoardDragLeave() {
    dragActive = false;
  }

  function onBoardDrop(e: DragEvent) {
    e.preventDefault();
    dragActive = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleImportFile(file);
  }

  onMount(async () => {
    const activeInfo = getLoadedRapfiInfo();
    if (activeInfo.loaded) {
      nnLoaded = true;
      nnBackend = activeInfo.backend;
      aiEngine = "rapfi";
    }
    void refreshCacheStatus();

    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewGomoku("ai", "medium", 1),
      isValidGomokuState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    initialized = true;
    if (!loaded.restored) scheduleSave(true);
    maybeTriggerAi();
  });

  onDestroy(() => {
    stopReplay();
    cancelAi();
    cancelModelLoad();
    if (toastTimer) clearTimeout(toastTimer);
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });

  const CELL = 34;
  const PAD = 38;
  const BOARD_PX = PAD * 2 + CELL * (GOMOKU_SIZE - 1);
  const STARS: [number, number][] = [
    [3, 3], [3, 11], [7, 7], [11, 3], [11, 11],
  ];
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("ai", game.difficulty, game.playerStone)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("pvp", game.difficulty, game.playerStone)}
      >
        {t("game.mode.pvp")}
      </button>

      {#if game.mode === "ai"}
        <select
          class="select select-sm"
          value={game.difficulty}
          onchange={(e) => {
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as GomokuDifficulty;
            scheduleSave();
          }}
        >
          <option value="easy">{t("game.ai.easy")}</option>
          <option value="medium">{t("game.ai.medium")}</option>
          <option value="hard">{t("game.ai.hard")}</option>
          <option value="master">{t("game.ai.master")}</option>
        </select>

        <button
          type="button"
          class="btn btn-sm"
          onclick={() => startNewGame("ai", game.difficulty, game.playerStone === 1 ? 2 : 1)}
        >
          {game.playerStone === 1 ? t("game.gomoku.playBlack") : t("game.gomoku.playWhite")}
        </button>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {showMoveNumbers ? 'btn-primary' : ''}"
        onclick={() => (showMoveNumbers = !showMoveNumbers)}
      >
        {t("game.gomoku.moveNumbers")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleHint} disabled={game.status !== "playing" || aiThinking}>
        {t("game.hint")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.moves.length === 0}>
        {t("game.undo")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => startNewGame(game.mode, game.difficulty, game.playerStone)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <!-- Rapfi NNUE WASM AI Bar -->
  <div class="panel nn-bar">
    <div class="nn-left">
      <span class="nn-badge" class:nn-active={aiEngine === "rapfi" && nnLoaded}>
        {aiEngine === "rapfi" && nnLoaded
          ? `Rapfi NNUE · ${nnBackend === "wasm-simd" ? "WASM SIMD" : "WASM"}`
          : t("game.gomoku.engineLocal")}
      </span>
      <span class="nn-desc">
        {#if nnLoading && nnProgress}
          {nnProgress.phase === "initializing"
            ? t("game.gomoku.nnInitializing")
            : `${t("game.gomoku.nnDownloading")} ${nnProgress.currentFile} (${nnProgress.percent}% · ${formatBytes(nnProgress.loadedBytes)}/${formatBytes(nnProgress.totalBytes)})`}
        {:else if nnLoaded}
          {t("game.gomoku.nnReadyDesc")}
        {:else}
          {t("game.gomoku.nnPromoDesc")}
        {/if}
      </span>
    </div>

    <div class="nn-controls">
      {#if nnLoading}
        <button type="button" class="btn btn-sm" onclick={cancelModelLoad}>
          {t("common.cancel")}
        </button>
      {:else if nnLoaded}
        <button
          type="button"
          class="btn btn-sm {aiEngine === 'rapfi' ? 'btn-primary' : ''}"
          onclick={() => {
            aiEngine = aiEngine === "rapfi" ? "local" : "rapfi";
            maybeTriggerAi();
          }}
        >
          {aiEngine === "rapfi" ? t("game.gomoku.useRapfi") : t("game.gomoku.useLocal")}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => void handleHintOrAnalyze(true)}
          disabled={aiThinking || analyzing || game.status !== "playing"}
        >
          {t("game.gomoku.deepAnalyze")}
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => void handleLoadRapfi()}
        >
          {cacheStatus?.cached
            ? t("game.gomoku.enableRapfi")
            : t("game.gomoku.loadRapfi")}
        </button>
      {/if}
    </div>
  </div>

  {#if nnLoading && nnProgress}
    <div class="progress-track">
      <div class="progress-fill" style="width: {nnProgress.percent}%"></div>
    </div>
  {/if}

  {#if nnError}
    <div class="panel error-banner">
      <span>{t("game.gomoku.nnError")}: {nnError}</span>
      <button type="button" class="btn btn-sm" onclick={() => (nnError = null)}>×</button>
    </div>
  {/if}

  <div class="gm-layout">
    <div
      class="panel board-panel"
      class:drag-over={dragActive}
      role="region"
      aria-label={t("tool.gomoku.name")}
      ondragover={onBoardDragOver}
      ondragleave={onBoardDragLeave}
      ondrop={onBoardDrop}
    >
      <input
        bind:this={fileInput}
        type="file"
        accept=".sgf,.rif,.xml,.rdf,.pos,.lib,.txt,text/plain,application/xml,application/octet-stream"
        class="sr-only"
        onchange={onFileInputChange}
      />

      {#if game.meta && (game.meta.title || game.meta.event || game.meta.black || game.meta.white)}
        <div class="meta-bar">
          {#if game.meta.title || game.meta.event}
            <strong>{game.meta.title || game.meta.event}</strong>
          {/if}
          {#if game.meta.black || game.meta.white}
            <span>● {game.meta.black ?? "?"} vs ○ {game.meta.white ?? "?"}</span>
          {/if}
          {#if game.meta.result && game.meta.result !== "*"}
            <span class="meta-result">{game.meta.result}</span>
          {/if}
        </div>
      {/if}

      <div class="status-bar">
        <span class="turn-text">
          {#if aiThinking || analyzing}
            {t("game.aiThinking")}
          {:else if toastMsg}
            <span class="toast-msg">{toastMsg}</span>
          {:else}
            {statusSummary(game)}
          {/if}
        </span>
        <span class="move-count">
          {#if isReviewing}
            {t("game.gomoku.reviewing")} · {currentStep}/{totalMoves}
          {:else}
            {t("game.moves")}: {totalMoves}
          {/if}
        </span>
      </div>

      <!-- Rapfi Winrate & Eval Bar -->
      {#if lastEval}
        {@const blackPct = Math.round(lastEval.winrateBlack * 1000) / 10}
        {@const whitePct = Math.round((1 - lastEval.winrateBlack) * 1000) / 10}
        <div class="eval-bar-wrap">
          <div class="eval-labels">
            <span>● {blackPct.toFixed(1)}%</span>
            <span class="eval-lead">
              {#if lastEval.mateIn !== null}
                {t("game.gomoku.mateIn").replace("{n}", String(Math.abs(lastEval.mateIn)))}
              {:else}
                D{lastEval.depth}{lastEval.selDepth > lastEval.depth ? `-${lastEval.selDepth}` : ""}
              {/if}
              · {formatNodes(lastEval.nodes)}n
              {#if lastEval.speed > 0}
                · {formatNodes(lastEval.speed)}/s
              {/if}
              · {lastEval.durationMs}ms
            </span>
            <span>○ {whitePct.toFixed(1)}%</span>
          </div>
          <div class="winrate-track">
            <div class="winrate-black" style="width: {blackPct}%"></div>
          </div>
        </div>
      {/if}

      <svg class="gomoku-svg" viewBox="0 0 {BOARD_PX} {BOARD_PX}" role="img" aria-label={t("tool.gomoku.name")}>
        <rect x="0" y="0" width={BOARD_PX} height={BOARD_PX} rx="10" fill="#deb878" stroke="#8b5a2b" stroke-width="4" />

        <!-- Coordinate labels -->
        {#each Array(GOMOKU_SIZE) as _, i}
          {@const colChar = GOMOKU_COLS[i]}
          {@const rowLabel = GOMOKU_SIZE - i}
          <text
            x={PAD + i * CELL}
            y={18}
            text-anchor="middle"
            font-size="11"
            font-weight="600"
            fill="#6b4226"
          >
            {colChar}
          </text>
          <text
            x={PAD + i * CELL}
            y={BOARD_PX - 10}
            text-anchor="middle"
            font-size="11"
            font-weight="600"
            fill="#6b4226"
          >
            {colChar}
          </text>
          <text
            x={16}
            y={PAD + i * CELL + 4}
            text-anchor="middle"
            font-size="11"
            font-weight="600"
            fill="#6b4226"
          >
            {rowLabel}
          </text>
          <text
            x={BOARD_PX - 16}
            y={PAD + i * CELL + 4}
            text-anchor="middle"
            font-size="11"
            font-weight="600"
            fill="#6b4226"
          >
            {rowLabel}
          </text>
        {/each}

        <!-- Grid lines -->
        {#each Array(GOMOKU_SIZE) as _, i}
          <line x1={PAD} y1={PAD + i * CELL} x2={PAD + (GOMOKU_SIZE - 1) * CELL} y2={PAD + i * CELL} stroke="#5c3a1e" stroke-width="1.2" />
          <line x1={PAD + i * CELL} y1={PAD} x2={PAD + i * CELL} y2={PAD + (GOMOKU_SIZE - 1) * CELL} stroke="#5c3a1e" stroke-width="1.2" />
        {/each}

        <!-- Star points -->
        {#each STARS as [sr, sc]}
          <circle cx={PAD + sc * CELL} cy={PAD + sr * CELL} r="3.5" fill="#5c3a1e" />
        {/each}

        <!-- Stones & hit targets -->
        {#each Array(GOMOKU_SIZE) as _, r}
          {#each Array(GOMOKU_SIZE) as _, c}
            {@const x = PAD + c * CELL}
            {@const y = PAD + r * CELL}
            {@const st = game.board[r][c]}
            {@const isLast = lastMove && lastMove[0] === r && lastMove[1] === c}
            {@const isWin = winSet.has(`${r},${c}`)}
            {@const isHint = hintCell && hintCell[0] === r && hintCell[1] === c}
            {@const moveNum = moveNumberMap.get(`${r},${c}`)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <g class="cell-hit" onclick={() => handlePointClick(r, c)}>
              <rect x={x - CELL / 2} y={y - CELL / 2} width={CELL} height={CELL} fill="transparent" />
              {#if st !== 0}
                <circle
                  cx={x}
                  cy={y}
                  r="14"
                  fill={st === 1 ? "#111827" : "#f8fafc"}
                  stroke={isWin ? "#22c55e" : isLast && showMoveNumbers ? "#ef4444" : st === 1 ? "#000000" : "#94a3b8"}
                  stroke-width={isWin ? "3" : isLast && showMoveNumbers ? "2.4" : "1.5"}
                />
                {#if showMoveNumbers && moveNum !== undefined}
                  <text
                    x={x}
                    y={y + 4}
                    text-anchor="middle"
                    font-size={moveNum >= 100 ? "9.5" : "11"}
                    font-weight="700"
                    fill={isLast ? (st === 1 ? "#facc15" : "#dc2626") : st === 1 ? "#f8fafc" : "#111827"}
                  >
                    {moveNum}
                  </text>
                {:else if isLast}
                  <circle cx={x} cy={y} r="4" fill={st === 1 ? "#facc15" : "#dc2626"} />
                {/if}
              {:else if isHint}
                <circle cx={x} cy={y} r="10" fill="rgba(37, 99, 235, 0.35)" stroke="#2563eb" stroke-width="2" />
              {/if}
            </g>
          {/each}
        {/each}
      </svg>

      {#if currentComment}
        <div class="comment-box">
          <div class="comment-label">{t("game.gomoku.comment")}</div>
          <div class="comment-text">{currentComment}</div>
        </div>
      {/if}

      <!-- Playback & Timeline Navigation Bar -->
      {#if totalMoves > 0}
        <div class="replay-bar">
          <div class="replay-btns">
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleJumpStep(0)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.gomoku.jumpStart")}
              aria-label={t("game.gomoku.jumpStart")}
            >
              ⏮
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(5)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.gomoku.back5")}
              aria-label={t("game.gomoku.back5")}
            >
              ⏪
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(1)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.gomoku.stepBack")}
              aria-label={t("game.gomoku.stepBack")}
            >
              ◀
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn {replaying ? 'btn-primary' : ''}"
              onclick={toggleReplay}
              disabled={aiThinking}
              title={replaying ? t("game.gomoku.pauseReplay") : t("game.gomoku.playReplay")}
              aria-label={replaying ? t("game.gomoku.pauseReplay") : t("game.gomoku.playReplay")}
            >
              {replaying ? "⏸" : "▶"}
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(1)}
              disabled={!isReviewing || aiThinking}
              title={t("game.gomoku.stepForward")}
              aria-label={t("game.gomoku.stepForward")}
            >
              ▸
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(5)}
              disabled={!isReviewing || aiThinking}
              title={t("game.gomoku.forward5")}
              aria-label={t("game.gomoku.forward5")}
            >
              ⏩
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleJumpStep(totalMoves)}
              disabled={!isReviewing || aiThinking}
              title={t("game.gomoku.jumpEnd")}
              aria-label={t("game.gomoku.jumpEnd")}
            >
              ⏭
            </button>
          </div>

          <input
            type="range"
            class="replay-slider"
            min="0"
            max={totalMoves}
            value={currentStep}
            disabled={aiThinking}
            oninput={(e) => handleJumpStep(Number((e.currentTarget as HTMLInputElement).value))}
            aria-label={t("game.gomoku.jumpStep")}
          />

          <div class="replay-right">
            <label class="step-jump-label">
              <input
                type="number"
                class="step-input"
                min="0"
                max={totalMoves}
                value={currentStep}
                disabled={aiThinking}
                onchange={(e) => handleJumpStep(Number((e.currentTarget as HTMLInputElement).value))}
                aria-label={t("game.gomoku.jumpStep")}
              />
              <span class="step-total">/ {totalMoves}</span>
            </label>

            <select
              class="select select-sm speed-select"
              value={replaySpeedMs}
              onchange={(e) => updateReplaySpeed(Number((e.currentTarget as HTMLSelectElement).value))}
              aria-label={t("game.gomoku.replaySpeed")}
            >
              <option value={350}>{t("game.gomoku.speedFast")}</option>
              <option value={800}>{t("game.gomoku.speedNormal")}</option>
              <option value={1500}>{t("game.gomoku.speedSlow")}</option>
            </select>

            {#if isReviewing}
              <button
                type="button"
                class="btn btn-sm btn-primary"
                onclick={handleContinueFromHere}
                disabled={aiThinking}
                title={t("game.gomoku.continueHereTip")}
              >
                {t("game.gomoku.continueHere")}
              </button>
            {/if}
          </div>
        </div>
      {/if}

      <!-- File Save / Import Footer -->
      <div class="board-footer">
        <div class="io-actions">
          <button type="button" class="btn btn-sm" onclick={() => fileInput?.click()}>
            {t("game.gomoku.importFile")}
          </button>
          <button
            type="button"
            class="btn btn-sm {showIoPanel ? 'btn-primary' : ''}"
            onclick={() => (showIoPanel = !showIoPanel)}
          >
            {t("game.gomoku.pasteRecord")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveSgf}>
            {t("game.gomoku.saveSgf")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveRif}>
            {t("game.gomoku.saveRif")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveRdf}>
            {t("game.gomoku.saveRdf")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSavePos}>
            {t("game.gomoku.savePos")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveLib}>
            {t("game.gomoku.saveLib")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleCopySgf}>
            {sgfCopied ? t("game.gomoku.sgfCopied") : t("game.gomoku.copySgf")}
          </button>
        </div>
      </div>

      {#if showIoPanel}
        <div class="io-drawer">
          <div class="io-import-box">
            <textarea
              class="io-textarea mono"
              rows="4"
              bind:value={importText}
              placeholder={t("game.gomoku.pastePlaceholder")}
            ></textarea>
            <div class="io-import-footer">
              <span class="io-hint">{t("game.gomoku.importHint")}</span>
              <div class="io-import-btns">
                <button type="button" class="btn btn-sm" onclick={() => (showIoPanel = false)}>
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  disabled={!importText.trim()}
                  onclick={() => applyImportedText(importText)}
                >
                  {t("game.gomoku.importNow")}
                </button>
              </div>
            </div>
          </div>
        </div>
      {/if}
    </div>

    <div class="panel log-panel">
      <div class="log-header">
        <span class="log-title">{t("game.moveHistory")}</span>
        {#if totalMoves > 0}
          <button
            type="button"
            class="btn btn-xs start-pos-btn"
            class:active-move={currentStep === 0}
            onclick={() => handleJumpStep(0)}
          >
            {t("game.gomoku.startPos")}
          </button>
        {/if}
      </div>
      {#if totalMoves === 0}
        <p class="log-empty">{t("game.noMovesYet")}</p>
      {:else}
        <div class="move-list mono" bind:this={moveListEl}>
          {#each moveRows as row}
            <div class="move-row">
              <span class="move-num">{row.moveNumber}.</span>
              {#if row.black}
                {@const bPly = row.black.ply}
                <button
                  type="button"
                  class="move-chip"
                  class:active-move={currentStep === bPly}
                  class:future-move={bPly > currentStep}
                  onclick={() => handleJumpStep(bPly)}
                >
                  ● {row.black.notation}
                </button>
              {:else}
                <span class="move-placeholder">...</span>
              {/if}

              {#if row.white}
                {@const wPly = row.white.ply}
                <button
                  type="button"
                  class="move-chip"
                  class:active-move={currentStep === wPly}
                  class:future-move={wPly > currentStep}
                  onclick={() => handleJumpStep(wPly)}
                >
                  ○ {row.white.notation}
                </button>
              {:else}
                <span></span>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .game-shell {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .game-toolbar {
    margin-bottom: 0;
    padding: 10px 14px;
  }

  .control-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .select-sm {
    width: auto;
    padding: 4px 8px;
    font-size: 13px;
  }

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

  .gm-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 250px;
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 860px) {
    .gm-layout {
      grid-template-columns: 1fr;
    }
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .board-panel.drag-over {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .meta-bar {
    width: 100%;
    max-width: 560px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    padding: 6px 10px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    font-size: 12.5px;
  }

  .meta-result {
    font-weight: 700;
    color: var(--primary);
  }

  .status-bar {
    width: 100%;
    max-width: 560px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13.5px;
    font-weight: 600;
  }

  .toast-msg {
    color: var(--primary);
  }

  .move-count {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .gomoku-svg {
    width: min(100%, 560px);
    height: auto;
    user-select: none;
  }

  .cell-hit {
    cursor: pointer;
  }

  .comment-box {
    width: 100%;
    max-width: 560px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    font-size: 12.5px;
  }

  .comment-label {
    font-weight: 600;
    font-size: 11.5px;
    color: var(--text-muted);
    margin-bottom: 3px;
  }

  .comment-text {
    white-space: pre-wrap;
    line-height: 1.5;
  }

  /* Replay & Timeline Bar */
  .replay-bar {
    width: 100%;
    max-width: 560px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .replay-btns {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .replay-btn {
    min-width: 34px;
    padding: 4px 8px;
    font-size: 13px;
  }

  .replay-slider {
    width: 100%;
    accent-color: var(--primary);
    cursor: pointer;
  }

  .replay-right {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .step-jump-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .step-input {
    width: 56px;
    padding: 2px 6px;
    font-size: 12.5px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--text);
    text-align: center;
  }

  .step-total {
    font-variant-numeric: tabular-nums;
  }

  .speed-select {
    font-size: 12px;
    padding: 3px 6px;
  }

  /* File Save / Import Controls */
  .board-footer {
    width: 100%;
    max-width: 560px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding-top: 6px;
    border-top: 1px solid var(--border);
  }

  .io-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .io-drawer {
    width: 100%;
    max-width: 560px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .io-import-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .io-textarea {
    width: 100%;
    resize: vertical;
    padding: 8px;
    font-size: 12px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--text);
    box-sizing: border-box;
  }

  .io-import-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .io-hint {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .io-import-btns {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  /* Move History Panel */
  .log-panel {
    max-height: 680px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .log-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 6px;
  }

  .log-title {
    font-weight: 600;
    font-size: 13.5px;
  }

  .start-pos-btn {
    font-size: 11.5px;
    padding: 2px 7px;
  }

  .start-pos-btn.active-move {
    background: var(--primary);
    color: #ffffff;
    border-color: var(--primary);
  }

  .log-empty {
    margin: 0;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .move-list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12.5px;
  }

  .move-row {
    display: grid;
    grid-template-columns: 32px 1fr 1fr;
    gap: 4px;
    align-items: center;
    padding: 2px 4px;
    border-radius: 4px;
  }

  .move-row:nth-child(odd) {
    background: var(--bg-subtle);
  }

  .move-num {
    color: var(--text-muted);
    font-size: 12px;
  }

  .move-placeholder {
    color: var(--text-muted);
    padding: 2px 6px;
  }

  .move-chip {
    border: none;
    background: transparent;
    color: var(--text);
    text-align: left;
    padding: 3px 6px;
    border-radius: 4px;
    font-family: inherit;
    font-size: inherit;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
  }

  .move-chip:hover {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .move-chip.future-move {
    opacity: 0.52;
  }

  .move-chip.active-move {
    background: var(--primary);
    color: #ffffff;
    font-weight: 700;
    opacity: 1;
  }

  /* Rapfi NNUE Bar & Winrate Eval Bar */
  .nn-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 14px;
    margin-bottom: 0;
  }

  .nn-left {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .nn-badge {
    font-size: 12px;
    font-weight: 600;
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
    border: 1px solid var(--border);
    white-space: nowrap;
  }

  .nn-badge.nn-active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: var(--primary);
  }

  .nn-desc {
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .nn-controls {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .progress-track {
    width: 100%;
    height: 4px;
    border-radius: 999px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    transition: width 0.18s ease;
  }

  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 14px;
    margin-bottom: 0;
    border-color: rgba(239, 68, 68, 0.45);
    background: rgba(239, 68, 68, 0.08);
    color: #dc2626;
    font-size: 12.5px;
  }

  .eval-bar-wrap {
    width: 100%;
    max-width: 560px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .eval-labels {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .eval-lead {
    font-weight: 600;
    color: var(--text);
  }

  .winrate-track {
    width: 100%;
    height: 7px;
    border-radius: 999px;
    background: #e2e8f0;
    border: 1px solid var(--border);
    overflow: hidden;
  }

  .winrate-black {
    height: 100%;
    background: #1e293b;
    transition: width 0.25s ease;
  }
</style>

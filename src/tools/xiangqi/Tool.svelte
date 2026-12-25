<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import {
    playCaptureSound,
    playCheckSound,
    playDrawSound,
    playLoseSound,
    playPieceSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createInitialXiangqiSnapshot,
    createNewXiangqi,
    findBestXiangqiMove,
    getCurrentXiangqiStep,
    getLegalXiangqiMoves,
    getTotalXiangqiMoves,
    getXiangqiLabel,
    isValidXiangqiState,
    jumpToXiangqiStep,
    makeXiangqiMove,
    stepBackXiangqi,
    stepForwardXiangqi,
    truncateXiangqiFuture,
    undoXiangqiMove,
    type XiangqiDifficulty,
    type XiangqiMode,
    type XiangqiMove,
    type XiangqiSide,
    type XiangqiState,
  } from "./engine";
  import {
    downloadXiangqiFile,
    exportXiangqiToPgn,
    exportXiangqiToXqf,
    importXiangqiBinary,
    importXiangqiText,
    snapshotToXiangqiFen,
  } from "./formats";
  import {
    checkPikafishCacheStatus,
    getLoadedPikafishInfo,
    loadPikafishEngine,
    searchPikafishMove,
    type PikafishBackend,
    type PikafishCacheStatus,
    type PikafishProgress,
    type PikafishSearchResult,
    type XiangqiAiEngineType,
  } from "./pikafish-ai";

  const TOOL_ID = "xiangqi" as const;

  let game = $state<XiangqiState>(createNewXiangqi("ai", "medium", "r"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<[number, number] | null>(null);
  let flipped = $state(false);
  let aiThinking = $state(false);
  let analyzing = $state(false);
  let hintMove = $state<XiangqiMove | null>(null);

  // Pikafish (KuihuaFish) NNUE WASM AI state
  let aiEngine = $state<XiangqiAiEngineType>("local");
  let nnLoaded = $state(false);
  let nnLoading = $state(false);
  let nnBackend = $state<PikafishBackend>("wasm");
  let nnProgress = $state<PikafishProgress | null>(null);
  let nnError = $state<string | null>(null);
  let cacheStatus = $state<PikafishCacheStatus | null>(null);
  let lastEval = $state<PikafishSearchResult | null>(null);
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
  let fenCopied = $state(false);
  let pgnCopied = $state(false);
  let moveListEl = $state<HTMLDivElement | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  let currentStep = $derived(getCurrentXiangqiStep(game));
  let totalMoves = $derived(getTotalXiangqiMoves(game));
  let isReviewing = $derived((game.futureMoves?.length ?? 0) > 0);
  let currentFen = $derived(snapshotToXiangqiFen(game));
  let allMoveLogs = $derived([...game.moveLog, ...(game.futureMoveLog ?? [])]);
  let currentComment = $derived(game.moveComments?.[currentStep] ?? "");

  interface MoveRowDisplay {
    moveNumber: number;
    red?: { notation: string; ply: number };
    black?: { notation: string; ply: number };
  }

  let moveRows = $derived.by((): MoveRowDisplay[] => {
    const initSnap = game.initialSnapshot ?? createInitialXiangqiSnapshot();
    let moveNum = Math.max(1, initSnap.fullmoveNumber ?? 1);
    let turn: XiangqiSide = initSnap.turn;
    const rows: MoveRowDisplay[] = [];

    for (let i = 0; i < allMoveLogs.length; i++) {
      const ply = i + 1;
      const notation = allMoveLogs[i];
      if (turn === "r") {
        rows.push({ moveNumber: moveNum, red: { notation, ply } });
        turn = "b";
      } else {
        if (rows.length === 0 || rows[rows.length - 1].black) {
          rows.push({ moveNumber: moveNum, black: { notation, ply } });
        } else {
          rows[rows.length - 1].black = { notation, ply };
        }
        turn = "r";
        moveNum++;
      }
    }
    return rows;
  });

  let legalMoves = $derived(game.status === "playing" ? getLegalXiangqiMoves(game.board, game.turn) : []);
  let targetMap = $derived.by(() => {
    const map = new Map<string, XiangqiMove>();
    if (!selected) return map;
    for (const m of legalMoves) {
      if (m.from[0] === selected[0] && m.from[1] === selected[1]) {
        map.set(`${m.to[0]},${m.to[1]}`, m);
      }
    }
    return map;
  });

  function showToast(msg: string) {
    toastMsg = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = null;
    }, 2800);
  }

  function statusSummary(s: XiangqiState): string {
    if (s.status === "win") {
      return s.winner === "r" ? t("game.xiangqi.redWins") : t("game.xiangqi.blackWins");
    }
    if (s.status === "draw") return t("game.status.draw");
    return s.turn === "r" ? t("game.xiangqi.redTurn") : t("game.xiangqi.blackTurn");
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

  function formatEvalCp(cpRed: number): string {
    const val = cpRed / 100;
    return `${val >= 0 ? "+" : ""}${val.toFixed(2)}`;
  }

  function buildMeta(s: XiangqiState) {
    const modeStr =
      s.mode === "ai"
        ? `${aiEngine === "pikafish" && nnLoaded ? "Pikafish" : "AI"} (${t(`game.ai.${s.difficulty}`)})`
        : t("game.mode.pvp");
    return {
      summary: `${t("tool.xiangqi.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${getTotalXiangqiMoves(s)}`,
      outputPreview: s.moveLog.slice(-6).join(" ") || statusSummary(s),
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
    cacheStatus = await checkPikafishCacheStatus();
  }

  async function handleLoadPikafish() {
    if (nnLoading) return;
    nnError = null;
    nnLoading = true;
    loadAbort = new AbortController();
    try {
      const info = await loadPikafishEngine((p) => {
        nnProgress = p;
      }, loadAbort.signal);
      nnBackend = info.backend;
      nnLoaded = true;
      aiEngine = "pikafish";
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

  async function handleAnalyzePosition(deep = true) {
    if (aiThinking || analyzing || game.status !== "playing") return;
    if (!nnLoaded || aiEngine !== "pikafish") return;
    const snap = $state.snapshot(game);
    const reqSeq = ++aiRequestSeq;
    analyzing = true;
    nnError = null;
    try {
      const res = await searchPikafishMove(snap, "master", deep ? 1500 : 600);
      if (reqSeq !== aiRequestSeq) return;
      hintMove = res.move;
      lastEval = res;
    } catch (err) {
      if (reqSeq !== aiRequestSeq) return;
      nnError = err instanceof Error ? err.message : String(err);
    } finally {
      if (reqSeq === aiRequestSeq) analyzing = false;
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

  function playXiangqiMoveSound(move: XiangqiMove, next: XiangqiState) {
    if (next.status === "win") {
      if (next.mode === "ai" && next.winner !== next.playerSide) playLoseSound();
      else playWinSound();
    } else if (next.status === "draw") {
      playDrawSound();
    } else if (next.inCheck) {
      playCheckSound();
    } else if (move.captured) {
      playCaptureSound();
    } else {
      playPieceSound();
    }
  }

  function maybeTriggerAi() {
    cancelAi();
    if (replaying || isReviewing) return;
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerSide) return;

    const reqSeq = ++aiRequestSeq;
    aiThinking = true;

    if (aiEngine === "pikafish" && nnLoaded) {
      const snap = $state.snapshot(game);
      void searchPikafishMove(snap, snap.difficulty)
        .then((res) => {
          if (reqSeq !== aiRequestSeq) return;
          aiThinking = false;
          lastEval = res;
          hintMove = null;
          const next = makeXiangqiMove(game, res.move);
          game = next;
          playXiangqiMoveSound(res.move, next);
          scheduleSave(game.status !== "playing");
          void scrollActiveMoveIntoView();
        })
        .catch((err) => {
          if (reqSeq !== aiRequestSeq) return;
          nnError = err instanceof Error ? err.message : String(err);
          const best = findBestXiangqiMove(snap.board, snap.turn, snap.difficulty);
          aiThinking = false;
          if (best) {
            hintMove = null;
            const next = makeXiangqiMove(game, best);
            game = next;
            playXiangqiMoveSound(best, next);
            scheduleSave(game.status !== "playing");
            void scrollActiveMoveIntoView();
          }
        });
      return;
    }

    aiTimer = setTimeout(() => {
      if (reqSeq !== aiRequestSeq) return;
      const snap = $state.snapshot(game);
      const best = findBestXiangqiMove(snap.board, snap.turn, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        hintMove = null;
        const next = makeXiangqiMove(game, best);
        game = next;
        playXiangqiMoveSound(best, next);
        scheduleSave(game.status !== "playing");
        void scrollActiveMoveIntoView();
      }
    }, 80);
  }

  function startNewGame(
    mode: XiangqiMode = game.mode,
    difficulty: XiangqiDifficulty = game.difficulty,
    playerSide: XiangqiSide = game.playerSide,
  ) {
    stopReplay();
    cancelAi();
    selected = null;
    hintMove = null;
    lastEval = null;
    flipped = mode === "ai" && playerSide === "b";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewXiangqi(mode, difficulty, playerSide);
    scheduleSave(true);
    maybeTriggerAi();
  }

  // ==================== Timeline & Replay Controls ====================

  function handleStepBack(count = 1) {
    if (currentStep === 0 || aiThinking) return;
    stopReplay();
    cancelAi();
    selected = null;
    game = stepBackXiangqi(game, count);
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
    selected = null;

    const nextMove = game.futureMoves[Math.min(count, game.futureMoves.length) - 1];
    const next = stepForwardXiangqi(game, count);
    game = next;
    if (nextMove) {
      playXiangqiMoveSound(nextMove, next);
    } else {
      playSelectSound();
    }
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
    selected = null;
    game = jumpToXiangqiStep(game, clamped);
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
    selected = null;

    // If already at the end, rewind to start before replaying
    if (currentStep >= totalMoves) {
      game = jumpToXiangqiStep(game, 0);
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
    selected = null;
    game = truncateXiangqiFuture(game);
    scheduleSave(true);
    playSelectSound();
    showToast(t("game.xiangqi.continuedFromStep").replace("{step}", String(currentStep)));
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
    if (!branching && game.mode === "ai" && game.turn !== game.playerSide) return;

    if (selected) {
      const move = targetMap.get(`${r},${c}`);
      if (move) {
        const baseState =
          branching && game.mode === "ai" && game.turn !== game.playerSide
            ? { ...game, playerSide: game.turn }
            : game;
        const next = makeXiangqiMove(baseState, move);
        game = next;
        selected = null;
        playXiangqiMoveSound(move, next);
        scheduleSave(game.status !== "playing");
        void scrollActiveMoveIntoView();
        maybeTriggerAi();
        return;
      }
    }

    const p = game.board[r][c];
    if (p && p.side === game.turn) {
      if (selected && selected[0] === r && selected[1] === c) selected = null;
      else {
        selected = [r, c];
        playSelectSound();
      }
    } else {
      selected = null;
    }
  }

  function handleUndo() {
    stopReplay();
    cancelAi();
    selected = null;
    const steps =
      !isReviewing && game.mode === "ai" && game.turn === game.playerSide && game.history.length >= 2
        ? 2
        : 1;
    game = undoXiangqiMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  // ==================== XQF / PGN / FEN Import & Export ====================

  function handleSaveXqf() {
    const snap = $state.snapshot(game);
    const bytes = exportXiangqiToXqf(snap);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const filename = `xiangqi-${stamp}-${getTotalXiangqiMoves(snap)}ply.xqf`;
    downloadXiangqiFile(bytes, filename, "application/octet-stream");
  }

  function handleSavePgn() {
    const snap = $state.snapshot(game);
    const pgn = exportXiangqiToPgn(snap);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const filename = `xiangqi-${stamp}-${getTotalXiangqiMoves(snap)}ply.pgn`;
    downloadXiangqiFile(pgn, filename, "application/x-chess-pgn;charset=utf-8");
  }

  function handleSaveFen() {
    const fen = snapshotToXiangqiFen($state.snapshot(game));
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const filename = `xiangqi-${stamp}-ply${currentStep}.fen`;
    downloadXiangqiFile(`${fen}\n`, filename, "text/plain;charset=utf-8");
  }

  async function handleCopyPgn() {
    const pgn = exportXiangqiToPgn($state.snapshot(game));
    try {
      await navigator.clipboard.writeText(pgn);
      pgnCopied = true;
      setTimeout(() => (pgnCopied = false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleCopyFen() {
    const fen = snapshotToXiangqiFen($state.snapshot(game));
    try {
      await navigator.clipboard.writeText(fen);
      fenCopied = true;
      setTimeout(() => (fenCopied = false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function applyImportResult(res: ReturnType<typeof importXiangqiText>) {
    stopReplay();
    cancelAi();
    selected = null;

    const nextState: XiangqiState =
      res.state.mode === "ai" ? { ...res.state, playerSide: res.state.turn } : res.state;

    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = nextState;
    flipped = nextState.mode === "ai" && nextState.playerSide === "b";
    scheduleSave(true);
    playSelectSound();
    void scrollActiveMoveIntoView();

    const msg = t("game.xiangqi.importSuccess")
      .replace("{format}", res.format.toUpperCase())
      .replace("{moves}", String(res.appliedMoves));
    showToast(msg);
    showIoPanel = false;
    importText = "";
  }

  function applyImportedText(text: string, filename?: string) {
    try {
      const res = importXiangqiText(text, filename, {
        mode: game.mode,
        difficulty: game.difficulty,
        playerSide: game.playerSide,
      });
      applyImportResult(res);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      showToast(`${t("game.xiangqi.importError")}: ${detail}`);
    }
  }

  async function handleImportFile(file: File) {
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const res = importXiangqiBinary(bytes, file.name, {
        mode: game.mode,
        difficulty: game.difficulty,
        playerSide: game.playerSide,
      });
      applyImportResult(res);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      showToast(`${t("game.xiangqi.importError")}: ${detail}`);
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
    const activeInfo = getLoadedPikafishInfo();
    if (activeInfo.loaded) {
      nnLoaded = true;
      nnBackend = activeInfo.backend;
      aiEngine = "pikafish";
    }
    void refreshCacheStatus();

    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewXiangqi("ai", "medium", "r"),
      isValidXiangqiState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    flipped = game.mode === "ai" && game.playerSide === "b";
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

  // Coordinate mapping for SVG (cell = 56, margin = 36)
  const CELL = 56;
  const PAD = 36;
  const W = PAD * 2 + CELL * 8;
  const H = PAD * 2 + CELL * 9;

  function toX(c: number): number {
    return PAD + (flipped ? 8 - c : c) * CELL;
  }
  function toY(r: number): number {
    return PAD + (flipped ? 9 - r : r) * CELL;
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("ai", game.difficulty, game.playerSide)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("pvp", game.difficulty, game.playerSide)}
      >
        {t("game.mode.pvp")}
      </button>

      {#if game.mode === "ai"}
        <select
          class="select select-sm"
          value={game.difficulty}
          onchange={(e) => {
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as XiangqiDifficulty;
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
          onclick={() => startNewGame("ai", game.difficulty, game.playerSide === "r" ? "b" : "r")}
        >
          {game.playerSide === "r" ? t("game.xiangqi.playRed") : t("game.xiangqi.playBlack")}
        </button>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button type="button" class="btn btn-sm" onclick={() => (flipped = !flipped)}>
        {t("game.flipBoard")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => startNewGame(game.mode, game.difficulty, game.playerSide)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <!-- Pikafish (KuihuaFish) NNUE WASM AI Bar -->
  <div class="panel nn-bar">
    <div class="nn-left">
      <span class="nn-badge" class:nn-active={aiEngine === "pikafish" && nnLoaded}>
        {aiEngine === "pikafish" && nnLoaded
          ? `Pikafish NNUE · ${nnBackend === "wasm-simd" ? "WASM SIMD" : "WASM"}`
          : t("game.xiangqi.engineLocal")}
      </span>
      <span class="nn-desc">
        {#if nnLoading && nnProgress}
          {nnProgress.phase === "initializing"
            ? t("game.xiangqi.nnInitializing")
            : `${t("game.xiangqi.nnDownloading")} ${nnProgress.currentFile} (${nnProgress.percent}% · ${formatBytes(nnProgress.loadedBytes)}/${formatBytes(nnProgress.totalBytes)})`}
        {:else if nnLoaded}
          {t("game.xiangqi.nnReadyDesc")}
        {:else}
          {t("game.xiangqi.nnPromoDesc")}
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
          class="btn btn-sm {aiEngine === 'pikafish' ? 'btn-primary' : ''}"
          onclick={() => {
            aiEngine = aiEngine === "pikafish" ? "local" : "pikafish";
            maybeTriggerAi();
          }}
        >
          {aiEngine === "pikafish" ? t("game.xiangqi.usePikafish") : t("game.xiangqi.useLocal")}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => void handleAnalyzePosition(true)}
          disabled={aiThinking || analyzing || game.status !== "playing" || aiEngine !== "pikafish"}
        >
          {t("game.xiangqi.deepAnalyze")}
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => void handleLoadPikafish()}
        >
          {cacheStatus?.cached
            ? t("game.xiangqi.enablePikafish")
            : t("game.xiangqi.loadPikafish")}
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
      <span>{t("game.xiangqi.nnError")}: {nnError}</span>
      <button type="button" class="btn btn-sm" onclick={() => (nnError = null)}>×</button>
    </div>
  {/if}

  <div class="xq-layout">
    <div
      class="panel board-panel"
      class:drag-over={dragActive}
      role="region"
      aria-label={t("tool.xiangqi.name")}
      ondragover={onBoardDragOver}
      ondragleave={onBoardDragLeave}
      ondrop={onBoardDrop}
    >
      <input
        bind:this={fileInput}
        type="file"
        accept=".xqf,.pgn,.fen,.txt,.json,text/plain,application/octet-stream"
        class="sr-only"
        onchange={onFileInputChange}
      />

      {#if game.meta && (game.meta.title || game.meta.event || game.meta.red || game.meta.black)}
        <div class="meta-bar">
          {#if game.meta.title || game.meta.event}
            <strong>{game.meta.title || game.meta.event}</strong>
          {/if}
          {#if game.meta.red || game.meta.black}
            <span>红: {game.meta.red ?? "?"} vs 黑: {game.meta.black ?? "?"}</span>
          {/if}
          {#if game.meta.result && game.meta.result !== "*"}
            <span class="meta-result">{game.meta.result}</span>
          {/if}
        </div>
      {/if}

      <div class="status-bar">
        <span class="turn-indicator" class:in-check={game.inCheck}>
          {#if aiThinking || analyzing}
            {t("game.aiThinking")}
          {:else if toastMsg}
            <span class="toast-msg">{toastMsg}</span>
          {:else}
            {statusSummary(game)}
            {#if game.inCheck && game.status === "playing"}
              · {t("game.xiangqi.check")}
            {/if}
          {/if}
        </span>
        <span class="move-count">
          {#if isReviewing}
            {t("game.xiangqi.reviewing")} · {currentStep}/{totalMoves}
          {:else}
            {t("game.moves")}: {totalMoves}
          {/if}
        </span>
      </div>

      <!-- Pikafish Winrate & Eval Bar -->
      {#if lastEval}
        {@const redPct = Math.round(lastEval.winrateRed * 1000) / 10}
        {@const blackPct = Math.round((1 - lastEval.winrateRed) * 1000) / 10}
        {@const cpRed = game.turn === "r" ? lastEval.evalCp : -lastEval.evalCp}
        <div class="eval-bar-wrap">
          <div class="eval-labels">
            <span class="eval-red">红 {redPct.toFixed(1)}%</span>
            <span class="eval-lead">
              {#if lastEval.mateIn !== null}
                M{Math.abs(lastEval.mateIn)}
              {:else}
                {formatEvalCp(cpRed)}
              {/if}
              · D{lastEval.depth}{lastEval.selDepth > lastEval.depth ? `-${lastEval.selDepth}` : ""}
              · {formatNodes(lastEval.nodes)}n
              · {lastEval.durationMs}ms
            </span>
            <span>黑 {blackPct.toFixed(1)}%</span>
          </div>
          <div class="winrate-track">
            <div class="winrate-red" style="width: {redPct}%"></div>
          </div>
        </div>
      {/if}

      <svg class="xq-svg" viewBox="0 0 {W} {H}" role="img" aria-label={t("tool.xiangqi.name")}>
        <rect x="0" y="0" width={W} height={H} rx="12" fill="#e6c38d" stroke="#8b5a2b" stroke-width="4" />
        <rect
          x={PAD - 6}
          y={PAD - 6}
          width={CELL * 8 + 12}
          height={CELL * 9 + 12}
          fill="none"
          stroke="#5c3a1e"
          stroke-width="2.5"
        />

        <!-- Horizontal lines -->
        {#each Array(10) as _, r}
          <line x1={PAD} y1={PAD + r * CELL} x2={PAD + 8 * CELL} y2={PAD + r * CELL} stroke="#5c3a1e" stroke-width="1.4" />
        {/each}

        <!-- Vertical lines -->
        <line x1={PAD} y1={PAD} x2={PAD} y2={PAD + 9 * CELL} stroke="#5c3a1e" stroke-width="1.4" />
        <line x1={PAD + 8 * CELL} y1={PAD} x2={PAD + 8 * CELL} y2={PAD + 9 * CELL} stroke="#5c3a1e" stroke-width="1.4" />
        {#each [1, 2, 3, 4, 5, 6, 7] as c}
          <line x1={PAD + c * CELL} y1={PAD} x2={PAD + c * CELL} y2={PAD + 4 * CELL} stroke="#5c3a1e" stroke-width="1.4" />
          <line x1={PAD + c * CELL} y1={PAD + 5 * CELL} x2={PAD + c * CELL} y2={PAD + 9 * CELL} stroke="#5c3a1e" stroke-width="1.4" />
        {/each}

        <!-- Palace diagonals -->
        <line x1={PAD + 3 * CELL} y1={PAD} x2={PAD + 5 * CELL} y2={PAD + 2 * CELL} stroke="#5c3a1e" stroke-width="1.4" />
        <line x1={PAD + 5 * CELL} y1={PAD} x2={PAD + 3 * CELL} y2={PAD + 2 * CELL} stroke="#5c3a1e" stroke-width="1.4" />
        <line x1={PAD + 3 * CELL} y1={PAD + 7 * CELL} x2={PAD + 5 * CELL} y2={PAD + 9 * CELL} stroke="#5c3a1e" stroke-width="1.4" />
        <line x1={PAD + 5 * CELL} y1={PAD + 7 * CELL} x2={PAD + 3 * CELL} y2={PAD + 9 * CELL} stroke="#5c3a1e" stroke-width="1.4" />

        <!-- River text -->
        <text x={PAD + 2 * CELL} y={PAD + 4.65 * CELL} text-anchor="middle" fill="#6b4226" font-size="24" font-weight="700" font-family="serif">
          楚 河
        </text>
        <text x={PAD + 6 * CELL} y={PAD + 4.65 * CELL} text-anchor="middle" fill="#6b4226" font-size="24" font-weight="700" font-family="serif">
          漢 界
        </text>

        <!-- Last move markers -->
        {#if game.lastMove}
          <circle
            cx={toX(game.lastMove.from[1])}
            cy={toY(game.lastMove.from[0])}
            r="22"
            fill="none"
            stroke="#2563eb"
            stroke-width="2.5"
            stroke-dasharray="5 3"
          />
          <circle
            cx={toX(game.lastMove.to[1])}
            cy={toY(game.lastMove.to[0])}
            r="25"
            fill="none"
            stroke="#2563eb"
            stroke-width="2.5"
          />
        {/if}

        {#if hintMove}
          <circle
            cx={toX(hintMove.from[1])}
            cy={toY(hintMove.from[0])}
            r="26"
            fill="none"
            stroke="#10b981"
            stroke-width="3"
            stroke-dasharray="5 3"
          />
          <circle
            cx={toX(hintMove.to[1])}
            cy={toY(hintMove.to[0])}
            r="26"
            fill="none"
            stroke="#10b981"
            stroke-width="3"
          />
        {/if}

        <!-- Interactive grid points & pieces -->
        {#each Array(10) as _, r}
          {#each Array(9) as _, c}
            {@const x = toX(c)}
            {@const y = toY(r)}
            {@const piece = game.board[r][c]}
            {@const isSel = selected && selected[0] === r && selected[1] === c}
            {@const isTarget = targetMap.has(`${r},${c}`)}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <g
              class="point-group"
              onclick={() => {
                hintMove = null;
                handlePointClick(r, c);
              }}
            >
              <rect x={x - CELL / 2} y={y - CELL / 2} width={CELL} height={CELL} fill="transparent" />

              {#if piece}
                <circle
                  cx={x}
                  cy={y}
                  r="23"
                  fill={isSel ? "#fef08a" : "#fdf6e3"}
                  stroke={piece.side === "r" ? "#b91c1c" : "#1e293b"}
                  stroke-width={isSel ? "3.2" : "2.2"}
                />
                <circle
                  cx={x}
                  cy={y}
                  r="19"
                  fill="none"
                  stroke={piece.side === "r" ? "#dc2626" : "#334155"}
                  stroke-width="1"
                />
                <text
                  x={x}
                  y={y + 8}
                  text-anchor="middle"
                  font-size="24"
                  font-weight="700"
                  font-family="serif"
                  fill={piece.side === "r" ? "#b91c1c" : "#111827"}
                >
                  {getXiangqiLabel(piece)}
                </text>
              {/if}

              {#if isTarget}
                {#if piece}
                  <circle cx={x} cy={y} r="25" fill="none" stroke="#16a34a" stroke-width="3.5" />
                {:else}
                  <circle cx={x} cy={y} r="8" fill="rgba(22, 163, 74, 0.72)" />
                {/if}
              {/if}
            </g>
          {/each}
        {/each}
      </svg>

      {#if currentComment}
        <div class="comment-box">
          <div class="comment-label">{t("game.xiangqi.comment")}</div>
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
              title={t("game.xiangqi.jumpStart")}
              aria-label={t("game.xiangqi.jumpStart")}
            >
              ⏮
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(5)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.xiangqi.back5")}
              aria-label={t("game.xiangqi.back5")}
            >
              ⏪
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(1)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.xiangqi.stepBack")}
              aria-label={t("game.xiangqi.stepBack")}
            >
              ◀
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn {replaying ? 'btn-primary' : ''}"
              onclick={toggleReplay}
              disabled={aiThinking}
              title={replaying ? t("game.xiangqi.pauseReplay") : t("game.xiangqi.playReplay")}
              aria-label={replaying ? t("game.xiangqi.pauseReplay") : t("game.xiangqi.playReplay")}
            >
              {replaying ? "⏸" : "▶"}
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(1)}
              disabled={!isReviewing || aiThinking}
              title={t("game.xiangqi.stepForward")}
              aria-label={t("game.xiangqi.stepForward")}
            >
              ▸
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(5)}
              disabled={!isReviewing || aiThinking}
              title={t("game.xiangqi.forward5")}
              aria-label={t("game.xiangqi.forward5")}
            >
              ⏩
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleJumpStep(totalMoves)}
              disabled={!isReviewing || aiThinking}
              title={t("game.xiangqi.jumpEnd")}
              aria-label={t("game.xiangqi.jumpEnd")}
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
            aria-label={t("game.xiangqi.jumpStep")}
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
                aria-label={t("game.xiangqi.jumpStep")}
              />
              <span class="step-total">/ {totalMoves}</span>
            </label>

            <select
              class="select select-sm speed-select"
              value={replaySpeedMs}
              onchange={(e) => updateReplaySpeed(Number((e.currentTarget as HTMLSelectElement).value))}
              aria-label={t("game.xiangqi.replaySpeed")}
            >
              <option value={350}>{t("game.xiangqi.speedFast")}</option>
              <option value={800}>{t("game.xiangqi.speedNormal")}</option>
              <option value={1500}>{t("game.xiangqi.speedSlow")}</option>
            </select>

            {#if isReviewing}
              <button
                type="button"
                class="btn btn-sm btn-primary"
                onclick={handleContinueFromHere}
                disabled={aiThinking}
                title={t("game.xiangqi.continueHereTip")}
              >
                {t("game.xiangqi.continueHere")}
              </button>
            {/if}
          </div>
        </div>
      {/if}

      <!-- File Save / Import Footer -->
      <div class="board-footer">
        <div class="io-actions">
          <button type="button" class="btn btn-sm" onclick={() => fileInput?.click()}>
            {t("game.xiangqi.importFile")}
          </button>
          <button
            type="button"
            class="btn btn-sm {showIoPanel ? 'btn-primary' : ''}"
            onclick={() => (showIoPanel = !showIoPanel)}
          >
            {t("game.xiangqi.pastePgnFen")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveXqf}>
            {t("game.xiangqi.saveXqf")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSavePgn}>
            {t("game.xiangqi.savePgn")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveFen}>
            {t("game.xiangqi.saveFen")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleCopyPgn}>
            {pgnCopied ? t("game.xiangqi.pgnCopied") : t("game.xiangqi.copyPgn")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleCopyFen}>
            {fenCopied ? t("game.xiangqi.fenCopied") : t("game.xiangqi.copyFen")}
          </button>
        </div>
      </div>

      {#if showIoPanel}
        <div class="io-drawer">
          <div class="io-row">
            <span class="io-label">FEN</span>
            <input
              type="text"
              class="io-fen-input mono"
              value={currentFen}
              readonly
              onclick={(e) => (e.currentTarget as HTMLInputElement).select()}
            />
            <button type="button" class="btn btn-sm" onclick={handleCopyFen}>
              {fenCopied ? t("game.xiangqi.fenCopied") : t("common.copy")}
            </button>
          </div>

          <div class="io-import-box">
            <textarea
              class="io-textarea mono"
              rows="4"
              bind:value={importText}
              placeholder={t("game.xiangqi.pastePlaceholder")}
            ></textarea>
            <div class="io-import-footer">
              <span class="io-hint">{t("game.xiangqi.importHint")}</span>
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
                  {t("game.xiangqi.importNow")}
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
            {t("game.xiangqi.startPos")}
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
              {#if row.red}
                {@const rPly = row.red.ply}
                <button
                  type="button"
                  class="move-chip"
                  class:active-move={currentStep === rPly}
                  class:future-move={rPly > currentStep}
                  onclick={() => handleJumpStep(rPly)}
                >
                  {row.red.notation}
                </button>
              {:else}
                <span class="move-placeholder">...</span>
              {/if}

              {#if row.black}
                {@const bPly = row.black.ply}
                <button
                  type="button"
                  class="move-chip"
                  class:active-move={currentStep === bPly}
                  class:future-move={bPly > currentStep}
                  onclick={() => handleJumpStep(bPly)}
                >
                  {row.black.notation}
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

  .xq-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 860px) {
    .xq-layout {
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
    max-width: 520px;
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
    max-width: 520px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13.5px;
    font-weight: 600;
  }

  .turn-indicator.in-check {
    color: var(--danger);
  }

  .toast-msg {
    color: var(--primary);
  }

  .move-count {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .xq-svg {
    width: min(100%, 520px);
    height: auto;
    user-select: none;
  }

  .point-group {
    cursor: pointer;
  }

  .comment-box {
    width: 100%;
    max-width: 520px;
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
    max-width: 520px;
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
    max-width: 520px;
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
    max-width: 520px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .io-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .io-label {
    font-size: 12px;
    font-weight: 700;
    color: var(--text-muted);
    min-width: 32px;
  }

  .io-fen-input {
    flex: 1;
    min-width: 0;
    padding: 4px 8px;
    font-size: 12px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--text);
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

  /* Pikafish NNUE Bar & Eval Bar */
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
    max-width: 520px;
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

  .eval-red {
    color: #dc2626;
    font-weight: 600;
  }

  .eval-lead {
    font-weight: 600;
    color: var(--text);
  }

  .winrate-track {
    width: 100%;
    height: 7px;
    border-radius: 999px;
    background: #1e293b;
    border: 1px solid var(--border);
    overflow: hidden;
  }

  .winrate-red {
    height: 100%;
    background: #dc2626;
    transition: width 0.25s ease;
  }
</style>

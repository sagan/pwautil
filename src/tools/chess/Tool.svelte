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
    playPromoteSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createInitialSnapshot,
    createNewChess,
    findBestChessMove,
    getChessSymbol,
    getCurrentChessStep,
    getLegalMoves,
    getTotalChessMoves,
    isValidChessState,
    jumpToChessStep,
    makeChessMove,
    stepBackChess,
    stepForwardChess,
    truncateChessFuture,
    undoChessMove,
    type ChessColor,
    type ChessDifficulty,
    type ChessMode,
    type ChessMove,
    type ChessPieceType,
    type ChessState,
  } from "./engine";
  import {
    downloadChessFile,
    exportGameToPgn,
    importChessText,
    snapshotToFen,
  } from "./formats";
  import {
    checkStockfishCacheStatus,
    getLoadedStockfishInfo,
    loadStockfishEngine,
    searchStockfishMove,
    type ChessAiEngineType,
    type StockfishBackend,
    type StockfishCacheStatus,
    type StockfishProgress,
    type StockfishSearchResult,
  } from "./stockfish-ai";

  const TOOL_ID = "chess" as const;

  let game = $state<ChessState>(createNewChess("ai", "medium", "w"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<[number, number] | null>(null);
  let pendingPromo = $state<{ from: [number, number]; to: [number, number] } | null>(null);
  let flipped = $state(false);
  let aiThinking = $state(false);
  let analyzing = $state(false);
  let hintMove = $state<ChessMove | null>(null);

  // Stockfish 19 NNUE WASM AI state
  let aiEngine = $state<ChessAiEngineType>("local");
  let nnLoaded = $state(false);
  let nnLoading = $state(false);
  let nnBackend = $state<StockfishBackend>("wasm");
  let nnProgress = $state<StockfishProgress | null>(null);
  let nnError = $state<string | null>(null);
  let cacheStatus = $state<StockfishCacheStatus | null>(null);
  let lastEval = $state<StockfishSearchResult | null>(null);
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

  let currentStep = $derived(getCurrentChessStep(game));
  let totalMoves = $derived(getTotalChessMoves(game));
  let isReviewing = $derived((game.futureMoves?.length ?? 0) > 0);
  let currentFen = $derived(snapshotToFen(game));
  let allMoveLogs = $derived([...game.moveLog, ...(game.futureMoveLog ?? [])]);

  interface MoveRowDisplay {
    moveNumber: number;
    white?: { san: string; ply: number };
    black?: { san: string; ply: number };
  }

  let moveRows = $derived.by((): MoveRowDisplay[] => {
    const initSnap = game.initialSnapshot ?? createInitialSnapshot();
    let moveNum = Math.max(1, initSnap.fullmoveNumber || 1);
    let turn: ChessColor = initSnap.turn;
    const rows: MoveRowDisplay[] = [];

    for (let i = 0; i < allMoveLogs.length; i++) {
      const ply = i + 1;
      const san = allMoveLogs[i];
      if (turn === "w") {
        rows.push({ moveNumber: moveNum, white: { san, ply } });
        turn = "b";
      } else {
        if (rows.length === 0 || rows[rows.length - 1].black) {
          rows.push({ moveNumber: moveNum, black: { san, ply } });
        } else {
          rows[rows.length - 1].black = { san, ply };
        }
        turn = "w";
        moveNum++;
      }
    }
    return rows;
  });

  let legalMoves = $derived(game.status === "playing" ? getLegalMoves(game, game.turn) : []);
  let selectedTargets = $derived.by(() => {
    if (!selected) return new Map<string, ChessMove[]>();
    const map = new Map<string, ChessMove[]>();
    for (const m of legalMoves) {
      if (m.from[0] === selected[0] && m.from[1] === selected[1]) {
        const key = `${m.to[0]},${m.to[1]}`;
        const list = map.get(key) ?? [];
        list.push(m);
        map.set(key, list);
      }
    }
    return map;
  });

  function showToast(msg: string) {
    toastMsg = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = null;
    }, 2600);
  }

  function diffLabel(d: ChessDifficulty): string {
    return t(`game.ai.${d}`);
  }

  function statusSummary(s: ChessState): string {
    if (s.status === "checkmate") {
      return s.winner === "w" ? t("game.chess.whiteWins") : t("game.chess.blackWins");
    }
    if (s.status === "stalemate") return t("game.chess.stalemate");
    if (s.status === "draw") return t("game.status.draw");
    return s.turn === "w" ? t("game.chess.whiteTurn") : t("game.chess.blackTurn");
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

  function formatEvalCp(cpWhite: number): string {
    const val = cpWhite / 100;
    return `${val >= 0 ? "+" : ""}${val.toFixed(2)}`;
  }

  function buildMeta(s: ChessState) {
    const modeStr =
      s.mode === "ai"
        ? `${aiEngine === "stockfish" && nnLoaded ? "Stockfish 19" : "AI"} (${diffLabel(s.difficulty)})`
        : t("game.mode.pvp");
    return {
      summary: `${t("tool.chess.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${getTotalChessMoves(s)} | ${s.mode === "ai" ? (s.playerColor === "w" ? t("game.chess.playWhite") : t("game.chess.playBlack")) : t("game.mode.pvp")}`,
      outputPreview: s.moveLog.slice(-6).join(" ") || statusSummary(s),
    };
  }

  function scheduleSave(immediate = false) {
    if (!initialized || !docId) return;
    if (saveTimer) clearTimeout(saveTimer);
    const run = () => {
      saveTimer = null;
      const snapshot = $state.snapshot(game);
      void persistGameSession(TOOL_ID, docId, createdAt, snapshot, buildMeta(snapshot));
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
    cacheStatus = await checkStockfishCacheStatus();
  }

  async function handleLoadStockfish() {
    if (nnLoading) return;
    nnError = null;
    nnLoading = true;
    loadAbort = new AbortController();
    try {
      const info = await loadStockfishEngine((p) => {
        nnProgress = p;
      }, loadAbort.signal);
      nnBackend = info.backend;
      nnLoaded = true;
      aiEngine = "stockfish";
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
    if (!nnLoaded || aiEngine !== "stockfish") return;
    const snap = $state.snapshot(game);
    const reqSeq = ++aiRequestSeq;
    analyzing = true;
    nnError = null;
    try {
      const res = await searchStockfishMove(snap, "master", deep ? 1500 : 600);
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

  function playChessMoveSound(move: ChessMove, next: ChessState) {
    if (next.status === "checkmate") {
      if (next.mode === "ai" && next.winner !== next.playerColor) playLoseSound();
      else playWinSound();
    } else if (next.status === "stalemate" || next.status === "draw") {
      playDrawSound();
    } else if (next.inCheck) {
      playCheckSound();
    } else if (move.promotion) {
      playPromoteSound();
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
    if (game.turn === game.playerColor) return;

    const reqSeq = ++aiRequestSeq;
    aiThinking = true;

    if (aiEngine === "stockfish" && nnLoaded) {
      const snap = $state.snapshot(game);
      void searchStockfishMove(snap, snap.difficulty)
        .then((res) => {
          if (reqSeq !== aiRequestSeq) return;
          aiThinking = false;
          lastEval = res;
          hintMove = null;
          const next = makeChessMove(game, res.move);
          game = next;
          playChessMoveSound(res.move, next);
          scheduleSave(game.status !== "playing");
          void scrollActiveMoveIntoView();
        })
        .catch((err) => {
          if (reqSeq !== aiRequestSeq) return;
          nnError = err instanceof Error ? err.message : String(err);
          const best = findBestChessMove(snap, snap.difficulty);
          aiThinking = false;
          if (best) {
            hintMove = null;
            const next = makeChessMove(game, best);
            game = next;
            playChessMoveSound(best, next);
            scheduleSave(game.status !== "playing");
            void scrollActiveMoveIntoView();
          }
        });
      return;
    }

    aiTimer = setTimeout(() => {
      if (reqSeq !== aiRequestSeq) return;
      const snap = $state.snapshot(game);
      const best = findBestChessMove(snap, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        hintMove = null;
        const next = makeChessMove(game, best);
        game = next;
        playChessMoveSound(best, next);
        scheduleSave(game.status !== "playing");
        void scrollActiveMoveIntoView();
      }
    }, 80);
  }

  function startNewGame(
    mode: ChessMode = game.mode,
    difficulty: ChessDifficulty = game.difficulty,
    playerColor: ChessColor = game.playerColor,
  ) {
    stopReplay();
    cancelAi();
    selected = null;
    pendingPromo = null;
    hintMove = null;
    lastEval = null;
    flipped = mode === "ai" && playerColor === "b";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewChess(mode, difficulty, playerColor);
    scheduleSave(true);
    maybeTriggerAi();
  }

  // ==================== Timeline & Replay Controls ====================

  function handleStepBack(count = 1) {
    if (currentStep === 0 || aiThinking) return;
    stopReplay();
    cancelAi();
    selected = null;
    pendingPromo = null;
    game = stepBackChess(game, count);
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
    pendingPromo = null;

    const nextMove = game.futureMoves[Math.min(count, game.futureMoves.length) - 1];
    const next = stepForwardChess(game, count);
    game = next;
    if (nextMove) {
      playChessMoveSound(nextMove, next);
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
    pendingPromo = null;
    game = jumpToChessStep(game, clamped);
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
    pendingPromo = null;

    // If already at the end, rewind to start before replaying
    if (currentStep >= totalMoves) {
      game = jumpToChessStep(game, 0);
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
    pendingPromo = null;
    game = truncateChessFuture(game);
    scheduleSave(true);
    playSelectSound();
    showToast(t("game.chess.continuedFromStep").replace("{step}", String(currentStep)));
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

  function handleSquareClick(r: number, c: number) {
    if (aiThinking || game.status !== "playing") return;
    if (replaying) stopReplay();

    const branching = isReviewing;
    if (!branching && game.mode === "ai" && game.turn !== game.playerColor) return;

    if (selected) {
      const candidates = selectedTargets.get(`${r},${c}`);
      if (candidates && candidates.length > 0) {
        if (candidates.some((m) => m.promotion)) {
          pendingPromo = { from: selected, to: [r, c] };
          return;
        }
        const baseState =
          branching && game.mode === "ai" && game.turn !== game.playerColor
            ? { ...game, playerColor: game.turn }
            : game;
        const next = makeChessMove(baseState, candidates[0]);
        game = next;
        selected = null;
        playChessMoveSound(candidates[0], next);
        scheduleSave(game.status !== "playing");
        void scrollActiveMoveIntoView();
        maybeTriggerAi();
        return;
      }
    }

    const p = game.board[r][c];
    if (p && p.color === game.turn) {
      if (selected && selected[0] === r && selected[1] === c) selected = null;
      else {
        selected = [r, c];
        playSelectSound();
      }
    } else {
      selected = null;
    }
  }

  function pickPromotion(type: ChessPieceType) {
    if (!pendingPromo) return;
    const match = legalMoves.find(
      (m) =>
        m.from[0] === pendingPromo!.from[0] &&
        m.from[1] === pendingPromo!.from[1] &&
        m.to[0] === pendingPromo!.to[0] &&
        m.to[1] === pendingPromo!.to[1] &&
        m.promotion === type,
    );
    pendingPromo = null;
    selected = null;
    if (match) {
      const branching = isReviewing;
      const baseState =
        branching && game.mode === "ai" && game.turn !== game.playerColor
          ? { ...game, playerColor: game.turn }
          : game;
      const next = makeChessMove(baseState, match);
      game = next;
      playChessMoveSound(match, next);
      scheduleSave(game.status !== "playing");
      void scrollActiveMoveIntoView();
      maybeTriggerAi();
    }
  }

  function handleUndo() {
    stopReplay();
    cancelAi();
    selected = null;
    pendingPromo = null;
    const steps =
      !isReviewing && game.mode === "ai" && game.turn === game.playerColor && game.history.length >= 2
        ? 2
        : 1;
    game = undoChessMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  function handleDifficultyChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value as ChessDifficulty;
    game.difficulty = val;
    scheduleSave();
  }

  // ==================== PGN / FEN Import & Export ====================

  function handleSavePgn() {
    const snap = $state.snapshot(game);
    const pgn = exportGameToPgn(snap);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const filename = `chess-${stamp}-${getTotalChessMoves(snap)}ply.pgn`;
    downloadChessFile(pgn, filename, "application/x-chess-pgn;charset=utf-8");
  }

  function handleSaveFen() {
    const fen = snapshotToFen($state.snapshot(game));
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const filename = `chess-${stamp}-ply${currentStep}.fen`;
    downloadChessFile(`${fen}\n`, filename, "text/plain;charset=utf-8");
  }

  async function handleCopyPgn() {
    const pgn = exportGameToPgn($state.snapshot(game));
    try {
      await navigator.clipboard.writeText(pgn);
      pgnCopied = true;
      setTimeout(() => (pgnCopied = false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleCopyFen() {
    const fen = snapshotToFen($state.snapshot(game));
    try {
      await navigator.clipboard.writeText(fen);
      fenCopied = true;
      setTimeout(() => (fenCopied = false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function applyImportedText(text: string, filename?: string) {
    try {
      const res = importChessText(text, filename, {
        mode: game.mode,
        difficulty: game.difficulty,
        playerColor: game.playerColor,
      });

      stopReplay();
      cancelAi();
      selected = null;
      pendingPromo = null;

      // In AI mode, align playerColor with current turn so user can play or review immediately
      const nextState: ChessState =
        res.state.mode === "ai" ? { ...res.state, playerColor: res.state.turn } : res.state;

      const session = startNewGameSessionId(TOOL_ID);
      docId = session.docId;
      createdAt = session.createdAt;
      game = nextState;
      flipped = nextState.mode === "ai" && nextState.playerColor === "b";
      scheduleSave(true);
      playSelectSound();
      void scrollActiveMoveIntoView();

      const msg = t("game.chess.importSuccess")
        .replace("{format}", res.format.toUpperCase())
        .replace("{moves}", String(res.appliedMoves));
      showToast(msg);
      showIoPanel = false;
      importText = "";
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      showToast(`${t("game.chess.importError")}: ${detail}`);
    }
  }

  async function handleImportFile(file: File) {
    const text = await file.text();
    applyImportedText(text, file.name);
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
    const activeInfo = getLoadedStockfishInfo();
    if (activeInfo.loaded) {
      nnLoaded = true;
      nnBackend = activeInfo.backend;
      aiEngine = "stockfish";
    }
    void refreshCacheStatus();

    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewChess("ai", "medium", "w"),
      isValidChessState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    flipped = game.mode === "ai" && game.playerColor === "b";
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

  const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("ai", game.difficulty, game.playerColor)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame("pvp", game.difficulty, game.playerColor)}
      >
        {t("game.mode.pvp")}
      </button>

      {#if game.mode === "ai"}
        <select class="select select-sm" value={game.difficulty} onchange={handleDifficultyChange}>
          <option value="easy">{t("game.ai.easy")}</option>
          <option value="medium">{t("game.ai.medium")}</option>
          <option value="hard">{t("game.ai.hard")}</option>
          <option value="master">{t("game.ai.master")}</option>
        </select>

        <button
          type="button"
          class="btn btn-sm"
          onclick={() => startNewGame("ai", game.difficulty, game.playerColor === "w" ? "b" : "w")}
        >
          {game.playerColor === "w" ? t("game.chess.playWhite") : t("game.chess.playBlack")}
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
        onclick={() => startNewGame(game.mode, game.difficulty, game.playerColor)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <!-- Stockfish 19 NNUE WASM AI Bar -->
  <div class="panel nn-bar">
    <div class="nn-left">
      <span class="nn-badge" class:nn-active={aiEngine === "stockfish" && nnLoaded}>
        {aiEngine === "stockfish" && nnLoaded
          ? `Stockfish 19 NNUE · ${nnBackend === "wasm-simd" ? "WASM SIMD" : "WASM"}`
          : t("game.chess.engineLocal")}
      </span>
      <span class="nn-desc">
        {#if nnLoading && nnProgress}
          {nnProgress.phase === "initializing"
            ? t("game.chess.nnInitializing")
            : `${t("game.chess.nnDownloading")} ${nnProgress.currentFile} (${nnProgress.percent}% · ${formatBytes(nnProgress.loadedBytes)}/${formatBytes(nnProgress.totalBytes)})`}
        {:else if nnLoaded}
          {t("game.chess.nnReadyDesc")}
        {:else}
          {t("game.chess.nnPromoDesc")}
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
          class="btn btn-sm {aiEngine === 'stockfish' ? 'btn-primary' : ''}"
          onclick={() => {
            aiEngine = aiEngine === "stockfish" ? "local" : "stockfish";
            maybeTriggerAi();
          }}
        >
          {aiEngine === "stockfish" ? t("game.chess.useStockfish") : t("game.chess.useLocal")}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => void handleAnalyzePosition(true)}
          disabled={aiThinking || analyzing || game.status !== "playing" || aiEngine !== "stockfish"}
        >
          {t("game.chess.deepAnalyze")}
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => void handleLoadStockfish()}
        >
          {cacheStatus?.cached
            ? t("game.chess.enableStockfish")
            : t("game.chess.loadStockfish")}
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
      <span>{t("game.chess.nnError")}: {nnError}</span>
      <button type="button" class="btn btn-sm" onclick={() => (nnError = null)}>×</button>
    </div>
  {/if}

  <div class="chess-layout">
    <div
      class="panel board-panel"
      class:drag-over={dragActive}
      role="region"
      aria-label={t("tool.chess.name")}
      ondragover={onBoardDragOver}
      ondragleave={onBoardDragLeave}
      ondrop={onBoardDrop}
    >
      <input
        bind:this={fileInput}
        type="file"
        accept=".pgn,.fen,.epd,.txt,.json,application/x-chess-pgn,text/plain"
        class="sr-only"
        onchange={onFileInputChange}
      />

      {#if game.meta && (game.meta.event || game.meta.white || game.meta.black)}
        <div class="pgn-meta-bar">
          {#if game.meta.event}<strong>{game.meta.event}</strong>{/if}
          {#if game.meta.white || game.meta.black}
            <span>♔ {game.meta.white ?? "?"} vs ♚ {game.meta.black ?? "?"}</span>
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
              · {t("game.chess.check")}
            {/if}
          {/if}
        </span>
        <span class="move-count">
          {#if isReviewing}
            {t("game.chess.reviewing")} · {currentStep}/{totalMoves}
          {:else}
            {t("game.moves")}: {totalMoves}
          {/if}
        </span>
      </div>

      <!-- Stockfish Winrate & Eval Bar -->
      {#if lastEval}
        {@const whitePct = Math.round(lastEval.winrateWhite * 1000) / 10}
        {@const blackPct = Math.round((1 - lastEval.winrateWhite) * 1000) / 10}
        {@const cpWhite = game.turn === "w" ? lastEval.evalCp : -lastEval.evalCp}
        <div class="eval-bar-wrap">
          <div class="eval-labels">
            <span>♔ {whitePct.toFixed(1)}%</span>
            <span class="eval-lead">
              {#if lastEval.mateIn !== null}
                M{Math.abs(lastEval.mateIn)}
              {:else}
                {formatEvalCp(cpWhite)}
              {/if}
              · D{lastEval.depth}{lastEval.selDepth > lastEval.depth ? `-${lastEval.selDepth}` : ""}
              · {formatNodes(lastEval.nodes)}n
              · {lastEval.durationMs}ms
            </span>
            <span>♚ {blackPct.toFixed(1)}%</span>
          </div>
          <div class="winrate-track">
            <div class="winrate-white" style="width: {whitePct}%"></div>
          </div>
        </div>
      {/if}

      <div class="chess-board">
        {#each Array(8) as _, vr}
          {@const r = flipped ? 7 - vr : vr}
          {#each Array(8) as _, vc}
            {@const c = flipped ? 7 - vc : vc}
            {@const piece = game.board[r][c]}
            {@const isLight = (r + c) % 2 === 0}
            {@const isSel = selected && selected[0] === r && selected[1] === c}
            {@const isTarget = selectedTargets.has(`${r},${c}`)}
            {@const isLast =
              game.lastMove &&
              ((game.lastMove.from[0] === r && game.lastMove.from[1] === c) ||
                (game.lastMove.to[0] === r && game.lastMove.to[1] === c))}
            {@const isCheckedKing = game.inCheck && piece?.type === "k" && piece.color === game.turn}
            {@const isHintSq =
              hintMove !== null &&
              ((hintMove.from[0] === r && hintMove.from[1] === c) ||
                (hintMove.to[0] === r && hintMove.to[1] === c))}
            <button
              type="button"
              class="sq"
              class:light={isLight}
              class:dark={!isLight}
              class:selected={isSel}
              class:last-move={isLast}
              class:hint-sq={isHintSq}
              class:checked-king={isCheckedKing}
              onclick={() => {
                hintMove = null;
                handleSquareClick(r, c);
              }}
            >
              {#if vc === 0}
                <span class="coord rank-coord">{8 - r}</span>
              {/if}
              {#if vr === 7}
                <span class="coord file-coord">{FILES[c]}</span>
              {/if}
              {#if piece}
                <span class="piece {piece.color === 'w' ? 'white-piece' : 'black-piece'}">
                  {getChessSymbol(piece)}
                </span>
              {/if}
              {#if isTarget}
                <span class={piece ? "capture-ring" : "move-dot"}></span>
              {/if}
            </button>
          {/each}
        {/each}
      </div>

      {#if pendingPromo}
        <div class="promo-bar">
          <span>{t("game.chess.promote")}:</span>
          {#each ["q", "r", "b", "n"] as ChessPieceType[] as pt}
            <button type="button" class="btn btn-sm" onclick={() => pickPromotion(pt)}>
              {getChessSymbol({ color: game.turn, type: pt })}
            </button>
          {/each}
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => (pendingPromo = null)}>
            {t("common.cancel")}
          </button>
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
              title={t("game.chess.jumpStart")}
              aria-label={t("game.chess.jumpStart")}
            >
              ⏮
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(5)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.chess.back5")}
              aria-label={t("game.chess.back5")}
            >
              ⏪
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(1)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.chess.stepBack")}
              aria-label={t("game.chess.stepBack")}
            >
              ◀
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn {replaying ? 'btn-primary' : ''}"
              onclick={toggleReplay}
              disabled={aiThinking}
              title={replaying ? t("game.chess.pauseReplay") : t("game.chess.playReplay")}
              aria-label={replaying ? t("game.chess.pauseReplay") : t("game.chess.playReplay")}
            >
              {replaying ? "⏸" : "▶"}
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(1)}
              disabled={!isReviewing || aiThinking}
              title={t("game.chess.stepForward")}
              aria-label={t("game.chess.stepForward")}
            >
              ▸
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(5)}
              disabled={!isReviewing || aiThinking}
              title={t("game.chess.forward5")}
              aria-label={t("game.chess.forward5")}
            >
              ⏩
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleJumpStep(totalMoves)}
              disabled={!isReviewing || aiThinking}
              title={t("game.chess.jumpEnd")}
              aria-label={t("game.chess.jumpEnd")}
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
            aria-label={t("game.chess.jumpStep")}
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
                aria-label={t("game.chess.jumpStep")}
              />
              <span class="step-total">/ {totalMoves}</span>
            </label>

            <select
              class="select select-sm speed-select"
              value={replaySpeedMs}
              onchange={(e) => updateReplaySpeed(Number((e.currentTarget as HTMLSelectElement).value))}
              aria-label={t("game.chess.replaySpeed")}
            >
              <option value={350}>{t("game.chess.speedFast")}</option>
              <option value={800}>{t("game.chess.speedNormal")}</option>
              <option value={1500}>{t("game.chess.speedSlow")}</option>
            </select>

            {#if isReviewing}
              <button
                type="button"
                class="btn btn-sm btn-primary"
                onclick={handleContinueFromHere}
                disabled={aiThinking}
                title={t("game.chess.continueHereTip")}
              >
                {t("game.chess.continueHere")}
              </button>
            {/if}
          </div>
        </div>
      {/if}

      <!-- File Save / Import Footer -->
      <div class="board-footer">
        <div class="io-actions">
          <button type="button" class="btn btn-sm" onclick={() => fileInput?.click()}>
            {t("game.chess.importFile")}
          </button>
          <button
            type="button"
            class="btn btn-sm {showIoPanel ? 'btn-primary' : ''}"
            onclick={() => (showIoPanel = !showIoPanel)}
          >
            {t("game.chess.pastePgnFen")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSavePgn}>
            {t("game.chess.savePgn")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveFen}>
            {t("game.chess.saveFen")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleCopyPgn}>
            {pgnCopied ? t("game.chess.pgnCopied") : t("game.chess.copyPgn")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleCopyFen}>
            {fenCopied ? t("game.chess.fenCopied") : t("game.chess.copyFen")}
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
              {fenCopied ? t("game.chess.fenCopied") : t("common.copy")}
            </button>
          </div>

          <div class="io-import-box">
            <textarea
              class="io-textarea mono"
              rows="4"
              bind:value={importText}
              placeholder={t("game.chess.pastePlaceholder")}
            ></textarea>
            <div class="io-import-footer">
              <span class="io-hint">{t("game.chess.importHint")}</span>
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
                  {t("game.chess.importNow")}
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
            {t("game.chess.startPos")}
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
              {#if row.white}
                {@const wPly = row.white.ply}
                <button
                  type="button"
                  class="move-chip"
                  class:active-move={currentStep === wPly}
                  class:future-move={wPly > currentStep}
                  onclick={() => handleJumpStep(wPly)}
                >
                  {row.white.san}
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
                  {row.black.san}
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

  .chess-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 860px) {
    .chess-layout {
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

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .pgn-meta-bar {
    width: 100%;
    max-width: 560px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 12.5px;
    padding: 6px 10px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    color: var(--text);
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
    gap: 8px;
    font-size: 13.5px;
    font-weight: 600;
  }

  .turn-indicator.in-check {
    color: var(--danger);
  }

  .toast-msg {
    color: var(--primary);
    font-weight: 600;
  }

  .move-count {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
    white-space: nowrap;
  }

  .chess-board {
    width: min(100%, 520px);
    aspect-ratio: 1 / 1;
    display: grid;
    grid-template-columns: repeat(8, 1fr);
    grid-template-rows: repeat(8, 1fr);
    border: 3px solid #5c3d2e;
    border-radius: 6px;
    overflow: hidden;
    user-select: none;
  }

  .sq {
    position: relative;
    border: none;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .sq.light {
    background: #f0d9b5;
  }

  .sq.dark {
    background: #b58863;
  }

  .sq.last-move.light {
    background: #cdd26a;
  }

  .sq.last-move.dark {
    background: #aaa23a;
  }

  .sq.selected {
    box-shadow: inset 0 0 0 3px #2563eb;
  }

  .sq.checked-king {
    background: radial-gradient(circle, #ef4444 0%, #b91c1c 80%) !important;
  }

  .piece {
    font-size: clamp(26px, 5vw, 44px);
    line-height: 1;
    pointer-events: none;
  }

  .white-piece {
    color: #ffffff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75), 0 0 1px #000;
  }

  .black-piece {
    color: #111827;
    text-shadow: 0 1px 1px rgba(255, 255, 255, 0.35);
  }

  .coord {
    position: absolute;
    font-size: 10px;
    font-weight: 700;
    opacity: 0.65;
    pointer-events: none;
  }

  .sq.light .coord {
    color: #7c5234;
  }

  .sq.dark .coord {
    color: #f0d9b5;
  }

  .rank-coord {
    top: 2px;
    left: 3px;
  }

  .file-coord {
    bottom: 2px;
    right: 3px;
  }

  .move-dot {
    position: absolute;
    width: 28%;
    height: 28%;
    border-radius: 50%;
    background: rgba(15, 23, 42, 0.28);
    pointer-events: none;
  }

  .capture-ring {
    position: absolute;
    inset: 4px;
    border-radius: 50%;
    border: 4px solid rgba(220, 38, 38, 0.55);
    pointer-events: none;
  }

  .promo-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: var(--bg-subtle);
    border-radius: var(--radius-md);
    font-size: 13px;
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
    padding-top: 4px;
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
    max-height: 640px;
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

  .sq.hint-sq {
    box-shadow: inset 0 0 0 3px #10b981;
  }

  /* Stockfish NNUE Bar & Eval Bar */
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

  .winrate-white {
    height: 100%;
    background: #f8fafc;
    transition: width 0.25s ease;
  }
</style>

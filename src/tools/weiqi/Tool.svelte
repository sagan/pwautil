<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import {
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import {
    playCaptureSound,
    playLoseSound,
    playSelectSound,
    playStoneSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createNewGoGame,
    findLocalGoMove,
    formatGoCoord,
    getColLabel,
    getStarPoints,
    getTotalGoMoves,
    isLegalGoMove,
    isValidGoState,
    jumpToGoStep,
    passGoTurn,
    placeGoStone,
    resignGoGame,
    scoreGoBoard,
    stepBackGo,
    stepForwardGo,
    truncateGoFuture,
    undoGoMove,
    type GoAiEngineType,
    type GoBoardSize,
    type GoDifficulty,
    type GoMode,
    type GoState,
  } from "./engine";
  import {
    downloadSgfFile,
    importGoFileToState,
    serializeEndgameSgf,
    serializeFullGameSgf,
  } from "./sgf";
  import {
    KATAGO_MODELS,
    checkKataGoCacheStatus,
    evaluateKataGoPosition,
    getKataGoVisitsForDifficulty,
    getLoadedKataGoInfo,
    loadKataGoModel,
    searchKataGoMove,
    type KataGoCacheStatus,
    type KataGoCandidate,
    type KataGoModelId,
    type KataGoProgress,
  } from "./katago-ai";

  const TOOL_ID = "weiqi" as const;

  let game = $state<GoState>(createNewGoGame(13, "ai", "medium", 1));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);

  // AI & Neural Network state
  let aiEngine = $state<GoAiEngineType>("local");
  let selectedModelId = $state<KataGoModelId>("b10c128-int8");
  let nnLoaded = $state(false);
  let nnBackend = $state<"webgpu" | "wasm">("wasm");
  let nnLoading = $state(false);
  let nnProgress = $state<KataGoProgress | null>(null);
  let nnError = $state<string | null>(null);
  let cacheStatus = $state<KataGoCacheStatus | null>(null);

  let aiThinking = $state(false);
  let playoutProgress = $state<{ done: number; total: number } | null>(null);
  let aiAbortController: AbortController | null = null;
  let loadAbortController: AbortController | null = null;

  // Analysis & board display overlays
  let showTerritory = $state(false);
  let showMoveNumbers = $state(false);
  let hoverCell = $state<[number, number] | null>(null);
  let hintCandidates = $state<KataGoCandidate[]>([]);
  let lastEval = $state<{
    winrateBlack: number;
    scoreLeadBlack: number;
    ownershipBlack: number[][];
    backend: "webgpu" | "wasm";
    visits: number;
  } | null>(null);
  let analyzing = $state(false);
  let sgfCopied = $state(false);
  let illegalToast = $state<string | null>(null);
  let sgfFileInput = $state<HTMLInputElement | null>(null);
  let dragActive = $state(false);
  let replaying = $state(false);
  let replaySpeedMs = $state(800);
  let replayTimer: ReturnType<typeof setInterval> | null = null;

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  let stars = $derived(getStarPoints(game.size));
  let totalMoves = $derived(getTotalGoMoves(game));
  let currentStep = $derived(game.moveHistory.length);
  let isReviewing = $derived((game.futureMoves?.length ?? 0) > 0);
  let localScore = $derived(scoreGoBoard(game.board, game.komi, lastEval?.ownershipBlack ?? null));
  let moveNumberMap = $derived.by(() => {
    const map = new Map<string, number>();
    game.moveHistory.forEach((m, i) => {
      if (!m.isPass && game.board[m.r]?.[m.c] === m.stone) {
        map.set(`${m.r},${m.c}`, i + 1);
      }
    });
    return map;
  });

  // SVG Geometry (scales cleanly for 9x9, 13x13, 19x19)
  let cellPx = $derived(game.size === 9 ? 50 : game.size === 13 ? 38 : 28);
  let padPx = $derived(game.size === 19 ? 28 : 34);
  let boardPx = $derived(padPx * 2 + cellPx * (game.size - 1));
  let stoneR = $derived(cellPx * 0.455);

  function showToast(msg: string) {
    illegalToast = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      illegalToast = null;
    }, 2200);
  }

  function statusSummary(s: GoState): string {
    if (s.status === "finished") {
      if (s.endReason === "resign") {
        return s.winner === 1 ? t("game.weiqi.blackWinsResign") : t("game.weiqi.whiteWinsResign");
      }
      if (s.finalScore) {
        const diff = Math.abs(s.finalScore.diff).toFixed(1);
        return s.winner === 1
          ? t("game.weiqi.blackWinsScore").replace("{diff}", diff)
          : t("game.weiqi.whiteWinsScore").replace("{diff}", diff);
      }
      return s.winner === 1 ? t("game.weiqi.blackWins") : t("game.weiqi.whiteWins");
    }
    return s.turn === 1 ? t("game.weiqi.blackTurn") : t("game.weiqi.whiteTurn");
  }

  function buildMeta(s: GoState) {
    const modeStr =
      s.mode === "ai"
        ? `${aiEngine === "katago" && nnLoaded ? "KataGo" : "AI"} (${t(`game.ai.${s.difficulty}`)})`
        : t("game.mode.pvp");
    return {
      summary: `${t("tool.weiqi.name")} ${s.size}×${s.size} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${s.moveHistory.length} | ${t("game.weiqi.captures")} ⚫${s.captures.black} ⚪${s.captures.white}`,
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
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    if (aiAbortController) {
      aiAbortController.abort();
      aiAbortController = null;
    }
    aiThinking = false;
    playoutProgress = null;
  }

  function stopReplay() {
    if (replayTimer) {
      clearInterval(replayTimer);
      replayTimer = null;
    }
    replaying = false;
  }

  function clearStepOverlays() {
    hintCandidates = [];
    lastEval = null;
  }

  function handleStepBack(count = 1) {
    if (currentStep === 0) return;
    stopReplay();
    cancelAi();
    clearStepOverlays();
    game = stepBackGo(game, count);
    playSelectSound();
    scheduleSave();
  }

  function handleStepForward(count = 1, fromReplay = false) {
    if (!game.futureMoves || game.futureMoves.length === 0) {
      if (fromReplay) stopReplay();
      return;
    }
    if (!fromReplay) stopReplay();
    cancelAi();
    clearStepOverlays();
    const next = stepForwardGo(game, count);
    game = next;
    const last = next.moveHistory[next.moveHistory.length - 1];
    if (last && !last.isPass) {
      if (last.captured > 0) playCaptureSound();
      else playStoneSound();
    } else {
      playSelectSound();
    }
    if (!next.futureMoves || next.futureMoves.length === 0) {
      if (fromReplay) stopReplay();
    }
    if (!fromReplay) scheduleSave();
  }

  function handleJumpStep(step: number) {
    const clamped = Math.max(0, Math.min(totalMoves, Math.floor(step)));
    if (clamped === currentStep) return;
    stopReplay();
    cancelAi();
    clearStepOverlays();
    game = jumpToGoStep(game, clamped);
    playSelectSound();
    scheduleSave();
  }

  function toggleReplay() {
    if (replaying) {
      stopReplay();
      scheduleSave();
      return;
    }
    if (totalMoves === 0) return;
    cancelAi();
    clearStepOverlays();

    // If at the end, rewind to step 0 before starting playback
    if (currentStep >= totalMoves) {
      game = jumpToGoStep(game, 0);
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
    game = truncateGoFuture(game);
    scheduleSave(true);
    playSelectSound();
    showToast(t("game.weiqi.continuedFromStep").replace("{step}", String(game.moveHistory.length)));
    maybeTriggerAi();
  }

  function handleKeydown(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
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

  async function refreshCacheStatus() {
    cacheStatus = await checkKataGoCacheStatus();
  }

  async function handleLoadKataGo(modelId: KataGoModelId = selectedModelId) {
    if (nnLoading) return;
    nnError = null;
    nnLoading = true;
    selectedModelId = modelId;
    loadAbortController = new AbortController();

    try {
      const info = await loadKataGoModel(
        modelId,
        (p) => {
          nnProgress = p;
        },
        loadAbortController.signal,
      );
      nnLoaded = true;
      nnBackend = info.backend;
      aiEngine = "katago";
      await refreshCacheStatus();
      // Trigger AI if it's currently AI's turn
      maybeTriggerAi();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        nnError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      nnLoading = false;
      loadAbortController = null;
    }
  }

  function cancelModelLoad() {
    if (loadAbortController) {
      loadAbortController.abort();
      loadAbortController = null;
    }
    nnLoading = false;
    nnProgress = null;
  }

  async function runAiMove() {
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerStone) return;

    const snap = $state.snapshot(game);
    const controller = new AbortController();
    aiAbortController = controller;
    aiThinking = true;
    playoutProgress = null;

    try {
      let chosenMove: [number, number] | "pass" = "pass";
      let ownershipForEnd: number[][] | null = lastEval?.ownershipBlack ?? null;

      if (aiEngine === "katago" && nnLoaded) {
        const visits = getKataGoVisitsForDifficulty(snap.difficulty, snap.size, nnBackend);
        const res = await searchKataGoMove(
          snap.board,
          snap.turn,
          snap.komi,
          snap.koPoint,
          snap.boardHashes,
          snap.moveHistory,
          snap.consecutivePasses,
          {
            visits,
            temperature: snap.difficulty === "easy" ? 0.65 : 0,
            signal: controller.signal,
            onPlayout: (done, total) => {
              if (total > 1) playoutProgress = { done, total };
            },
          },
        );
        if (controller.signal.aborted) return;
        chosenMove = res.bestMove;
        ownershipForEnd = res.ownershipBlack;
        lastEval = {
          winrateBlack: res.winrateBlack,
          scoreLeadBlack: res.scoreLeadBlack,
          ownershipBlack: res.ownershipBlack,
          backend: res.backend,
          visits: res.visits,
        };
      } else {
        const local = findLocalGoMove(
          snap.board,
          snap.turn,
          snap.koPoint,
          snap.boardHashes,
          snap.difficulty,
          snap.moveHistory.length,
        );
        if (controller.signal.aborted) return;
        chosenMove = local.move;
      }

      aiThinking = false;
      aiAbortController = null;
      playoutProgress = null;

      if (chosenMove === "pass") {
        const next = passGoTurn(game, ownershipForEnd);
        game = next;
        hintCandidates = [];
        if (next.status === "finished") {
          if (next.winner === next.playerStone) playWinSound();
          else playLoseSound();
        } else {
          playSelectSound();
          showToast(t("game.weiqi.aiPassed"));
        }
        scheduleSave(next.status !== "playing");
      } else {
        const next = placeGoStone(game, chosenMove[0], chosenMove[1]);
        if (next) {
          const captured = next.moveHistory[next.moveHistory.length - 1]?.captured ?? 0;
          game = next;
          hintCandidates = [];
          if (captured > 0) playCaptureSound();
          else playStoneSound();
          scheduleSave(false);
        } else {
          // Safety fallback if move somehow illegal
          const nextPass = passGoTurn(game, ownershipForEnd);
          game = nextPass;
          scheduleSave(nextPass.status !== "playing");
        }
      }
    } catch (err) {
      aiThinking = false;
      aiAbortController = null;
      playoutProgress = null;
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        nnError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  function maybeTriggerAi() {
    cancelAi();
    if (replaying || isReviewing) return;
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerStone) return;

    aiThinking = true;
    aiTimer = setTimeout(() => {
      aiTimer = null;
      void runAiMove();
    }, 60);
  }

  function startNewGame(
    size: GoBoardSize = game.size,
    mode: GoMode = game.mode,
    difficulty: GoDifficulty = game.difficulty,
    playerStone: 1 | 2 = game.playerStone,
  ) {
    stopReplay();
    cancelAi();
    hintCandidates = [];
    lastEval = null;
    hoverCell = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewGoGame(size, mode, difficulty, playerStone);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handlePointClick(r: number, c: number) {
    if (aiThinking || game.status !== "playing") return;
    if (replaying) stopReplay();
    // Allow branching directly from any historical step (even on opposite color in AI mode)
    const branching = isReviewing;
    if (!branching && game.mode === "ai" && game.turn !== game.playerStone) return;
    if (game.board[r][c] !== 0) return;

    if (game.koPoint && game.koPoint[0] === r && game.koPoint[1] === c) {
      showToast(t("game.weiqi.illegalKo"));
      return;
    }

    const baseState =
      branching && game.mode === "ai" && game.turn !== game.playerStone
        ? { ...game, playerStone: game.turn }
        : game;

    const next = placeGoStone(baseState, r, c);
    if (!next) {
      showToast(t("game.weiqi.illegalMove"));
      return;
    }

    const captured = next.moveHistory[next.moveHistory.length - 1]?.captured ?? 0;
    game = next;
    hintCandidates = [];
    if (captured > 0) playCaptureSound();
    else playStoneSound();
    scheduleSave(false);
    maybeTriggerAi();
  }

  function handlePass() {
    if (aiThinking || game.status !== "playing") return;
    if (replaying) stopReplay();
    if (!isReviewing && game.mode === "ai" && game.turn !== game.playerStone) return;

    const baseState =
      isReviewing && game.mode === "ai" && game.turn !== game.playerStone
        ? { ...game, playerStone: game.turn }
        : game;

    const next = passGoTurn(baseState, lastEval?.ownershipBlack ?? null);
    game = next;
    hintCandidates = [];
    if (next.status === "finished") {
      if (next.mode === "ai" && next.winner !== next.playerStone) playLoseSound();
      else playWinSound();
    } else {
      playSelectSound();
    }
    scheduleSave(next.status !== "playing");
    maybeTriggerAi();
  }

  function handleResign() {
    if (aiThinking || game.status !== "playing") return;
    const resigningSide = game.mode === "ai" ? game.playerStone : game.turn;
    const next = resignGoGame(game, resigningSide);
    game = next;
    hintCandidates = [];
    if (next.mode === "ai") playLoseSound();
    else playWinSound();
    scheduleSave(true);
  }

  function handleUndo() {
    stopReplay();
    cancelAi();
    hintCandidates = [];
    const steps =
      game.mode === "ai" && game.turn === game.playerStone && game.history.length >= 2 ? 2 : 1;
    game = undoGoMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  async function handleHintOrAnalyze(deep = false) {
    if (aiThinking || analyzing || game.status !== "playing") return;
    const snap = $state.snapshot(game);

    if (nnLoaded) {
      analyzing = true;
      try {
        if (deep) {
          const visits = nnBackend === "webgpu" || snap.size <= 9 ? 24 : 8;
          const res = await searchKataGoMove(
            snap.board,
            snap.turn,
            snap.komi,
            snap.koPoint,
            snap.boardHashes,
            snap.moveHistory,
            snap.consecutivePasses,
            { visits },
          );
          lastEval = {
            winrateBlack: res.winrateBlack,
            scoreLeadBlack: res.scoreLeadBlack,
            ownershipBlack: res.ownershipBlack,
            backend: res.backend,
            visits: res.visits,
          };
          hintCandidates = res.candidates.slice(0, 4);
        } else {
          const ev = await evaluateKataGoPosition(
            snap.board,
            snap.turn,
            snap.komi,
            snap.koPoint,
            snap.boardHashes,
            snap.moveHistory,
            snap.consecutivePasses,
          );
          lastEval = {
            winrateBlack: ev.winrateBlack,
            scoreLeadBlack: ev.scoreLeadBlack,
            ownershipBlack: ev.ownershipBlack,
            backend: ev.backend,
            visits: 1,
          };
          const moves: { move: [number, number] | "pass"; prior: number }[] = [];
          for (let r = 0; r < snap.size; r++) {
            for (let c = 0; c < snap.size; c++) {
              const idx = r * snap.size + c;
              if (ev.legalMask[idx]) {
                moves.push({ move: [r, c], prior: ev.policyBoard[idx] });
              }
            }
          }
          moves.push({ move: "pass", prior: ev.policyPass });
          moves.sort((a, b) => b.prior - a.prior);
          hintCandidates = moves.slice(0, 4).map((m) => ({
            move: m.move,
            prior: m.prior,
            visits: 1,
            winrateBlack: ev.winrateBlack,
          }));
        }
      } catch (err) {
        nnError = err instanceof Error ? err.message : String(err);
      } finally {
        analyzing = false;
      }
    } else {
      const local = findLocalGoMove(
        snap.board,
        snap.turn,
        snap.koPoint,
        snap.boardHashes,
        "hard",
        snap.moveHistory.length,
      );
      hintCandidates = [
        {
          move: local.move,
          prior: 1,
          visits: 1,
          winrateBlack: 0.5,
        },
      ];
    }
  }

  let hasAnyStones = $derived.by(() => {
    for (let r = 0; r < game.size; r++) {
      for (let c = 0; c < game.size; c++) {
        if (game.board[r][c] !== 0) return true;
      }
    }
    return game.moveHistory.length > 0;
  });

  async function handleCopySgf() {
    const sgf = serializeFullGameSgf($state.snapshot(game));
    try {
      await navigator.clipboard.writeText(sgf);
      sgfCopied = true;
      setTimeout(() => {
        sgfCopied = false;
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function handleSaveGameSgf() {
    const snap = $state.snapshot(game);
    const sgf = serializeFullGameSgf(snap);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const filename = `weiqi-${snap.size}x${snap.size}-${stamp}-${snap.moveHistory.length}m.sgf`;
    downloadSgfFile(sgf, filename);
  }

  function handleSaveEndgameSgf() {
    const snap = $state.snapshot(game);
    const sgf = serializeEndgameSgf(snap);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const filename = `weiqi-endgame-${snap.size}x${snap.size}-${stamp}.sgf`;
    downloadSgfFile(sgf, filename);
  }

  async function decodeGoFileBytes(file: File): Promise<string> {
    const buf = await file.arrayBuffer();
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      try {
        return new TextDecoder("gb18030").decode(buf);
      } catch {
        return new TextDecoder("utf-8").decode(buf);
      }
    }
  }

  async function handleImportGoFile(file: File) {
    try {
      const text = await decodeGoFileBytes(file);
      const res = importGoFileToState(text, file.name, {
        mode: game.mode,
        difficulty: game.difficulty,
        playerStone: game.playerStone,
      });

      stopReplay();
      cancelAi();
      hintCandidates = [];
      lastEval = null;
      hoverCell = null;

      // In AI mode, align playerStone with current turn so user can play or inspect immediately
      const nextState: GoState =
        res.state.mode === "ai" ? { ...res.state, playerStone: res.state.turn } : res.state;

      const session = startNewGameSessionId(TOOL_ID);
      docId = session.docId;
      createdAt = session.createdAt;
      game = nextState;
      scheduleSave(true);
      playSelectSound();

      const msg = t("game.weiqi.importSuccess")
        .replace("{format}", res.format.toUpperCase())
        .replace("{size}", `${nextState.size}×${nextState.size}`)
        .replace("{setup}", String(res.setupCount))
        .replace("{moves}", String(res.appliedMoves));
      showToast(msg);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      showToast(`${t("game.weiqi.importError")}: ${detail}`);
    }
  }

  function onFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) void handleImportGoFile(file);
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
    if (file) void handleImportGoFile(file);
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewGoGame(13, "ai", "medium", 1),
      isValidGoState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    initialized = true;
    if (!loaded.restored) scheduleSave(true);

    // Check if KataGo session is already active in memory
    const activeInfo = getLoadedKataGoInfo();
    if (activeInfo) {
      nnLoaded = true;
      nnBackend = activeInfo.backend;
      selectedModelId = activeInfo.modelId;
      aiEngine = "katago";
    }
    await refreshCacheStatus();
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
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="game-shell">
  <!-- Main Game Toolbar -->
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.mode === 'ai' ? 'btn-primary' : ''}"
        onclick={() => startNewGame(game.size, "ai", game.difficulty, game.playerStone)}
      >
        {t("game.mode.ai")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.mode === 'pvp' ? 'btn-primary' : ''}"
        onclick={() => startNewGame(game.size, "pvp", game.difficulty, game.playerStone)}
      >
        {t("game.mode.pvp")}
      </button>

      <select
        class="select select-sm"
        value={game.size}
        onchange={(e) => {
          const nextSize = Number((e.currentTarget as HTMLSelectElement).value) as GoBoardSize;
          startNewGame(nextSize, game.mode, game.difficulty, game.playerStone);
        }}
        aria-label={t("game.weiqi.boardSize")}
      >
        <option value={9}>9×9</option>
        <option value={13}>13×13</option>
        <option value={19}>19×19</option>
      </select>

      {#if game.mode === "ai"}
        <select
          class="select select-sm"
          value={game.difficulty}
          onchange={(e) => {
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as GoDifficulty;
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
          onclick={() => startNewGame(game.size, "ai", game.difficulty, game.playerStone === 1 ? 2 : 1)}
        >
          {game.playerStone === 1 ? t("game.gomoku.playBlack") : t("game.gomoku.playWhite")}
        </button>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => void handleHintOrAnalyze(false)}
        disabled={game.status !== "playing" || aiThinking || analyzing}
      >
        {analyzing ? t("game.weiqi.analyzing") : t("game.hint")}
      </button>
      <button
        type="button"
        class="btn btn-sm {showTerritory ? 'btn-primary' : ''}"
        onclick={() => (showTerritory = !showTerritory)}
        title={t("game.weiqi.territoryTip")}
      >
        {t("game.weiqi.territory")}
      </button>
      <button
        type="button"
        class="btn btn-sm {showMoveNumbers ? 'btn-primary' : ''}"
        onclick={() => (showMoveNumbers = !showMoveNumbers)}
      >
        {t("game.weiqi.moveNumbers")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={handlePass}
        disabled={game.status !== "playing" || aiThinking || (game.mode === "ai" && game.turn !== game.playerStone)}
      >
        {t("game.weiqi.pass")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleResign}
        disabled={game.status !== "playing" || aiThinking}
      >
        {t("game.weiqi.resign")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => startNewGame(game.size, game.mode, game.difficulty, game.playerStone)}
      >
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  <!-- Neural Network AI Bar (KataGo ONNX WebGPU / WASM) -->
  <div class="panel nn-bar">
    <div class="nn-left">
      <span class="nn-badge" class:nn-active={aiEngine === "katago" && nnLoaded}>
        {aiEngine === "katago" && nnLoaded
          ? `KataGo NN · ${nnBackend === "webgpu" ? "WebGPU" : "WASM"}`
          : t("game.weiqi.engineLocal")}
      </span>
      <span class="nn-desc">
        {#if nnLoading && nnProgress}
          {nnProgress.phase === "initializing"
            ? t("game.weiqi.nnInitializing")
            : `${t("game.weiqi.nnDownloading")} ${nnProgress.currentFile} (${nnProgress.percent}% · ${formatBytes(nnProgress.loadedBytes)}/${formatBytes(nnProgress.totalBytes)})`}
        {:else if nnLoaded}
          {t("game.weiqi.nnReadyDesc")}
        {:else}
          {t("game.weiqi.nnPromoDesc")}
        {/if}
      </span>
    </div>

    <div class="nn-controls">
      <select
        class="select select-sm"
        value={selectedModelId}
        disabled={nnLoading}
        onchange={(e) => {
          selectedModelId = (e.currentTarget as HTMLSelectElement).value as KataGoModelId;
          if (nnLoaded) {
            void handleLoadKataGo(selectedModelId);
          }
        }}
      >
        {#each KATAGO_MODELS as m}
          <option value={m.id}>
            {m.id === "b10c128-int8" ? t("game.weiqi.modelInt8") : t("game.weiqi.modelFp16")}
            {cacheStatus?.models[m.id]?.cached ? ` (${t("game.weiqi.cached")})` : ""}
          </option>
        {/each}
      </select>

      {#if nnLoading}
        <button type="button" class="btn btn-sm" onclick={cancelModelLoad}>
          {t("common.cancel")}
        </button>
      {:else if nnLoaded}
        <button
          type="button"
          class="btn btn-sm {aiEngine === 'katago' ? 'btn-primary' : ''}"
          onclick={() => {
            aiEngine = aiEngine === "katago" ? "local" : "katago";
            maybeTriggerAi();
          }}
        >
          {aiEngine === "katago" ? t("game.weiqi.useKataGo") : t("game.weiqi.useLocal")}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => void handleHintOrAnalyze(true)}
          disabled={aiThinking || analyzing || game.status !== "playing"}
        >
          {t("game.weiqi.deepAnalyze")}
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => void handleLoadKataGo(selectedModelId)}
        >
          {cacheStatus?.models[selectedModelId]?.cached
            ? t("game.weiqi.enableKataGo")
            : t("game.weiqi.loadKataGo")}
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
      <span>{t("game.weiqi.nnError")}: {nnError}</span>
      <button type="button" class="btn btn-sm" onclick={() => (nnError = null)}>×</button>
    </div>
  {/if}

  <!-- Board & Side Info -->
  <div
    class="panel board-panel"
    class:drag-over={dragActive}
    role="region"
    aria-label={t("tool.weiqi.name")}
    ondragover={onBoardDragOver}
    ondragleave={onBoardDragLeave}
    ondrop={onBoardDrop}
  >
    <input
      bind:this={sgfFileInput}
      type="file"
      accept=".sgf,.ngf,.gib,application/x-go-sgf,text/plain"
      class="sr-only"
      onchange={onFileInputChange}
    />

    {#if game.meta && (game.meta.gameName || game.meta.blackName || game.meta.whiteName)}
      <div class="sgf-meta-bar">
        {#if game.meta.gameName}<strong>{game.meta.gameName}</strong>{/if}
        {#if game.meta.blackName || game.meta.whiteName}
          <span>⚫ {game.meta.blackName ?? "?"} vs ⚪ {game.meta.whiteName ?? "?"}</span>
        {/if}
      </div>
    {/if}
    <!-- Score & Turn Header -->
    <div class="score-bar">
      <div class="score-chip" class:active-turn={game.status === "playing" && game.turn === 1}>
        <span class="stone-dot black"></span>
        <span>{t("game.reversi.black")}</span>
        <span class="chip-sub">{t("game.weiqi.captures")} <strong>{game.captures.black}</strong></span>
      </div>

      <div class="turn-center">
        {#if aiThinking}
          {t("game.aiThinking")}
          {#if playoutProgress}
            <span class="playout-tag">({playoutProgress.done}/{playoutProgress.total})</span>
          {/if}
        {:else if illegalToast}
          <span class="toast-msg">{illegalToast}</span>
        {:else}
          {statusSummary(game)}
          {#if game.consecutivePasses === 1 && game.status === "playing"}
            · {t("game.weiqi.onePass")}
          {/if}
        {/if}
      </div>

      <div class="score-chip" class:active-turn={game.status === "playing" && game.turn === 2}>
        <span class="stone-dot white"></span>
        <span>{t("game.reversi.white")}</span>
        <span class="chip-sub">
          {t("game.weiqi.captures")} <strong>{game.captures.white}</strong>
          · {t("game.weiqi.komi")} {game.komi}
        </span>
      </div>
    </div>

    <!-- KataGo Winrate & Score Lead Bar -->
    {#if lastEval}
      {@const blackPct = Math.round(lastEval.winrateBlack * 1000) / 10}
      {@const whitePct = Math.round((1 - lastEval.winrateBlack) * 1000) / 10}
      <div class="eval-bar-wrap">
        <div class="eval-labels">
          <span>⚫ {blackPct.toFixed(1)}%</span>
          <span class="eval-lead">
            {lastEval.scoreLeadBlack >= 0
              ? `${t("game.weiqi.blackLead")} +${lastEval.scoreLeadBlack.toFixed(1)}`
              : `${t("game.weiqi.whiteLead")} +${Math.abs(lastEval.scoreLeadBlack).toFixed(1)}`}
            ({lastEval.visits}v · {lastEval.backend.toUpperCase()})
          </span>
          <span>⚪ {whitePct.toFixed(1)}%</span>
        </div>
        <div class="winrate-track">
          <div class="winrate-black" style="width: {blackPct}%"></div>
        </div>
      </div>
    {/if}

    <!-- Final Score Summary Banner -->
    {#if game.status === "finished" && game.finalScore}
      <div class="final-score-banner">
        <div>
          <strong>{statusSummary(game)}</strong>
          <span class="final-detail">
            ⚫ {game.finalScore.blackTotal} ({game.finalScore.blackStones}+{game.finalScore.blackTerritory})
            vs
            ⚪ {game.finalScore.whiteTotal.toFixed(1)} ({game.finalScore.whiteStones}+{game.finalScore.whiteTerritory}+{game.finalScore.komi})
          </span>
        </div>
        <button type="button" class="btn btn-sm" onclick={handleCopySgf}>
          {sgfCopied ? t("game.weiqi.sgfCopied") : t("game.weiqi.exportSgf")}
        </button>
      </div>
    {/if}

    <!-- Interactive SVG Goban -->
    <div class="goban-wrap">
      <svg
        class="goban-svg"
        viewBox="0 0 {boardPx} {boardPx}"
        role="grid"
        aria-label={t("tool.weiqi.name")}
      >
        <defs>
          <linearGradient id="goban-wood" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#e5c185" />
            <stop offset="50%" stop-color="#d8ae68" />
            <stop offset="100%" stop-color="#c99a52" />
          </linearGradient>
          <radialGradient id="go-black-stone" cx="34%" cy="28%" r="68%">
            <stop offset="0%" stop-color="#4b5563" />
            <stop offset="45%" stop-color="#111827" />
            <stop offset="100%" stop-color="#030712" />
          </radialGradient>
          <radialGradient id="go-white-stone" cx="34%" cy="28%" r="68%">
            <stop offset="0%" stop-color="#ffffff" />
            <stop offset="70%" stop-color="#e2e8f0" />
            <stop offset="100%" stop-color="#94a3b8" />
          </radialGradient>
        </defs>

        <!-- Wooden Board Surface -->
        <rect x="0" y="0" width={boardPx} height={boardPx} rx="10" fill="url(#goban-wood)" />
        <rect
          x="2"
          y="2"
          width={boardPx - 4}
          height={boardPx - 4}
          rx="8"
          fill="none"
          stroke="#8a6229"
          stroke-width="2"
          opacity="0.55"
        />

        <!-- Grid Lines -->
        {#each Array(game.size) as _, i}
          {@const pos = padPx + i * cellPx}
          <line
            x1={padPx}
            y1={pos}
            x2={boardPx - padPx}
            y2={pos}
            stroke="#5c3d15"
            stroke-width={i === 0 || i === game.size - 1 ? 1.5 : 1}
          />
          <line
            x1={pos}
            y1={padPx}
            x2={pos}
            y2={boardPx - padPx}
            stroke="#5c3d15"
            stroke-width={i === 0 || i === game.size - 1 ? 1.5 : 1}
          />

          <!-- Coordinates -->
          <text
            x={pos}
            y={padPx - 12}
            text-anchor="middle"
            font-size={game.size === 19 ? 9.5 : 11}
            fill="#5c3d15"
            font-weight="600"
            opacity="0.75"
          >
            {getColLabel(i)}
          </text>
          <text
            x={padPx - 14}
            y={pos + 3.5}
            text-anchor="middle"
            font-size={game.size === 19 ? 9.5 : 11}
            fill="#5c3d15"
            font-weight="600"
            opacity="0.75"
          >
            {game.size - i}
          </text>
        {/each}

        <!-- Star Points (Hoshi) -->
        {#each stars as [sr, sc]}
          <circle
            cx={padPx + sc * cellPx}
            cy={padPx + sr * cellPx}
            r={game.size === 19 ? 3.2 : 4}
            fill="#4a3010"
          />
        {/each}

        <!-- Territory / Ownership Heatmap Overlay -->
        {#if showTerritory || game.status === "finished"}
          {#each game.board as row, r}
            {#each row as _, c}
              {@const cx = padPx + c * cellPx}
              {@const cy = padPx + r * cellPx}
              {#if lastEval && lastEval.ownershipBlack.length === game.size}
                {@const own = lastEval.ownershipBlack[r][c]}
                {#if Math.abs(own) > 0.18}
                  {@const sq = cellPx * 0.34 * Math.min(1, Math.abs(own) + 0.15)}
                  <rect
                    x={cx - sq / 2}
                    y={cy - sq / 2}
                    width={sq}
                    height={sq}
                    rx="2"
                    fill={own > 0 ? "#0f172a" : "#ffffff"}
                    fill-opacity={Math.min(0.85, Math.abs(own) * 0.9)}
                    stroke={own > 0 ? "#ffffff" : "#0f172a"}
                    stroke-width="0.7"
                    stroke-opacity="0.35"
                    pointer-events="none"
                  />
                {/if}
              {:else}
                {@const terr = localScore.territoryMap[r]?.[c] ?? 0}
                {#if terr !== 0 && game.board[r][c] === 0}
                  {@const sq = cellPx * 0.28}
                  <rect
                    x={cx - sq / 2}
                    y={cy - sq / 2}
                    width={sq}
                    height={sq}
                    rx="2"
                    fill={terr === 1 ? "#0f172a" : "#ffffff"}
                    fill-opacity="0.78"
                    stroke={terr === 1 ? "#ffffff" : "#0f172a"}
                    stroke-width="0.8"
                    stroke-opacity="0.35"
                    pointer-events="none"
                  />
                {/if}
              {/if}
            {/each}
          {/each}
        {/if}

        <!-- Ko-ban Indicator -->
        {#if game.koPoint}
          {@const kx = padPx + game.koPoint[1] * cellPx}
          {@const ky = padPx + game.koPoint[0] * cellPx}
          <rect
            x={kx - cellPx * 0.2}
            y={ky - cellPx * 0.2}
            width={cellPx * 0.4}
            height={cellPx * 0.4}
            fill="none"
            stroke="#dc2626"
            stroke-width="1.8"
            pointer-events="none"
          />
        {/if}

        <!-- Hover Ghost Stone -->
        {#if hoverCell && !aiThinking && !replaying && game.status === "playing" && (isReviewing || !(game.mode === "ai" && game.turn !== game.playerStone))}
          {@const [hr, hc] = hoverCell}
          {#if game.board[hr]?.[hc] === 0 && isLegalGoMove(game.board, hr, hc, game.turn, game.koPoint, game.boardHashes)}
            <circle
              cx={padPx + hc * cellPx}
              cy={padPx + hr * cellPx}
              r={stoneR}
              fill={game.turn === 1 ? "#111827" : "#ffffff"}
              fill-opacity="0.38"
              pointer-events="none"
            />
          {/if}
        {/if}

        <!-- Stones -->
        {#each game.board as row, r}
          {#each row as cell, c}
            {#if cell !== 0}
              {@const cx = padPx + c * cellPx}
              {@const cy = padPx + r * cellPx}
              {@const isLast = game.lastMove && game.lastMove[0] === r && game.lastMove[1] === c}
              {@const mNum = showMoveNumbers ? moveNumberMap.get(`${r},${c}`) : undefined}
              <g pointer-events="none">
                <circle cx={cx + 1.2} cy={cy + 1.8} r={stoneR} fill="rgba(0,0,0,0.28)" />
                <circle
                  cx={cx}
                  cy={cy}
                  r={stoneR}
                  fill={cell === 1 ? "url(#go-black-stone)" : "url(#go-white-stone)"}
                  stroke={cell === 1 ? "#020617" : "#94a3b8"}
                  stroke-width="0.7"
                />
                {#if mNum !== undefined}
                  <text
                    x={cx}
                    y={cy + (game.size === 19 ? 3.2 : 4)}
                    text-anchor="middle"
                    font-size={game.size === 19 ? 9 : 11}
                    font-weight="700"
                    fill={cell === 1 ? "#f8fafc" : "#0f172a"}
                  >
                    {mNum}
                  </text>
                {:else if isLast}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={stoneR * 0.36}
                    fill="none"
                    stroke={cell === 1 ? "#f8fafc" : "#ef4444"}
                    stroke-width="2"
                  />
                {/if}
              </g>
            {/if}
          {/each}
        {/each}

        <!-- AI Candidate / Hint Overlays -->
        {#each hintCandidates as cand, idx}
          {#if cand.move !== "pass"}
            {@const [cr, cc] = cand.move}
            {@const cx = padPx + cc * cellPx}
            {@const cy = padPx + cr * cellPx}
            {@const isBest = idx === 0}
            <g pointer-events="none">
              <circle
                cx={cx}
                cy={cy}
                r={stoneR * 0.88}
                fill={isBest ? "rgba(14, 165, 233, 0.85)" : "rgba(34, 197, 94, 0.72)"}
                stroke="#ffffff"
                stroke-width="1.5"
              />
              <text
                x={cx}
                y={cy + 3.5}
                text-anchor="middle"
                font-size={game.size === 19 ? 8.5 : 10}
                font-weight="700"
                fill="#ffffff"
              >
                {nnLoaded ? `${Math.round(cand.prior * 100)}%` : "★"}
              </text>
            </g>
          {/if}
        {/each}

        <!-- Interactive Click Targets -->
        {#each game.board as row, r}
          {#each row as _, c}
            <rect
              x={padPx + c * cellPx - cellPx / 2}
              y={padPx + r * cellPx - cellPx / 2}
              width={cellPx}
              height={cellPx}
              fill="transparent"
              class="hit-target"
              role="button"
              tabindex="-1"
              aria-label={formatGoCoord(r, c, game.size)}
              onmouseenter={() => (hoverCell = [r, c])}
              onmouseleave={() => {
                if (hoverCell && hoverCell[0] === r && hoverCell[1] === c) hoverCell = null;
              }}
              onclick={() => handlePointClick(r, c)}
              onkeydown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handlePointClick(r, c);
                }
              }}
            />
          {/each}
        {/each}
      </svg>
    </div>

    <!-- Playback & Move Timeline Navigation Bar -->
    {#if totalMoves > 0}
      <div class="replay-bar">
        <div class="replay-btns">
          <button
            type="button"
            class="btn btn-sm replay-btn"
            onclick={() => handleJumpStep(0)}
            disabled={currentStep === 0 || aiThinking}
            title={t("game.weiqi.jumpStart")}
            aria-label={t("game.weiqi.jumpStart")}
          >
            ⏮
          </button>
          <button
            type="button"
            class="btn btn-sm replay-btn"
            onclick={() => handleStepBack(5)}
            disabled={currentStep === 0 || aiThinking}
            title={t("game.weiqi.back5")}
            aria-label={t("game.weiqi.back5")}
          >
            ⏪
          </button>
          <button
            type="button"
            class="btn btn-sm replay-btn"
            onclick={() => handleStepBack(1)}
            disabled={currentStep === 0 || aiThinking}
            title={t("game.weiqi.stepBack")}
            aria-label={t("game.weiqi.stepBack")}
          >
            ◀
          </button>
          <button
            type="button"
            class="btn btn-sm replay-btn {replaying ? 'btn-primary' : ''}"
            onclick={toggleReplay}
            disabled={aiThinking}
            title={replaying ? t("game.weiqi.pauseReplay") : t("game.weiqi.playReplay")}
            aria-label={replaying ? t("game.weiqi.pauseReplay") : t("game.weiqi.playReplay")}
          >
            {replaying ? "⏸" : "▶"}
          </button>
          <button
            type="button"
            class="btn btn-sm replay-btn"
            onclick={() => handleStepForward(1)}
            disabled={!isReviewing || aiThinking}
            title={t("game.weiqi.stepForward")}
            aria-label={t("game.weiqi.stepForward")}
          >
            ▸
          </button>
          <button
            type="button"
            class="btn btn-sm replay-btn"
            onclick={() => handleStepForward(5)}
            disabled={!isReviewing || aiThinking}
            title={t("game.weiqi.forward5")}
            aria-label={t("game.weiqi.forward5")}
          >
            ⏩
          </button>
          <button
            type="button"
            class="btn btn-sm replay-btn"
            onclick={() => handleJumpStep(totalMoves)}
            disabled={!isReviewing || aiThinking}
            title={t("game.weiqi.jumpEnd")}
            aria-label={t("game.weiqi.jumpEnd")}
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
          aria-label={t("game.weiqi.jumpStep")}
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
              aria-label={t("game.weiqi.jumpStep")}
            />
            <span class="step-total">/ {totalMoves}</span>
          </label>

          <select
            class="select select-sm speed-select"
            value={replaySpeedMs}
            onchange={(e) => updateReplaySpeed(Number((e.currentTarget as HTMLSelectElement).value))}
            aria-label={t("game.weiqi.replaySpeed")}
          >
            <option value={350}>{t("game.weiqi.speedFast")}</option>
            <option value={800}>{t("game.weiqi.speedNormal")}</option>
            <option value={1500}>{t("game.weiqi.speedSlow")}</option>
          </select>

          {#if isReviewing}
            <button
              type="button"
              class="btn btn-sm btn-primary"
              onclick={handleContinueFromHere}
              disabled={aiThinking}
              title={t("game.weiqi.continueHereTip")}
            >
              {t("game.weiqi.continueHere")}
            </button>
          {/if}
        </div>
      </div>
    {/if}

    <!-- Bottom Info & Move Footer -->
    <div class="board-footer">
      <span class="footer-meta">
        {t("game.moves")}: <strong>{game.moveHistory.length}</strong>
        {#if game.moveHistory.length > 0}
          {@const last = game.moveHistory[game.moveHistory.length - 1]}
          · {t("game.weiqi.lastMove")}:
          <strong>{last.stone === 1 ? "⚫" : "⚪"} {last.isPass ? "PASS" : formatGoCoord(last.r, last.c, game.size)}</strong>
        {/if}
      </span>
      <div class="sgf-actions">
        <button type="button" class="btn btn-sm" onclick={() => sgfFileInput?.click()}>
          {t("game.weiqi.importSgf")}
        </button>
        <button type="button" class="btn btn-sm" onclick={handleSaveGameSgf} disabled={!hasAnyStones}>
          {t("game.weiqi.saveSgf")}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={handleSaveEndgameSgf}
          disabled={!hasAnyStones}
          title={t("game.weiqi.saveEndgameTip")}
        >
          {t("game.weiqi.saveEndgame")}
        </button>
        <button type="button" class="btn btn-sm" onclick={handleCopySgf} disabled={!hasAnyStones}>
          {sgfCopied ? t("game.weiqi.sgfCopied") : t("game.weiqi.exportSgf")}
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .game-shell {
    display: flex;
    flex-direction: column;
    gap: 10px;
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
    gap: 8px;
    padding: 8px 12px;
    border-color: #ef4444;
    color: #dc2626;
    font-size: 13px;
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .score-bar {
    width: 100%;
    max-width: min(100%, max(600px, calc(100dvh - 255px)));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .score-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 11px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1.5px solid transparent;
    font-size: 13px;
  }

  .score-chip.active-turn {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .chip-sub {
    color: var(--text-muted);
    font-size: 12px;
  }

  .turn-center {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    text-align: center;
  }

  .playout-tag {
    color: var(--primary);
    font-variant-numeric: tabular-nums;
  }

  .toast-msg {
    color: #dc2626;
  }

  .stone-dot {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    display: inline-block;
  }

  .stone-dot.black {
    background: #111827;
    border: 1px solid #475569;
  }

  .stone-dot.white {
    background: #f8fafc;
    border: 1px solid #94a3b8;
  }

  .eval-bar-wrap {
    width: 100%;
    max-width: min(100%, max(600px, calc(100dvh - 255px)));
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .eval-labels {
    display: flex;
    align-items: center;
    justify-content: space-between;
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
    height: 8px;
    border-radius: 999px;
    background: #e2e8f0;
    overflow: hidden;
    border: 1px solid var(--border);
  }

  .winrate-black {
    height: 100%;
    background: linear-gradient(90deg, #0f172a, #334155);
    transition: width 0.25s ease;
  }

  .final-score-banner {
    width: 100%;
    max-width: min(100%, max(600px, calc(100dvh - 255px)));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--primary-soft);
    border: 1px solid var(--primary);
    font-size: 13px;
  }

  .final-detail {
    margin-left: 8px;
    color: var(--text-muted);
    font-size: 12px;
  }

  .goban-wrap {
    width: min(100%, max(560px, calc(100dvh - 255px)));
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .goban-svg {
    width: 100%;
    height: auto;
    display: block;
    user-select: none;
    touch-action: manipulation;
    filter: drop-shadow(0 6px 18px rgba(0, 0, 0, 0.16));
  }

  .hit-target {
    cursor: pointer;
  }

  .board-footer {
    width: 100%;
    max-width: min(100%, max(600px, calc(100dvh - 255px)));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .replay-bar {
    width: 100%;
    max-width: min(100%, max(600px, calc(100dvh - 255px)));
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .replay-btns {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }

  .replay-btn {
    padding: 3px 7px;
    min-width: 28px;
    font-size: 12px;
    line-height: 1.2;
  }

  .replay-slider {
    flex: 1 1 120px;
    min-width: 90px;
    accent-color: var(--primary);
    cursor: pointer;
  }

  .replay-right {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .step-jump-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .step-input {
    width: 52px;
    padding: 2px 5px;
    font-size: 12px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .step-total {
    white-space: nowrap;
  }

  .speed-select {
    padding: 2px 6px;
    font-size: 12px;
  }

  .sgf-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .sgf-meta-bar {
    width: 100%;
    max-width: min(100%, max(600px, calc(100dvh - 255px)));
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 12.5px;
    color: var(--text-muted);
    padding: 4px 10px;
    border-radius: 6px;
    background: var(--bg-subtle);
  }

  /* Maximize board area in fullscreen mode */
  :global(.game-fullscreen-stage.is-fullscreen) .game-shell,
  :global(.game-fullscreen-stage:fullscreen) .game-shell {
    gap: 6px;
  }

  :global(.game-fullscreen-stage.is-fullscreen) .game-toolbar,
  :global(.game-fullscreen-stage:fullscreen) .game-toolbar {
    padding: 6px 12px;
  }

  :global(.game-fullscreen-stage.is-fullscreen) .nn-bar,
  :global(.game-fullscreen-stage:fullscreen) .nn-bar {
    padding: 5px 12px;
  }

  :global(.game-fullscreen-stage.is-fullscreen) .board-panel,
  :global(.game-fullscreen-stage:fullscreen) .board-panel {
    padding: 8px 14px;
    gap: 6px;
    justify-content: space-between;
    overflow: hidden;
  }

  :global(.game-fullscreen-stage.is-fullscreen) .score-bar,
  :global(.game-fullscreen-stage:fullscreen) .score-bar,
  :global(.game-fullscreen-stage.is-fullscreen) .eval-bar-wrap,
  :global(.game-fullscreen-stage:fullscreen) .eval-bar-wrap,
  :global(.game-fullscreen-stage.is-fullscreen) .board-footer,
  :global(.game-fullscreen-stage:fullscreen) .board-footer,
  :global(.game-fullscreen-stage.is-fullscreen) .replay-bar,
  :global(.game-fullscreen-stage:fullscreen) .replay-bar,
  :global(.game-fullscreen-stage.is-fullscreen) .final-score-banner,
  :global(.game-fullscreen-stage:fullscreen) .final-score-banner,
  :global(.game-fullscreen-stage.is-fullscreen) .sgf-meta-bar,
  :global(.game-fullscreen-stage:fullscreen) .sgf-meta-bar {
    max-width: min(100%, 1120px);
    flex-shrink: 0;
  }

  :global(.game-fullscreen-stage.is-fullscreen) .goban-wrap,
  :global(.game-fullscreen-stage:fullscreen) .goban-wrap {
    flex: 1 1 0;
    min-height: 0;
    width: 100%;
    max-width: none;
    container-type: size;
  }

  :global(.game-fullscreen-stage.is-fullscreen) .goban-svg,
  :global(.game-fullscreen-stage:fullscreen) .goban-svg {
    width: min(100cqw, 100cqh);
    height: min(100cqw, 100cqh);
    max-width: 100%;
    max-height: 100%;
  }

  .board-panel.drag-over {
    outline: 2px dashed var(--primary);
    outline-offset: -4px;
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
</style>

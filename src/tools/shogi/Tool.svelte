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
    HAND_ORDER,
    createInitialShogiSnapshot,
    createNewShogi,
    findBestShogiMove,
    getCurrentShogiStep,
    getLegalShogiMoves,
    getShogiHandLabel,
    getShogiLabel,
    getShogiPromotedLabel,
    getTotalShogiMoves,
    isValidShogiState,
    jumpToShogiStep,
    makeShogiMove,
    stepBackShogi,
    stepForwardShogi,
    truncateShogiFuture,
    undoShogiMove,
    type ShogiDifficulty,
    type ShogiHandType,
    type ShogiMode,
    type ShogiMove,
    type ShogiSide,
    type ShogiState,
  } from "./engine";
  import {
    decodeShogiFileBuffer,
    downloadShogiFile,
    exportGameToCsa,
    exportGameToKi2,
    exportGameToKifu,
    importShogiText,
    snapshotToSfen,
  } from "./formats";
  import {
    checkShogiNnueCacheStatus,
    getLoadedShogiNnueInfo,
    loadShogiNnueEngine,
    searchShogiNnueMove,
    type ShogiAiEngineType,
    type ShogiNnueBackend,
    type ShogiNnueCacheStatus,
    type ShogiNnueProgress,
    type ShogiNnueSearchResult,
  } from "./shogi-nnue-ai";

  const TOOL_ID = "shogi" as const;
  const RANK_KANJI = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

  let game = $state<ShogiState>(createNewShogi("ai", "medium", "s"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selectedCell = $state<[number, number] | null>(null);
  let selectedHand = $state<ShogiHandType | null>(null);
  let pendingPromo = $state<{ from: [number, number]; to: [number, number]; moves: ShogiMove[] } | null>(null);
  let flipped = $state(false);
  let aiThinking = $state(false);
  let analyzing = $state(false);
  let hintMove = $state<ShogiMove | null>(null);

  // Shogi KA2-2048 NNUE WASM AI state
  let aiEngine = $state<ShogiAiEngineType>("local");
  let nnLoaded = $state(false);
  let nnLoading = $state(false);
  let nnBackend = $state<ShogiNnueBackend>("wasm");
  let nnProgress = $state<ShogiNnueProgress | null>(null);
  let nnError = $state<string | null>(null);
  let cacheStatus = $state<ShogiNnueCacheStatus | null>(null);
  let lastEval = $state<ShogiNnueSearchResult | null>(null);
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
  let kifuCopied = $state(false);
  let sfenCopied = $state(false);
  let moveListEl = $state<HTMLDivElement | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  let topSide = $derived<ShogiSide>(flipped ? "s" : "g");
  let bottomSide = $derived<ShogiSide>(flipped ? "g" : "s");

  let currentStep = $derived(getCurrentShogiStep(game));
  let totalMoves = $derived(getTotalShogiMoves(game));
  let isReviewing = $derived((game.futureMoves?.length ?? 0) > 0);
  let currentSfen = $derived(snapshotToSfen(game, currentStep + 1));
  let allMoveLogs = $derived([...game.moveLog, ...(game.futureMoveLog ?? [])]);

  interface MoveRowDisplay {
    rowNum: number;
    first?: { notation: string; ply: number };
    second?: { notation: string; ply: number };
  }

  let moveRows = $derived.by((): MoveRowDisplay[] => {
    const initSnap = game.initialSnapshot ?? createInitialShogiSnapshot();
    let turn: ShogiSide = initSnap.turn;
    const rows: MoveRowDisplay[] = [];
    let rowNum = 1;

    for (let i = 0; i < allMoveLogs.length; i++) {
      const ply = i + 1;
      const notation = allMoveLogs[i];
      if (turn === "s") {
        rows.push({ rowNum, first: { notation, ply } });
        turn = "g";
      } else {
        if (rows.length === 0 || rows[rows.length - 1].second) {
          rows.push({ rowNum, second: { notation, ply } });
        } else {
          rows[rows.length - 1].second = { notation, ply };
        }
        turn = "s";
        rowNum++;
      }
    }
    return rows;
  });

  let legalMoves = $derived(
    game.status === "playing" ? getLegalShogiMoves(game.board, game.hands, game.turn) : [],
  );

  let targetMap = $derived.by(() => {
    const map = new Map<string, ShogiMove[]>();
    if (selectedCell) {
      for (const m of legalMoves) {
        if (m.from && m.from[0] === selectedCell[0] && m.from[1] === selectedCell[1]) {
          const key = `${m.to[0]},${m.to[1]}`;
          const list = map.get(key) ?? [];
          list.push(m);
          map.set(key, list);
        }
      }
    } else if (selectedHand) {
      for (const m of legalMoves) {
        if (m.from === null && m.dropType === selectedHand) {
          const key = `${m.to[0]},${m.to[1]}`;
          const list = map.get(key) ?? [];
          list.push(m);
          map.set(key, list);
        }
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

  function isHumanTurn(): boolean {
    if (aiThinking || game.status !== "playing") return false;
    if (isReviewing) return true; // allow branching from any reviewed position
    if (game.mode === "ai" && game.turn !== game.playerSide) return false;
    return true;
  }

  function statusSummary(s: ShogiState): string {
    if (s.status === "win") {
      return s.winner === "s" ? t("game.shogi.senteWins") : t("game.shogi.goteWins");
    }
    if (s.status === "draw") return t("game.status.draw");
    return s.turn === "s" ? t("game.shogi.senteTurn") : t("game.shogi.goteTurn");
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

  function formatEvalCp(cpSente: number): string {
    return `${cpSente >= 0 ? "+" : ""}${Math.round(cpSente)}`;
  }

  function buildMeta(s: ShogiState) {
    const modeStr =
      s.mode === "ai"
        ? `${aiEngine === "nnue" && nnLoaded ? "NNUE" : "AI"} (${t(`game.ai.${s.difficulty}`)})`
        : t("game.mode.pvp");
    return {
      summary: `${t("tool.shogi.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${getTotalShogiMoves(s)}`,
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
    cacheStatus = await checkShogiNnueCacheStatus();
  }

  async function handleLoadShogiNnue() {
    if (nnLoading) return;
    nnError = null;
    nnLoading = true;
    loadAbort = new AbortController();
    try {
      const info = await loadShogiNnueEngine((p) => {
        nnProgress = p;
      }, loadAbort.signal);
      nnBackend = info.backend;
      nnLoaded = true;
      aiEngine = "nnue";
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
    if (!nnLoaded || aiEngine !== "nnue") return;
    const snap = $state.snapshot(game);
    const reqSeq = ++aiRequestSeq;
    analyzing = true;
    nnError = null;
    try {
      const res = await searchShogiNnueMove(snap, "master", currentStep + 1, deep ? 1500 : 600);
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

  function playShogiMoveSound(move: ShogiMove, next: ShogiState) {
    if (next.status === "win") {
      if (next.mode === "ai" && next.winner !== next.playerSide) playLoseSound();
      else playWinSound();
    } else if (next.status === "draw") {
      playDrawSound();
    } else if (next.inCheck) {
      playCheckSound();
    } else if (move.promote) {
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
    if (game.turn === game.playerSide) return;

    const reqSeq = ++aiRequestSeq;
    aiThinking = true;

    if (aiEngine === "nnue" && nnLoaded) {
      const snap = $state.snapshot(game);
      const stepNum = currentStep + 1;
      void searchShogiNnueMove(snap, snap.difficulty, stepNum)
        .then((res) => {
          if (reqSeq !== aiRequestSeq) return;
          aiThinking = false;
          lastEval = res;
          hintMove = null;
          const next = makeShogiMove(game, res.move);
          game = next;
          playShogiMoveSound(res.move, next);
          scheduleSave(game.status !== "playing");
          void scrollActiveMoveIntoView();
        })
        .catch((err) => {
          if (reqSeq !== aiRequestSeq) return;
          nnError = err instanceof Error ? err.message : String(err);
          const best = findBestShogiMove(snap.board, snap.hands, snap.turn, snap.difficulty);
          aiThinking = false;
          if (best) {
            hintMove = null;
            const next = makeShogiMove(game, best);
            game = next;
            playShogiMoveSound(best, next);
            scheduleSave(game.status !== "playing");
            void scrollActiveMoveIntoView();
          }
        });
      return;
    }

    aiTimer = setTimeout(() => {
      if (reqSeq !== aiRequestSeq) return;
      const snap = $state.snapshot(game);
      const best = findBestShogiMove(snap.board, snap.hands, snap.turn, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        hintMove = null;
        const next = makeShogiMove(game, best);
        game = next;
        playShogiMoveSound(best, next);
        scheduleSave(game.status !== "playing");
        void scrollActiveMoveIntoView();
      }
    }, 80);
  }

  function startNewGame(
    mode: ShogiMode = game.mode,
    difficulty: ShogiDifficulty = game.difficulty,
    playerSide: ShogiSide = game.playerSide,
  ) {
    stopReplay();
    cancelAi();
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    hintMove = null;
    lastEval = null;
    flipped = mode === "ai" && playerSide === "g";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewShogi(mode, difficulty, playerSide);
    scheduleSave(true);
    maybeTriggerAi();
  }

  // ==================== Timeline & Replay Controls ====================

  function handleStepBack(count = 1) {
    if (currentStep === 0 || aiThinking) return;
    stopReplay();
    cancelAi();
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    game = stepBackShogi(game, count);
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
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;

    const nextMove = game.futureMoves[Math.min(count, game.futureMoves.length) - 1];
    const next = stepForwardShogi(game, count);
    game = next;
    if (nextMove) {
      playShogiMoveSound(nextMove, next);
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
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    game = jumpToShogiStep(game, clamped);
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
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;

    if (currentStep >= totalMoves) {
      game = jumpToShogiStep(game, 0);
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
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    game = truncateShogiFuture(game);
    scheduleSave(true);
    playSelectSound();
    showToast(t("game.shogi.continuedFromStep").replace("{step}", String(currentStep)));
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

  function commitMove(move: ShogiMove) {
    if (replaying) stopReplay();
    const branching = isReviewing;
    const baseState =
      branching && game.mode === "ai" && game.turn !== game.playerSide
        ? { ...game, playerSide: game.turn }
        : game;
    const next = makeShogiMove(baseState, move);
    game = next;
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    playShogiMoveSound(move, next);
    scheduleSave(game.status !== "playing");
    void scrollActiveMoveIntoView();
    maybeTriggerAi();
  }

  function handleHandClick(side: ShogiSide, type: ShogiHandType) {
    if (!isHumanTurn()) return;
    if (replaying) stopReplay();
    if (side !== game.turn) return;
    if (game.hands[side][type] <= 0) return;

    pendingPromo = null;
    selectedCell = null;
    if (selectedHand === type) {
      selectedHand = null;
    } else {
      selectedHand = type;
      playSelectSound();
    }
  }

  function handleCellClick(r: number, c: number) {
    if (!isHumanTurn()) return;
    if (replaying) stopReplay();
    pendingPromo = null;

    if (selectedCell || selectedHand) {
      const candidates = targetMap.get(`${r},${c}`);
      if (candidates && candidates.length > 0) {
        if (candidates.length === 2 && candidates.some((m) => m.promote) && candidates.some((m) => !m.promote)) {
          pendingPromo = { from: selectedCell!, to: [r, c], moves: candidates };
          return;
        }
        commitMove(candidates[0]);
        return;
      }
    }

    const p = game.board[r][c];
    if (p && p.side === game.turn) {
      selectedHand = null;
      if (selectedCell && selectedCell[0] === r && selectedCell[1] === c) {
        selectedCell = null;
      } else {
        selectedCell = [r, c];
        playSelectSound();
      }
    } else {
      selectedCell = null;
      selectedHand = null;
    }
  }

  function pickPromotion(promote: boolean) {
    if (!pendingPromo) return;
    const match = pendingPromo.moves.find((m) => !!m.promote === promote);
    if (match) commitMove(match);
    else pendingPromo = null;
  }

  function handleUndo() {
    stopReplay();
    cancelAi();
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    const steps =
      !isReviewing && game.mode === "ai" && game.turn === game.playerSide && game.history.length >= 2
        ? 2
        : 1;
    game = undoShogiMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  // ==================== KIF(U) / CSA / KI2 / SFEN Import & Export ====================

  function fileStamp(): string {
    return new Date().toISOString().slice(0, 10).replace(/-/g, "");
  }

  function handleSaveKifu() {
    const snap = $state.snapshot(game);
    const content = exportGameToKifu(snap);
    downloadShogiFile(content, `shogi-${fileStamp()}-${getTotalShogiMoves(snap)}moves.kifu`);
  }

  function handleSaveCsa() {
    const snap = $state.snapshot(game);
    const content = exportGameToCsa(snap);
    downloadShogiFile(content, `shogi-${fileStamp()}-${getTotalShogiMoves(snap)}moves.csa`);
  }

  function handleSaveKi2() {
    const snap = $state.snapshot(game);
    const content = exportGameToKi2(snap);
    downloadShogiFile(content, `shogi-${fileStamp()}-${getTotalShogiMoves(snap)}moves.ki2`);
  }

  async function handleCopyKifu() {
    const content = exportGameToKifu($state.snapshot(game));
    try {
      await navigator.clipboard.writeText(content);
      kifuCopied = true;
      setTimeout(() => (kifuCopied = false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleCopySfen() {
    const sfen = snapshotToSfen($state.snapshot(game), currentStep + 1);
    try {
      await navigator.clipboard.writeText(sfen);
      sfenCopied = true;
      setTimeout(() => (sfenCopied = false), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  function applyImportedText(text: string, filename?: string) {
    try {
      const res = importShogiText(text, filename, {
        mode: game.mode,
        difficulty: game.difficulty,
        playerSide: game.playerSide,
      });

      stopReplay();
      cancelAi();
      selectedCell = null;
      selectedHand = null;
      pendingPromo = null;

      // In AI mode, align playerSide with current turn so user can play or review immediately
      const nextState: ShogiState =
        res.state.mode === "ai" ? { ...res.state, playerSide: res.state.turn } : res.state;

      const session = startNewGameSessionId(TOOL_ID);
      docId = session.docId;
      createdAt = session.createdAt;
      game = nextState;
      flipped = nextState.mode === "ai" && nextState.playerSide === "g";
      scheduleSave(true);
      playSelectSound();
      void scrollActiveMoveIntoView();

      const msg = t("game.shogi.importSuccess")
        .replace("{format}", res.format.toUpperCase())
        .replace("{moves}", String(res.appliedMoves));
      showToast(msg);
      showIoPanel = false;
      importText = "";
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      showToast(`${t("game.shogi.importError")}: ${detail}`);
    }
  }

  async function handleImportFile(file: File) {
    const buf = await file.arrayBuffer();
    const text = decodeShogiFileBuffer(buf);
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
    const activeInfo = getLoadedShogiNnueInfo();
    if (activeInfo.loaded) {
      nnLoaded = true;
      nnBackend = activeInfo.backend;
      aiEngine = "nnue";
    }
    void refreshCacheStatus();

    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewShogi("ai", "medium", "s"),
      isValidShogiState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    flipped = game.mode === "ai" && game.playerSide === "g";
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

  // Board SVG geometry (9x9 squares)
  const CELL = 56;
  const PAD_LEFT = 24;
  const PAD_TOP = 28;
  const PAD_RIGHT = 28;
  const PAD_BOTTOM = 24;
  const BOARD_SIZE = CELL * 9;
  const W = PAD_LEFT + BOARD_SIZE + PAD_RIGHT;
  const H = PAD_TOP + BOARD_SIZE + PAD_BOTTOM;

  function cellX(c: number): number {
    return PAD_LEFT + (flipped ? 8 - c : c) * CELL;
  }
  function cellY(r: number): number {
    return PAD_TOP + (flipped ? 8 - r : r) * CELL;
  }

  function handEntries(side: ShogiSide): { type: ShogiHandType; count: number }[] {
    return HAND_ORDER.map((type) => ({ type, count: game.hands[side][type] })).filter((x) => x.count > 0);
  }

  function sideLabel(side: ShogiSide): string {
    return side === "s" ? t("game.shogi.senteLabel") : t("game.shogi.goteLabel");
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
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as ShogiDifficulty;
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
          onclick={() => startNewGame("ai", game.difficulty, game.playerSide === "s" ? "g" : "s")}
        >
          {game.playerSide === "s" ? t("game.shogi.playSente") : t("game.shogi.playGote")}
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

  <!-- Shogi NNUE WASM AI Bar -->
  <div class="panel nn-bar">
    <div class="nn-left">
      <span class="nn-badge" class:nn-active={aiEngine === "nnue" && nnLoaded}>
        {aiEngine === "nnue" && nnLoaded
          ? `KA2-2048 NNUE · ${nnBackend === "wasm-simd" ? "WASM SIMD" : "WASM"}`
          : t("game.shogi.engineLocal")}
      </span>
      <span class="nn-desc">
        {#if nnLoading && nnProgress}
          {nnProgress.phase === "initializing"
            ? t("game.shogi.nnInitializing")
            : `${t("game.shogi.nnDownloading")} ${nnProgress.currentFile} (${nnProgress.percent}% · ${formatBytes(nnProgress.loadedBytes)}/${formatBytes(nnProgress.totalBytes)})`}
        {:else if nnLoaded}
          {t("game.shogi.nnReadyDesc")}
        {:else}
          {t("game.shogi.nnPromoDesc")}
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
          class="btn btn-sm {aiEngine === 'nnue' ? 'btn-primary' : ''}"
          onclick={() => {
            aiEngine = aiEngine === "nnue" ? "local" : "nnue";
            maybeTriggerAi();
          }}
        >
          {aiEngine === "nnue" ? t("game.shogi.useNnue") : t("game.shogi.useLocal")}
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => void handleAnalyzePosition(true)}
          disabled={aiThinking || analyzing || game.status !== "playing" || aiEngine !== "nnue"}
        >
          {t("game.shogi.deepAnalyze")}
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-primary"
          onclick={() => void handleLoadShogiNnue()}
        >
          {cacheStatus?.cached
            ? t("game.shogi.enableNnue")
            : t("game.shogi.loadNnue")}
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
      <span>{t("game.shogi.nnError")}: {nnError}</span>
      <button type="button" class="btn btn-sm" onclick={() => (nnError = null)}>×</button>
    </div>
  {/if}

  <div class="shogi-layout">
    <div
      class="panel board-panel"
      class:drag-over={dragActive}
      role="region"
      aria-label={t("tool.shogi.name")}
      ondragover={onBoardDragOver}
      ondragleave={onBoardDragLeave}
      ondrop={onBoardDrop}
    >
      <input
        bind:this={fileInput}
        type="file"
        accept=".kif,.kifu,.csa,.ki2,.ki2u,.sfen,.usi,.txt,.json,text/plain"
        class="sr-only"
        onchange={onFileInputChange}
      />

      {#if game.meta && (game.meta.event || game.meta.sente || game.meta.gote || game.meta.handicap)}
        <div class="kifu-meta-bar">
          {#if game.meta.event}<strong>{game.meta.event}</strong>{/if}
          {#if game.meta.sente || game.meta.gote}
            <span>▲ {game.meta.sente ?? "?"} vs △ {game.meta.gote ?? "?"}</span>
          {/if}
          {#if game.meta.handicap && game.meta.handicap !== "平手"}
            <span>{game.meta.handicap}</span>
          {/if}
          {#if game.meta.result}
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
              · {t("game.shogi.check")}
            {/if}
          {/if}
        </span>
        <span class="move-count">
          {#if isReviewing}
            {t("game.shogi.reviewing")} · {currentStep}/{totalMoves}
          {:else}
            {t("game.moves")}: {totalMoves}
          {/if}
        </span>
      </div>

      <!-- Shogi NNUE Winrate & Eval Bar -->
      {#if lastEval}
        {@const sentePct = Math.round(lastEval.winrateSente * 1000) / 10}
        {@const gotePct = Math.round((1 - lastEval.winrateSente) * 1000) / 10}
        {@const cpSente = game.turn === "s" ? lastEval.evalCp : -lastEval.evalCp}
        <div class="eval-bar-wrap">
          <div class="eval-labels">
            <span>▲ {sentePct.toFixed(1)}%</span>
            <span class="eval-lead">
              {#if lastEval.mateIn !== null}
                M{Math.abs(lastEval.mateIn)}
              {:else}
                {formatEvalCp(cpSente)}
              {/if}
              · D{lastEval.depth}
              · {formatNodes(lastEval.nodes)}n
              · {lastEval.durationMs}ms
            </span>
            <span>△ {gotePct.toFixed(1)}%</span>
          </div>
          <div class="winrate-track">
            <div class="winrate-sente" style="width: {sentePct}%"></div>
          </div>
        </div>
      {/if}

      <!-- Top player's captured hand (駒台) -->
      <div class="hand-tray" class:active-turn={game.turn === topSide && game.status === "playing"}>
        <span class="hand-label">{sideLabel(topSide)} · {t("game.shogi.hand")}</span>
        <div class="hand-pieces">
          {#if handEntries(topSide).length === 0}
            <span class="hand-empty">{t("game.shogi.handEmpty")}</span>
          {:else}
            {#each handEntries(topSide) as item}
              {@const canDrop = isHumanTurn() && game.turn === topSide}
              <button
                type="button"
                class="hand-koma"
                class:selected={selectedHand === item.type && game.turn === topSide}
                disabled={!canDrop}
                onclick={() => handleHandClick(topSide, item.type)}
              >
                <span class="koma-char">{getShogiHandLabel(item.type)}</span>
                {#if item.count > 1}
                  <span class="koma-count">{item.count}</span>
                {/if}
              </button>
            {/each}
          {/if}
        </div>
      </div>

      <!-- 9x9 Shogi Board SVG -->
      <svg class="shogi-svg" viewBox="0 0 {W} {H}" role="img" aria-label={t("tool.shogi.name")}>
        <!-- Outer wooden board -->
        <rect x="0" y="0" width={W} height={H} rx="10" fill="#e5be7a" stroke="#7c4f21" stroke-width="3.5" />

        <!-- Board surface -->
        <rect
          x={PAD_LEFT}
          y={PAD_TOP}
          width={BOARD_SIZE}
          height={BOARD_SIZE}
          fill="#eccb8c"
          stroke="#4a2f15"
          stroke-width="2"
        />

        <!-- File coordinates (9..1 at top) -->
        {#each Array(9) as _, idx}
          {@const fileNum = flipped ? idx + 1 : 9 - idx}
          <text
            x={PAD_LEFT + idx * CELL + CELL / 2}
            y={PAD_TOP - 8}
            text-anchor="middle"
            font-size="13"
            font-weight="600"
            fill="#5c3a1e"
          >
            {fileNum}
          </text>
        {/each}

        <!-- Rank coordinates (一..九 at right) -->
        {#each Array(9) as _, idx}
          {@const rankIdx = flipped ? 8 - idx : idx}
          <text
            x={PAD_LEFT + BOARD_SIZE + 14}
            y={PAD_TOP + idx * CELL + CELL / 2 + 5}
            text-anchor="middle"
            font-size="13"
            font-weight="600"
            font-family="serif"
            fill="#5c3a1e"
          >
            {RANK_KANJI[rankIdx]}
          </text>
        {/each}

        <!-- Grid lines -->
        {#each Array(10) as _, i}
          <line
            x1={PAD_LEFT}
            y1={PAD_TOP + i * CELL}
            x2={PAD_LEFT + BOARD_SIZE}
            y2={PAD_TOP + i * CELL}
            stroke="#5c3a1e"
            stroke-width="1.2"
          />
          <line
            x1={PAD_LEFT + i * CELL}
            y1={PAD_TOP}
            x2={PAD_LEFT + i * CELL}
            y2={PAD_TOP + BOARD_SIZE}
            stroke="#5c3a1e"
            stroke-width="1.2"
          />
        {/each}

        <!-- 4 Star points (星) marking promotion zones -->
        {#each [
          [3, 3],
          [3, 6],
          [6, 3],
          [6, 6],
        ] as [sr, sc]}
          <circle cx={PAD_LEFT + sc * CELL} cy={PAD_TOP + sr * CELL} r="3.2" fill="#4a2f15" />
        {/each}

        {#if hintMove}
          {#if hintMove.from}
            <rect
              x={cellX(hintMove.from[1]) + 2}
              y={cellY(hintMove.from[0]) + 2}
              width={CELL - 4}
              height={CELL - 4}
              fill="rgba(16, 185, 129, 0.16)"
              stroke="#10b981"
              stroke-width="2.5"
              stroke-dasharray="5 3"
              pointer-events="none"
            />
          {/if}
          <rect
            x={cellX(hintMove.to[1]) + 2}
            y={cellY(hintMove.to[0]) + 2}
            width={CELL - 4}
            height={CELL - 4}
            fill="rgba(16, 185, 129, 0.22)"
            stroke="#10b981"
            stroke-width="2.5"
            pointer-events="none"
          />
        {/if}

        <!-- Cells & Pieces -->
        {#each Array(9) as _, r}
          {#each Array(9) as _, c}
            {@const x = cellX(c)}
            {@const y = cellY(r)}
            {@const cx = x + CELL / 2}
            {@const cy = y + CELL / 2}
            {@const piece = game.board[r][c]}
            {@const isSel = selectedCell && selectedCell[0] === r && selectedCell[1] === c}
            {@const isTarget = targetMap.has(`${r},${c}`)}
            {@const isLastFrom = game.lastMove?.from && game.lastMove.from[0] === r && game.lastMove.from[1] === c}
            {@const isLastTo = game.lastMove && game.lastMove.to[0] === r && game.lastMove.to[1] === c}
            {@const isCheckedKing = game.inCheck && piece?.type === "K" && piece.side === game.turn}
            {@const isOpponentFacing = piece ? piece.side === topSide : false}

            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <g class="cell-group" onclick={() => handleCellClick(r, c)}>
              {#if isLastFrom || isLastTo}
                <rect
                  x={x + 1}
                  y={y + 1}
                  width={CELL - 2}
                  height={CELL - 2}
                  fill={isLastTo ? "rgba(37, 99, 235, 0.22)" : "rgba(37, 99, 235, 0.11)"}
                />
              {/if}

              {#if isCheckedKing}
                <rect
                  x={x + 1}
                  y={y + 1}
                  width={CELL - 2}
                  height={CELL - 2}
                  fill="rgba(220, 38, 38, 0.28)"
                />
              {/if}

              {#if isSel}
                <rect
                  x={x + 1}
                  y={y + 1}
                  width={CELL - 2}
                  height={CELL - 2}
                  fill="rgba(250, 204, 21, 0.35)"
                />
              {/if}

              <!-- Transparent hit area -->
              <rect {x} {y} width={CELL} height={CELL} fill="transparent" />

              {#if piece}
                <g transform={isOpponentFacing ? `rotate(180 ${cx} ${cy})` : undefined}>
                  <!-- Traditional pentagonal Shogi piece (駒) -->
                  <polygon
                    points="{cx},{y + 4} {x + CELL - 9},{y + 13} {x + CELL - 5},{y + CELL - 5} {x + 5},{y + CELL - 5} {x + 9},{y + 13}"
                    fill={isSel ? "#fef08a" : "#fbf0d1"}
                    stroke={isSel ? "#ca8a04" : "#6b4423"}
                    stroke-width={isSel ? "2.4" : "1.7"}
                    stroke-linejoin="round"
                  />
                  <text
                    x={cx}
                    y={cy + 9}
                    text-anchor="middle"
                    font-size="25"
                    font-weight="700"
                    font-family="serif"
                    fill={piece.promoted ? "#b91c1c" : "#1c1917"}
                  >
                    {getShogiLabel(piece)}
                  </text>
                </g>
              {/if}

              {#if isTarget}
                {#if piece}
                  <rect
                    x={x + 2.5}
                    y={y + 2.5}
                    width={CELL - 5}
                    height={CELL - 5}
                    rx="4"
                    fill="none"
                    stroke="#16a34a"
                    stroke-width="3"
                  />
                {:else}
                  <circle {cx} {cy} r="7.5" fill="rgba(22, 163, 74, 0.72)" />
                {/if}
              {/if}
            </g>
          {/each}
        {/each}
      </svg>

      <!-- Promotion choice bar -->
      {#if pendingPromo}
        {@const movingPiece = game.board[pendingPromo.from[0]][pendingPromo.from[1]]}
        {#if movingPiece}
          <div class="promo-bar">
            <span>{t("game.shogi.promotePrompt")}</span>
            <button type="button" class="btn btn-sm btn-primary" onclick={() => pickPromotion(true)}>
              {t("game.shogi.promoteYes")} ({getShogiPromotedLabel(movingPiece.type)})
            </button>
            <button type="button" class="btn btn-sm" onclick={() => pickPromotion(false)}>
              {t("game.shogi.promoteNo")} ({getShogiLabel(movingPiece)})
            </button>
            <button type="button" class="btn btn-sm btn-ghost" onclick={() => (pendingPromo = null)}>
              {t("common.cancel")}
            </button>
          </div>
        {/if}
      {/if}

      <!-- Bottom player's captured hand (駒台) -->
      <div class="hand-tray" class:active-turn={game.turn === bottomSide && game.status === "playing"}>
        <span class="hand-label">{sideLabel(bottomSide)} · {t("game.shogi.hand")}</span>
        <div class="hand-pieces">
          {#if handEntries(bottomSide).length === 0}
            <span class="hand-empty">{t("game.shogi.handEmpty")}</span>
          {:else}
            {#each handEntries(bottomSide) as item}
              {@const canDrop = isHumanTurn() && game.turn === bottomSide}
              <button
                type="button"
                class="hand-koma"
                class:selected={selectedHand === item.type && game.turn === bottomSide}
                disabled={!canDrop}
                onclick={() => handleHandClick(bottomSide, item.type)}
              >
                <span class="koma-char">{getShogiHandLabel(item.type)}</span>
                {#if item.count > 1}
                  <span class="koma-count">{item.count}</span>
                {/if}
              </button>
            {/each}
          {/if}
        </div>
      </div>

      <!-- Playback & Timeline Navigation Bar -->
      {#if totalMoves > 0}
        <div class="replay-bar">
          <div class="replay-btns">
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleJumpStep(0)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.shogi.jumpStart")}
              aria-label={t("game.shogi.jumpStart")}
            >
              ⏮
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(5)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.shogi.back5")}
              aria-label={t("game.shogi.back5")}
            >
              ⏪
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepBack(1)}
              disabled={currentStep === 0 || aiThinking}
              title={t("game.shogi.stepBack")}
              aria-label={t("game.shogi.stepBack")}
            >
              ◀
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn {replaying ? 'btn-primary' : ''}"
              onclick={toggleReplay}
              disabled={aiThinking}
              title={replaying ? t("game.shogi.pauseReplay") : t("game.shogi.playReplay")}
              aria-label={replaying ? t("game.shogi.pauseReplay") : t("game.shogi.playReplay")}
            >
              {replaying ? "⏸" : "▶"}
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(1)}
              disabled={!isReviewing || aiThinking}
              title={t("game.shogi.stepForward")}
              aria-label={t("game.shogi.stepForward")}
            >
              ▸
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleStepForward(5)}
              disabled={!isReviewing || aiThinking}
              title={t("game.shogi.forward5")}
              aria-label={t("game.shogi.forward5")}
            >
              ⏩
            </button>
            <button
              type="button"
              class="btn btn-sm replay-btn"
              onclick={() => handleJumpStep(totalMoves)}
              disabled={!isReviewing || aiThinking}
              title={t("game.shogi.jumpEnd")}
              aria-label={t("game.shogi.jumpEnd")}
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
            aria-label={t("game.shogi.jumpStep")}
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
                aria-label={t("game.shogi.jumpStep")}
              />
              <span class="step-total">/ {totalMoves}</span>
            </label>

            <select
              class="select select-sm speed-select"
              value={replaySpeedMs}
              onchange={(e) => updateReplaySpeed(Number((e.currentTarget as HTMLSelectElement).value))}
              aria-label={t("game.shogi.replaySpeed")}
            >
              <option value={350}>{t("game.shogi.speedFast")}</option>
              <option value={800}>{t("game.shogi.speedNormal")}</option>
              <option value={1500}>{t("game.shogi.speedSlow")}</option>
            </select>

            {#if isReviewing}
              <button
                type="button"
                class="btn btn-sm btn-primary"
                onclick={handleContinueFromHere}
                disabled={aiThinking}
                title={t("game.shogi.continueHereTip")}
              >
                {t("game.shogi.continueHere")}
              </button>
            {/if}
          </div>
        </div>
      {/if}

      <!-- File Save / Import Footer -->
      <div class="board-footer">
        <div class="io-actions">
          <button type="button" class="btn btn-sm" onclick={() => fileInput?.click()}>
            {t("game.shogi.importFile")}
          </button>
          <button
            type="button"
            class="btn btn-sm {showIoPanel ? 'btn-primary' : ''}"
            onclick={() => (showIoPanel = !showIoPanel)}
          >
            {t("game.shogi.pasteRecord")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveKifu}>
            {t("game.shogi.saveKifu")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveCsa}>
            {t("game.shogi.saveCsa")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleSaveKi2}>
            {t("game.shogi.saveKi2")}
          </button>
          <button type="button" class="btn btn-sm" onclick={handleCopyKifu}>
            {kifuCopied ? t("game.shogi.kifuCopied") : t("game.shogi.copyKifu")}
          </button>
        </div>
      </div>

      {#if showIoPanel}
        <div class="io-drawer">
          <div class="io-row">
            <span class="io-label">SFEN</span>
            <input
              type="text"
              class="io-sfen-input mono"
              value={currentSfen}
              readonly
              onclick={(e) => (e.currentTarget as HTMLInputElement).select()}
            />
            <button type="button" class="btn btn-sm" onclick={handleCopySfen}>
              {sfenCopied ? t("game.shogi.sfenCopied") : t("common.copy")}
            </button>
          </div>

          <div class="io-import-box">
            <textarea
              class="io-textarea mono"
              rows="4"
              bind:value={importText}
              placeholder={t("game.shogi.pastePlaceholder")}
            ></textarea>
            <div class="io-import-footer">
              <span class="io-hint">{t("game.shogi.importHint")}</span>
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
                  {t("game.shogi.importNow")}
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
            {t("game.shogi.startPos")}
          </button>
        {/if}
      </div>
      {#if totalMoves === 0}
        <p class="log-empty">{t("game.noMovesYet")}</p>
      {:else}
        <div class="move-list mono" bind:this={moveListEl}>
          {#each moveRows as row}
            <div class="move-row">
              <span class="move-num">{row.rowNum}.</span>
              {#if row.first}
                {@const fPly = row.first.ply}
                <button
                  type="button"
                  class="move-chip"
                  class:active-move={currentStep === fPly}
                  class:future-move={fPly > currentStep}
                  onclick={() => handleJumpStep(fPly)}
                >
                  {row.first.notation}
                </button>
              {:else}
                <span class="move-placeholder">...</span>
              {/if}

              {#if row.second}
                {@const sPly = row.second.ply}
                <button
                  type="button"
                  class="move-chip"
                  class:active-move={currentStep === sPly}
                  class:future-move={sPly > currentStep}
                  onclick={() => handleJumpStep(sPly)}
                >
                  {row.second.notation}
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

  .shogi-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 860px) {
    .shogi-layout {
      grid-template-columns: 1fr;
    }
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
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

  .kifu-meta-bar {
    width: 100%;
    max-width: 556px;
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
    max-width: 556px;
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

  .hand-tray {
    width: 100%;
    max-width: 556px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    min-height: 48px;
    flex-wrap: wrap;
  }

  .hand-tray.active-turn {
    border-color: var(--accent);
  }

  .hand-label {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .hand-pieces {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .hand-empty {
    font-size: 12px;
    color: var(--text-muted);
  }

  .hand-koma {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 38px;
    padding: 0;
    border: 1.5px solid #6b4423;
    border-radius: 5px;
    background: #fbf0d1;
    color: #1c1917;
    font-family: serif;
    font-size: 19px;
    font-weight: 700;
    cursor: pointer;
    transition: transform 0.1s ease, box-shadow 0.1s ease;
  }

  .hand-koma:hover:not(:disabled) {
    transform: translateY(-1px);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
  }

  .hand-koma:disabled {
    opacity: 0.72;
    cursor: default;
  }

  .hand-koma.selected {
    background: #fef08a;
    border-color: #ca8a04;
    box-shadow: 0 0 0 2px rgba(202, 138, 4, 0.4);
  }

  .koma-count {
    position: absolute;
    top: -6px;
    right: -6px;
    min-width: 17px;
    height: 17px;
    padding: 0 4px;
    border-radius: 999px;
    background: #b91c1c;
    color: #fff;
    font-family: sans-serif;
    font-size: 11px;
    font-weight: 700;
    line-height: 17px;
    text-align: center;
  }

  .shogi-svg {
    width: min(100%, 556px);
    height: auto;
    user-select: none;
  }

  .cell-group {
    cursor: pointer;
  }

  .promo-bar {
    width: 100%;
    max-width: 556px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 8px 12px;
    border-radius: 8px;
    background: var(--bg-subtle);
    border: 1px solid var(--accent);
    font-size: 13px;
    font-weight: 600;
  }

  /* Replay & Timeline Bar */
  .replay-bar {
    width: 100%;
    max-width: 556px;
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
    max-width: 556px;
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
    max-width: 556px;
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
    min-width: 38px;
  }

  .io-sfen-input {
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
    max-height: 700px;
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
    grid-template-columns: 30px 1fr 1fr;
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
    padding: 3px 5px;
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

  /* Shogi NNUE Bar & Eval Bar */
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
    max-width: 540px;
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

  .winrate-sente {
    height: 100%;
    background: #1e293b;
    transition: width 0.25s ease;
  }
</style>

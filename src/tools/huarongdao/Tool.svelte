<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import {
    formatDuration,
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { playSlideSound, playUndoSound, playWinSound } from "./sound";
  import {
    BOARD_COLS,
    BOARD_ROWS,
    HUARONG_PRESETS,
    applyMove,
    canPlacePiece,
    clonePieces,
    createBlankCustomGame,
    createNextCustomPiece,
    createPresetGame,
    getPieceDimensions,
    getPresetById,
    getReachableTargets,
    isValidHuarongState,
    isWinState,
    solveHuarongDao,
    validateLayout,
    type HuarongMove,
    type HuarongPiece,
    type HuarongState,
    type PieceKind,
    type PresetDifficulty,
  } from "./engine";

  const TOOL_ID = "huarongdao" as const;
  const SOUND_STORAGE_KEY = "pwautil:huarongdao:sound";

  let game = $state<HuarongState>(createPresetGame("hengdaolima"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let soundEnabled = $state(true);

  // Selection & feedback
  let selectedId = $state<string | null>(null);
  let statusNotice = $state("");
  let statusKind = $state<"info" | "success" | "error">("info");

  // Custom editor state
  type EditorTool = PieceKind | "erase";
  let editorTool = $state<EditorTool>("caocao");
  let hoverCell = $state<{ x: number; y: number } | null>(null);

  // AI solver & playback state
  let aiSolving = $state(false);
  let aiQueue = $state<HuarongMove[]>([]);
  let aiStepIndex = $state(0);
  let aiPlaying = $state(false);
  let aiSpeedMs = $state(360);
  let aiHighlightId = $state<string | null>(null);
  let aiTimer: ReturnType<typeof setTimeout> | null = null;

  // Pointer drag state
  let boardEl = $state<HTMLDivElement | null>(null);
  let dragging = $state<{
    pieceId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    dxPx: number;
    dyPx: number;
    moved: boolean;
    cellW: number;
    cellH: number;
    targets: HuarongMove[];
  } | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  let currentPreset = $derived(getPresetById(game.presetId));
  let reachableTargets = $derived.by(() => {
    if (game.customMode || game.won || !selectedId) return [];
    return getReachableTargets(game.pieces, selectedId);
  });

  let hasCaocao = $derived(game.pieces.some((p) => p.kind === "caocao"));

  let editorPreview = $derived.by(() => {
    if (!game.customMode || !hoverCell || editorTool === "erase") return null;
    const { w, h } = getPieceDimensions(editorTool);
    const valid =
      !(editorTool === "caocao" && hasCaocao) &&
      canPlacePiece(game.pieces, hoverCell.x, hoverCell.y, w, h);
    return { x: hoverCell.x, y: hoverCell.y, w, h, valid, kind: editorTool };
  });

  function setNotice(msg: string, kind: "info" | "success" | "error" = "info") {
    statusNotice = msg;
    statusKind = kind;
  }

  function clearNotice() {
    statusNotice = "";
  }

  function toggleSound() {
    soundEnabled = !soundEnabled;
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, soundEnabled ? "1" : "0");
    } catch {
      // ignore storage errors
    }
    if (soundEnabled) {
      playSlideSound("soldier");
    }
  }

  function stopAiPlayback(clearQueue = false) {
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiPlaying = false;
    aiHighlightId = null;
    if (clearQueue) {
      aiQueue = [];
      aiStepIndex = 0;
    }
  }

  function presetLabel(id: string): string {
    if (id === "custom") return t("game.huarongdao.customLayout");
    const p = getPresetById(id);
    return p ? t(p.nameKey) : id;
  }

  function diffLabel(d: PresetDifficulty): string {
    return t(`game.huarongdao.diff.${d}`);
  }

  function buildMeta(s: HuarongState) {
    const status = s.customMode
      ? t("game.huarongdao.customEditing")
      : s.won
        ? t("game.status.won")
        : t("game.status.inProgress");
    return {
      summary: `${t("tool.huarongdao.name")} · ${presetLabel(s.presetId)} · ${status}`,
      inputPreview: `${t("game.moves")}: ${s.moves} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: status,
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

  function selectPreset(presetId: string) {
    stopAiPlayback(true);
    clearNotice();
    selectedId = null;
    hoverCell = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createPresetGame(presetId);
    scheduleSave(true);
  }

  function resetCurrentGame() {
    stopAiPlayback(true);
    clearNotice();
    selectedId = null;
    if (game.customMode) {
      game.pieces = [];
      editorTool = "caocao";
      scheduleSave(true);
      return;
    }
    game.pieces = clonePieces($state.snapshot(game.initialPieces));
    game.moves = 0;
    game.elapsedSeconds = 0;
    game.won = isWinState(game.pieces);
    game.history = [];
    scheduleSave(true);
  }

  function enterCustomMode(fromCurrent = false) {
    stopAiPlayback(true);
    clearNotice();
    selectedId = null;
    hoverCell = null;
    const basePieces = fromCurrent ? clonePieces($state.snapshot(game.pieces)) : [];
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    if (fromCurrent) {
      game = {
        presetId: "custom",
        customMode: true,
        initialPieces: clonePieces(basePieces),
        pieces: basePieces,
        moves: 0,
        elapsedSeconds: 0,
        won: false,
        history: [],
      };
      editorTool = basePieces.some((p) => p.kind === "caocao") ? "vertical" : "caocao";
    } else {
      game = createBlankCustomGame();
      editorTool = "caocao";
    }
    scheduleSave(true);
  }

  function formatValidationError(err?: string): string {
    switch (err) {
      case "noCaocao":
        return t("game.huarongdao.errNoCaocao");
      case "multiCaocao":
        return t("game.huarongdao.errMultiCaocao");
      case "overlap":
        return t("game.huarongdao.errOverlap");
      case "outOfBounds":
        return t("game.huarongdao.errOutOfBounds");
      case "noEmpty":
        return t("game.huarongdao.errNoEmpty");
      default:
        return t("game.huarongdao.errInvalid");
    }
  }

  function checkCustomSolvability() {
    const pieces = $state.snapshot(game.pieces);
    const v = validateLayout(pieces);
    if (!v.valid) {
      setNotice(formatValidationError(v.error), "error");
      return;
    }
    if (isWinState(pieces)) {
      setNotice(t("game.huarongdao.alreadyAtExit"), "info");
      return;
    }
    aiSolving = true;
    setTimeout(() => {
      const res = solveHuarongDao(pieces);
      aiSolving = false;
      if (res.solvable) {
        setNotice(
          t("game.huarongdao.solvableInfo").replace("{steps}", String(res.moves.length)),
          "success",
        );
      } else if (res.limitReached) {
        setNotice(t("game.huarongdao.searchLimit"), "error");
      } else {
        setNotice(t("game.huarongdao.noSolution"), "error");
      }
    }, 16);
  }

  function lockCustomLayout() {
    const pieces = clonePieces($state.snapshot(game.pieces));
    const v = validateLayout(pieces);
    if (!v.valid) {
      setNotice(formatValidationError(v.error), "error");
      return;
    }
    game = {
      presetId: "custom",
      customMode: false,
      initialPieces: clonePieces(pieces),
      pieces,
      moves: 0,
      elapsedSeconds: 0,
      won: isWinState(pieces),
      history: [],
    };
    selectedId = null;
    hoverCell = null;
    setNotice(t("game.huarongdao.customStarted"), "success");
    scheduleSave(true);
  }

  function commitMove(pieceId: string, toX: number, toY: number, fromAi = false) {
    if (game.customMode || game.won) return false;
    const piece = game.pieces.find((p) => p.id === pieceId);
    if (!piece || (piece.x === toX && piece.y === toY)) return false;

    const targets = getReachableTargets(game.pieces, pieceId);
    const ok = targets.some((m) => m.toX === toX && m.toY === toY);
    if (!ok) return false;

    if (!fromAi) {
      stopAiPlayback(true);
      clearNotice();
    }

    const prev = clonePieces($state.snapshot(game.pieces));
    game.history = [...game.history.slice(-199), prev];
    game.pieces = applyMove(game.pieces, pieceId, toX, toY);
    game.moves += 1;
    game.won = isWinState(game.pieces);
    if (soundEnabled) {
      if (game.won) playWinSound();
      else playSlideSound(piece.kind);
    }
    if (game.won) {
      stopAiPlayback(true);
      selectedId = null;
    }
    scheduleSave(game.won);
    return true;
  }

  function handleUndo() {
    if (game.customMode || game.history.length === 0) return;
    stopAiPlayback(true);
    clearNotice();
    const prev = game.history[game.history.length - 1];
    game.history = game.history.slice(0, -1);
    game.pieces = clonePieces(prev);
    game.moves = Math.max(0, game.moves - 1);
    game.won = isWinState(game.pieces);
    if (soundEnabled) playUndoSound();
    scheduleSave();
  }

  // ---------- AI Solver Controls ----------

  function runAiSolve(autoPlay: boolean) {
    if (game.customMode || game.won || aiSolving) return;
    stopAiPlayback(true);
    clearNotice();
    aiSolving = true;

    const snapshot = clonePieces($state.snapshot(game.pieces));
    setTimeout(() => {
      const res = solveHuarongDao(snapshot);
      aiSolving = false;

      if (!res.solvable) {
        setNotice(
          res.limitReached ? t("game.huarongdao.searchLimit") : t("game.huarongdao.noSolution"),
          "error",
        );
        return;
      }

      if (res.moves.length === 0) {
        game.won = true;
        scheduleSave(true);
        return;
      }

      if (!autoPlay) {
        // Single AI hint step
        const first = res.moves[0];
        selectedId = first.pieceId;
        aiHighlightId = first.pieceId;
        commitMove(first.pieceId, first.toX, first.toY, true);
        setNotice(
          t("game.huarongdao.aiHintApplied").replace("{steps}", String(res.moves.length - 1)),
          "info",
        );
        setTimeout(() => {
          aiHighlightId = null;
        }, 420);
        return;
      }

      aiQueue = res.moves;
      aiStepIndex = 0;
      aiPlaying = true;
      setNotice(
        t("game.huarongdao.aiFoundSolution").replace("{steps}", String(res.moves.length)),
        "success",
      );
      scheduleNextAiStep();
    }, 16);
  }

  function executeSingleAiStep() {
    if (aiStepIndex >= aiQueue.length || game.won) {
      stopAiPlayback(true);
      return;
    }
    const mv = aiQueue[aiStepIndex];
    aiHighlightId = mv.pieceId;
    selectedId = mv.pieceId;
    const moved = commitMove(mv.pieceId, mv.toX, mv.toY, true);
    if (!moved) {
      stopAiPlayback(true);
      return;
    }
    aiStepIndex += 1;
    if (aiStepIndex >= aiQueue.length || game.won) {
      stopAiPlayback(true);
    }
  }

  function scheduleNextAiStep() {
    if (!aiPlaying) return;
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (!aiPlaying) return;
      executeSingleAiStep();
      if (aiPlaying && aiStepIndex < aiQueue.length && !game.won) {
        scheduleNextAiStep();
      }
    }, aiSpeedMs);
  }

  function toggleAiPlayPause() {
    if (aiQueue.length === 0) return;
    if (aiPlaying) {
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      aiPlaying = false;
    } else {
      aiPlaying = true;
      scheduleNextAiStep();
    }
  }

  function stepAiOnce() {
    if (aiQueue.length === 0) return;
    if (aiPlaying) {
      if (aiTimer) {
        clearTimeout(aiTimer);
        aiTimer = null;
      }
      aiPlaying = false;
    }
    executeSingleAiStep();
  }

  // ---------- Pointer Dragging (Play Mode) ----------

  function handlePiecePointerDown(e: PointerEvent, piece: HuarongPiece) {
    if (game.customMode) {
      if (editorTool === "erase") {
        e.stopPropagation();
        game.pieces = game.pieces.filter((p) => p.id !== piece.id);
        clearNotice();
        scheduleSave();
      }
      return;
    }
    if (game.won || e.button !== 0 || !boardEl) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    const rect = boardEl.getBoundingClientRect();
    const cellW = rect.width / BOARD_COLS;
    const cellH = rect.height / BOARD_ROWS;
    const targets = getReachableTargets(game.pieces, piece.id);

    dragging = {
      pieceId: piece.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      dxPx: 0,
      dyPx: 0,
      moved: false,
      cellW,
      cellH,
      targets,
    };
  }

  function handlePiecePointerMove(e: PointerEvent) {
    if (!dragging || dragging.pointerId !== e.pointerId) return;
    const piece = game.pieces.find((p) => p.id === dragging!.pieceId);
    if (!piece) return;

    const rawDx = e.clientX - dragging.startClientX;
    const rawDy = e.clientY - dragging.startClientY;

    if (!dragging.moved && Math.hypot(rawDx, rawDy) > 6) {
      dragging.moved = true;
      selectedId = piece.id;
    }
    if (!dragging.moved) return;

    // Clamp visual drag offset to bounding box of valid targets (including origin)
    let minX = piece.x;
    let maxX = piece.x;
    let minY = piece.y;
    let maxY = piece.y;
    for (const m of dragging.targets) {
      if (m.toX < minX) minX = m.toX;
      if (m.toX > maxX) maxX = m.toX;
      if (m.toY < minY) minY = m.toY;
      if (m.toY > maxY) maxY = m.toY;
    }

    const minDx = (minX - piece.x) * dragging.cellW;
    const maxDx = (maxX - piece.x) * dragging.cellW;
    const minDy = (minY - piece.y) * dragging.cellH;
    const maxDy = (maxY - piece.y) * dragging.cellH;

    dragging.dxPx = Math.max(minDx, Math.min(maxDx, rawDx));
    dragging.dyPx = Math.max(minDy, Math.min(maxDy, rawDy));
  }

  function handlePiecePointerUp(e: PointerEvent) {
    if (!dragging || dragging.pointerId !== e.pointerId) return;
    const drag = dragging;
    dragging = null;

    const piece = game.pieces.find((p) => p.id === drag.pieceId);
    if (!piece) return;

    if (!drag.moved) {
      // Treat as click: toggle selection (or auto-slide if clicked again? Toggle selection cleanly)
      selectedId = selectedId === piece.id ? null : piece.id;
      return;
    }

    // Find closest reachable target to the dropped visual position
    const dropX = piece.x + drag.dxPx / drag.cellW;
    const dropY = piece.y + drag.dyPx / drag.cellH;

    let bestMove: HuarongMove | null = null;
    let bestDist = Math.hypot(dropX - piece.x, dropY - piece.y);
    // Require moving at least 0.3 cells away from origin to commit
    if (bestDist >= 0.3) {
      let minDist = Infinity;
      for (const m of drag.targets) {
        const d = Math.hypot(dropX - m.toX, dropY - m.toY);
        if (d < minDist) {
          minDist = d;
          bestMove = m;
        }
      }
      // Only commit if closer to the target than to origin (or > 0.35 cell towards it)
      const distToOrigin = Math.hypot(dropX - piece.x, dropY - piece.y);
      if (bestMove && minDist <= distToOrigin + 0.15) {
        commitMove(piece.id, bestMove.toX, bestMove.toY);
      }
    }
  }

  function handlePieceContextMenu(e: MouseEvent, piece: HuarongPiece) {
    if (!game.customMode) return;
    e.preventDefault();
    game.pieces = game.pieces.filter((p) => p.id !== piece.id);
    clearNotice();
    scheduleSave();
  }

  // ---------- Editor Grid Clicks ----------

  function handleEditorCellClick(x: number, y: number) {
    if (!game.customMode) return;
    if (editorTool === "erase") {
      const hit = game.pieces.find(
        (p) => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.h,
      );
      if (hit) {
        game.pieces = game.pieces.filter((p) => p.id !== hit.id);
        if (soundEnabled) playUndoSound();
        clearNotice();
        scheduleSave();
      }
      return;
    }

    if (editorTool === "caocao" && hasCaocao) {
      setNotice(t("game.huarongdao.errMultiCaocao"), "error");
      return;
    }

    const { w, h } = getPieceDimensions(editorTool);
    if (!canPlacePiece(game.pieces, x, y, w, h)) {
      return;
    }

    const nextPiece = createNextCustomPiece(game.pieces, editorTool, x, y);
    game.pieces = [...game.pieces, nextPiece];
    if (soundEnabled) playSlideSound(editorTool);
    clearNotice();
    if (editorTool === "caocao") {
      editorTool = "vertical";
    }
    scheduleSave();
  }

  function handleTargetClick(move: HuarongMove) {
    commitMove(move.pieceId, move.toX, move.toY);
  }

  // ---------- Keyboard ----------

  function handleKeydown(e: KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      handleUndo();
      return;
    }
    if (game.customMode || game.won || !selectedId) return;

    const piece = game.pieces.find((p) => p.id === selectedId);
    if (!piece) return;

    let dx = 0;
    let dy = 0;
    if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") dy = -1;
    else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") dy = 1;
    else if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") dx = -1;
    else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") dx = 1;
    else return;

    e.preventDefault();
    commitMove(piece.id, piece.x + dx, piece.y + dy);
  }

  // ---------- Lifecycle ----------

  onMount(async () => {
    try {
      const savedSound = localStorage.getItem(SOUND_STORAGE_KEY);
      if (savedSound === "0") soundEnabled = false;
    } catch {
      // ignore
    }

    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createPresetGame("hengdaolima"),
      isValidHuarongState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    initialized = true;
    if (!loaded.restored) scheduleSave(true);

    tickTimer = setInterval(() => {
      if (!game.won && !game.customMode && game.moves > 0) {
        game.elapsedSeconds += 1;
        if (game.elapsedSeconds % 15 === 0) scheduleSave();
      }
    }, 1000);
  });

  onDestroy(() => {
    stopAiPlayback(true);
    if (tickTimer) clearInterval(tickTimer);
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="game-shell">
  <!-- Top Toolbar -->
  <div class="panel toolbar game-toolbar">
    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm {game.customMode ? 'btn-primary' : ''}"
        onclick={() => enterCustomMode(false)}
      >
        {t("game.huarongdao.customBtn")}
      </button>
      {#if !game.customMode}
        <button type="button" class="btn btn-sm" onclick={() => enterCustomMode(true)}>
          {t("game.huarongdao.editCurrent")}
        </button>
      {/if}
      <button type="button" class="btn btn-sm" onclick={resetCurrentGame}>
        {game.customMode ? t("common.clear") : t("game.huarongdao.reset")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={handleUndo}
        disabled={game.customMode || game.history.length === 0}
      >
        {t("game.undo")}
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="control-group">
      <button
        type="button"
        class="btn btn-sm sound-btn"
        onclick={toggleSound}
        title={soundEnabled ? t("game.huarongdao.soundOn") : t("game.huarongdao.soundOff")}
        aria-label={soundEnabled ? t("game.huarongdao.soundOn") : t("game.huarongdao.soundOff")}
      >
        <Icon name={soundEnabled ? "volume-2" : "volume-x"} size={15} />
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => runAiSolve(false)}
        disabled={game.customMode || game.won || aiSolving}
      >
        {aiSolving ? t("game.huarongdao.aiThinking") : t("game.huarongdao.aiHint")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => runAiSolve(true)}
        disabled={game.customMode || game.won || aiSolving}
      >
        {aiSolving ? t("game.huarongdao.aiThinking") : t("game.huarongdao.aiSolve")}
      </button>
      <GameToolbarControls showSound={false} />
    </div>
  </div>

  <!-- Custom Mode Banner -->
  {#if game.customMode}
    <div class="panel custom-banner">
      <div class="custom-info">
        <strong>{t("game.huarongdao.customEditing")}</strong>
        <span>{t("game.huarongdao.customDesc")}</span>
      </div>
      <div class="control-group">
        <button
          type="button"
          class="btn btn-sm"
          onclick={checkCustomSolvability}
          disabled={aiSolving}
        >
          {aiSolving ? t("game.huarongdao.aiThinking") : t("game.huarongdao.checkSolvable")}
        </button>
        <button type="button" class="btn btn-sm btn-primary" onclick={lockCustomLayout}>
          {t("game.huarongdao.startCustom")}
        </button>
      </div>
    </div>
  {/if}

  <!-- AI Playback Controls -->
  {#if aiQueue.length > 0 && !game.customMode}
    <div class="panel ai-bar">
      <div class="ai-bar-info">
        <strong>{t("game.huarongdao.aiPlayback")}</strong>
        <span>{aiStepIndex} / {aiQueue.length}</span>
      </div>
      <div class="control-group">
        <button type="button" class="btn btn-sm btn-primary" onclick={toggleAiPlayPause}>
          {aiPlaying ? t("game.huarongdao.aiPause") : t("game.huarongdao.aiResume")}
        </button>
        <button type="button" class="btn btn-sm" onclick={stepAiOnce} disabled={aiStepIndex >= aiQueue.length}>
          {t("game.huarongdao.aiStep")}
        </button>
        <select
          class="speed-select"
          aria-label={t("game.huarongdao.aiSpeed")}
          bind:value={aiSpeedMs}
        >
          <option value={650}>{t("game.huarongdao.speedSlow")}</option>
          <option value={360}>{t("game.huarongdao.speedNormal")}</option>
          <option value={150}>{t("game.huarongdao.speedFast")}</option>
        </select>
        <button type="button" class="btn btn-sm" onclick={() => stopAiPlayback(true)}>
          {t("game.huarongdao.aiStop")}
        </button>
      </div>
    </div>
  {/if}

  <!-- Status Notice -->
  {#if statusNotice}
    <div
      class="alert {statusKind === 'error' ? 'alert-error' : statusKind === 'success' ? 'alert-success' : 'alert-info'}"
    >
      {statusNotice}
    </div>
  {/if}

  <!-- Win Banner -->
  {#if game.won && !game.customMode}
    <div class="alert alert-success win-banner">
      <div>
        <strong>{t("game.youWin")}</strong>
        <span class="win-meta">
          {presetLabel(game.presetId)} · {t("game.moves")}: {game.moves}
          {#if currentPreset}
            ({t("game.huarongdao.optimalSteps").replace("{steps}", String(currentPreset.optimalSteps))})
          {/if}
          · {formatDuration(game.elapsedSeconds)}
        </span>
      </div>
      <button type="button" class="btn btn-sm btn-primary" onclick={resetCurrentGame}>
        {t("game.playAgain")}
      </button>
    </div>
  {/if}

  <!-- Main Layout -->
  <div class="hrd-layout">
    <!-- Left: Board Panel -->
    <div class="panel board-panel">
      <div class="status-bar">
        <span class="opening-title">
          <strong>{presetLabel(game.presetId)}</strong>
          {#if currentPreset}
            <span class="badge-opt">
              {t("game.huarongdao.optimalSteps").replace("{steps}", String(currentPreset.optimalSteps))}
            </span>
          {/if}
        </span>
        <div class="status-metrics">
          <span>{t("game.moves")}: <strong>{game.moves}</strong></span>
          <span>{t("game.time")}: <strong>{formatDuration(game.elapsedSeconds)}</strong></span>
        </div>
      </div>

      <!-- Wooden Board Frame -->
      <div class="board-frame">
        <div
          class="board-inner"
          bind:this={boardEl}
          role="application"
          aria-label={t("tool.huarongdao.name")}
          onpointerleave={() => (hoverCell = null)}
        >
          <!-- Background 4x5 Grid -->
          <div class="bg-grid">
            {#each Array.from({ length: BOARD_ROWS }) as _, y}
              {#each Array.from({ length: BOARD_COLS }) as _, x}
                <button
                  type="button"
                  class="bg-cell"
                  class:editor-cell={game.customMode}
                  aria-label={`Cell ${x + 1},${y + 1}`}
                  onpointerenter={() => {
                    if (game.customMode) hoverCell = { x, y };
                  }}
                  onclick={() => {
                    if (game.customMode) handleEditorCellClick(x, y);
                    else selectedId = null;
                  }}
                ></button>
              {/each}
            {/each}
          </div>

          <!-- Editor Ghost Preview -->
          {#if editorPreview}
            <div
              class="editor-ghost"
              class:valid={editorPreview.valid}
              class:invalid={!editorPreview.valid}
              style="
                left: {(editorPreview.x / BOARD_COLS) * 100}%;
                top: {(editorPreview.y / BOARD_ROWS) * 100}%;
                width: {(editorPreview.w / BOARD_COLS) * 100}%;
                height: {(editorPreview.h / BOARD_ROWS) * 100}%;
              "
            ></div>
          {/if}

          <!-- Reachable Target Highlights (Play Mode) -->
          {#if !game.customMode && selectedId && reachableTargets.length > 0}
            {@const selPiece = game.pieces.find((p) => p.id === selectedId)}
            {#if selPiece}
              {#each reachableTargets as move}
                <button
                  type="button"
                  class="target-slot"
                  aria-label={`Move to ${move.toX + 1},${move.toY + 1}`}
                  style="
                    left: {(move.toX / BOARD_COLS) * 100}%;
                    top: {(move.toY / BOARD_ROWS) * 100}%;
                    width: {(selPiece.w / BOARD_COLS) * 100}%;
                    height: {(selPiece.h / BOARD_ROWS) * 100}%;
                  "
                  onclick={() => handleTargetClick(move)}
                >
                  <span class="target-dot"></span>
                </button>
              {/each}
            {/if}
          {/if}

          <!-- Pieces -->
          {#each game.pieces as piece (piece.id)}
            {@const isDragging = dragging?.pieceId === piece.id && dragging.moved}
            {@const isSelected = !game.customMode && selectedId === piece.id}
            {@const isAiHighlight = aiHighlightId === piece.id}
            {@const tx = isDragging ? dragging!.dxPx : 0}
            {@const ty = isDragging ? dragging!.dyPx : 0}
            <div
              class="piece kind-{piece.kind}"
              class:selected={isSelected}
              class:dragging={isDragging}
              class:ai-highlight={isAiHighlight}
              class:erase-hover={game.customMode && editorTool === "erase"}
              role="button"
              tabindex="0"
              aria-label={piece.label}
              style="
                left: {(piece.x / BOARD_COLS) * 100}%;
                top: {(piece.y / BOARD_ROWS) * 100}%;
                width: {(piece.w / BOARD_COLS) * 100}%;
                height: {(piece.h / BOARD_ROWS) * 100}%;
                transform: translate3d({tx}px, {ty}px, 0);
              "
              onpointerdown={(e) => handlePiecePointerDown(e, piece)}
              onpointermove={handlePiecePointerMove}
              onpointerup={handlePiecePointerUp}
              onpointercancel={handlePiecePointerUp}
              oncontextmenu={(e) => handlePieceContextMenu(e, piece)}
              onkeydown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  if (!game.customMode) selectedId = selectedId === piece.id ? null : piece.id;
                }
              }}
            >
              <div class="piece-tile">
                <span class="piece-label" class:vertical-text={piece.kind === "vertical"}>
                  {piece.label}
                </span>
                {#if game.customMode}
                  <button
                    type="button"
                    class="piece-remove-btn"
                    title={t("common.delete")}
                    onclick={(e) => {
                      e.stopPropagation();
                      game.pieces = game.pieces.filter((p) => p.id !== piece.id);
                      clearNotice();
                      scheduleSave();
                    }}
                  >
                    ×
                  </button>
                {/if}
              </div>
            </div>
          {/each}
        </div>

        <!-- Bottom Exit Gate -->
        <div class="exit-gate">
          <div class="exit-opening">
            <span>{t("game.huarongdao.exit")}</span>
          </div>
        </div>
      </div>

      <p class="board-hint">
        {game.customMode ? t("game.huarongdao.editorHint") : t("game.huarongdao.playHint")}
      </p>
    </div>

    <!-- Right: Sidebar Panel (Presets OR Custom Editor Palette) -->
    <div class="side-col">
      {#if game.customMode}
        <div class="panel palette-panel">
          <h3 class="side-title">{t("game.huarongdao.paletteTitle")}</h3>
          <div class="palette-grid">
            <button
              type="button"
              class="palette-item"
              class:active={editorTool === "caocao"}
              disabled={hasCaocao}
              onclick={() => (editorTool = "caocao")}
            >
              <span class="mini-shape shape-caocao">2×2</span>
              <span>{t("game.huarongdao.piece.caocao")}</span>
            </button>
            <button
              type="button"
              class="palette-item"
              class:active={editorTool === "vertical"}
              onclick={() => (editorTool = "vertical")}
            >
              <span class="mini-shape shape-vertical">1×2</span>
              <span>{t("game.huarongdao.piece.vertical")}</span>
            </button>
            <button
              type="button"
              class="palette-item"
              class:active={editorTool === "horizontal"}
              onclick={() => (editorTool = "horizontal")}
            >
              <span class="mini-shape shape-horizontal">2×1</span>
              <span>{t("game.huarongdao.piece.horizontal")}</span>
            </button>
            <button
              type="button"
              class="palette-item"
              class:active={editorTool === "soldier"}
              onclick={() => (editorTool = "soldier")}
            >
              <span class="mini-shape shape-soldier">1×1</span>
              <span>{t("game.huarongdao.piece.soldier")}</span>
            </button>
            <button
              type="button"
              class="palette-item erase-item"
              class:active={editorTool === "erase"}
              onclick={() => (editorTool = "erase")}
            >
              <span class="mini-shape shape-erase">×</span>
              <span>{t("game.huarongdao.piece.erase")}</span>
            </button>
          </div>
          <p class="side-note">{t("game.huarongdao.paletteNote")}</p>
        </div>
      {/if}

      <div class="panel presets-panel">
        <div class="presets-header">
          <h3 class="side-title">{t("game.huarongdao.presetsTitle")}</h3>
          <span class="preset-count">{HUARONG_PRESETS.length}</span>
        </div>
        <div class="presets-list">
          {#each HUARONG_PRESETS as preset}
            <button
              type="button"
              class="preset-row"
              class:active={!game.customMode && game.presetId === preset.id}
              onclick={() => selectPreset(preset.id)}
            >
              <span class="preset-name">{t(preset.nameKey)}</span>
              <span class="preset-meta">
                <span class="diff-tag diff-{preset.difficulty}">{diffLabel(preset.difficulty)}</span>
                <span class="steps-tag">{preset.optimalSteps}{t("game.huarongdao.stepUnit")}</span>
              </span>
            </button>
          {/each}
        </div>
      </div>

      <div class="panel rules-panel">
        <h3 class="side-title">{t("game.huarongdao.rulesTitle")}</h3>
        <ul class="rules-list">
          <li>{t("game.huarongdao.rule1")}</li>
          <li>{t("game.huarongdao.rule2")}</li>
          <li>{t("game.huarongdao.rule3")}</li>
        </ul>
      </div>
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

  .custom-banner,
  .ai-bar,
  .win-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .custom-info,
  .ai-bar-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
  }

  .ai-bar-info {
    flex-direction: row;
    align-items: center;
    gap: 10px;
  }

  .custom-info span {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .win-meta {
    margin-left: 8px;
    font-size: 13px;
  }

  .speed-select {
    height: 30px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 12px;
  }

  .hrd-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 310px;
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 900px) {
    .hrd-layout {
      grid-template-columns: 1fr;
    }
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .status-bar {
    width: 100%;
    max-width: 404px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .opening-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--text);
  }

  .badge-opt {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-subtle, rgba(128, 128, 128, 0.12));
    color: var(--text-secondary);
  }

  .status-metrics {
    display: flex;
    gap: 14px;
  }

  /* Wooden Board */
  .board-frame {
    width: min(100%, 404px);
    flex-shrink: 0;
    padding: 12px 12px 0 12px;
    border-radius: 14px;
    background: linear-gradient(145deg, #6d4628, #4b2e18);
    box-shadow:
      0 10px 26px rgba(0, 0, 0, 0.25),
      inset 0 1px 1px rgba(255, 232, 198, 0.25);
    user-select: none;
    touch-action: none;
  }

  .board-inner {
    position: relative;
    width: 100%;
    aspect-ratio: 4 / 5;
    border-radius: 8px;
    background: #2e1d11;
    box-shadow: inset 0 2px 8px rgba(0, 0, 0, 0.55);
    overflow: hidden;
  }

  .bg-grid {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    grid-template-rows: repeat(5, 1fr);
  }

  .bg-cell {
    border: 1px dashed rgba(245, 222, 179, 0.12);
    background: transparent;
    padding: 0;
    cursor: default;
  }

  .bg-cell.editor-cell {
    cursor: crosshair;
  }

  .bg-cell.editor-cell:hover {
    background: rgba(255, 255, 255, 0.05);
  }

  .exit-gate {
    display: flex;
    justify-content: center;
    height: 22px;
    padding-top: 2px;
  }

  .exit-opening {
    width: 50%;
    height: 100%;
    background: linear-gradient(180deg, #2e1d11 0%, #3d2718 100%);
    border-bottom-left-radius: 6px;
    border-bottom-right-radius: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.12em;
    color: #f3c98b;
    border-left: 2px solid rgba(255, 215, 150, 0.35);
    border-right: 2px solid rgba(255, 215, 150, 0.35);
  }

  /* Editor Ghost */
  .editor-ghost {
    position: absolute;
    pointer-events: none;
    padding: 4px;
    box-sizing: border-box;
    z-index: 4;
  }

  .editor-ghost::after {
    content: "";
    display: block;
    width: 100%;
    height: 100%;
    border-radius: 8px;
    border: 2px dashed;
  }

  .editor-ghost.valid::after {
    border-color: #34d399;
    background: rgba(52, 211, 153, 0.22);
  }

  .editor-ghost.invalid::after {
    border-color: #f87171;
    background: rgba(248, 113, 113, 0.22);
  }

  /* Reachable Target Slot */
  .target-slot {
    position: absolute;
    padding: 5px;
    box-sizing: border-box;
    border: none;
    background: transparent;
    cursor: pointer;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .target-dot {
    width: 100%;
    height: 100%;
    border-radius: 8px;
    border: 2px dashed rgba(251, 191, 36, 0.85);
    background: rgba(251, 191, 36, 0.16);
    transition: background 120ms ease;
  }

  .target-slot:hover .target-dot {
    background: rgba(251, 191, 36, 0.3);
  }

  /* Pieces */
  .piece {
    position: absolute;
    padding: 3.5px;
    box-sizing: border-box;
    z-index: 6;
    cursor: grab;
    transition:
      left 150ms cubic-bezier(0.22, 1, 0.36, 1),
      top 150ms cubic-bezier(0.22, 1, 0.36, 1);
    touch-action: none;
  }

  .piece.dragging {
    cursor: grabbing;
    z-index: 20;
    transition: none;
  }

  .piece.erase-hover {
    cursor: pointer;
  }

  .piece-tile {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow:
      inset 0 1px 1px rgba(255, 255, 255, 0.32),
      inset 0 -2px 4px rgba(0, 0, 0, 0.28),
      0 2px 5px rgba(0, 0, 0, 0.35);
    border: 1.5px solid rgba(0, 0, 0, 0.25);
    transition:
      box-shadow 120ms ease,
      filter 120ms ease;
  }

  .piece:hover .piece-tile {
    filter: brightness(1.06);
  }

  .piece.selected .piece-tile {
    box-shadow:
      0 0 0 2.5px #fbbf24,
      0 4px 12px rgba(251, 191, 36, 0.38);
  }

  .piece.ai-highlight .piece-tile {
    box-shadow:
      0 0 0 3px #38bdf8,
      0 4px 14px rgba(56, 189, 248, 0.45);
  }

  .kind-caocao .piece-tile {
    background: linear-gradient(145deg, #c8332b, #8f1d17);
    border-color: #f6c453;
    color: #fff6dc;
  }

  .kind-vertical .piece-tile {
    background: linear-gradient(145deg, #2d7a6e, #1d544b);
    border-color: rgba(167, 243, 208, 0.35);
    color: #ecfdf5;
  }

  .kind-horizontal .piece-tile {
    background: linear-gradient(145deg, #2e5d9f, #1e3f73);
    border-color: rgba(191, 219, 254, 0.35);
    color: #eff6ff;
  }

  .kind-soldier .piece-tile {
    background: linear-gradient(145deg, #d8a762, #ae7b39);
    border-color: rgba(254, 243, 199, 0.35);
    color: #2f1a08;
  }

  .piece-label {
    font-weight: 700;
    letter-spacing: 0.08em;
    pointer-events: none;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
  }

  .kind-caocao .piece-label {
    font-size: clamp(22px, 5vw, 30px);
  }

  .kind-vertical .piece-label,
  .kind-horizontal .piece-label {
    font-size: clamp(16px, 3.6vw, 22px);
  }

  .kind-soldier .piece-label {
    font-size: clamp(16px, 3.6vw, 21px);
    text-shadow: 0 1px 0 rgba(255, 255, 255, 0.3);
  }

  .vertical-text {
    writing-mode: vertical-rl;
    text-orientation: upright;
    letter-spacing: 0.2em;
  }

  .piece-remove-btn {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: none;
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
    font-size: 13px;
    line-height: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
  }

  .piece-remove-btn:hover {
    background: #dc2626;
  }

  .board-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-secondary);
    text-align: center;
  }

  /* Side Column */
  .side-col {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .side-title {
    margin: 0 0 8px 0;
    font-size: 14px;
    font-weight: 600;
  }

  .presets-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }

  .presets-header .side-title {
    margin: 0;
  }

  .preset-count {
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--bg-subtle, rgba(128, 128, 128, 0.14));
    color: var(--text-secondary);
  }

  .presets-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 360px;
    overflow-y: auto;
    padding-right: 2px;
  }

  .preset-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    cursor: pointer;
    font-size: 13px;
    text-align: left;
    transition:
      border-color 120ms ease,
      background 120ms ease;
  }

  .preset-row:hover {
    border-color: var(--accent);
  }

  .preset-row.active {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, var(--bg-elevated));
    font-weight: 600;
  }

  .preset-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .diff-tag {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 4px;
    font-weight: 500;
  }

  .diff-easy {
    background: rgba(16, 185, 129, 0.14);
    color: #059669;
  }

  .diff-medium {
    background: rgba(59, 130, 246, 0.14);
    color: #2563eb;
  }

  .diff-hard {
    background: rgba(245, 158, 11, 0.16);
    color: #d97706;
  }

  .diff-master {
    background: rgba(239, 68, 68, 0.14);
    color: #dc2626;
  }

  .steps-tag {
    font-size: 12px;
    color: var(--text-secondary);
    min-width: 38px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  /* Palette */
  .palette-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }

  .palette-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 9px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 12px;
    cursor: pointer;
  }

  .palette-item:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .palette-item.active {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--bg-elevated));
    font-weight: 600;
  }

  .palette-item.erase-item {
    grid-column: span 2;
    justify-content: center;
  }

  .mini-shape {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 22px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 700;
    color: #fff;
    flex-shrink: 0;
  }

  .shape-caocao {
    background: #b91c1c;
  }
  .shape-vertical {
    background: #1d544b;
  }
  .shape-horizontal {
    background: #1e3f73;
  }
  .shape-soldier {
    background: #b47d38;
  }
  .shape-erase {
    background: #64748b;
  }

  .side-note {
    margin: 8px 0 0 0;
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.45;
  }

  .rules-list {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.5;
  }
</style>

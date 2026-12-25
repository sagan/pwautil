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

  const TOOL_ID = "gomoku" as const;

  let game = $state<GomokuState>(createNewGomoku("ai", "medium", 1));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let aiThinking = $state(false);
  let hintCell = $state<[number, number] | null>(null);
  let showMoveNumbers = $state(false);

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

  function buildMeta(s: GomokuState) {
    const modeStr = s.mode === "ai" ? `AI (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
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
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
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

    aiThinking = true;
    aiTimer = setTimeout(() => {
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

  function handleHint() {
    if (aiThinking || game.status !== "playing") return;
    hintCell = findBestGomokuMove($state.snapshot(game.board), game.turn, "medium");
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
          {#if aiThinking}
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
</style>

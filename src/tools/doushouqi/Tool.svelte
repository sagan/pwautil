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
    playDrawSound,
    playLoseSound,
    playPieceSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    COLS,
    ROWS,
    createNewDoushouqi,
    findBestDoushouqiMove,
    formatMoveNotation,
    getAnimalLabel,
    getCapturedPieces,
    getDenOwner,
    getLegalDoushouqiMoves,
    getTrapOwner,
    isRiver,
    isValidDoushouqiState,
    makeDoushouqiMove,
    undoDoushouqiMove,
    type DoushouqiDifficulty,
    type DoushouqiMode,
    type DoushouqiMove,
    type DoushouqiSide,
    type DoushouqiState,
  } from "./engine";
  import {
    checkDoushouqiKataGoCacheStatus,
    getDoushouqiKataGoVisitsForDifficulty,
    getLoadedDoushouqiKataGoInfo,
    loadDoushouqiKataGoModel,
    searchDoushouqiKataGoMove,
    type DoushouqiAiEngineType,
    type DoushouqiKataGoBackend,
    type DoushouqiKataGoCacheStatus,
    type DoushouqiKataGoCandidate,
    type DoushouqiKataGoProgress,
  } from "./katago-ai";

  const TOOL_ID = "doushouqi" as const;
  const COL_LABELS = ["A", "B", "C", "D", "E", "F", "G"];

  let game = $state<DoushouqiState>(createNewDoushouqi("ai", "medium", "r"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<[number, number] | null>(null);
  let flipped = $state(false);
  let aiThinking = $state(false);
  let aiPlayoutText = $state("");

  // KataGo neural network state
  let aiEngine = $state<DoushouqiAiEngineType>("local");
  let nnLoaded = $state(false);
  let nnBackend = $state<DoushouqiKataGoBackend>("wasm");
  let nnLoading = $state(false);
  let nnProgress = $state<DoushouqiKataGoProgress | null>(null);
  let nnError = $state<string | null>(null);
  let cacheStatus = $state<DoushouqiKataGoCacheStatus | null>(null);
  let analyzing = $state(false);
  let lastWinrateRed = $state<number | null>(null);
  let lastDrawProb = $state<number | null>(null);
  let lastCandidates = $state<DoushouqiKataGoCandidate[]>([]);
  let hintMove = $state<DoushouqiMove | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;
  let loadAbort: AbortController | null = null;
  let searchAbort: AbortController | null = null;

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  let topSide = $derived<DoushouqiSide>(flipped ? "r" : "b");
  let bottomSide = $derived<DoushouqiSide>(flipped ? "b" : "r");

  let legalMoves = $derived(game.status === "playing" ? getLegalDoushouqiMoves(game.board, game.turn) : []);
  let targetMap = $derived.by(() => {
    const map = new Map<string, DoushouqiMove>();
    if (!selected) return map;
    for (const m of legalMoves) {
      if (m.from[0] === selected[0] && m.from[1] === selected[1]) {
        map.set(`${m.to[0]},${m.to[1]}`, m);
      }
    }
    return map;
  });

  // Captured enemy pieces for each side (pieces of opponent that are no longer on board)
  let topCaptured = $derived(getCapturedPieces(game.board, topSide === "r" ? "b" : "r"));
  let bottomCaptured = $derived(getCapturedPieces(game.board, bottomSide === "r" ? "b" : "r"));

  function isHumanTurn(): boolean {
    if (aiThinking || game.status !== "playing") return false;
    if (game.mode === "ai" && game.turn !== game.playerSide) return false;
    return true;
  }

  function statusSummary(s: DoushouqiState): string {
    if (s.status === "win") {
      const base = s.winner === "r" ? t("game.doushouqi.redWins") : t("game.doushouqi.blueWins");
      if (s.winReason === "den") return `${base}（${t("game.doushouqi.reasonDen")}）`;
      if (s.winReason === "capture") return `${base}（${t("game.doushouqi.reasonCapture")}）`;
      if (s.winReason === "stalemate") return `${base}（${t("game.doushouqi.reasonStalemate")}）`;
      return base;
    }
    if (s.status === "draw") return t("game.status.draw");
    return s.turn === "r" ? t("game.doushouqi.redTurn") : t("game.doushouqi.blueTurn");
  }

  function buildMeta(s: DoushouqiState) {
    const engineName = aiEngine === "katago" && nnLoaded ? "KataGo" : "AI";
    const modeStr = s.mode === "ai" ? `${engineName} (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.doushouqi.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${s.moveLog.length}`,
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
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    if (searchAbort) {
      searchAbort.abort();
      searchAbort = null;
    }
    aiThinking = false;
    analyzing = false;
    aiPlayoutText = "";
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
    cacheStatus = await checkDoushouqiKataGoCacheStatus();
  }

  async function handleLoadKataGo() {
    if (nnLoading) return;
    nnError = null;
    nnLoading = true;
    const ac = new AbortController();
    loadAbort = ac;
    try {
      const info = await loadDoushouqiKataGoModel((p) => {
        nnProgress = p;
      }, ac.signal);
      nnLoaded = true;
      nnBackend = info.backend;
      aiEngine = "katago";
      await refreshCacheStatus();
      maybeTriggerAi();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        nnError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (loadAbort === ac) loadAbort = null;
      nnLoading = false;
    }
  }

  async function handleDeepAnalyze() {
    if (!nnLoaded || aiThinking || analyzing || game.status !== "playing") return;
    cancelAi();
    nnError = null;
    analyzing = true;
    const ac = new AbortController();
    searchAbort = ac;
    try {
      const snap = $state.snapshot(game);
      const visits = nnBackend === "webgpu" ? 64 : 20;
      const res = await searchDoushouqiKataGoMove(
        snap.board,
        snap.turn,
        snap.halfMoveClock,
        snap.positionCounts,
        {
          visits,
          moveNum: snap.moveLog.length,
          signal: ac.signal,
          onPlayout: (done, total) => {
            aiPlayoutText = `${done}/${total}`;
          },
        },
      );
      if (ac.signal.aborted) return;
      lastWinrateRed = res.winrateRed;
      lastDrawProb = res.drawProb;
      lastCandidates = res.candidates;
      hintMove = res.bestMove;
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        nnError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (searchAbort === ac) searchAbort = null;
      analyzing = false;
      aiPlayoutText = "";
    }
  }

  function playDoushouqiMoveSound(move: DoushouqiMove, next: DoushouqiState) {
    if (next.status === "win") {
      if (next.mode === "ai" && next.winner !== next.playerSide) playLoseSound();
      else playWinSound();
    } else if (next.status === "draw") {
      playDrawSound();
    } else if (move.captured !== undefined) {
      playCaptureSound();
    } else {
      playPieceSound();
    }
  }

  function maybeTriggerAi() {
    cancelAi();
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerSide) return;

    aiThinking = true;
    if (aiEngine === "katago" && nnLoaded) {
      const ac = new AbortController();
      searchAbort = ac;
      aiTimer = setTimeout(async () => {
        aiTimer = null;
        try {
          const snap = $state.snapshot(game);
          const visits = getDoushouqiKataGoVisitsForDifficulty(snap.difficulty, nnBackend);
          const temp = snap.difficulty === "easy" ? 0.85 : 0;
          const res = await searchDoushouqiKataGoMove(
            snap.board,
            snap.turn,
            snap.halfMoveClock,
            snap.positionCounts,
            {
              visits,
              moveNum: snap.moveLog.length,
              temperature: temp,
              signal: ac.signal,
              onPlayout: (done, total) => {
                aiPlayoutText = `${done}/${total}`;
              },
            },
          );
          if (ac.signal.aborted) return;
          lastWinrateRed = res.winrateRed;
          lastDrawProb = res.drawProb;
          lastCandidates = res.candidates;
          hintMove = null;
          aiThinking = false;
          aiPlayoutText = "";
          if (searchAbort === ac) searchAbort = null;
          const next = makeDoushouqiMove(game, res.bestMove);
          game = next;
          playDoushouqiMoveSound(res.bestMove, next);
          scheduleSave(game.status !== "playing");
        } catch (err) {
          if (searchAbort === ac) searchAbort = null;
          aiThinking = false;
          aiPlayoutText = "";
          if (!(err instanceof DOMException && err.name === "AbortError")) {
            nnError = err instanceof Error ? err.message : String(err);
            // Fallback to local engine if neural search fails
            const snap = $state.snapshot(game);
            const fallback = findBestDoushouqiMove(
              snap.board,
              snap.turn,
              snap.difficulty,
              snap.positionCounts,
            );
            if (fallback) {
              const next = makeDoushouqiMove(game, fallback);
              game = next;
              playDoushouqiMoveSound(fallback, next);
              scheduleSave(game.status !== "playing");
            }
          }
        }
      }, 40);
      return;
    }

    aiTimer = setTimeout(() => {
      const snap = $state.snapshot(game);
      const best = findBestDoushouqiMove(snap.board, snap.turn, snap.difficulty, snap.positionCounts);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        hintMove = null;
        const next = makeDoushouqiMove(game, best);
        game = next;
        playDoushouqiMoveSound(best, next);
        scheduleSave(game.status !== "playing");
      }
    }, 80);
  }

  function startNewGame(
    mode: DoushouqiMode = game.mode,
    difficulty: DoushouqiDifficulty = game.difficulty,
    playerSide: DoushouqiSide = game.playerSide,
  ) {
    cancelAi();
    selected = null;
    hintMove = null;
    lastWinrateRed = null;
    lastDrawProb = null;
    lastCandidates = [];
    flipped = mode === "ai" && playerSide === "b";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewDoushouqi(mode, difficulty, playerSide);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handleCellClick(r: number, c: number) {
    if (!isHumanTurn()) return;

    if (selected) {
      const move = targetMap.get(`${r},${c}`);
      if (move) {
        const next = makeDoushouqiMove(game, move);
        game = next;
        selected = null;
        hintMove = null;
        lastCandidates = [];
        playDoushouqiMoveSound(move, next);
        scheduleSave(game.status !== "playing");
        maybeTriggerAi();
        return;
      }
    }

    const piece = game.board[r][c];
    if (piece && piece.side === game.turn) {
      if (selected && selected[0] === r && selected[1] === c) {
        selected = null;
      } else {
        selected = [r, c];
        playSelectSound();
      }
    } else {
      selected = null;
    }
  }

  function handleUndo() {
    cancelAi();
    selected = null;
    hintMove = null;
    lastCandidates = [];
    const steps = game.mode === "ai" && game.turn === game.playerSide && game.history.length >= 2 ? 2 : 1;
    game = undoDoushouqiMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewDoushouqi("ai", "medium", "r"),
      isValidDoushouqiState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    flipped = game.mode === "ai" && game.playerSide === "b";
    initialized = true;
    if (!loaded.restored) scheduleSave(true);

    const existing = getLoadedDoushouqiKataGoInfo();
    if (existing) {
      nnLoaded = true;
      nnBackend = existing.backend;
      aiEngine = "katago";
    }
    await refreshCacheStatus();
    if (!nnLoaded && cacheStatus?.cached) {
      void handleLoadKataGo();
    } else {
      maybeTriggerAi();
    }
  });

  onDestroy(() => {
    cancelAi();
    cancelModelLoad();
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });

  // Board SVG geometry (7 cols x 9 rows)
  const CELL = 64;
  const PAD_X = 28;
  const PAD_Y = 26;
  const BOARD_W = CELL * COLS;
  const BOARD_H = CELL * ROWS;
  const W = PAD_X * 2 + BOARD_W;
  const H = PAD_Y * 2 + BOARD_H;

  function cellX(c: number): number {
    return PAD_X + (flipped ? COLS - 1 - c : c) * CELL;
  }
  function cellY(r: number): number {
    return PAD_Y + (flipped ? ROWS - 1 - r : r) * CELL;
  }

  function sideLabel(side: DoushouqiSide): string {
    return side === "r" ? t("game.doushouqi.redLabel") : t("game.doushouqi.blueLabel");
  }
</script>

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
            game.difficulty = (e.currentTarget as HTMLSelectElement).value as DoushouqiDifficulty;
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
          {game.playerSide === "r" ? t("game.doushouqi.playRed") : t("game.doushouqi.playBlue")}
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

  <!-- Neural Network AI Bar (KataGo-AnimalChess ONNX WebGPU / WASM) -->
  <div class="panel nn-bar">
    <div class="nn-left">
      <span class="nn-badge" class:nn-active={aiEngine === "katago" && nnLoaded}>
        {aiEngine === "katago" && nnLoaded
          ? `KataGo NN · ${nnBackend === "webgpu" ? "WebGPU" : "WASM"}`
          : t("game.doushouqi.engineLocal")}
      </span>
      <span class="nn-desc">
        {#if nnLoading && nnProgress}
          {nnProgress.phase === "initializing"
            ? t("game.doushouqi.nnInitializing")
            : `${t("game.doushouqi.nnDownloading")} ${nnProgress.currentFile} (${nnProgress.percent}% · ${formatBytes(nnProgress.loadedBytes)}/${formatBytes(nnProgress.totalBytes)})`}
        {:else if nnLoaded}
          {t("game.doushouqi.nnReadyDesc")}
        {:else}
          {t("game.doushouqi.nnPromoDesc")}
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
          class="btn btn-sm {aiEngine === 'katago' ? 'btn-primary' : ''}"
          onclick={() => {
            aiEngine = aiEngine === "katago" ? "local" : "katago";
            maybeTriggerAi();
          }}
        >
          {aiEngine === "katago" ? t("game.doushouqi.useKataGo") : t("game.doushouqi.useLocal")}
        </button>
        <button
          type="button"
          class="btn btn-sm nn-analyze-btn"
          onclick={() => void handleDeepAnalyze()}
          disabled={aiThinking || analyzing || game.status !== "playing"}
        >
          {t("game.doushouqi.deepAnalyze")}
        </button>
      {:else}
        <button type="button" class="btn btn-sm btn-primary" onclick={() => void handleLoadKataGo()}>
          {cacheStatus?.cached ? t("game.doushouqi.enableKataGo") : t("game.doushouqi.loadKataGo")}
        </button>
      {/if}
    </div>

    {#if nnLoading && nnProgress}
      <div class="progress-track">
        <div class="progress-fill" style="width: {nnProgress.percent}%"></div>
      </div>
    {/if}
  </div>

  {#if nnError}
    <div class="panel error-banner">
      <span>{t("game.doushouqi.nnError")}: {nnError}</span>
      <button type="button" class="btn btn-sm" onclick={() => (nnError = null)}>×</button>
    </div>
  {/if}

  <div class="dsq-layout">
    <div class="panel board-panel">
      <div class="status-bar">
        <span class="turn-indicator" class:is-win={game.status === "win"}>
          {#if aiThinking}
            {t("game.aiThinking")}{aiPlayoutText ? ` (${aiPlayoutText})` : ""}
          {:else if analyzing}
            {t("game.doushouqi.analyzing")}{aiPlayoutText ? ` (${aiPlayoutText})` : ""}
          {:else}
            {statusSummary(game)}
          {/if}
        </span>
        <span class="move-count">{t("game.moves")}: {game.moveLog.length}</span>
      </div>

      {#if nnLoaded}
        {@const hasEval = lastWinrateRed !== null}
        {@const redPct = hasEval ? Math.round(lastWinrateRed! * 100) : 50}
        {@const bluePct = 100 - redPct}
        <div class="winrate-wrap" class:is-idle={!hasEval}>
          <div class="winrate-labels">
            <span class="wr-red">{t("game.doushouqi.redLabel")} {hasEval ? `${redPct}%` : "--"}</span>
            <span class="wr-draw">
              {t("game.doushouqi.drawRate")} {lastDrawProb !== null ? `${Math.round(lastDrawProb * 100)}%` : "--"}
            </span>
            <span class="wr-blue">{t("game.doushouqi.blueLabel")} {hasEval ? `${bluePct}%` : "--"}</span>
          </div>
          <div class="winrate-bar">
            <div class="winrate-fill-red" style="width: {redPct}%"></div>
          </div>
        </div>
      {/if}

      <!-- Top player info & captured enemy pieces -->
      <div class="side-tray" class:active-turn={game.turn === topSide && game.status === "playing"}>
        <span class="side-badge" class:red={topSide === "r"} class:blue={topSide === "b"}>
          {sideLabel(topSide)}
        </span>
        <div class="captured-list">
          {#if topCaptured.length === 0}
            <span class="captured-empty">{t("game.doushouqi.noCaptures")}</span>
          {:else}
            {#each topCaptured as rank}
              <span class="captured-chip" class:red={topSide === "b"} class:blue={topSide === "r"}>
                {getAnimalLabel(rank)}
              </span>
            {/each}
          {/if}
        </div>
      </div>

      <!-- 7x9 Dou Shou Qi Board SVG -->
      <svg class="dsq-svg" viewBox="0 0 {W} {H}" role="img" aria-label={t("tool.doushouqi.name")}>
        <!-- Outer wooden frame -->
        <rect x="0" y="0" width={W} height={H} rx="12" fill="#c9a573" stroke="#6d4722" stroke-width="3.5" />

        <!-- Board surface -->
        <rect
          x={PAD_X}
          y={PAD_Y}
          width={BOARD_W}
          height={BOARD_H}
          fill="#d9e4be"
          stroke="#4d3b22"
          stroke-width="2"
        />

        <!-- Column coordinates (A..G) -->
        {#each Array(COLS) as _, idx}
          {@const colIdx = flipped ? COLS - 1 - idx : idx}
          <text
            x={PAD_X + idx * CELL + CELL / 2}
            y={PAD_Y - 8}
            text-anchor="middle"
            font-size="12"
            font-weight="600"
            fill="#4d3319"
          >
            {COL_LABELS[colIdx]}
          </text>
          <text
            x={PAD_X + idx * CELL + CELL / 2}
            y={PAD_Y + BOARD_H + 17}
            text-anchor="middle"
            font-size="12"
            font-weight="600"
            fill="#4d3319"
          >
            {COL_LABELS[colIdx]}
          </text>
        {/each}

        <!-- Row coordinates (9..1) -->
        {#each Array(ROWS) as _, idx}
          {@const rowNum = flipped ? idx + 1 : ROWS - idx}
          <text
            x={PAD_X - 13}
            y={PAD_Y + idx * CELL + CELL / 2 + 4}
            text-anchor="middle"
            font-size="12"
            font-weight="600"
            fill="#4d3319"
          >
            {rowNum}
          </text>
          <text
            x={PAD_X + BOARD_W + 13}
            y={PAD_Y + idx * CELL + CELL / 2 + 4}
            text-anchor="middle"
            font-size="12"
            font-weight="600"
            fill="#4d3319"
          >
            {rowNum}
          </text>
        {/each}

        <!-- Terrain cells -->
        {#each Array(ROWS) as _, r}
          {#each Array(COLS) as _, c}
            {@const x = cellX(c)}
            {@const y = cellY(r)}
            {@const cx = x + CELL / 2}
            {@const cy = y + CELL / 2}
            {@const river = isRiver(r, c)}
            {@const denOwner = getDenOwner(r, c)}
            {@const trapOwner = getTrapOwner(r, c)}

            {#if river}
              <rect {x} {y} width={CELL} height={CELL} fill="#60b5e8" stroke="#2f7ca8" stroke-width="0.9" />
              <!-- Subtle water wave motif -->
              <path
                d="M {x + 10} {cy - 8} Q {x + 21} {cy - 13} {cx} {cy - 8} T {x + CELL - 10} {cy - 8}"
                fill="none"
                stroke="rgba(255,255,255,0.45)"
                stroke-width="1.6"
                stroke-linecap="round"
              />
              <path
                d="M {x + 12} {cy + 10} Q {x + 22} {cy + 5} {cx} {cy + 10} T {x + CELL - 12} {cy + 10}"
                fill="none"
                stroke="rgba(255,255,255,0.38)"
                stroke-width="1.6"
                stroke-linecap="round"
              />
            {:else if denOwner}
              <rect
                {x}
                {y}
                width={CELL}
                height={CELL}
                fill={denOwner === "r" ? "#f9d6d0" : "#cfe0f9"}
                stroke="#4d3b22"
                stroke-width="1"
              />
              <rect
                x={x + 5}
                y={y + 5}
                width={CELL - 10}
                height={CELL - 10}
                rx="8"
                fill="none"
                stroke={denOwner === "r" ? "#b91c1c" : "#1d4ed8"}
                stroke-width="2"
                stroke-dasharray="4 3"
              />
              <text
                x={cx}
                y={cy + 6}
                text-anchor="middle"
                font-size="16"
                font-weight="700"
                font-family="serif"
                fill={denOwner === "r" ? "rgba(185, 28, 28, 0.72)" : "rgba(29, 78, 216, 0.72)"}
              >
                {t("game.doushouqi.den")}
              </text>
            {:else if trapOwner}
              <rect
                {x}
                {y}
                width={CELL}
                height={CELL}
                fill={trapOwner === "r" ? "#f3e2c4" : "#dde7f3"}
                stroke="#4d3b22"
                stroke-width="1"
              />
              <polygon
                points="{cx},{y + 7} {x + CELL - 7},{cy} {cx},{y + CELL - 7} {x + 7},{cy}"
                fill="none"
                stroke={trapOwner === "r" ? "rgba(185, 28, 28, 0.42)" : "rgba(29, 78, 216, 0.42)"}
                stroke-width="1.4"
              />
              <text
                x={cx}
                y={cy + 5}
                text-anchor="middle"
                font-size="13.5"
                font-weight="600"
                font-family="serif"
                fill={trapOwner === "r" ? "rgba(153, 27, 27, 0.65)" : "rgba(30, 64, 175, 0.65)"}
              >
                {t("game.doushouqi.trap")}
              </text>
            {:else}
              <rect
                {x}
                {y}
                width={CELL}
                height={CELL}
                fill={(r + c) % 2 === 0 ? "#dde7c6" : "#d3dfb9"}
                stroke="#7f8b67"
                stroke-width="0.9"
              />
            {/if}
          {/each}
        {/each}

        <!-- River labels (小河) -->
        {#each [1.5, 4.5] as riverColMid}
          {@const rx = PAD_X + (flipped ? COLS - 1 - riverColMid : riverColMid) * CELL + CELL / 2}
          {@const ry = PAD_Y + 4 * CELL + CELL / 2}
          <text
            x={rx}
            y={ry + 6}
            text-anchor="middle"
            font-size="18"
            font-weight="700"
            font-family="serif"
            letter-spacing="4"
            fill="rgba(255, 255, 255, 0.55)"
            pointer-events="none"
          >
            {t("game.doushouqi.river")}
          </text>
        {/each}

        <!-- Outer board border crisp line -->
        <rect
          x={PAD_X}
          y={PAD_Y}
          width={BOARD_W}
          height={BOARD_H}
          fill="none"
          stroke="#4d3b22"
          stroke-width="2"
          pointer-events="none"
        />

        <!-- AI hint move indicator -->
        {#if hintMove}
          {@const fx = cellX(hintMove.from[1]) + CELL / 2}
          {@const fy = cellY(hintMove.from[0]) + CELL / 2}
          {@const tx = cellX(hintMove.to[1]) + CELL / 2}
          {@const ty = cellY(hintMove.to[0]) + CELL / 2}
          <line
            x1={fx}
            y1={fy}
            x2={tx}
            y2={ty}
            stroke="#16a34a"
            stroke-width="4"
            stroke-dasharray="7 4"
            stroke-linecap="round"
            pointer-events="none"
          />
          <circle cx={tx} cy={ty} r="10" fill="rgba(22, 163, 74, 0.35)" stroke="#16a34a" stroke-width="2.5" pointer-events="none" />
        {/if}

        <!-- Last jump arc indicator -->
        {#if game.lastMove?.isJump}
          {@const fx = cellX(game.lastMove.from[1]) + CELL / 2}
          {@const fy = cellY(game.lastMove.from[0]) + CELL / 2}
          {@const tx = cellX(game.lastMove.to[1]) + CELL / 2}
          {@const ty = cellY(game.lastMove.to[0]) + CELL / 2}
          <line
            x1={fx}
            y1={fy}
            x2={tx}
            y2={ty}
            stroke="rgba(234, 88, 12, 0.65)"
            stroke-width="3"
            stroke-dasharray="6 4"
            pointer-events="none"
          />
        {/if}

        <!-- Interactive cells, highlights & pieces -->
        {#each Array(ROWS) as _, r}
          {#each Array(COLS) as _, c}
            {@const x = cellX(c)}
            {@const y = cellY(r)}
            {@const cx = x + CELL / 2}
            {@const cy = y + CELL / 2}
            {@const piece = game.board[r][c]}
            {@const isSel = selected && selected[0] === r && selected[1] === c}
            {@const targetMove = targetMap.get(`${r},${c}`)}
            {@const isLastFrom = game.lastMove && game.lastMove.from[0] === r && game.lastMove.from[1] === c}
            {@const isLastTo = game.lastMove && game.lastMove.to[0] === r && game.lastMove.to[1] === c}
            {@const trapOwner = getTrapOwner(r, c)}
            {@const isTrapped = piece !== null && trapOwner !== null && trapOwner !== piece.side}
            {@const denOwner = getDenOwner(r, c)}
            {@const isWinningTarget = targetMove !== undefined && denOwner !== null && denOwner !== game.turn}

            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <g class="cell-group" onclick={() => handleCellClick(r, c)}>
              {#if isLastFrom || isLastTo}
                <rect
                  x={x + 1.5}
                  y={y + 1.5}
                  width={CELL - 3}
                  height={CELL - 3}
                  fill={isLastTo ? "rgba(234, 179, 8, 0.34)" : "rgba(234, 179, 8, 0.18)"}
                />
              {/if}

              {#if isSel}
                <rect
                  x={x + 1.5}
                  y={y + 1.5}
                  width={CELL - 3}
                  height={CELL - 3}
                  fill="rgba(250, 204, 21, 0.42)"
                />
              {/if}

              <!-- Transparent hit area -->
              <rect {x} {y} width={CELL} height={CELL} fill="transparent" />

              {#if piece}
                {@const isRed = piece.side === "r"}
                <!-- Drop shadow -->
                <circle cx={cx} cy={cy + 2.5} r="24.5" fill="rgba(0,0,0,0.22)" />
                <!-- Piece body -->
                <circle
                  {cx}
                  {cy}
                  r="24.5"
                  fill={isRed ? "#fff5f5" : "#f0f7ff"}
                  stroke={isSel ? "#eab308" : isRed ? "#b91c1c" : "#1d4ed8"}
                  stroke-width={isSel ? "3.4" : "2.6"}
                />
                <!-- Inner decorative ring (dashed if weakened in enemy trap) -->
                <circle
                  {cx}
                  {cy}
                  r="20.5"
                  fill="none"
                  stroke={isTrapped ? "#ea580c" : isRed ? "rgba(185, 28, 28, 0.35)" : "rgba(29, 78, 216, 0.35)"}
                  stroke-width={isTrapped ? "1.8" : "1.1"}
                  stroke-dasharray={isTrapped ? "3 2.5" : undefined}
                />
                <!-- Animal character -->
                <text
                  x={cx}
                  y={cy + 8.5}
                  text-anchor="middle"
                  font-size="25"
                  font-weight="700"
                  font-family="serif"
                  fill={isRed ? "#b91c1c" : "#1d4ed8"}
                >
                  {getAnimalLabel(piece.rank)}
                </text>
                <!-- Rank number badge (shows 0 when weakened in enemy trap) -->
                <circle
                  cx={cx + 16.5}
                  cy={cy + 16.5}
                  r="8.5"
                  fill={isTrapped ? "#ea580c" : isRed ? "#b91c1c" : "#1d4ed8"}
                  stroke="#fff"
                  stroke-width="1.2"
                />
                <text
                  x={cx + 16.5}
                  y={cy + 20.2}
                  text-anchor="middle"
                  font-size="10.5"
                  font-weight="700"
                  fill="#ffffff"
                >
                  {isTrapped ? "0" : piece.rank}
                </text>
              {/if}

              {#if targetMove}
                {#if isWinningTarget}
                  <rect
                    x={x + 3}
                    y={y + 3}
                    width={CELL - 6}
                    height={CELL - 6}
                    rx="7"
                    fill="rgba(234, 179, 8, 0.25)"
                    stroke="#ca8a04"
                    stroke-width="3.2"
                  />
                {:else if piece}
                  <circle
                    {cx}
                    {cy}
                    r="27"
                    fill="none"
                    stroke="#16a34a"
                    stroke-width="3.2"
                  />
                {:else}
                  <circle
                    {cx}
                    {cy}
                    r={targetMove.isJump ? 10 : 8.5}
                    fill={targetMove.isJump ? "rgba(234, 88, 12, 0.78)" : "rgba(22, 163, 74, 0.78)"}
                    stroke="#ffffff"
                    stroke-width="1.5"
                  />
                {/if}
              {/if}
            </g>
          {/each}
        {/each}
      </svg>

      <!-- Bottom player info & captured enemy pieces -->
      <div class="side-tray" class:active-turn={game.turn === bottomSide && game.status === "playing"}>
        <span class="side-badge" class:red={bottomSide === "r"} class:blue={bottomSide === "b"}>
          {sideLabel(bottomSide)}
        </span>
        <div class="captured-list">
          {#if bottomCaptured.length === 0}
            <span class="captured-empty">{t("game.doushouqi.noCaptures")}</span>
          {:else}
            {#each bottomCaptured as rank}
              <span class="captured-chip" class:red={bottomSide === "b"} class:blue={bottomSide === "r"}>
                {getAnimalLabel(rank)}
              </span>
            {/each}
          {/if}
        </div>
      </div>
    </div>

    <div class="side-column">
      {#if lastCandidates.length > 0 && nnLoaded}
        <div class="panel candidates-panel">
          <div class="log-title">{t("game.doushouqi.topMoves")} (KataGo)</div>
          <div class="candidate-list mono">
            {#each lastCandidates.slice(0, 4) as cand, idx}
              {@const piece = game.board[cand.move.from[0]][cand.move.from[1]]}
              <div class="candidate-row" class:is-top={idx === 0}>
                <span class="cand-move">
                  {piece ? formatMoveNotation(piece, cand.move) : `${COL_LABELS[cand.move.from[1]]}${ROWS - cand.move.from[0]}→${COL_LABELS[cand.move.to[1]]}${ROWS - cand.move.to[0]}`}
                </span>
                <span class="cand-meta">
                  {Math.round(cand.winrateRed * 100)}% · {cand.visits}v
                </span>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <div class="panel rules-panel">
        <div class="log-title">{t("game.doushouqi.rulesTitle")}</div>
        <div class="rank-chain">象(8) &gt; 狮(7) &gt; 虎(6) &gt; 豹(5) &gt; 狼(4) &gt; 狗(3) &gt; 猫(2) &gt; 鼠(1) &gt; 象(8)</div>
        <ul class="rules-list">
          <li>{t("game.doushouqi.rule1")}</li>
          <li>{t("game.doushouqi.rule2")}</li>
          <li>{t("game.doushouqi.rule3")}</li>
          <li>{t("game.doushouqi.rule4")}</li>
        </ul>
      </div>

      <div class="panel log-panel">
        <div class="log-title">{t("game.moveHistory")}</div>
        {#if game.moveLog.length === 0}
          <p class="log-empty">{t("game.noMovesYet")}</p>
        {:else}
          <div class="move-list mono">
            {#each Array(Math.ceil(game.moveLog.length / 2)) as _, idx}
              <div class="move-row">
                <span class="move-num">{idx + 1}.</span>
                <span>{game.moveLog[idx * 2] ?? ""}</span>
                <span>{game.moveLog[idx * 2 + 1] ?? ""}</span>
              </div>
            {/each}
          </div>
        {/if}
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

  .select-sm {
    width: auto;
    padding: 4px 8px;
    font-size: 13px;
  }

  .dsq-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 14px;
    align-items: start;
  }

  @media (max-width: 860px) {
    .dsq-layout {
      grid-template-columns: 1fr;
    }
  }

  .board-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }

  .status-bar {
    width: 100%;
    max-width: 504px;
    min-height: 22px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13.5px;
    font-weight: 600;
  }

  .turn-indicator {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .turn-indicator.is-win {
    color: var(--accent);
  }

  .move-count {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
    white-space: nowrap;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }

  .side-tray {
    width: 100%;
    max-width: 504px;
    height: 42px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 0 12px;
    border-radius: 8px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    flex-wrap: nowrap;
    overflow: hidden;
  }

  .side-tray.active-turn {
    border-color: var(--accent);
  }

  .side-badge {
    font-size: 12.5px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .side-badge.red {
    background: rgba(185, 28, 28, 0.12);
    color: #b91c1c;
  }

  .side-badge.blue {
    background: rgba(29, 78, 216, 0.12);
    color: #1d4ed8;
  }

  .captured-list {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: nowrap;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .captured-list::-webkit-scrollbar {
    display: none;
  }

  .captured-empty {
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .captured-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    flex-shrink: 0;
    border-radius: 999px;
    font-family: serif;
    font-size: 14px;
    font-weight: 700;
    border: 1.5px solid;
  }

  .captured-chip.red {
    background: #fff5f5;
    border-color: #b91c1c;
    color: #b91c1c;
  }

  .captured-chip.blue {
    background: #f0f7ff;
    border-color: #1d4ed8;
    color: #1d4ed8;
  }

  .dsq-svg {
    width: min(100%, 504px);
    height: auto;
    user-select: none;
  }

  .cell-group {
    cursor: pointer;
  }

  .side-column {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .rules-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .rank-chain {
    font-size: 12px;
    font-weight: 600;
    color: var(--text);
    background: var(--bg-subtle);
    padding: 6px 8px;
    border-radius: 6px;
    line-height: 1.5;
  }

  .rules-list {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.45;
  }

  .log-panel {
    max-height: 440px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .log-title {
    font-weight: 600;
    font-size: 13.5px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 6px;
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
    gap: 4px;
    font-size: 12px;
  }

  .move-row {
    display: grid;
    grid-template-columns: 28px 1fr 1fr;
    gap: 4px;
    padding: 2px 4px;
    border-radius: 4px;
  }

  .move-row:nth-child(odd) {
    background: var(--bg-subtle);
  }

  .move-num {
    color: var(--text-muted);
  }

  .nn-bar {
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 14px;
    flex-wrap: wrap;
  }

  .nn-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .nn-badge {
    font-size: 12px;
    font-weight: 700;
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-muted);
    white-space: nowrap;
  }

  .nn-badge.nn-active {
    background: rgba(37, 99, 235, 0.14);
    border-color: var(--accent);
    color: var(--accent);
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

  .nn-analyze-btn {
    white-space: nowrap;
  }

  .progress-track {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 3px;
    background: var(--bg-subtle);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--accent);
    transition: width 0.15s ease;
  }

  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-color: #ef4444;
    color: #dc2626;
    font-size: 12.5px;
  }

  .winrate-wrap {
    width: 100%;
    max-width: 504px;
    height: 28px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
  }

  .winrate-wrap.is-idle .winrate-bar {
    background: var(--border);
  }

  .winrate-wrap.is-idle .winrate-fill-red {
    background: var(--border);
  }

  .winrate-labels {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    height: 17px;
    line-height: 17px;
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .wr-red {
    color: #b91c1c;
  }

  .wr-blue {
    color: #1d4ed8;
  }

  .wr-draw {
    color: var(--text-muted);
    font-weight: 500;
  }

  .winrate-bar {
    width: 100%;
    height: 7px;
    border-radius: 999px;
    background: #1d4ed8;
    overflow: hidden;
  }

  .winrate-fill-red {
    height: 100%;
    background: #dc2626;
    transition: width 0.25s ease;
  }

  .candidates-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .candidate-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
  }

  .candidate-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 6px;
    border-radius: 5px;
    background: var(--bg-subtle);
  }

  .candidate-row.is-top {
    border: 1px solid rgba(22, 163, 74, 0.45);
    font-weight: 600;
  }

  .cand-meta {
    color: var(--text-muted);
    font-size: 11.5px;
  }
</style>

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
    createNewXiangqi,
    findBestXiangqiMove,
    getLegalXiangqiMoves,
    getXiangqiLabel,
    isValidXiangqiState,
    makeXiangqiMove,
    undoXiangqiMove,
    type XiangqiDifficulty,
    type XiangqiMode,
    type XiangqiMove,
    type XiangqiSide,
    type XiangqiState,
  } from "./engine";

  const TOOL_ID = "xiangqi" as const;

  let game = $state<XiangqiState>(createNewXiangqi("ai", "medium", "r"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<[number, number] | null>(null);
  let flipped = $state(false);
  let aiThinking = $state(false);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;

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

  function statusSummary(s: XiangqiState): string {
    if (s.status === "win") {
      return s.winner === "r" ? t("game.xiangqi.redWins") : t("game.xiangqi.blackWins");
    }
    if (s.status === "draw") return t("game.status.draw");
    return s.turn === "r" ? t("game.xiangqi.redTurn") : t("game.xiangqi.blackTurn");
  }

  function buildMeta(s: XiangqiState) {
    const modeStr = s.mode === "ai" ? `AI (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.xiangqi.name")} · ${modeStr} · ${statusSummary(s)}`,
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
    aiThinking = false;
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
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerSide) return;

    aiThinking = true;
    aiTimer = setTimeout(() => {
      const snap = $state.snapshot(game);
      const best = findBestXiangqiMove(snap.board, snap.turn, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        const next = makeXiangqiMove(game, best);
        game = next;
        playXiangqiMoveSound(best, next);
        scheduleSave(game.status !== "playing");
      }
    }, 80);
  }

  function startNewGame(
    mode: XiangqiMode = game.mode,
    difficulty: XiangqiDifficulty = game.difficulty,
    playerSide: XiangqiSide = game.playerSide,
  ) {
    cancelAi();
    selected = null;
    flipped = mode === "ai" && playerSide === "b";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewXiangqi(mode, difficulty, playerSide);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handlePointClick(r: number, c: number) {
    if (aiThinking || game.status !== "playing") return;
    if (game.mode === "ai" && game.turn !== game.playerSide) return;

    if (selected) {
      const move = targetMap.get(`${r},${c}`);
      if (move) {
        const next = makeXiangqiMove(game, move);
        game = next;
        selected = null;
        playXiangqiMoveSound(move, next);
        scheduleSave(game.status !== "playing");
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
    cancelAi();
    selected = null;
    const steps = game.mode === "ai" && game.turn === game.playerSide && game.history.length >= 2 ? 2 : 1;
    game = undoXiangqiMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  onMount(async () => {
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
    cancelAi();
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

  <div class="xq-layout">
    <div class="panel board-panel">
      <div class="status-bar">
        <span class="turn-indicator" class:in-check={game.inCheck}>
          {#if aiThinking}
            {t("game.aiThinking")}
          {:else}
            {statusSummary(game)}
            {#if game.inCheck && game.status === "playing"}
              · {t("game.xiangqi.check")}
            {/if}
          {/if}
        </span>
        <span class="move-count">{t("game.moves")}: {game.moveLog.length}</span>
      </div>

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
            <g class="point-group" onclick={() => handlePointClick(r, c)}>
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

  .xq-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 240px;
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

  .log-panel {
    max-height: 580px;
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
    font-size: 12.5px;
  }

  .move-row {
    display: grid;
    grid-template-columns: 30px 1fr 1fr;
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
</style>

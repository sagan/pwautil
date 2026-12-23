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
    playPromoteSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createNewChess,
    findBestChessMove,
    getChessSymbol,
    getLegalMoves,
    isValidChessState,
    makeChessMove,
    undoChessMove,
    type ChessColor,
    type ChessDifficulty,
    type ChessMode,
    type ChessMove,
    type ChessPieceType,
    type ChessState,
  } from "./engine";

  const TOOL_ID = "chess" as const;

  let game = $state<ChessState>(createNewChess("ai", "medium", "w"));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<[number, number] | null>(null);
  let pendingPromo = $state<{ from: [number, number]; to: [number, number] } | null>(null);
  let flipped = $state(false);
  let aiThinking = $state(false);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;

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

  function buildMeta(s: ChessState) {
    const modeStr = s.mode === "ai" ? `AI (${diffLabel(s.difficulty)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.chess.name")} · ${modeStr} · ${statusSummary(s)}`,
      inputPreview: `${t("game.moves")}: ${s.moveLog.length} | ${s.mode === "ai" ? (s.playerColor === "w" ? t("game.chess.playWhite") : t("game.chess.playBlack")) : t("game.mode.pvp")}`,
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
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    aiThinking = false;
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
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerColor) return;

    aiThinking = true;
    aiTimer = setTimeout(() => {
      const snap = $state.snapshot(game);
      const best = findBestChessMove(snap, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        const next = makeChessMove(game, best);
        game = next;
        playChessMoveSound(best, next);
        scheduleSave(game.status !== "playing");
      }
    }, 80);
  }

  function startNewGame(
    mode: ChessMode = game.mode,
    difficulty: ChessDifficulty = game.difficulty,
    playerColor: ChessColor = game.playerColor,
  ) {
    cancelAi();
    selected = null;
    pendingPromo = null;
    flipped = mode === "ai" && playerColor === "b";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewChess(mode, difficulty, playerColor);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function handleSquareClick(r: number, c: number) {
    if (aiThinking || game.status !== "playing") return;
    if (game.mode === "ai" && game.turn !== game.playerColor) return;

    if (selected) {
      const candidates = selectedTargets.get(`${r},${c}`);
      if (candidates && candidates.length > 0) {
        if (candidates.some((m) => m.promotion)) {
          pendingPromo = { from: selected, to: [r, c] };
          return;
        }
        const next = makeChessMove(game, candidates[0]);
        game = next;
        selected = null;
        playChessMoveSound(candidates[0], next);
        scheduleSave(game.status !== "playing");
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
      const next = makeChessMove(game, match);
      game = next;
      playChessMoveSound(match, next);
      scheduleSave(game.status !== "playing");
      maybeTriggerAi();
    }
  }

  function handleUndo() {
    cancelAi();
    selected = null;
    pendingPromo = null;
    const steps = game.mode === "ai" && game.turn === game.playerColor && game.history.length >= 2 ? 2 : 1;
    game = undoChessMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  function handleDifficultyChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value as ChessDifficulty;
    game.difficulty = val;
    scheduleSave();
  }

  onMount(async () => {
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
    cancelAi();
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });

  const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
</script>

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

  <div class="chess-layout">
    <div class="panel board-panel">
      <div class="status-bar">
        <span class="turn-indicator" class:in-check={game.inCheck}>
          {#if aiThinking}
            {t("game.aiThinking")}
          {:else}
            {statusSummary(game)}
            {#if game.inCheck && game.status === "playing"}
              · {t("game.chess.check")}
            {/if}
          {/if}
        </span>
        <span class="move-count">{t("game.moves")}: {game.moveLog.length}</span>
      </div>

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
            <button
              type="button"
              class="sq"
              class:light={isLight}
              class:dark={!isLight}
              class:selected={isSel}
              class:last-move={isLast}
              class:checked-king={isCheckedKing}
              onclick={() => handleSquareClick(r, c)}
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

  .chess-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 240px;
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

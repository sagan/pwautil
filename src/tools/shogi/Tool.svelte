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
    HAND_ORDER,
    createNewShogi,
    findBestShogiMove,
    getLegalShogiMoves,
    getShogiHandLabel,
    getShogiLabel,
    getShogiPromotedLabel,
    isValidShogiState,
    makeShogiMove,
    undoShogiMove,
    type ShogiDifficulty,
    type ShogiHandType,
    type ShogiMode,
    type ShogiMove,
    type ShogiSide,
    type ShogiState,
  } from "./engine";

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

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let aiTimer: ReturnType<typeof setTimeout> | null = null;

  let topSide = $derived<ShogiSide>(flipped ? "s" : "g");
  let bottomSide = $derived<ShogiSide>(flipped ? "g" : "s");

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

  function isHumanTurn(): boolean {
    if (aiThinking || game.status !== "playing") return false;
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

  function buildMeta(s: ShogiState) {
    const modeStr = s.mode === "ai" ? `AI (${t(`game.ai.${s.difficulty}`)})` : t("game.mode.pvp");
    return {
      summary: `${t("tool.shogi.name")} · ${modeStr} · ${statusSummary(s)}`,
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
    if (game.mode !== "ai" || game.status !== "playing") return;
    if (game.turn === game.playerSide) return;

    aiThinking = true;
    aiTimer = setTimeout(() => {
      const snap = $state.snapshot(game);
      const best = findBestShogiMove(snap.board, snap.hands, snap.turn, snap.difficulty);
      aiThinking = false;
      aiTimer = null;
      if (best) {
        const next = makeShogiMove(game, best);
        game = next;
        playShogiMoveSound(best, next);
        scheduleSave(game.status !== "playing");
      }
    }, 80);
  }

  function startNewGame(
    mode: ShogiMode = game.mode,
    difficulty: ShogiDifficulty = game.difficulty,
    playerSide: ShogiSide = game.playerSide,
  ) {
    cancelAi();
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    flipped = mode === "ai" && playerSide === "g";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewShogi(mode, difficulty, playerSide);
    scheduleSave(true);
    maybeTriggerAi();
  }

  function commitMove(move: ShogiMove) {
    const next = makeShogiMove(game, move);
    game = next;
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    playShogiMoveSound(move, next);
    scheduleSave(game.status !== "playing");
    maybeTriggerAi();
  }

  function handleHandClick(side: ShogiSide, type: ShogiHandType) {
    if (!isHumanTurn()) return;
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
    cancelAi();
    selectedCell = null;
    selectedHand = null;
    pendingPromo = null;
    const steps = game.mode === "ai" && game.turn === game.playerSide && game.history.length >= 2 ? 2 : 1;
    game = undoShogiMove(game, steps);
    playUndoSound();
    scheduleSave();
  }

  onMount(async () => {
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
    cancelAi();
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

  <div class="shogi-layout">
    <div class="panel board-panel">
      <div class="status-bar">
        <span class="turn-indicator" class:in-check={game.inCheck}>
          {#if aiThinking}
            {t("game.aiThinking")}
          {:else}
            {statusSummary(game)}
            {#if game.inCheck && game.status === "playing"}
              · {t("game.shogi.check")}
            {/if}
          {/if}
        </span>
        <span class="move-count">{t("game.moves")}: {game.moveLog.length}</span>
      </div>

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

  .shogi-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 240px;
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
  }

  .status-bar {
    width: 100%;
    max-width: 556px;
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

  .log-panel {
    max-height: 640px;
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

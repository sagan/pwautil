<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { getRankLabel, getSuitColor, SUIT_SYMBOL } from "../../lib/games/cards";
  import {
    formatDuration,
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import {
    playCardDealSound,
    playCardSound,
    playClearSound,
    playErrorSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    canDealSpiderStock,
    createNewSpider,
    dealSpiderStock,
    findSpiderHint,
    isMovableRun,
    isValidSpiderState,
    moveSpiderCards,
    undoSpider,
    type SpiderHint,
    type SpiderState,
    type SpiderSuitMode,
  } from "./engine";

  const TOOL_ID = "spider-solitaire" as const;

  let game = $state<SpiderState>(createNewSpider(1));
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<{ col: number; index: number } | null>(null);
  let dragSource = $state<{ col: number; index: number } | null>(null);
  let hint = $state<SpiderHint | null>(null);
  let notice = $state("");

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  let dealsLeft = $derived(Math.ceil(game.stock.length / 10));

  function suitModeLabel(mode: SpiderSuitMode): string {
    if (mode === 1) return t("game.spider.suit1");
    if (mode === 2) return t("game.spider.suit2");
    return t("game.spider.suit4");
  }

  function buildMeta(s: SpiderState) {
    const status = s.won ? t("game.status.won") : t("game.status.inProgress");
    return {
      summary: `${t("tool.spider-solitaire.name")} · ${suitModeLabel(s.suitMode)} · ${status}`,
      inputPreview: `${t("game.moves")}: ${s.moves} | ${t("game.score")}: ${s.score} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: `${t("game.spider.completed")}: ${s.completedSuits.length}/8`,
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
    else saveTimer = setTimeout(run, 400);
  }

  function startNewGame(mode: SpiderSuitMode = game.suitMode) {
    selected = null;
    hint = null;
    notice = "";
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewSpider(mode);
    scheduleSave(true);
  }

  function handleColumnClick(colIdx: number, cardIdx: number) {
    notice = "";
    hint = null;
    if (selected) {
      const prevCompleted = game.completedSuits.length;
      const moved = moveSpiderCards(game, selected.col, selected.index, colIdx);
      if (moved) {
        game = moved;
        selected = null;
        if (moved.won) playWinSound();
        else if (moved.completedSuits.length > prevCompleted) playClearSound();
        else playCardSound();
        scheduleSave(moved.won);
        return;
      }
      if (selected.col === colIdx && selected.index === cardIdx) {
        selected = null;
        return;
      }
    }
    const col = game.tableau[colIdx];
    if (cardIdx >= 0 && cardIdx < col.length && isMovableRun(col, cardIdx)) {
      selected = { col: colIdx, index: cardIdx };
      playSelectSound();
    } else {
      selected = null;
    }
  }

  function handleDeal() {
    selected = null;
    hint = null;
    const check = canDealSpiderStock(game);
    if (!check.ok) {
      if (check.reason === "emptyColumn") {
        notice = t("game.spider.fillEmptyFirst");
        playErrorSound();
      }
      return;
    }
    notice = "";
    const prevCompleted = game.completedSuits.length;
    const next = dealSpiderStock(game);
    if (next) {
      game = next;
      if (next.won) playWinSound();
      else if (next.completedSuits.length > prevCompleted) playClearSound();
      else playCardDealSound();
      scheduleSave(next.won);
    }
  }

  function handleUndo() {
    selected = null;
    hint = null;
    notice = "";
    game = undoSpider(game);
    playUndoSound();
    scheduleSave();
  }

  function handleHint() {
    selected = null;
    notice = "";
    hint = findSpiderHint(game);
    if (!hint && game.stock.length > 0) {
      notice = t("game.spider.tryDeal");
    }
  }

  function handleDragStart(e: DragEvent, col: number, index: number) {
    if (!isMovableRun(game.tableau[col], index)) {
      e.preventDefault();
      return;
    }
    dragSource = { col, index };
    selected = { col, index };
    e.dataTransfer?.setData("text/plain", `${col}:${index}`);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }

  function handleDrop(e: DragEvent, toCol: number) {
    e.preventDefault();
    if (dragSource) {
      const prevCompleted = game.completedSuits.length;
      const moved = moveSpiderCards(game, dragSource.col, dragSource.index, toCol);
      if (moved) {
        game = moved;
        selected = null;
        hint = null;
        if (moved.won) playWinSound();
        else if (moved.completedSuits.length > prevCompleted) playClearSound();
        else playCardSound();
        scheduleSave(moved.won);
      }
    }
    dragSource = null;
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewSpider(1),
      isValidSpiderState,
    );
    docId = loaded.docId;
    createdAt = loaded.createdAt;
    game = loaded.state;
    initialized = true;
    if (!loaded.restored) scheduleSave(true);

    tickTimer = setInterval(() => {
      if (!game.won && game.moves > 0) {
        game.elapsedSeconds += 1;
        if (game.elapsedSeconds % 15 === 0) scheduleSave();
      }
    }, 1000);
  });

  onDestroy(() => {
    if (tickTimer) clearInterval(tickTimer);
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });
</script>

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="mode-group">
      {#each [1, 2, 4] as SpiderSuitMode[] as mode}
        <button
          type="button"
          class="btn btn-sm {game.suitMode === mode ? 'btn-primary' : ''}"
          onclick={() => startNewGame(mode)}
        >
          {suitModeLabel(mode)}
        </button>
      {/each}
    </div>

    <div class="stat-pills">
      <span class="stat-pill">{t("game.score")}: <strong>{game.score}</strong></span>
      <span class="stat-pill">{t("game.moves")}: <strong>{game.moves}</strong></span>
      <span class="stat-pill">{t("game.time")}: <strong>{formatDuration(game.elapsedSeconds)}</strong></span>
      <span class="stat-pill">{t("game.spider.completed")}: <strong>{game.completedSuits.length}/8</strong></span>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="action-group">
      <button type="button" class="btn btn-sm" onclick={handleHint} disabled={game.won}>
        {t("game.hint")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button type="button" class="btn btn-sm btn-primary" onclick={() => startNewGame(game.suitMode)}>
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  {#if notice}
    <div class="alert alert-info">{notice}</div>
  {/if}

  {#if game.won}
    <div class="alert alert-success win-banner">
      <strong>{t("game.youWin")}</strong>
      <span>{t("game.score")}: {game.score} · {t("game.moves")}: {game.moves} · {formatDuration(game.elapsedSeconds)}</span>
      <button type="button" class="btn btn-sm btn-primary" onclick={() => startNewGame(game.suitMode)}>
        {t("game.playAgain")}
      </button>
    </div>
  {/if}

  <div class="felt-board">
    <div class="spider-header">
      <div class="completed-area">
        {#each Array(8) as _, idx}
          {@const suit = game.completedSuits[idx]}
          <div class="mini-slot" class:filled={Boolean(suit)}>
            {#if suit}
              <span class="completed-card {getSuitColor(suit)}">K{SUIT_SYMBOL[suit]}</span>
            {:else}
              <span class="empty-dot"></span>
            {/if}
          </div>
        {/each}
      </div>

      <button
        type="button"
        class="deal-btn"
        onclick={handleDeal}
        disabled={dealsLeft === 0 || game.won}
      >
        <span>{t("game.spider.deal")}</span>
        <span class="deal-badge">{dealsLeft}</span>
      </button>
    </div>

    <div class="spider-tableau">
      {#each game.tableau as col, colIdx}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="spider-col"
          class:hint-target={hint?.toCol === colIdx}
          ondragover={(e) => e.preventDefault()}
          ondrop={(e) => handleDrop(e, colIdx)}
          onclick={(e) => {
            if (e.target === e.currentTarget) handleColumnClick(colIdx, -1);
          }}
        >
          {#if col.length === 0}
            <div class="empty-col-slot" onclick={() => handleColumnClick(colIdx, -1)}></div>
          {:else}
            {#each col as card, cardIdx (card.id)}
              {@const prevCards = col.slice(0, cardIdx)}
              {@const upCount = prevCards.filter((c) => c.faceUp).length}
              {@const downCount = prevCards.length - upCount}
              {@const movable = card.faceUp && isMovableRun(col, cardIdx)}
              <div
                class="spider-card {card.faceUp ? getSuitColor(card.suit) : 'face-down'}"
                class:selected={selected?.col === colIdx && cardIdx >= selected.index}
                class:hint-source={hint?.fromCol === colIdx && cardIdx >= hint.fromIndex}
                class:dimmed={card.faceUp && !movable}
                style="top: calc({upCount} * var(--card-step, 23px) + {downCount} * var(--card-down-step, 9px)); z-index: {cardIdx + 1};"
                draggable={movable}
                ondragstart={(e) => handleDragStart(e, colIdx, cardIdx)}
                onclick={(e) => {
                  e.stopPropagation();
                  handleColumnClick(colIdx, cardIdx);
                }}
              >
                {#if card.faceUp}
                  <div class="card-top">
                    <span>{getRankLabel(card.rank)}</span>
                    <span>{SUIT_SYMBOL[card.suit]}</span>
                  </div>
                  <div class="card-mid">{SUIT_SYMBOL[card.suit]}</div>
                {/if}
              </div>
            {/each}
          {/if}
        </div>
      {/each}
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

  .mode-group,
  .action-group,
  .stat-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .stat-pill {
    font-size: 12.5px;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    padding: 4px 9px;
    border-radius: var(--radius-sm);
  }

  .win-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .felt-board {
    background: radial-gradient(circle at 50% 25%, #1a6b42 0%, #114c2f 75%, #0c3822 100%);
    border-radius: var(--radius-lg);
    padding: 16px;
    min-height: 580px;
    user-select: none;
    overflow-x: auto;
  }

  .spider-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
    min-width: 720px;
  }

  .completed-area {
    display: flex;
    gap: 6px;
  }

  .mini-slot {
    width: 44px;
    height: 60px;
    border-radius: 6px;
    border: 1.5px dashed rgba(255, 255, 255, 0.25);
    background: rgba(0, 0, 0, 0.16);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .mini-slot.filled {
    border-style: solid;
    border-color: #cbd5e1;
    background: #fff;
  }

  .completed-card {
    font-weight: 700;
    font-size: 13px;
  }

  .completed-card.red {
    color: #dc2626;
  }

  .completed-card.black {
    color: #0f172a;
  }

  .empty-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.2);
  }

  .deal-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    border-radius: 8px;
    border: 2px solid #e2e8f0;
    background: linear-gradient(135deg, #2563eb, #1d4ed8);
    color: #fff;
    font-weight: 600;
    box-shadow: 0 3px 10px rgba(0, 0, 0, 0.28);
  }

  .deal-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .deal-badge {
    background: rgba(15, 23, 42, 0.45);
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 12px;
  }

  .spider-tableau {
    display: grid;
    grid-template-columns: repeat(10, minmax(64px, 1fr));
    gap: 8px;
    min-width: 720px;
  }

  .spider-col {
    position: relative;
    min-height: 440px;
  }

  .empty-col-slot {
    width: 100%;
    height: 94px;
    border-radius: 7px;
    border: 2px dashed rgba(255, 255, 255, 0.24);
    background: rgba(0, 0, 0, 0.14);
    cursor: pointer;
  }

  .spider-card {
    position: absolute;
    left: 0;
    right: 0;
    height: 94px;
    border-radius: 7px;
    background: #fff;
    border: 1px solid #cbd5e1;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.25);
    padding: 4px 5px;
    display: flex;
    flex-direction: column;
    cursor: pointer;
  }

  .spider-card.red {
    color: #dc2626;
  }

  .spider-card.black {
    color: #0f172a;
  }

  .spider-card.dimmed {
    background: #f1f5f9;
  }

  .spider-card.face-down {
    background: repeating-linear-gradient(
      45deg,
      #1d4ed8,
      #1d4ed8 5px,
      #1e40af 5px,
      #1e40af 10px
    );
    border: 1.5px solid #e2e8f0;
    cursor: default;
  }

  .spider-card.selected {
    box-shadow: 0 0 0 3px #facc15, 0 5px 12px rgba(0, 0, 0, 0.35);
  }

  .spider-card.hint-source {
    box-shadow: 0 0 0 3px #38bdf8, 0 0 12px rgba(56, 189, 248, 0.7);
  }

  .spider-col.hint-target .empty-col-slot,
  .spider-col.hint-target .spider-card:last-child {
    box-shadow: 0 0 0 3px #4ade80, 0 0 12px rgba(74, 222, 128, 0.7);
  }

  .card-top {
    display: flex;
    justify-content: space-between;
    font-size: 13px;
    font-weight: 700;
    line-height: 1;
  }

  .card-mid {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 26px;
    line-height: 1;
  }
</style>

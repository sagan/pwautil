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
    playCardSound,
    playClearSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createNewFreeCell,
    doubleClickFreeCell,
    findFreeCellHint,
    freeCellFoundationCount,
    isValidCascadeRun,
    isValidFreeCellState,
    moveFreeCell,
    undoFreeCell,
    type FreeCellHint,
    type FreeCellSource,
    type FreeCellState,
    type FreeCellTarget,
  } from "./engine";

  const TOOL_ID = "freecell" as const;

  let game = $state<FreeCellState>(createNewFreeCell());
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<FreeCellSource | null>(null);
  let dragSource = $state<FreeCellSource | null>(null);
  let hint = $state<FreeCellHint | null>(null);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  let completedCards = $derived(freeCellFoundationCount(game));

  function buildMeta(s: FreeCellState) {
    const status = s.won ? t("game.status.won") : t("game.status.inProgress");
    return {
      summary: `${t("tool.freecell.name")} · ${status}`,
      inputPreview: `${t("game.moves")}: ${s.moves} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: `${t("game.solitaire.foundation")}: ${freeCellFoundationCount(s)}/52`,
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

  function startNewGame() {
    selected = null;
    hint = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewFreeCell();
    scheduleSave(true);
  }

  function applyNext(next: FreeCellState | null) {
    if (!next) return;
    const prevFound = freeCellFoundationCount(game);
    const nextFound = freeCellFoundationCount(next);
    game = next;
    selected = null;
    hint = null;
    if (next.won) playWinSound();
    else if (nextFound > prevFound) playClearSound();
    else playCardSound();
    scheduleSave(next.won);
  }

  function handleFreeClick(idx: number) {
    hint = null;
    if (selected) {
      const moved = moveFreeCell(game, selected, { zone: "free", index: idx });
      if (moved) {
        applyNext(moved);
        return;
      }
    }
    if (game.freeCells[idx]) {
      if (selected?.zone === "free" && selected.index === idx) selected = null;
      else {
        selected = { zone: "free", index: idx };
        playSelectSound();
      }
    } else {
      selected = null;
    }
  }

  function handleFoundationClick(pile: number) {
    hint = null;
    if (!selected) return;
    applyNext(moveFreeCell(game, selected, { zone: "foundation", pile }));
  }

  function handleCascadeClick(pile: number, index: number) {
    hint = null;
    if (selected) {
      const moved = moveFreeCell(game, selected, { zone: "cascade", pile });
      if (moved) {
        applyNext(moved);
        return;
      }
    }
    const col = game.cascades[pile];
    if (index >= 0 && index < col.length && isValidCascadeRun(col, index)) {
      if (selected?.zone === "cascade" && selected.pile === pile && selected.index === index) {
        selected = null;
      } else {
        selected = { zone: "cascade", pile, index };
        playSelectSound();
      }
    } else {
      selected = null;
    }
  }

  function handleDragStart(e: DragEvent, src: FreeCellSource) {
    dragSource = src;
    selected = src;
    e.dataTransfer?.setData("text/plain", JSON.stringify(src));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }

  function handleDrop(e: DragEvent, target: FreeCellTarget) {
    e.preventDefault();
    if (dragSource) {
      applyNext(moveFreeCell(game, dragSource, target));
    }
    dragSource = null;
  }

  function isSelected(src: FreeCellSource): boolean {
    if (!selected || selected.zone !== src.zone) return false;
    if (selected.zone === "free" && src.zone === "free") return selected.index === src.index;
    if (selected.zone === "cascade" && src.zone === "cascade") {
      return selected.pile === src.pile && src.index >= selected.index;
    }
    return false;
  }

  function isHintSource(src: FreeCellSource): boolean {
    if (!hint || hint.source.zone !== src.zone) return false;
    if (hint.source.zone === "free" && src.zone === "free") return hint.source.index === src.index;
    if (hint.source.zone === "cascade" && src.zone === "cascade") {
      return hint.source.pile === src.pile && src.index >= hint.source.index;
    }
    return false;
  }

  function isHintTarget(dst: FreeCellTarget): boolean {
    if (!hint || hint.target.zone !== dst.zone) return false;
    if (hint.target.zone === "free" && dst.zone === "free") return hint.target.index === dst.index;
    if (hint.target.zone === "foundation" && dst.zone === "foundation") return hint.target.pile === dst.pile;
    if (hint.target.zone === "cascade" && dst.zone === "cascade") return hint.target.pile === dst.pile;
    return false;
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewFreeCell(),
      isValidFreeCellState,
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
    <div class="stat-pills">
      <span class="stat-pill">{t("game.moves")}: <strong>{game.moves}</strong></span>
      <span class="stat-pill">{t("game.time")}: <strong>{formatDuration(game.elapsedSeconds)}</strong></span>
      <span class="stat-pill">{t("game.solitaire.foundation")}: <strong>{completedCards}/52</strong></span>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="action-group">
      <button type="button" class="btn btn-sm" onclick={() => (hint = findFreeCellHint(game))} disabled={game.won}>
        {t("game.hint")}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => {
          selected = null;
          hint = null;
          game = undoFreeCell(game);
          playUndoSound();
          scheduleSave();
        }}
        disabled={game.history.length === 0}
      >
        {t("game.undo")}
      </button>
      <button type="button" class="btn btn-sm btn-primary" onclick={startNewGame}>
        {t("game.newGame")}
      </button>
      <GameToolbarControls />
    </div>
  </div>

  {#if game.won}
    <div class="alert alert-success win-banner">
      <strong>{t("game.youWin")}</strong>
      <span>{t("game.moves")}: {game.moves} · {formatDuration(game.elapsedSeconds)}</span>
      <button type="button" class="btn btn-sm btn-primary" onclick={startNewGame}>
        {t("game.playAgain")}
      </button>
    </div>
  {/if}

  <div class="felt-board">
    <div class="top-row">
      <div class="cell-group">
        {#each game.freeCells as card, idx}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="card-slot"
            class:hint-target={isHintTarget({ zone: "free", index: idx })}
            onclick={() => handleFreeClick(idx)}
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) => handleDrop(e, { zone: "free", index: idx })}
          >
            {#if card}
              <div
                class="playing-card {getSuitColor(card.suit)}"
                class:selected={isSelected({ zone: "free", index: idx })}
                class:hint-source={isHintSource({ zone: "free", index: idx })}
                draggable="true"
                ondragstart={(e) => handleDragStart(e, { zone: "free", index: idx })}
                ondblclick={() => applyNext(doubleClickFreeCell(game, { zone: "free", index: idx }))}
              >
                <div class="card-corner">
                  <span>{getRankLabel(card.rank)}</span>
                  <span>{SUIT_SYMBOL[card.suit]}</span>
                </div>
                <div class="card-center">{SUIT_SYMBOL[card.suit]}</div>
              </div>
            {:else}
              <span class="slot-label">FREE</span>
            {/if}
          </div>
        {/each}
      </div>

      <div class="cell-group">
        {#each game.foundations as pile, fIdx}
          {@const top = pile[pile.length - 1]}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="card-slot"
            class:hint-target={isHintTarget({ zone: "foundation", pile: fIdx })}
            onclick={() => handleFoundationClick(fIdx)}
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) => handleDrop(e, { zone: "foundation", pile: fIdx })}
          >
            {#if top}
              <div class="playing-card {getSuitColor(top.suit)}">
                <div class="card-corner">
                  <span>{getRankLabel(top.rank)}</span>
                  <span>{SUIT_SYMBOL[top.suit]}</span>
                </div>
                <div class="card-center">{SUIT_SYMBOL[top.suit]}</div>
              </div>
            {:else}
              <span class="slot-label">A</span>
            {/if}
          </div>
        {/each}
      </div>
    </div>

    <div class="cascades-row">
      {#each game.cascades as col, colIdx}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="cascade-col"
          class:hint-target={isHintTarget({ zone: "cascade", pile: colIdx })}
          ondragover={(e) => e.preventDefault()}
          ondrop={(e) => handleDrop(e, { zone: "cascade", pile: colIdx })}
          onclick={(e) => {
            if (e.target === e.currentTarget) handleCascadeClick(colIdx, -1);
          }}
        >
          {#if col.length === 0}
            <div class="card-slot empty-cascade" onclick={() => handleCascadeClick(colIdx, -1)}></div>
          {:else}
            {#each col as card, cardIdx (card.id)}
              {@const movable = isValidCascadeRun(col, cardIdx)}
              <div
                class="playing-card stacked-card {getSuitColor(card.suit)}"
                class:selected={isSelected({ zone: "cascade", pile: colIdx, index: cardIdx })}
                class:hint-source={isHintSource({ zone: "cascade", pile: colIdx, index: cardIdx })}
                style="top: calc({cardIdx} * var(--card-step, 26px)); z-index: {cardIdx + 1};"
                draggable={movable}
                ondragstart={(e) => movable && handleDragStart(e, { zone: "cascade", pile: colIdx, index: cardIdx })}
                onclick={(e) => {
                  e.stopPropagation();
                  handleCascadeClick(colIdx, cardIdx);
                }}
                ondblclick={(e) => {
                  e.stopPropagation();
                  if (cardIdx === col.length - 1) {
                    applyNext(doubleClickFreeCell(game, { zone: "cascade", pile: colIdx, index: cardIdx }));
                  }
                }}
              >
                <div class="card-corner">
                  <span>{getRankLabel(card.rank)}</span>
                  <span>{SUIT_SYMBOL[card.suit]}</span>
                </div>
                <div class="card-center">{SUIT_SYMBOL[card.suit]}</div>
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
    padding: 18px;
    min-height: 580px;
    user-select: none;
    overflow-x: auto;
  }

  .top-row {
    display: flex;
    justify-content: space-between;
    gap: 18px;
    margin-bottom: 22px;
    min-width: 680px;
  }

  .cell-group {
    display: flex;
    gap: 8px;
  }

  .cascades-row {
    display: grid;
    grid-template-columns: repeat(8, minmax(74px, 1fr));
    gap: 10px;
    min-width: 680px;
  }

  .cascade-col {
    position: relative;
    min-height: 410px;
  }

  .card-slot {
    width: 76px;
    height: 106px;
    border-radius: 8px;
    border: 2px dashed rgba(255, 255, 255, 0.28);
    background: rgba(0, 0, 0, 0.14);
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    cursor: pointer;
  }

  .empty-cascade {
    width: 100%;
  }

  .slot-label {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: rgba(255, 255, 255, 0.35);
  }

  .playing-card {
    width: 76px;
    height: 106px;
    border-radius: 8px;
    background: #fff;
    border: 1px solid #cbd5e1;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
    padding: 5px 6px;
    display: flex;
    flex-direction: column;
    cursor: pointer;
  }

  .stacked-card {
    position: absolute;
    left: 0;
    right: 0;
    width: 100%;
  }

  .playing-card.red {
    color: #dc2626;
  }

  .playing-card.black {
    color: #0f172a;
  }

  .playing-card.selected {
    box-shadow: 0 0 0 3px #facc15, 0 5px 12px rgba(0, 0, 0, 0.36);
  }

  .hint-source {
    box-shadow: 0 0 0 3px #38bdf8, 0 0 12px rgba(56, 189, 248, 0.75) !important;
  }

  .card-slot.hint-target,
  .cascade-col.hint-target .empty-cascade,
  .cascade-col.hint-target .stacked-card:last-child {
    box-shadow: 0 0 0 3px #4ade80, 0 0 12px rgba(74, 222, 128, 0.75);
  }

  .card-corner {
    display: flex;
    justify-content: space-between;
    font-size: 13.5px;
    font-weight: 700;
    line-height: 1;
  }

  .card-center {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 30px;
    line-height: 1;
  }
</style>

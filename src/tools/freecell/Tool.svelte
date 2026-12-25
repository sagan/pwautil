<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import "../../lib/games/card-animations.css";
  import CardDragOverlay from "../../lib/games/CardDragOverlay.svelte";
  import { getRankLabel, getSuitColor, SUIT_SYMBOL, type Card } from "../../lib/games/cards";
  import {
    formatDuration,
    loadOrCreateGameSession,
    persistGameSession,
    startNewGameSessionId,
  } from "../../lib/games/game-session";
  import GameRulesModal, { type RuleSection } from "../../lib/games/GameRulesModal.svelte";
  import GameToolbarControls from "../../lib/games/GameToolbarControls.svelte";
  import { DRAG_THRESHOLD_PX, findDropTargetAt } from "../../lib/games/pointer-drag";
  import {
    playCardSound,
    playClearSound,
    playDealBurstSound,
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

  interface PointerDragState {
    source: FreeCellSource;
    cards: Card[];
    startX: number;
    startY: number;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    cardWidth: number;
    cardHeight: number;
    active: boolean;
    hoverTarget: string | null;
  }

  let game = $state<FreeCellState>(createNewFreeCell());
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<FreeCellSource | null>(null);
  let hint = $state<FreeCellHint | null>(null);

  // Animation & pointer drag state
  let dealAnimating = $state(false);
  let dealEpoch = $state(0);
  let landedIds = $state<Set<string>>(new Set());
  let drag = $state<PointerDragState | null>(null);
  let suppressClickUntil = 0;

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let dealAnimTimer: ReturnType<typeof setTimeout> | null = null;
  let fxTimer: ReturnType<typeof setTimeout> | null = null;

  let completedCards = $derived(freeCellFoundationCount(game));
  let ruleSections = $derived<RuleSection[]>([
    {
      heading: t("game.rules.objective"),
      items: [t("game.freecell.rules.obj1")],
    },
    {
      heading: t("game.rules.gameplay"),
      items: [
        t("game.freecell.rules.play1"),
        t("game.freecell.rules.play2"),
        t("game.freecell.rules.play3"),
        t("game.freecell.rules.play4"),
      ],
    },
  ]);

  function triggerDealAnimation() {
    dealEpoch += 1;
    dealAnimating = true;
    if (dealAnimTimer) clearTimeout(dealAnimTimer);
    dealAnimTimer = setTimeout(() => {
      dealAnimating = false;
    }, 1150);
  }

  function flashLanded(prev: FreeCellState, next: FreeCellState) {
    const newlyLanded = new Set<string>();
    for (let f = 0; f < 4; f++) {
      const top = next.foundations[f][next.foundations[f].length - 1];
      const oldTop = prev.foundations[f][prev.foundations[f].length - 1];
      if (top && top.id !== oldTop?.id) newlyLanded.add(top.id);
    }
    landedIds = newlyLanded;
    if (fxTimer) clearTimeout(fxTimer);
    if (newlyLanded.size > 0) {
      fxTimer = setTimeout(() => {
        landedIds = new Set();
      }, 300);
    }
  }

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
    drag = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewFreeCell();
    triggerDealAnimation();
    playDealBurstSound(6);
    scheduleSave(true);
  }

  function applyNext(next: FreeCellState | null) {
    if (!next) return;
    const prev = game;
    const prevFound = freeCellFoundationCount(prev);
    const nextFound = freeCellFoundationCount(next);
    flashLanded(prev, next);
    game = next;
    selected = null;
    hint = null;
    if (next.won) playWinSound();
    else if (nextFound > prevFound) playClearSound();
    else playCardSound();
    scheduleSave(next.won);
  }

  function parseDropTarget(id: string | null): FreeCellTarget | null {
    if (!id) return null;
    if (id.startsWith("free-")) {
      const index = Number(id.slice("free-".length));
      if (!Number.isNaN(index)) return { zone: "free", index };
    }
    if (id.startsWith("foundation-")) {
      const pile = Number(id.slice("foundation-".length));
      if (!Number.isNaN(pile)) return { zone: "foundation", pile };
    }
    if (id.startsWith("cascade-")) {
      const pile = Number(id.slice("cascade-".length));
      if (!Number.isNaN(pile)) return { zone: "cascade", pile };
    }
    return null;
  }

  function getCardsForSource(src: FreeCellSource): Card[] {
    if (src.zone === "free") {
      const c = game.freeCells[src.index];
      return c ? [c] : [];
    }
    return game.cascades[src.pile].slice(src.index);
  }

  function startPointerDrag(e: PointerEvent, src: FreeCellSource) {
    if (game.won || e.button !== 0) return;
    const cards = getCardsForSource(src);
    if (cards.length === 0) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    drag = {
      source: src,
      cards,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      cardWidth: rect.width || 76,
      cardHeight: rect.height || 106,
      active: false,
      hoverTarget: null,
    };
  }

  function handleWindowPointerMove(e: PointerEvent) {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.active = true;
      selected = drag.source;
      hint = null;
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    const targetId = findDropTargetAt(e.clientX, e.clientY);
    const parsed = parseDropTarget(targetId);
    if (parsed && moveFreeCell(game, drag.source, parsed)) {
      drag.hoverTarget = targetId;
    } else {
      drag.hoverTarget = null;
    }
  }

  function handleWindowPointerUp(e: PointerEvent) {
    if (!drag) return;
    const current = drag;
    drag = null;
    if (!current.active) return;
    suppressClickUntil = Date.now() + 120;
    const targetId = findDropTargetAt(e.clientX, e.clientY);
    const parsed = parseDropTarget(targetId);
    if (parsed) {
      const moved = moveFreeCell(game, current.source, parsed);
      if (moved) {
        applyNext(moved);
        return;
      }
    }
    selected = null;
  }

  function handleFreeClick(idx: number) {
    if (Date.now() < suppressClickUntil) return;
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
    if (Date.now() < suppressClickUntil) return;
    hint = null;
    if (!selected) return;
    applyNext(moveFreeCell(game, selected, { zone: "foundation", pile }));
  }

  function handleCascadeClick(pile: number, index: number) {
    if (Date.now() < suppressClickUntil) return;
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

  function isSelected(src: FreeCellSource): boolean {
    if (!selected || selected.zone !== src.zone) return false;
    if (selected.zone === "free" && src.zone === "free") return selected.index === src.index;
    if (selected.zone === "cascade" && src.zone === "cascade") {
      return selected.pile === src.pile && src.index >= selected.index;
    }
    return false;
  }

  function isDragging(src: FreeCellSource): boolean {
    if (!drag?.active || drag.source.zone !== src.zone) return false;
    if (drag.source.zone === "free" && src.zone === "free") return drag.source.index === src.index;
    if (drag.source.zone === "cascade" && src.zone === "cascade") {
      return drag.source.pile === src.pile && src.index >= drag.source.index;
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
    if (!loaded.restored) {
      triggerDealAnimation();
      scheduleSave(true);
    }

    tickTimer = setInterval(() => {
      if (!game.won && game.moves > 0) {
        game.elapsedSeconds += 1;
        if (game.elapsedSeconds % 15 === 0) scheduleSave();
      }
    }, 1000);
  });

  onDestroy(() => {
    if (tickTimer) clearInterval(tickTimer);
    if (dealAnimTimer) clearTimeout(dealAnimTimer);
    if (fxTimer) clearTimeout(fxTimer);
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });
</script>

<svelte:window
  onpointermove={handleWindowPointerMove}
  onpointerup={handleWindowPointerUp}
  onpointercancel={handleWindowPointerUp}
/>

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
      <GameRulesModal
        title={t("tool.freecell.name")}
        summary={t("game.freecell.rules.summary")}
        sections={ruleSections}
      />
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
            class:drop-hover-valid={drag?.active && drag.hoverTarget === `free-${idx}`}
            data-drop-target="free-{idx}"
            onclick={() => handleFreeClick(idx)}
          >
            {#if card}
              <div
                class="playing-card card-draggable {getSuitColor(card.suit)}"
                class:selected={isSelected({ zone: "free", index: idx })}
                class:dragging-origin={isDragging({ zone: "free", index: idx })}
                class:hint-source={isHintSource({ zone: "free", index: idx })}
                onpointerdown={(e) => startPointerDrag(e, { zone: "free", index: idx })}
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
            class:drop-hover-valid={drag?.active && drag.hoverTarget === `foundation-${fIdx}`}
            data-drop-target="foundation-{fIdx}"
            onclick={() => handleFoundationClick(fIdx)}
          >
            {#if top}
              <div
                class="playing-card {getSuitColor(top.suit)}"
                class:card-land-anim={landedIds.has(top.id)}
              >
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

    {#key dealEpoch}
      <div class="cascades-row">
        {#each game.cascades as col, colIdx}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="cascade-col"
            class:hint-target={isHintTarget({ zone: "cascade", pile: colIdx })}
            class:drop-hover-valid-col={drag?.active && drag.hoverTarget === `cascade-${colIdx}`}
            data-drop-target="cascade-{colIdx}"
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
                  class:card-draggable={movable}
                  class:card-deal-anim={dealAnimating}
                  class:selected={isSelected({ zone: "cascade", pile: colIdx, index: cardIdx })}
                  class:dragging-origin={isDragging({ zone: "cascade", pile: colIdx, index: cardIdx })}
                  class:hint-source={isHintSource({ zone: "cascade", pile: colIdx, index: cardIdx })}
                  style="top: calc({cardIdx} * var(--card-step, 26px)); z-index: {cardIdx + 1}; --deal-idx: {cardIdx * 5 + colIdx};"
                  onpointerdown={(e) => movable && startPointerDrag(e, { zone: "cascade", pile: colIdx, index: cardIdx })}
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
    {/key}
  </div>

  {#if drag?.active}
    <CardDragOverlay
      cards={drag.cards}
      x={drag.x}
      y={drag.y}
      offsetX={drag.offsetX}
      offsetY={drag.offsetY}
      cardWidth={drag.cardWidth}
      cardHeight={drag.cardHeight}
      stackStep={24}
    />
  {/if}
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
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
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
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }

  .playing-card.card-draggable:hover:not(.selected) {
    transform: translateY(-2px);
    box-shadow: 0 6px 12px rgba(0, 0, 0, 0.34);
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

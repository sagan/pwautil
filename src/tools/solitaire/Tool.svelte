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
    playCardDealSound,
    playCardSound,
    playClearSound,
    playDealBurstSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    canAutoComplete,
    createNewSolitaire,
    drawFromStock,
    findHint,
    foundationCount,
    isValidSolitaireState,
    moveCards,
    stepAutoComplete,
    tryAutoMoveToFoundation,
    undoSolitaire,
    type DrawMode,
    type SolitaireHint,
    type SolitaireSource,
    type SolitaireState,
    type SolitaireTarget,
  } from "./engine";

  const TOOL_ID = "solitaire" as const;

  interface PointerDragState {
    source: SolitaireSource;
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

  let game = $state<SolitaireState>(createNewSolitaire(1));
  let docId = $state<string>("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<SolitaireSource | null>(null);
  let hint = $state<SolitaireHint | null>(null);
  let autoCompleting = $state(false);

  // Animations & pointer drag state
  let dealAnimating = $state(false);
  let dealEpoch = $state(0);
  let flippedIds = $state<Set<string>>(new Set());
  let landedIds = $state<Set<string>>(new Set());
  let drag = $state<PointerDragState | null>(null);
  let suppressClickUntil = 0;

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let autoTimer: ReturnType<typeof setInterval> | null = null;
  let dealAnimTimer: ReturnType<typeof setTimeout> | null = null;
  let fxTimer: ReturnType<typeof setTimeout> | null = null;

  let showAutoComplete = $derived(canAutoComplete(game));
  let completedCards = $derived(foundationCount(game));
  let ruleSections = $derived<RuleSection[]>([
    {
      heading: t("game.rules.objective"),
      items: [t("game.solitaire.rules.obj1")],
    },
    {
      heading: t("game.rules.gameplay"),
      items: [
        t("game.solitaire.rules.play1"),
        t("game.solitaire.rules.play2"),
        t("game.solitaire.rules.play3"),
        t("game.solitaire.rules.play4"),
      ],
    },
    {
      heading: t("game.rules.scoring"),
      items: [t("game.solitaire.rules.score1")],
    },
  ]);

  function triggerDealAnimation() {
    dealEpoch += 1;
    dealAnimating = true;
    if (dealAnimTimer) clearTimeout(dealAnimTimer);
    dealAnimTimer = setTimeout(() => {
      dealAnimating = false;
    }, 950);
  }

  function flashCardEffects(prev: SolitaireState, next: SolitaireState, extraLanded: string[] = []) {
    const newlyFlipped = new Set<string>();
    for (let p = 0; p < 7; p++) {
      const prevCol = prev.tableau[p];
      const nextCol = next.tableau[p];
      for (const c of nextCol) {
        if (!c.faceUp) continue;
        const old = prevCol.find((oc) => oc.id === c.id);
        if (old && !old.faceUp) newlyFlipped.add(c.id);
      }
    }
    const newlyLanded = new Set<string>(extraLanded);
    for (let f = 0; f < 4; f++) {
      const top = next.foundations[f][next.foundations[f].length - 1];
      const oldTop = prev.foundations[f][prev.foundations[f].length - 1];
      if (top && top.id !== oldTop?.id) newlyLanded.add(top.id);
    }
    flippedIds = newlyFlipped;
    landedIds = newlyLanded;
    if (fxTimer) clearTimeout(fxTimer);
    if (newlyFlipped.size > 0 || newlyLanded.size > 0) {
      fxTimer = setTimeout(() => {
        flippedIds = new Set();
        landedIds = new Set();
      }, 340);
    }
  }

  function buildMeta(s: SolitaireState) {
    const modeLabel = s.drawMode === 3 ? t("game.solitaire.draw3") : t("game.solitaire.draw1");
    const status = s.won ? t("game.status.won") : t("game.status.inProgress");
    return {
      summary: `${t("tool.solitaire.name")} · ${modeLabel} · ${status}`,
      inputPreview: `${t("game.moves")}: ${s.moves} | ${t("game.score")}: ${s.score} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: `${t("game.solitaire.foundation")}: ${foundationCount(s)}/52`,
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
    if (immediate) {
      run();
    } else {
      saveTimer = setTimeout(run, 400);
    }
  }

  function startNewGame(mode: DrawMode = game.drawMode) {
    stopAutoComplete();
    selected = null;
    hint = null;
    drag = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewSolitaire(mode);
    triggerDealAnimation();
    playDealBurstSound(5);
    scheduleSave(true);
  }

  function applyState(next: SolitaireState | null) {
    if (!next) return;
    const prev = game;
    const prevFound = foundationCount(prev);
    const nextFound = foundationCount(next);
    flashCardEffects(prev, next);
    game = next;
    selected = null;
    hint = null;
    if (next.won) playWinSound();
    else if (nextFound > prevFound) playClearSound();
    else playCardSound();
    scheduleSave(next.won);
  }

  function handleStockClick() {
    if (autoCompleting) return;
    selected = null;
    hint = null;
    const prev = game;
    const next = drawFromStock(prev);
    const newWasteTop = next.waste[next.waste.length - 1];
    const oldWasteTop = prev.waste[prev.waste.length - 1];
    const extra = newWasteTop && newWasteTop.id !== oldWasteTop?.id ? [newWasteTop.id] : [];
    flashCardEffects(prev, next, extra);
    game = next;
    playCardDealSound();
    scheduleSave();
  }

  function handleUndo() {
    if (autoCompleting) return;
    selected = null;
    hint = null;
    game = undoSolitaire(game);
    playUndoSound();
    scheduleSave();
  }

  function handleHint() {
    if (autoCompleting || game.won) return;
    selected = null;
    hint = findHint(game);
  }

  function isSelectedSource(src: SolitaireSource): boolean {
    if (!selected || selected.zone !== src.zone) return false;
    if (selected.zone === "waste") return true;
    if (selected.zone === "foundation" && src.zone === "foundation") return selected.pile === src.pile;
    if (selected.zone === "tableau" && src.zone === "tableau") {
      return selected.pile === src.pile && src.index >= selected.index;
    }
    return false;
  }

  function isDraggingSource(src: SolitaireSource): boolean {
    if (!drag?.active || drag.source.zone !== src.zone) return false;
    if (drag.source.zone === "waste") return true;
    if (drag.source.zone === "foundation" && src.zone === "foundation") return drag.source.pile === src.pile;
    if (drag.source.zone === "tableau" && src.zone === "tableau") {
      return drag.source.pile === src.pile && src.index >= drag.source.index;
    }
    return false;
  }

  function isHintedSource(src: SolitaireSource | { zone: "stock" }): boolean {
    if (!hint) return false;
    if (hint.source.zone !== src.zone) return false;
    if (src.zone === "stock" || src.zone === "waste") return true;
    if (src.zone === "foundation" && hint.source.zone === "foundation") return src.pile === hint.source.pile;
    if (src.zone === "tableau" && hint.source.zone === "tableau") {
      return src.pile === hint.source.pile && src.index === hint.source.index;
    }
    return false;
  }

  function isHintedTarget(target: SolitaireTarget): boolean {
    if (!hint?.target || hint.target.zone !== target.zone) return false;
    return hint.target.pile === target.pile;
  }

  function parseDropTarget(id: string | null): SolitaireTarget | null {
    if (!id) return null;
    if (id.startsWith("foundation-")) {
      const pile = Number(id.slice("foundation-".length));
      if (!Number.isNaN(pile)) return { zone: "foundation", pile };
    }
    if (id.startsWith("tableau-")) {
      const pile = Number(id.slice("tableau-".length));
      if (!Number.isNaN(pile)) return { zone: "tableau", pile };
    }
    return null;
  }

  function getCardsForSource(src: SolitaireSource): Card[] {
    if (src.zone === "waste") {
      return game.waste.length > 0 ? [game.waste[game.waste.length - 1]] : [];
    }
    if (src.zone === "foundation") {
      const pile = game.foundations[src.pile];
      return pile.length > 0 ? [pile[pile.length - 1]] : [];
    }
    return game.tableau[src.pile].slice(src.index);
  }

  function startPointerDrag(e: PointerEvent, src: SolitaireSource) {
    if (autoCompleting || game.won || e.button !== 0) return;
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
      cardWidth: rect.width || 80,
      cardHeight: rect.height || 112,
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
    if (parsed && moveCards(game, drag.source, parsed)) {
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
      const moved = moveCards(game, current.source, parsed);
      if (moved) {
        applyState(moved);
        return;
      }
    }
    selected = null;
  }

  function handleWasteClick() {
    if (Date.now() < suppressClickUntil || autoCompleting || game.waste.length === 0) return;
    if (selected?.zone === "waste") {
      selected = null;
      return;
    }
    selected = { zone: "waste" };
    playSelectSound();
  }

  function handleWasteDblClick() {
    if (autoCompleting || game.waste.length === 0) return;
    applyState(tryAutoMoveToFoundation(game, { zone: "waste" }));
  }

  function handleFoundationClick(pile: number) {
    if (Date.now() < suppressClickUntil || autoCompleting) return;
    if (selected) {
      const moved = moveCards(game, selected, { zone: "foundation", pile });
      if (moved) {
        applyState(moved);
        return;
      }
    }
    if (game.foundations[pile].length > 0) {
      if (selected?.zone === "foundation" && selected.pile === pile) {
        selected = null;
      } else {
        selected = { zone: "foundation", pile };
      }
    } else {
      selected = null;
    }
  }

  function handleTableauClick(pile: number, index: number) {
    if (Date.now() < suppressClickUntil || autoCompleting) return;
    const col = game.tableau[pile];
    if (selected) {
      const moved = moveCards(game, selected, { zone: "tableau", pile });
      if (moved) {
        applyState(moved);
        return;
      }
    }
    if (col.length === 0 || index < 0 || index >= col.length || !col[index].faceUp) {
      selected = null;
      return;
    }
    if (selected?.zone === "tableau" && selected.pile === pile && selected.index === index) {
      selected = null;
    } else {
      selected = { zone: "tableau", pile, index };
      playSelectSound();
    }
  }

  function handleTableauDblClick(pile: number, index: number) {
    if (autoCompleting) return;
    const col = game.tableau[pile];
    if (index !== col.length - 1) return;
    applyState(tryAutoMoveToFoundation(game, { zone: "tableau", pile, index }));
  }

  function stopAutoComplete() {
    autoCompleting = false;
    if (autoTimer) {
      clearInterval(autoTimer);
      autoTimer = null;
    }
  }

  function runAutoComplete() {
    if (autoCompleting) return;
    autoCompleting = true;
    autoTimer = setInterval(() => {
      const next = stepAutoComplete(game);
      if (next) {
        flashCardEffects(game, next);
        game = next;
        if (next.won) {
          playWinSound();
          stopAutoComplete();
          scheduleSave(true);
        } else {
          playCardSound();
        }
      } else {
        stopAutoComplete();
        scheduleSave(true);
      }
    }, 90);
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewSolitaire(1),
      isValidSolitaireState,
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
    stopAutoComplete();
    if (tickTimer) clearInterval(tickTimer);
    if (dealAnimTimer) clearTimeout(dealAnimTimer);
    if (fxTimer) clearTimeout(fxTimer);
    if (saveTimer) {
      clearTimeout(saveTimer);
      scheduleSave(true);
    }
  });

  function visibleWaste(waste: Card[], drawMode: DrawMode): Card[] {
    if (waste.length === 0) return [];
    return drawMode === 3 ? waste.slice(-3) : waste.slice(-1);
  }
</script>

<svelte:window
  onpointermove={handleWindowPointerMove}
  onpointerup={handleWindowPointerUp}
  onpointercancel={handleWindowPointerUp}
/>

<div class="game-shell">
  <div class="panel toolbar game-toolbar">
    <div class="mode-group">
      <button
        type="button"
        class="btn btn-sm {game.drawMode === 1 ? 'btn-primary' : ''}"
        onclick={() => startNewGame(1)}
      >
        {t("game.solitaire.draw1")}
      </button>
      <button
        type="button"
        class="btn btn-sm {game.drawMode === 3 ? 'btn-primary' : ''}"
        onclick={() => startNewGame(3)}
      >
        {t("game.solitaire.draw3")}
      </button>
    </div>

    <div class="stat-pills">
      <span class="stat-pill">{t("game.score")}: <strong>{game.score}</strong></span>
      <span class="stat-pill">{t("game.moves")}: <strong>{game.moves}</strong></span>
      <span class="stat-pill">{t("game.time")}: <strong>{formatDuration(game.elapsedSeconds)}</strong></span>
      <span class="stat-pill">{completedCards}/52</span>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="action-group">
      {#if showAutoComplete}
        <button type="button" class="btn btn-sm btn-primary" onclick={runAutoComplete}>
          {t("game.autoComplete")}
        </button>
      {/if}
      <button type="button" class="btn btn-sm" onclick={handleHint} disabled={game.won}>
        {t("game.hint")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button type="button" class="btn btn-sm btn-primary" onclick={() => startNewGame(game.drawMode)}>
        {t("game.newGame")}
      </button>
      <GameRulesModal
        title={t("tool.solitaire.name")}
        summary={t("game.solitaire.rules.summary")}
        sections={ruleSections}
      />
      <GameToolbarControls />
    </div>
  </div>

  {#if game.won}
    <div class="alert alert-success win-banner">
      <strong>{t("game.youWin")}</strong>
      <span>{t("game.score")}: {game.score} · {t("game.moves")}: {game.moves} · {formatDuration(game.elapsedSeconds)}</span>
      <button type="button" class="btn btn-sm btn-primary" onclick={() => startNewGame(game.drawMode)}>
        {t("game.playAgain")}
      </button>
    </div>
  {/if}

  <div class="felt-board">
    <div class="top-row">
      <div class="stock-waste">
        <button
          type="button"
          class="card-slot stock-slot"
          class:hint-ring={isHintedSource({ zone: "stock" })}
          onclick={handleStockClick}
          aria-label={t("game.solitaire.stock")}
        >
          {#if game.stock.length > 0}
            <div class="playing-card face-down">
              <span class="stock-count">{game.stock.length}</span>
            </div>
          {:else}
            <span class="slot-icon">↻</span>
          {/if}
        </button>

        <div class="waste-fan">
          {#if game.waste.length === 0}
            <div class="card-slot empty-slot"></div>
          {:else}
            {#each visibleWaste(game.waste, game.drawMode) as card, idx (card.id)}
              {@const isTop = idx === visibleWaste(game.waste, game.drawMode).length - 1}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="playing-card waste-card {getSuitColor(card.suit)}"
                class:card-draggable={isTop}
                class:selected={isTop && isSelectedSource({ zone: "waste" })}
                class:dragging-origin={isTop && isDraggingSource({ zone: "waste" })}
                class:hint-ring={isTop && isHintedSource({ zone: "waste" })}
                class:card-land-anim={landedIds.has(card.id)}
                style="left: calc({idx} * var(--waste-step, 22px)); z-index: {idx + 1};"
                onpointerdown={(e) => isTop && startPointerDrag(e, { zone: "waste" })}
                onclick={() => isTop && handleWasteClick()}
                ondblclick={() => isTop && handleWasteDblClick()}
              >
                <div class="card-corner top">
                  <span>{getRankLabel(card.rank)}</span>
                  <span>{SUIT_SYMBOL[card.suit]}</span>
                </div>
                <div class="card-center">{SUIT_SYMBOL[card.suit]}</div>
              </div>
            {/each}
          {/if}
        </div>
      </div>

      <div class="foundations">
        {#each game.foundations as pile, fIdx}
          {@const top = pile[pile.length - 1]}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="card-slot foundation-slot"
            class:hint-ring={isHintedTarget({ zone: "foundation", pile: fIdx })}
            class:drop-hover-valid={drag?.active && drag.hoverTarget === `foundation-${fIdx}`}
            data-drop-target="foundation-{fIdx}"
            onclick={() => handleFoundationClick(fIdx)}
          >
            {#if top}
              <div
                class="playing-card card-draggable {getSuitColor(top.suit)}"
                class:selected={isSelectedSource({ zone: "foundation", pile: fIdx })}
                class:dragging-origin={isDraggingSource({ zone: "foundation", pile: fIdx })}
                class:card-land-anim={landedIds.has(top.id)}
                onpointerdown={(e) => startPointerDrag(e, { zone: "foundation", pile: fIdx })}
              >
                <div class="card-corner top">
                  <span>{getRankLabel(top.rank)}</span>
                  <span>{SUIT_SYMBOL[top.suit]}</span>
                </div>
                <div class="card-center">{SUIT_SYMBOL[top.suit]}</div>
              </div>
            {:else}
              <span class="slot-icon">A</span>
            {/if}
          </div>
        {/each}
      </div>
    </div>

    {#key dealEpoch}
      <div class="tableau-row">
        {#each game.tableau as pile, colIdx}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="tableau-col"
            class:hint-col={isHintedTarget({ zone: "tableau", pile: colIdx })}
            class:drop-hover-valid-col={drag?.active && drag.hoverTarget === `tableau-${colIdx}`}
            data-drop-target="tableau-{colIdx}"
            onclick={(e) => {
              if (e.target === e.currentTarget) handleTableauClick(colIdx, -1);
            }}
          >
            {#if pile.length === 0}
              <div class="card-slot empty-slot" onclick={() => handleTableauClick(colIdx, -1)}>
                <span class="slot-icon">K</span>
              </div>
            {:else}
              {#each pile as card, cardIdx (card.id)}
                {@const prevCards = pile.slice(0, cardIdx)}
                {@const upCount = prevCards.filter((c) => c.faceUp).length}
                {@const downCount = prevCards.length - upCount}
                <div
                  class="playing-card stacked-card {card.faceUp ? getSuitColor(card.suit) : 'face-down'}"
                  class:card-draggable={card.faceUp}
                  class:card-deal-anim={dealAnimating}
                  class:card-flip-anim={flippedIds.has(card.id)}
                  class:selected={card.faceUp && isSelectedSource({ zone: "tableau", pile: colIdx, index: cardIdx })}
                  class:dragging-origin={card.faceUp && isDraggingSource({ zone: "tableau", pile: colIdx, index: cardIdx })}
                  class:hint-ring={card.faceUp && isHintedSource({ zone: "tableau", pile: colIdx, index: cardIdx })}
                  style="top: calc({upCount} * var(--card-step, 26px) + {downCount} * var(--card-down-step, 12px)); z-index: {cardIdx + 1}; --deal-idx: {cardIdx * 7 + colIdx};"
                  onpointerdown={(e) => card.faceUp && startPointerDrag(e, { zone: "tableau", pile: colIdx, index: cardIdx })}
                  onclick={(e) => {
                    e.stopPropagation();
                    handleTableauClick(colIdx, cardIdx);
                  }}
                  ondblclick={(e) => {
                    e.stopPropagation();
                    handleTableauDblClick(colIdx, cardIdx);
                  }}
                >
                  {#if card.faceUp}
                    <div class="card-corner top">
                      <span>{getRankLabel(card.rank)}</span>
                      <span>{SUIT_SYMBOL[card.suit]}</span>
                    </div>
                    <div class="card-center">{SUIT_SYMBOL[card.suit]}</div>
                  {/if}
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
    padding: 18px;
    min-height: 560px;
    box-shadow: inset 0 2px 14px rgba(0, 0, 0, 0.3);
    user-select: none;
    overflow-x: auto;
  }

  .top-row {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 22px;
    min-width: 620px;
  }

  .stock-waste {
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }

  .waste-fan {
    position: relative;
    width: 132px;
    height: 112px;
  }

  .waste-card {
    position: absolute;
    top: 0;
  }

  .foundations {
    display: flex;
    gap: 12px;
  }

  .tableau-row {
    display: grid;
    grid-template-columns: repeat(7, minmax(78px, 1fr));
    gap: 12px;
    min-width: 620px;
  }

  .tableau-col {
    position: relative;
    min-height: 360px;
  }

  .card-slot {
    width: 80px;
    height: 112px;
    border-radius: 8px;
    border: 2px dashed rgba(255, 255, 255, 0.28);
    background: rgba(0, 0, 0, 0.14);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    position: relative;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .slot-icon {
    font-size: 24px;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.35);
  }

  .playing-card {
    width: 80px;
    height: 112px;
    border-radius: 8px;
    background: #ffffff;
    border: 1px solid #cbd5e1;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
    cursor: pointer;
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 5px 6px;
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }

  .playing-card.card-draggable:hover:not(.selected) {
    transform: translateY(-2px);
    box-shadow: 0 6px 12px rgba(0, 0, 0, 0.34);
  }

  .playing-card.red {
    color: #dc2626;
  }

  .playing-card.black {
    color: #0f172a;
  }

  .playing-card.face-down {
    background: repeating-linear-gradient(
      45deg,
      #1d4ed8,
      #1d4ed8 6px,
      #1e40af 6px,
      #1e40af 12px
    );
    border: 2px solid #e2e8f0;
    align-items: center;
    justify-content: center;
  }

  .stock-count {
    background: rgba(15, 23, 42, 0.72);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
  }

  .stacked-card {
    position: absolute;
    left: 0;
  }

  .playing-card.selected {
    box-shadow: 0 0 0 3px #facc15, 0 6px 14px rgba(0, 0, 0, 0.38);
    transform: translateY(-2px);
  }

  .hint-ring {
    box-shadow: 0 0 0 3px #38bdf8, 0 0 14px rgba(56, 189, 248, 0.7) !important;
  }

  .hint-col .card-slot,
  .hint-col .stacked-card:last-child {
    box-shadow: 0 0 0 3px #4ade80, 0 0 14px rgba(74, 222, 128, 0.65);
  }

  .card-corner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 700;
    font-size: 14px;
    line-height: 1;
  }

  .card-center {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 32px;
    line-height: 1;
  }
</style>

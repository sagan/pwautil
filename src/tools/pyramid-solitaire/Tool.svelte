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
    playErrorSound,
    playSelectSound,
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createNewPyramid,
    drawOrRedealPyramid,
    findPyramidHint,
    getPlayableCard,
    hasPyramidMoves,
    isPyramidUncovered,
    isSamePyramidSource,
    isValidPyramidState,
    PYRAMID_LAYOUT,
    remainingPyramidCards,
    removePyramidKing,
    removePyramidPair,
    undoPyramid,
    type PyramidHint,
    type PyramidSource,
    type PyramidState,
  } from "./engine";

  const TOOL_ID = "pyramid-solitaire" as const;

  interface PointerDragState {
    source: PyramidSource;
    card: Card;
    startX: number;
    startY: number;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
    cardWidth: number;
    cardHeight: number;
    active: boolean;
    hoverTargetId: string | null;
  }

  let game = $state<PyramidState>(createNewPyramid());
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<PyramidSource | null>(null);
  let hint = $state<PyramidHint | null>(null);

  // Animations & pointer drag
  let dealAnimating = $state(false);
  let dealEpoch = $state(0);
  let wasteAnimKey = $state(0);
  let stockAnimKey = $state(0);
  let scorePopup = $state<{ id: number; text: string } | null>(null);
  let drag = $state<PointerDragState | null>(null);
  let suppressClickUntil = 0;

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let dealAnimTimer: ReturnType<typeof setTimeout> | null = null;
  let popupTimer: ReturnType<typeof setTimeout> | null = null;

  let remaining = $derived(remainingPyramidCards(game.board));
  let clearedCount = $derived(28 - remaining);
  let noMovesLeft = $derived(!game.won && !hasPyramidMoves(game));
  let topStock = $derived(game.stock[game.stock.length - 1] ?? null);
  let topWaste = $derived(game.waste[game.waste.length - 1] ?? null);
  let canDraw = $derived(!game.won && (game.stock.length > 0 || (game.waste.length > 0 && game.redealsLeft > 0)));

  let ruleSections = $derived<RuleSection[]>([
    {
      heading: t("game.rules.objective"),
      items: [t("game.pyramid.rules.obj1")],
    },
    {
      heading: t("game.rules.gameplay"),
      items: [
        t("game.pyramid.rules.play1"),
        t("game.pyramid.rules.play2"),
        t("game.pyramid.rules.play3"),
        t("game.pyramid.rules.play4"),
      ],
    },
    {
      heading: t("game.rules.scoring"),
      items: [
        t("game.pyramid.rules.score1"),
        t("game.pyramid.rules.score2"),
      ],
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

  function showScorePopup(delta: number) {
    if (delta <= 0) return;
    scorePopup = { id: Date.now(), text: `+${delta}` };
    if (popupTimer) clearTimeout(popupTimer);
    popupTimer = setTimeout(() => {
      scorePopup = null;
    }, 880);
  }

  function buildMeta(s: PyramidState) {
    const status = s.won
      ? t("game.status.won")
      : !hasPyramidMoves(s)
        ? t("game.status.lost")
        : t("game.status.inProgress");
    return {
      summary: `${t("tool.pyramid-solitaire.name")} · ${status}`,
      inputPreview: `${t("game.score")}: ${s.score} | ${t("game.moves")}: ${s.moves} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: `${t("game.pyramid.cleared")}: ${28 - remainingPyramidCards(s.board)}/28`,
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
    drag = null;
    hint = null;
    scorePopup = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewPyramid();
    triggerDealAnimation();
    playDealBurstSound(5);
    scheduleSave(true);
  }

  function applyRemoval(next: PyramidState | null) {
    if (!next) return;
    const prev = game;
    const prevRows = prev.clearedRows.filter(Boolean).length;
    const nextRows = next.clearedRows.filter(Boolean).length;
    showScorePopup(next.score - prev.score);
    game = next;
    selected = null;
    hint = null;
    if (next.won) playWinSound();
    else if (nextRows > prevRows) playClearSound();
    else playCardSound();
    scheduleSave(next.won);
  }

  function sourceToId(src: PyramidSource): string {
    if (src.zone === "pyramid") return `pyramid-${src.index}`;
    return src.zone;
  }

  function parseDropTarget(id: string | null): PyramidSource | null {
    if (!id) return null;
    if (id === "stock") return { zone: "stock" };
    if (id === "waste") return { zone: "waste" };
    if (id.startsWith("pyramid-")) {
      const index = Number(id.slice("pyramid-".length));
      if (!Number.isNaN(index)) return { zone: "pyramid", index };
    }
    return null;
  }

  function startPointerDrag(e: PointerEvent, src: PyramidSource) {
    if (game.won || e.button !== 0) return;
    const card = getPlayableCard(game, src);
    if (!card) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    drag = {
      source: src,
      card,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      cardWidth: rect.width || 76,
      cardHeight: rect.height || 106,
      active: false,
      hoverTargetId: null,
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
    if (parsed && !isSamePyramidSource(drag.source, parsed)) {
      const targetCard = getPlayableCard(game, parsed);
      if (targetCard && drag.card.rank + targetCard.rank === 13) {
        drag.hoverTargetId = targetId;
        return;
      }
    }
    drag.hoverTargetId = null;
  }

  function handleWindowPointerUp(e: PointerEvent) {
    if (!drag) return;
    const current = drag;
    drag = null;
    if (!current.active) return;
    suppressClickUntil = Date.now() + 120;
    if (current.card.rank === 13) {
      applyRemoval(removePyramidKing(game, current.source));
      return;
    }
    const targetId = findDropTargetAt(e.clientX, e.clientY);
    const parsed = parseDropTarget(targetId);
    if (parsed && !isSamePyramidSource(current.source, parsed)) {
      const paired = removePyramidPair(game, current.source, parsed);
      if (paired) {
        applyRemoval(paired);
        return;
      }
      playErrorSound();
    }
    selected = null;
  }

  function handleSourceClick(src: PyramidSource) {
    if (Date.now() < suppressClickUntil || game.won) return;
    hint = null;
    const card = getPlayableCard(game, src);
    if (!card) return;

    // Kings (13) are removed immediately on click
    if (card.rank === 13) {
      applyRemoval(removePyramidKing(game, src));
      return;
    }

    if (selected) {
      if (isSamePyramidSource(selected, src)) {
        selected = null;
        return;
      }
      const paired = removePyramidPair(game, selected, src);
      if (paired) {
        applyRemoval(paired);
        return;
      }
      playErrorSound();
      selected = src;
      return;
    }

    selected = src;
    playSelectSound();
  }

  function handleDrawOrRedeal() {
    if (!canDraw) return;
    selected = null;
    hint = null;
    const wasRedeal = game.stock.length === 0;
    const next = drawOrRedealPyramid(game);
    if (next) {
      if (wasRedeal) {
        stockAnimKey += 1;
        playDealBurstSound(4);
      } else {
        wasteAnimKey += 1;
        playCardDealSound();
      }
      game = next;
      scheduleSave();
    }
  }

  function handleUndo() {
    selected = null;
    hint = null;
    game = undoPyramid(game);
    playUndoSound();
    scheduleSave();
  }

  function handleHint() {
    if (game.won) return;
    selected = null;
    hint = findPyramidHint(game);
  }

  function isHintedSource(src: PyramidSource): boolean {
    if (!hint) return false;
    if (hint.kind === "king") return isSamePyramidSource(hint.source, src);
    if (hint.kind === "pair") {
      return isSamePyramidSource(hint.a, src) || isSamePyramidSource(hint.b, src);
    }
    return false;
  }

  function isDraggingSource(src: PyramidSource): boolean {
    return Boolean(drag?.active && isSamePyramidSource(drag.source, src));
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewPyramid(),
      isValidPyramidState,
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
      if (!game.won && !noMovesLeft && game.moves > 0) {
        game.elapsedSeconds += 1;
        if (game.elapsedSeconds % 15 === 0) scheduleSave();
      }
    }, 1000);
  });

  onDestroy(() => {
    if (tickTimer) clearInterval(tickTimer);
    if (dealAnimTimer) clearTimeout(dealAnimTimer);
    if (popupTimer) clearTimeout(popupTimer);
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
      <span class="stat-pill">{t("game.score")}: <strong>{game.score}</strong></span>
      <span class="stat-pill">{t("game.moves")}: <strong>{game.moves}</strong></span>
      <span class="stat-pill">{t("game.pyramid.redeals")}: <strong>{game.redealsLeft}</strong></span>
      <span class="stat-pill">{t("game.time")}: <strong>{formatDuration(game.elapsedSeconds)}</strong></span>
      <span class="stat-pill">{clearedCount}/28</span>
    </div>

    <div class="toolbar-spacer"></div>

    <div class="action-group">
      <button type="button" class="btn btn-sm" onclick={handleHint} disabled={game.won || noMovesLeft}>
        {t("game.hint")}
      </button>
      <button type="button" class="btn btn-sm" onclick={handleUndo} disabled={game.history.length === 0}>
        {t("game.undo")}
      </button>
      <button type="button" class="btn btn-sm btn-primary" onclick={startNewGame}>
        {t("game.newGame")}
      </button>
      <GameRulesModal
        title={t("tool.pyramid-solitaire.name")}
        summary={t("game.pyramid.rules.summary")}
        sections={ruleSections}
      />
      <GameToolbarControls />
    </div>
  </div>

  {#if game.won}
    <div class="alert alert-success win-banner">
      <strong>{t("game.youWin")}</strong>
      <span>{t("game.score")}: {game.score} · {t("game.moves")}: {game.moves} · {formatDuration(game.elapsedSeconds)}</span>
      <button type="button" class="btn btn-sm btn-primary" onclick={startNewGame}>
        {t("game.playAgain")}
      </button>
    </div>
  {:else if noMovesLeft}
    <div class="alert alert-error win-banner">
      <strong>{t("game.noMoreMoves")}</strong>
      <span>{t("game.score")}: {game.score} · {t("game.pyramid.cleared")}: {clearedCount}/28</span>
      <div class="banner-actions">
        {#if game.history.length > 0}
          <button type="button" class="btn btn-sm" onclick={handleUndo}>{t("game.undo")}</button>
        {/if}
        <button type="button" class="btn btn-sm btn-primary" onclick={startNewGame}>
          {t("game.newGame")}
        </button>
      </div>
    </div>
  {/if}

  <div class="felt-board pyramid-felt">
    <div class="pyramid-stage">
      {#key dealEpoch}
        <div class="pyramid-canvas">
          {#if scorePopup}
            {#key scorePopup.id}
              <div class="score-popup pyramid-score-popup">{scorePopup.text}</div>
            {/key}
          {/if}
          {#each PYRAMID_LAYOUT as slot (slot.index)}
            {@const card = game.board[slot.index]}
            {#if card}
              {@const uncovered = isPyramidUncovered(game.board, slot.index)}
              {@const src: PyramidSource = { zone: "pyramid", index: slot.index }}
              {@const dropId = sourceToId(src)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="playing-card pyramid-card {getSuitColor(card.suit)}"
                class:card-draggable={uncovered}
                class:card-deal-anim={dealAnimating}
                class:uncovered
                class:covered={!uncovered}
                class:selected={isSamePyramidSource(selected, src)}
                class:dragging-origin={isDraggingSource(src)}
                class:drop-hover-valid={drag?.active && drag.hoverTargetId === dropId}
                class:hint-ring={isHintedSource(src)}
                style="left: calc({slot.x} * var(--py-col)); top: calc({slot.row} * var(--py-row-step)); z-index: {slot.row * 10 + slot.col + 1}; --deal-idx: {slot.index};"
                data-drop-target={uncovered ? dropId : undefined}
                onpointerdown={(e) => uncovered && startPointerDrag(e, src)}
                onclick={() => uncovered && handleSourceClick(src)}
              >
                <div class="card-corner">
                  <span>{getRankLabel(card.rank)}</span>
                  <span>{SUIT_SYMBOL[card.suit]}</span>
                </div>
                <div class="card-center">{SUIT_SYMBOL[card.suit]}</div>
              </div>
            {/if}
          {/each}
        </div>
      {/key}

      <div class="pyramid-bottom">
        <div class="pile-box">
          <span class="pile-label">{t("game.pyramid.drawPile")} ({game.stock.length})</span>
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="card-slot"
            class:hint-ring={hint?.kind === "redeal"}
            class:drop-hover-valid={drag?.active && drag.hoverTargetId === "stock"}
            data-drop-target={topStock ? "stock" : undefined}
            onclick={() => {
              if (topStock) handleSourceClick({ zone: "stock" });
              else if (game.waste.length > 0 && game.redealsLeft > 0) handleDrawOrRedeal();
            }}
          >
            {#if topStock}
              {#key stockAnimKey}
                <div
                  class="playing-card card-draggable {getSuitColor(topStock.suit)}"
                  class:card-land-anim={stockAnimKey > 0}
                  class:selected={isSamePyramidSource(selected, { zone: "stock" })}
                  class:dragging-origin={isDraggingSource({ zone: "stock" })}
                  class:hint-ring={isHintedSource({ zone: "stock" })}
                  onpointerdown={(e) => startPointerDrag(e, { zone: "stock" })}
                >
                  <div class="card-corner">
                    <span>{getRankLabel(topStock.rank)}</span>
                    <span>{SUIT_SYMBOL[topStock.suit]}</span>
                  </div>
                  <div class="card-center">{SUIT_SYMBOL[topStock.suit]}</div>
                </div>
              {/key}
            {:else if game.waste.length > 0 && game.redealsLeft > 0}
              <span class="slot-icon">↻</span>
            {:else}
              <span class="slot-icon">✕</span>
            {/if}
          </div>
        </div>

        <button
          type="button"
          class="draw-cycle-btn"
          class:hint-ring={hint?.kind === "draw" || hint?.kind === "redeal"}
          onclick={handleDrawOrRedeal}
          disabled={!canDraw}
          title={game.stock.length > 0 ? t("game.pyramid.drawNext") : t("game.pyramid.redeal")}
        >
          {#if game.stock.length > 0}
            <span>{t("game.pyramid.drawNext")} →</span>
          {:else}
            <span>↻ {t("game.pyramid.redeal")} ({game.redealsLeft})</span>
          {/if}
        </button>

        <div class="pile-box">
          <span class="pile-label">{t("game.pyramid.wastePile")} ({game.waste.length})</span>
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="card-slot"
            class:drop-hover-valid={drag?.active && drag.hoverTargetId === "waste"}
            data-drop-target={topWaste ? "waste" : undefined}
            onclick={() => topWaste && handleSourceClick({ zone: "waste" })}
          >
            {#if topWaste}
              {#key wasteAnimKey}
                <div
                  class="playing-card card-draggable card-land-anim {getSuitColor(topWaste.suit)}"
                  class:selected={isSamePyramidSource(selected, { zone: "waste" })}
                  class:dragging-origin={isDraggingSource({ zone: "waste" })}
                  class:hint-ring={isHintedSource({ zone: "waste" })}
                  onpointerdown={(e) => startPointerDrag(e, { zone: "waste" })}
                >
                  <div class="card-corner">
                    <span>{getRankLabel(topWaste.rank)}</span>
                    <span>{SUIT_SYMBOL[topWaste.suit]}</span>
                  </div>
                  <div class="card-center">{SUIT_SYMBOL[topWaste.suit]}</div>
                </div>
              {/key}
            {:else}
              <span class="slot-icon">13</span>
            {/if}
          </div>
        </div>
      </div>
    </div>
  </div>

  {#if drag?.active}
    <CardDragOverlay
      cards={[drag.card]}
      x={drag.x}
      y={drag.y}
      offsetX={drag.offsetX}
      offsetY={drag.offsetY}
      cardWidth={drag.cardWidth}
      cardHeight={drag.cardHeight}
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
  .stat-pills,
  .banner-actions {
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
    margin-top: 0;
  }

  .pyramid-felt {
    background: radial-gradient(circle at 50% 25%, #1a6b42 0%, #114c2f 75%, #0c3822 100%);
    border-radius: var(--radius-lg);
    padding: 18px 18px 22px;
    min-height: 580px;
    box-shadow: inset 0 2px 14px rgba(0, 0, 0, 0.3);
    user-select: none;
    overflow-x: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    --py-card-w: 76px;
    --py-card-h: 106px;
    --py-col: 84px;
    --py-row-step: 42px;
  }

  .pyramid-stage {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
    width: calc(var(--py-col) * 6 + var(--py-card-w));
    flex-shrink: 0;
  }

  .pyramid-canvas {
    position: relative;
    width: calc(var(--py-col) * 6 + var(--py-card-w));
    height: calc(var(--py-row-step) * 6 + var(--py-card-h));
  }

  .pyramid-score-popup {
    top: 4px;
  }

  .pyramid-card {
    position: absolute;
    transition: transform 0.12s ease, box-shadow 0.12s ease, filter 0.12s ease;
  }

  .pyramid-card.covered {
    background: #eef2f6;
    cursor: default;
  }

  .pyramid-card.uncovered:hover {
    transform: translateY(-3px);
    box-shadow: 0 6px 14px rgba(0, 0, 0, 0.35);
  }

  .pyramid-bottom {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: 20px;
  }

  .pile-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }

  .pile-label {
    font-size: 12px;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.78);
  }

  .draw-cycle-btn {
    padding: 9px 15px;
    margin-bottom: 34px;
    border-radius: 8px;
    border: 1.5px solid rgba(255, 255, 255, 0.4);
    background: rgba(15, 23, 42, 0.34);
    color: #fff;
    font-weight: 600;
    font-size: 13px;
    transition: background 0.15s ease, transform 0.12s ease;
  }

  .draw-cycle-btn:hover:not(:disabled) {
    background: rgba(15, 23, 42, 0.52);
    transform: translateY(-1px);
  }

  .draw-cycle-btn:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }

  .card-slot {
    width: var(--py-card-w);
    height: var(--py-card-h);
    border-radius: 8px;
    border: 2px dashed rgba(255, 255, 255, 0.28);
    background: rgba(0, 0, 0, 0.14);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    position: relative;
    cursor: pointer;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .slot-icon {
    font-size: 22px;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.38);
  }

  .playing-card {
    width: var(--py-card-w);
    height: var(--py-card-h);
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
  }

  .playing-card.red {
    color: #dc2626;
  }

  .playing-card.black {
    color: #0f172a;
  }

  .playing-card.selected {
    box-shadow: 0 0 0 3px #facc15, 0 6px 14px rgba(0, 0, 0, 0.38);
    transform: translateY(-3px);
  }

  .hint-ring {
    box-shadow: 0 0 0 3px #38bdf8, 0 0 14px rgba(56, 189, 248, 0.75) !important;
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
    font-size: 30px;
    line-height: 1;
  }
</style>

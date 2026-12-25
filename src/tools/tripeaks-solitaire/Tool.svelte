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
    playUndoSound,
    playWinSound,
  } from "../../lib/games/sound.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    canPlayTriPeaksCard,
    createNewTriPeaks,
    drawTriPeaksStock,
    findTriPeaksHint,
    hasTriPeaksMoves,
    isTriPeaksUncovered,
    isValidTriPeaksState,
    playTriPeaksCard,
    remainingTriPeaksCards,
    TRIPEAKS_LAYOUT,
    undoTriPeaks,
    type TriPeaksHint,
    type TriPeaksState,
  } from "./engine";

  const TOOL_ID = "tripeaks-solitaire" as const;

  interface PointerDragState {
    index: number;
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
    hoverWaste: boolean;
  }

  let game = $state<TriPeaksState>(createNewTriPeaks());
  let docId = $state("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let hint = $state<TriPeaksHint | null>(null);
  let shakeIndex = $state<number | null>(null);

  // Animations & pointer drag
  let dealAnimating = $state(false);
  let dealEpoch = $state(0);
  let flippedIds = $state<Set<string>>(new Set());
  let wasteAnimKey = $state(0);
  let scorePopup = $state<{ id: number; text: string } | null>(null);
  let drag = $state<PointerDragState | null>(null);
  let suppressClickUntil = 0;

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let shakeTimer: ReturnType<typeof setTimeout> | null = null;
  let dealAnimTimer: ReturnType<typeof setTimeout> | null = null;
  let fxTimer: ReturnType<typeof setTimeout> | null = null;
  let popupTimer: ReturnType<typeof setTimeout> | null = null;

  let remaining = $derived(remainingTriPeaksCards(game.board));
  let clearedCount = $derived(28 - remaining);
  let noMovesLeft = $derived(!game.won && !hasTriPeaksMoves(game));
  let topWaste = $derived(game.waste[game.waste.length - 1] ?? null);

  let ruleSections = $derived<RuleSection[]>([
    {
      heading: t("game.rules.objective"),
      items: [t("game.tripeaks.rules.obj1")],
    },
    {
      heading: t("game.rules.gameplay"),
      items: [
        t("game.tripeaks.rules.play1"),
        t("game.tripeaks.rules.play2"),
        t("game.tripeaks.rules.play3"),
        t("game.tripeaks.rules.play4"),
      ],
    },
    {
      heading: t("game.rules.scoring"),
      items: [
        t("game.tripeaks.rules.score1"),
        t("game.tripeaks.rules.score2"),
        t("game.tripeaks.rules.score3"),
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

  function flashFlipped(prev: TriPeaksState, next: TriPeaksState) {
    const newlyFlipped = new Set<string>();
    for (let i = 0; i < 28; i++) {
      const oldCard = prev.board[i];
      const newCard = next.board[i];
      if (oldCard && !oldCard.faceUp && newCard && newCard.faceUp) {
        newlyFlipped.add(newCard.id);
      }
    }
    flippedIds = newlyFlipped;
    if (fxTimer) clearTimeout(fxTimer);
    if (newlyFlipped.size > 0) {
      fxTimer = setTimeout(() => {
        flippedIds = new Set();
      }, 340);
    }
  }

  function buildMeta(s: TriPeaksState) {
    const status = s.won
      ? t("game.status.won")
      : !hasTriPeaksMoves(s)
        ? t("game.status.lost")
        : t("game.status.inProgress");
    return {
      summary: `${t("tool.tripeaks-solitaire.name")} · ${status}`,
      inputPreview: `${t("game.score")}: ${s.score} | ${t("game.moves")}: ${s.moves} | ${t("game.time")}: ${formatDuration(s.elapsedSeconds)}`,
      outputPreview: `${t("game.tripeaks.peaks")}: ${s.peaksCleared}/3 · ${28 - remainingTriPeaksCards(s.board)}/28`,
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
    hint = null;
    shakeIndex = null;
    drag = null;
    scorePopup = null;
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewTriPeaks();
    triggerDealAnimation();
    playDealBurstSound(5);
    scheduleSave(true);
  }

  function executeBoardPlay(index: number): boolean {
    const prev = game;
    const prevPeaks = prev.peaksCleared;
    const next = playTriPeaksCard(prev, index);
    if (!next) return false;
    flashFlipped(prev, next);
    wasteAnimKey += 1;
    showScorePopup(next.score - prev.score);
    game = next;
    hint = null;
    if (next.won) playWinSound();
    else if (next.peaksCleared > prevPeaks) playClearSound();
    else playCardSound();
    scheduleSave(next.won);
    return true;
  }

  function startPointerDrag(e: PointerEvent, index: number) {
    if (game.won || e.button !== 0) return;
    const card = game.board[index];
    if (!card || !card.faceUp || !isTriPeaksUncovered(game.board, index)) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    drag = {
      index,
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
      hoverWaste: false,
    };
  }

  function handleWindowPointerMove(e: PointerEvent) {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.active = true;
      hint = null;
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    const targetId = findDropTargetAt(e.clientX, e.clientY);
    drag.hoverWaste = targetId === "tripeaks-waste" && canPlayTriPeaksCard(game, drag.index);
  }

  function handleWindowPointerUp(e: PointerEvent) {
    if (!drag) return;
    const current = drag;
    drag = null;
    if (!current.active) return;
    suppressClickUntil = Date.now() + 120;
    const targetId = findDropTargetAt(e.clientX, e.clientY);
    if (targetId === "tripeaks-waste") {
      if (!executeBoardPlay(current.index)) {
        playErrorSound();
        shakeIndex = current.index;
        if (shakeTimer) clearTimeout(shakeTimer);
        shakeTimer = setTimeout(() => {
          shakeIndex = null;
        }, 280);
      }
    }
  }

  function handleBoardCardClick(index: number) {
    if (Date.now() < suppressClickUntil || game.won) return;
    hint = null;
    if (executeBoardPlay(index)) return;
    if (game.board[index]?.faceUp) {
      playErrorSound();
      shakeIndex = index;
      if (shakeTimer) clearTimeout(shakeTimer);
      shakeTimer = setTimeout(() => {
        shakeIndex = null;
      }, 280);
    }
  }

  function handleStockClick() {
    if (game.won || game.stock.length === 0) return;
    hint = null;
    const next = drawTriPeaksStock(game);
    if (next) {
      wasteAnimKey += 1;
      game = next;
      playCardDealSound();
      scheduleSave();
    }
  }

  function handleUndo() {
    hint = null;
    game = undoTriPeaks(game);
    playUndoSound();
    scheduleSave();
  }

  function handleHint() {
    if (game.won) return;
    hint = findTriPeaksHint(game);
  }

  onMount(async () => {
    const loaded = await loadOrCreateGameSession(
      TOOL_ID,
      () => createNewTriPeaks(),
      isValidTriPeaksState,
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
    if (shakeTimer) clearTimeout(shakeTimer);
    if (dealAnimTimer) clearTimeout(dealAnimTimer);
    if (fxTimer) clearTimeout(fxTimer);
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
      <span class="stat-pill">{t("game.tripeaks.streak")}: <strong>{game.streak}</strong></span>
      <span class="stat-pill">{t("game.tripeaks.peaks")}: <strong>{game.peaksCleared}/3</strong></span>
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
        title={t("tool.tripeaks-solitaire.name")}
        summary={t("game.tripeaks.rules.summary")}
        sections={ruleSections}
      />
      <GameToolbarControls />
    </div>
  </div>

  {#if game.won}
    <div class="alert alert-success win-banner">
      <strong>{t("game.youWin")}</strong>
      <span>
        {t("game.score")}: {game.score} · {t("game.tripeaks.maxStreak")}: {game.maxStreak} · {formatDuration(game.elapsedSeconds)}
      </span>
      <button type="button" class="btn btn-sm btn-primary" onclick={startNewGame}>
        {t("game.playAgain")}
      </button>
    </div>
  {:else if noMovesLeft}
    <div class="alert alert-error win-banner">
      <strong>{t("game.noMoreMoves")}</strong>
      <span>{t("game.score")}: {game.score} · {t("game.tripeaks.peaks")}: {game.peaksCleared}/3</span>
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

  <div class="felt-board tripeaks-felt">
    <div class="tripeaks-stage">
      {#key dealEpoch}
        <div class="peaks-canvas">
          {#each TRIPEAKS_LAYOUT as slot (slot.index)}
            {@const card = game.board[slot.index]}
            {#if card}
              {@const uncovered = card.faceUp && isTriPeaksUncovered(game.board, slot.index)}
              {@const playable = canPlayTriPeaksCard(game, slot.index)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="playing-card peak-card {card.faceUp ? getSuitColor(card.suit) : 'face-down'}"
                class:card-draggable={uncovered}
                class:card-deal-anim={dealAnimating}
                class:card-flip-anim={flippedIds.has(card.id)}
                class:playable
                class:peak-top={slot.isPeak}
                class:dragging-origin={drag?.active && drag.index === slot.index}
                class:hint-ring={hint?.kind === "board" && hint.index === slot.index}
                class:card-shake-anim={shakeIndex === slot.index}
                style="left: calc({slot.x} * var(--tp-col)); top: calc({slot.row} * var(--tp-row-step)); z-index: {slot.row * 10 + slot.index}; --deal-idx: {slot.index};"
                onpointerdown={(e) => uncovered && startPointerDrag(e, slot.index)}
                onclick={() => handleBoardCardClick(slot.index)}
              >
                {#if card.faceUp}
                  <div class="card-corner">
                    <span>{getRankLabel(card.rank)}</span>
                    <span>{SUIT_SYMBOL[card.suit]}</span>
                  </div>
                  <div class="card-center">{SUIT_SYMBOL[card.suit]}</div>
                {:else if slot.isPeak}
                  <span class="peak-crown">▲</span>
                {/if}
              </div>
            {:else if slot.isPeak}
              <div
                class="peak-cleared-mark"
                style="left: calc({slot.x} * var(--tp-col)); top: calc({slot.row} * var(--tp-row-step));"
                aria-hidden="true"
              >
                ★
              </div>
            {/if}
          {/each}
        </div>
      {/key}

      <div class="tripeaks-bottom">
        <div class="pile-box">
          <span class="pile-label">{t("game.solitaire.stock")} ({game.stock.length})</span>
          <button
            type="button"
            class="card-slot stock-slot"
            class:hint-ring={hint?.kind === "stock"}
            onclick={handleStockClick}
            disabled={game.stock.length === 0 || game.won}
            aria-label={t("game.solitaire.stock")}
          >
            {#if game.stock.length > 0}
              <div class="playing-card face-down">
                <span class="stock-count">{game.stock.length}</span>
              </div>
            {:else}
              <span class="slot-icon">✕</span>
            {/if}
          </button>
        </div>

        <div class="pile-box waste-box">
          <span class="pile-label">{t("game.tripeaks.waste")}</span>
          <div
            class="card-slot waste-slot"
            class:drop-hover-valid={drag?.active && drag.hoverWaste}
            data-drop-target="tripeaks-waste"
          >
            {#if scorePopup}
              {#key scorePopup.id}
                <div class="score-popup">{scorePopup.text}</div>
              {/key}
            {/if}
            {#if topWaste}
              {#key wasteAnimKey}
                <div class="playing-card waste-card card-land-anim {getSuitColor(topWaste.suit)}">
                  <div class="card-corner">
                    <span>{getRankLabel(topWaste.rank)}</span>
                    <span>{SUIT_SYMBOL[topWaste.suit]}</span>
                  </div>
                  <div class="card-center">{SUIT_SYMBOL[topWaste.suit]}</div>
                </div>
              {/key}
            {/if}
          </div>
        </div>

        {#if game.streak >= 2}
          <div class="streak-badge">
            <span>🔥 {t("game.tripeaks.streak")} ×{game.streak}</span>
            <small>+{Math.min(game.streak, 5) * 100}</small>
          </div>
        {/if}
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

  .tripeaks-felt {
    background: radial-gradient(circle at 50% 25%, #1a6b42 0%, #114c2f 75%, #0c3822 100%);
    border-radius: var(--radius-lg);
    padding: 20px 18px 22px;
    min-height: 540px;
    box-shadow: inset 0 2px 14px rgba(0, 0, 0, 0.3);
    user-select: none;
    overflow-x: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    --tp-card-w: 76px;
    --tp-card-h: 106px;
    --tp-col: 82px;
    --tp-row-step: 52px;
  }

  .tripeaks-stage {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 28px;
    width: calc(var(--tp-col) * 9 + var(--tp-card-w));
    flex-shrink: 0;
  }

  .peaks-canvas {
    position: relative;
    width: calc(var(--tp-col) * 9 + var(--tp-card-w));
    height: calc(var(--tp-row-step) * 3 + var(--tp-card-h));
  }

  .peak-card {
    position: absolute;
    transition: transform 0.12s ease, box-shadow 0.12s ease;
  }

  .peak-card.playable:hover {
    transform: translateY(-4px);
    box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.85), 0 8px 16px rgba(0, 0, 0, 0.38);
  }

  .peak-cleared-mark {
    position: absolute;
    width: var(--tp-card-w);
    height: var(--tp-card-h);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 28px;
    color: rgba(250, 204, 21, 0.45);
    pointer-events: none;
  }

  .peak-crown {
    font-size: 16px;
    color: rgba(255, 255, 255, 0.45);
  }

  .tripeaks-bottom {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: 24px;
    position: relative;
  }

  .pile-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    position: relative;
  }

  .pile-label {
    font-size: 12px;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.78);
  }

  .card-slot {
    width: var(--tp-card-w);
    height: var(--tp-card-h);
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

  .stock-slot:disabled {
    cursor: default;
  }

  .slot-icon {
    font-size: 22px;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.35);
  }

  .playing-card {
    width: var(--tp-card-w);
    height: var(--tp-card-h);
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

  .waste-card {
    cursor: default;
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
    cursor: default;
  }

  .stock-slot .playing-card.face-down {
    cursor: pointer;
  }

  .stock-count {
    background: rgba(15, 23, 42, 0.72);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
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

  .streak-badge {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(250, 204, 21, 0.16);
    border: 1px solid rgba(250, 204, 21, 0.45);
    color: #fef08a;
    font-weight: 700;
    font-size: 13px;
  }

  .streak-badge small {
    font-size: 11px;
    opacity: 0.88;
  }
</style>

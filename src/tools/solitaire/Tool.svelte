<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { getRankLabel, getSuitColor, SUIT_SYMBOL, type Card } from "../../lib/games/cards";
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

  let game = $state<SolitaireState>(createNewSolitaire(1));
  let docId = $state<string>("");
  let createdAt = Date.now();
  let initialized = $state(false);
  let selected = $state<SolitaireSource | null>(null);
  let hint = $state<SolitaireHint | null>(null);
  let dragSource = $state<SolitaireSource | null>(null);
  let autoCompleting = $state(false);

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let autoTimer: ReturnType<typeof setInterval> | null = null;

  let showAutoComplete = $derived(canAutoComplete(game));
  let completedCards = $derived(foundationCount(game));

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
    const session = startNewGameSessionId(TOOL_ID);
    docId = session.docId;
    createdAt = session.createdAt;
    game = createNewSolitaire(mode);
    scheduleSave(true);
  }

  function applyState(next: SolitaireState | null) {
    if (!next) return;
    const prevFound = foundationCount(game);
    const nextFound = foundationCount(next);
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
    game = drawFromStock(game);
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

  function handleWasteClick() {
    if (autoCompleting || game.waste.length === 0) return;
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
    if (autoCompleting) return;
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
    if (autoCompleting) return;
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

  function handleDragStart(e: DragEvent, src: SolitaireSource) {
    if (autoCompleting) return;
    dragSource = src;
    selected = src;
    e.dataTransfer?.setData("text/plain", JSON.stringify(src));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }

  function handleDrop(e: DragEvent, target: SolitaireTarget) {
    e.preventDefault();
    if (dragSource) {
      applyState(moveCards(game, dragSource, target));
    }
    dragSource = null;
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
                class:selected={isTop && isSelectedSource({ zone: "waste" })}
                class:hint-ring={isTop && isHintedSource({ zone: "waste" })}
                style="left: calc({idx} * var(--waste-step, 22px)); z-index: {idx + 1};"
                draggable={isTop}
                ondragstart={(e) => isTop && handleDragStart(e, { zone: "waste" })}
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
            onclick={() => handleFoundationClick(fIdx)}
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) => handleDrop(e, { zone: "foundation", pile: fIdx })}
          >
            {#if top}
              <div
                class="playing-card {getSuitColor(top.suit)}"
                class:selected={isSelectedSource({ zone: "foundation", pile: fIdx })}
                draggable="true"
                ondragstart={(e) => handleDragStart(e, { zone: "foundation", pile: fIdx })}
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

    <div class="tableau-row">
      {#each game.tableau as pile, colIdx}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="tableau-col"
          class:hint-col={isHintedTarget({ zone: "tableau", pile: colIdx })}
          ondragover={(e) => e.preventDefault()}
          ondrop={(e) => handleDrop(e, { zone: "tableau", pile: colIdx })}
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
                class:selected={card.faceUp && isSelectedSource({ zone: "tableau", pile: colIdx, index: cardIdx })}
                class:hint-ring={card.faceUp && isHintedSource({ zone: "tableau", pile: colIdx, index: cardIdx })}
                style="top: calc({upCount} * var(--card-step, 26px) + {downCount} * var(--card-down-step, 12px)); z-index: {cardIdx + 1};"
                draggable={card.faceUp}
                ondragstart={(e) => card.faceUp && handleDragStart(e, { zone: "tableau", pile: colIdx, index: cardIdx })}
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
    transition: transform 0.1s ease, box-shadow 0.1s ease;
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

<script lang="ts">
  import { untrack, type Component } from "svelte";
  import Icon from "../lib/components/Icon.svelte";
  import HistoryDrawer from "../lib/components/HistoryDrawer.svelte";
  import { getToolById, getCategoryById } from "../lib/tools/registry";
  import { router } from "../lib/router/router.svelte";
  import { historyStore, type HistoryEntry } from "../lib/storage/history.svelte";
  import { t } from "../lib/i18n/i18n.svelte";
  import { gameFullscreen } from "../lib/games/fullscreen.svelte";

  interface Props {
    toolId: string;
    historyOpen?: boolean;
    onHistoryOpenChange?: (open: boolean) => void;
  }

  let { toolId, historyOpen = false, onHistoryOpenChange }: Props = $props();

  let tool = $derived(getToolById(toolId));
  let category = $derived(tool ? getCategoryById(tool.category) : undefined);
  let isFav = $derived(tool ? historyStore.isFavorite(tool.id) : false);
  let toolHistoryCount = $derived(tool ? historyStore.forTool(tool.id).length : 0);

  let LoadedComponent = $state<Component<Record<string, never>> | null>(null);
  let loading = $state(true);
  let loadError = $state("");
  let localHistoryOpen = $state(false);
  let infoOpen = $state(false);
  let headerEl = $state<HTMLElement | null>(null);
  let gameStageEl = $state<HTMLDivElement | null>(null);
  let restoreTick = $state(0);
  let isGameTool = $derived(tool?.category === "games");

  let isHistoryDrawerOpen = $derived(onHistoryOpenChange ? historyOpen : localHistoryOpen);

  function setHistoryOpen(open: boolean) {
    if (onHistoryOpenChange) {
      onHistoryOpenChange(open);
    } else {
      localHistoryOpen = open;
    }
  }

  $effect(() => {
    void toolId;
    infoOpen = false;
    untrack(() => {
      if (gameFullscreen.active) {
        void gameFullscreen.exit();
      }
    });
  });

  $effect(() => {
    if (!isGameTool || !gameStageEl) {
      gameFullscreen.attach(null);
      return;
    }
    const el = gameStageEl;
    gameFullscreen.attach(el);
    const onFsChange = () => gameFullscreen.syncFromDocument();
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      untrack(() => {
        if (gameFullscreen.active) {
          void gameFullscreen.exit();
        }
      });
      gameFullscreen.attach(null);
    };
  });

  $effect(() => {
    const currentTool = tool;
    LoadedComponent = null;
    loadError = "";
    if (!currentTool) {
      loading = false;
      return;
    }
    loading = true;
    let cancelled = false;
    currentTool
      .loader()
      .then((mod) => {
        if (!cancelled) {
          LoadedComponent = mod.default;
          loading = false;
        }
      })
      .catch((err) => {
        if (!cancelled) {
          loadError = err instanceof Error ? err.message : String(err);
          loading = false;
        }
      });

    return () => {
      cancelled = true;
    };
  });

  function handleRestore(entry: HistoryEntry) {
    router.replaceQuery(entry.params);
    restoreTick += 1;
  }

  function handleWindowClick(e: MouseEvent) {
    if (infoOpen && headerEl && !headerEl.contains(e.target as Node)) {
      infoOpen = false;
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (infoOpen && e.key === "Escape") {
      infoOpen = false;
    }
    if (gameFullscreen.active && e.key === "Escape" && !document.fullscreenElement) {
      void gameFullscreen.exit();
    }
  }
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

{#if !tool}
  <div class="panel not-found">
    <h2>{t("common.toolNotFound")}</h2>
    <button type="button" class="btn btn-primary" onclick={() => router.navigate("/")}>
      {t("common.backHome")}
    </button>
  </div>
{:else}
  <div class="tool-header" bind:this={headerEl}>
    <div class="tool-header-main">
      <h1>
        {#if category}<a
            class="title-category"
            href="/category/{category.id}"
            onclick={(e) => {
              e.preventDefault();
              router.navigate(`/category/${category.id}`);
            }}
          >
            {t(category.nameKey)}
          </a><span class="title-sep">/</span>{/if}<span class="title-name">{t(tool.nameKey)}</span>
      </h1>
    </div>

    <div class="tool-actions">
      <button
        type="button"
        class="btn btn-sm btn-ghost icon-btn"
        class:active={infoOpen}
        onclick={() => (infoOpen = !infoOpen)}
        title={t("nav.toolInfo")}
        aria-label={t("nav.toolInfo")}
        aria-expanded={infoOpen}
      >
        <Icon name="info" size={16} />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost icon-btn"
        class:fav-active={isFav}
        onclick={() => historyStore.toggleFavorite(tool.id)}
        title={isFav ? t("common.unfavorite") : t("common.favorite")}
        aria-label={isFav ? t("common.unfavorite") : t("common.favorite")}
      >
        <Icon name={isFav ? "star-filled" : "star"} size={16} />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost icon-btn"
        class:history-active={isHistoryDrawerOpen}
        onclick={() => {
          infoOpen = false;
          setHistoryOpen(true);
        }}
        title={t("common.history")}
        aria-label={t("common.history")}
        aria-expanded={isHistoryDrawerOpen}
      >
        <Icon name="history" size={16} />
        {#if toolHistoryCount > 0}
          <span class="mini-count">{toolHistoryCount}</span>
        {/if}
      </button>
    </div>

    {#if infoOpen}
      <div class="info-popover" role="tooltip">
        <p class="info-desc">{t(tool.descKey)}</p>
      </div>
    {/if}
  </div>

  {#if loading}
    <div class="panel loading-box">
      <div class="spinner"></div>
      <span>{t("common.loadingTool")}</span>
    </div>
  {:else if loadError}
    <div class="alert alert-error">{loadError}</div>
  {:else if LoadedComponent}
    {#if isGameTool}
      <div
        class="game-fullscreen-stage"
        class:is-fullscreen={gameFullscreen.active}
        bind:this={gameStageEl}
      >
        {#key `${tool.id}-${restoreTick}`}
          <LoadedComponent />
        {/key}
      </div>
    {:else}
      {#key `${tool.id}-${restoreTick}`}
        <LoadedComponent />
      {/key}
    {/if}
  {/if}

  <HistoryDrawer
    toolId={tool.id}
    open={isHistoryDrawerOpen}
    onclose={() => setHistoryOpen(false)}
    onrestore={handleRestore}
  />
{/if}

<style>
  .tool-header {
    position: relative;
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 14px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--border);
  }

  @media (max-width: 960px) {
    .tool-header {
      display: flex;
    }
  }

  .tool-header-main {
    min-width: 0;
    flex: 1;
  }

  .tool-header h1 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.35;
    display: flex;
    align-items: center;
    min-width: 0;
    white-space: nowrap;
  }

  .title-category {
    color: var(--text-secondary);
    font-weight: 500;
    text-decoration: none;
    flex-shrink: 0;
    transition: color 0.15s;
  }

  .title-category:hover {
    color: var(--primary);
  }

  .title-sep {
    margin: 0 5px;
    color: var(--text-muted);
    font-weight: 400;
    flex-shrink: 0;
  }

  .title-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tool-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .icon-btn {
    padding: 5px 6px;
    color: var(--text-secondary);
  }

  .icon-btn:hover,
  .icon-btn.active {
    color: var(--text);
    background: var(--bg-subtle);
  }

  .fav-active,
  .fav-active:hover {
    color: var(--warning);
  }

  .history-active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .mini-count {
    font-size: 11px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .info-popover {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 12px 14px;
    z-index: 30;
  }

  .info-desc {
    margin: 0;
    font-size: 13px;
    line-height: 1.55;
    color: var(--text-secondary);
  }

  .loading-box {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 48px 16px;
    color: var(--text-muted);
  }

  .spinner {
    width: 18px;
    height: 18px;
    border: 2px solid var(--border-strong);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .not-found {
    text-align: center;
    padding: 40px;
  }

  .game-fullscreen-stage {
    width: 100%;
  }

  .game-fullscreen-stage.is-fullscreen,
  .game-fullscreen-stage:fullscreen {
    position: fixed;
    inset: 0;
    z-index: 9999;
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    display: flex;
    flex-direction: column;
    overflow: auto;
    background: var(--bg);
    padding: 10px 16px 14px;
    box-sizing: border-box;
  }

  .game-fullscreen-stage.is-fullscreen :global(.game-shell),
  .game-fullscreen-stage:fullscreen :global(.game-shell) {
    width: 100%;
    max-width: none;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  /* 2-column board game layouts expand to fill viewport */
  .game-fullscreen-stage.is-fullscreen :global(.chess-layout),
  .game-fullscreen-stage:fullscreen :global(.chess-layout),
  .game-fullscreen-stage.is-fullscreen :global(.checkers-layout),
  .game-fullscreen-stage:fullscreen :global(.checkers-layout),
  .game-fullscreen-stage.is-fullscreen :global(.xq-layout),
  .game-fullscreen-stage:fullscreen :global(.xq-layout),
  .game-fullscreen-stage.is-fullscreen :global(.shogi-layout),
  .game-fullscreen-stage:fullscreen :global(.shogi-layout),
  .game-fullscreen-stage.is-fullscreen :global(.dsq-layout),
  .game-fullscreen-stage:fullscreen :global(.dsq-layout),
  .game-fullscreen-stage.is-fullscreen :global(.bg-layout),
  .game-fullscreen-stage:fullscreen :global(.bg-layout),
  .game-fullscreen-stage.is-fullscreen :global(.sudoku-layout),
  .game-fullscreen-stage:fullscreen :global(.sudoku-layout),
  .game-fullscreen-stage.is-fullscreen :global(.picross-layout),
  .game-fullscreen-stage:fullscreen :global(.picross-layout),
  .game-fullscreen-stage.is-fullscreen :global(.hrd-layout),
  .game-fullscreen-stage:fullscreen :global(.hrd-layout) {
    flex: 1;
    min-height: 0;
    align-items: stretch;
  }

  .game-fullscreen-stage.is-fullscreen :global(.board-panel),
  .game-fullscreen-stage:fullscreen :global(.board-panel),
  .game-fullscreen-stage.is-fullscreen :global(.board-wrap),
  .game-fullscreen-stage:fullscreen :global(.board-wrap) {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: safe center;
  }

  .game-fullscreen-stage.is-fullscreen :global(.status-bar),
  .game-fullscreen-stage:fullscreen :global(.status-bar),
  .game-fullscreen-stage.is-fullscreen :global(.score-bar),
  .game-fullscreen-stage:fullscreen :global(.score-bar),
  .game-fullscreen-stage.is-fullscreen :global(.hand-tray),
  .game-fullscreen-stage:fullscreen :global(.hand-tray),
  .game-fullscreen-stage.is-fullscreen :global(.side-tray),
  .game-fullscreen-stage:fullscreen :global(.side-tray) {
    max-width: min(100%, 960px);
  }

  /* Square boards (Gomoku, Reversi, Chess, Sudoku) fill full viewport height */
  .game-fullscreen-stage.is-fullscreen :global(.gomoku-svg),
  .game-fullscreen-stage:fullscreen :global(.gomoku-svg),
  .game-fullscreen-stage.is-fullscreen :global(.reversi-board),
  .game-fullscreen-stage:fullscreen :global(.reversi-board),
  .game-fullscreen-stage.is-fullscreen :global(.chess-board),
  .game-fullscreen-stage:fullscreen :global(.chess-board),
  .game-fullscreen-stage.is-fullscreen :global(.checkers-board),
  .game-fullscreen-stage:fullscreen :global(.checkers-board),
  .game-fullscreen-stage.is-fullscreen :global(.sudoku-grid),
  .game-fullscreen-stage:fullscreen :global(.sudoku-grid) {
    width: min(100%, calc(100dvh - 148px));
    max-width: none;
    height: auto;
  }

  .game-fullscreen-stage.is-fullscreen :global(.chess-board .piece),
  .game-fullscreen-stage:fullscreen :global(.chess-board .piece) {
    font-size: clamp(32px, 6.2vh, 74px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.sudoku-grid .cell-value),
  .game-fullscreen-stage:fullscreen :global(.sudoku-grid .cell-value) {
    font-size: clamp(22px, 4.2vh, 48px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.sudoku-grid .notes-grid),
  .game-fullscreen-stage:fullscreen :global(.sudoku-grid .notes-grid) {
    font-size: clamp(10px, 1.4vh, 16px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.picross-board-scroll),
  .game-fullscreen-stage:fullscreen :global(.picross-board-scroll) {
    flex: 1;
    min-height: 0;
    width: 100%;
    display: flex;
    align-items: safe center;
    justify-content: safe center;
    overflow: auto;
    padding: 4px;
  }

  .game-fullscreen-stage.is-fullscreen :global(.picross-shell .status-bar),
  .game-fullscreen-stage:fullscreen :global(.picross-shell .status-bar) {
    max-width: none;
  }

  /* Tall aspect-ratio boards (Xiangqi, Shogi, Doushouqi, Huarongdao) */
  .game-fullscreen-stage.is-fullscreen :global(.xq-svg),
  .game-fullscreen-stage:fullscreen :global(.xq-svg) {
    width: min(100%, calc((100dvh - 148px) * 0.9));
    max-width: none;
    height: auto;
  }

  .game-fullscreen-stage.is-fullscreen :global(.shogi-svg),
  .game-fullscreen-stage:fullscreen :global(.shogi-svg) {
    width: min(100%, calc((100dvh - 240px) * 0.96));
    max-width: none;
    height: auto;
  }

  .game-fullscreen-stage.is-fullscreen :global(.dsq-svg),
  .game-fullscreen-stage:fullscreen :global(.dsq-svg) {
    width: min(100%, calc((100dvh - 240px) * 0.78));
    max-width: none;
    height: auto;
  }

  .game-fullscreen-stage.is-fullscreen :global(.board-frame),
  .game-fullscreen-stage:fullscreen :global(.board-frame) {
    width: min(100%, calc((100dvh - 190px) * 0.8));
    max-width: none;
    flex-shrink: 0;
  }

  .game-fullscreen-stage.is-fullscreen :global(.board-frame .piece-label),
  .game-fullscreen-stage:fullscreen :global(.board-frame .piece-label) {
    font-size: clamp(16px, min(4.5vw, 3.2vh), 36px);
  }

  /* On mobile / narrow viewports where 2-column game layouts stack vertically,
     let the fullscreen container scroll naturally instead of squashing the board panel */
  @media (max-width: 900px) {
    .game-fullscreen-stage.is-fullscreen,
    .game-fullscreen-stage:fullscreen {
      padding: 8px 10px 14px;
    }

    .game-fullscreen-stage.is-fullscreen :global(.game-shell),
    .game-fullscreen-stage:fullscreen :global(.game-shell) {
      flex: 0 0 auto;
      min-height: auto;
    }

    .game-fullscreen-stage.is-fullscreen :global(.chess-layout),
    .game-fullscreen-stage:fullscreen :global(.chess-layout),
    .game-fullscreen-stage.is-fullscreen :global(.checkers-layout),
    .game-fullscreen-stage:fullscreen :global(.checkers-layout),
    .game-fullscreen-stage.is-fullscreen :global(.xq-layout),
    .game-fullscreen-stage:fullscreen :global(.xq-layout),
    .game-fullscreen-stage.is-fullscreen :global(.shogi-layout),
    .game-fullscreen-stage:fullscreen :global(.shogi-layout),
    .game-fullscreen-stage.is-fullscreen :global(.dsq-layout),
    .game-fullscreen-stage:fullscreen :global(.dsq-layout),
    .game-fullscreen-stage.is-fullscreen :global(.bg-layout),
    .game-fullscreen-stage:fullscreen :global(.bg-layout),
    .game-fullscreen-stage.is-fullscreen :global(.sudoku-layout),
    .game-fullscreen-stage:fullscreen :global(.sudoku-layout),
    .game-fullscreen-stage.is-fullscreen :global(.picross-layout),
    .game-fullscreen-stage:fullscreen :global(.picross-layout),
    .game-fullscreen-stage.is-fullscreen :global(.hrd-layout),
    .game-fullscreen-stage:fullscreen :global(.hrd-layout) {
      flex: 0 0 auto;
      min-height: auto;
      align-items: start;
    }

    .game-fullscreen-stage.is-fullscreen :global(.board-panel),
    .game-fullscreen-stage:fullscreen :global(.board-panel),
    .game-fullscreen-stage.is-fullscreen :global(.board-wrap),
    .game-fullscreen-stage:fullscreen :global(.board-wrap) {
      flex: 0 0 auto;
      min-height: auto;
      justify-content: flex-start;
    }

    .game-fullscreen-stage.is-fullscreen :global(.picross-board-scroll),
    .game-fullscreen-stage:fullscreen :global(.picross-board-scroll) {
      flex: 0 0 auto;
      min-height: auto;
      align-items: flex-start;
    }
  }

  /* Backgammon full-bleed board */
  .game-fullscreen-stage.is-fullscreen :global(.bg-board-wrapper),
  .game-fullscreen-stage:fullscreen :global(.bg-board-wrapper) {
    width: 100%;
    max-width: none;
    flex: 1;
    display: flex;
    flex-direction: column;
  }

  .game-fullscreen-stage.is-fullscreen :global(.bg-board),
  .game-fullscreen-stage:fullscreen :global(.bg-board) {
    flex: 1;
    min-height: calc(100dvh - 210px);
    width: 100%;
  }

  /* Minesweeper dynamic cell scaling */
  .game-fullscreen-stage.is-fullscreen :global(.mine-grid),
  .game-fullscreen-stage:fullscreen :global(.mine-grid) {
    --mine-cell: clamp(32px, min(calc((100vw - 88px) / var(--mine-cols)), calc((100dvh - 240px) / var(--mine-rows))), 60px);
  }

  /* Card Games (Solitaire, FreeCell, Spider Solitaire) fill entire viewport & scale cards */
  .game-fullscreen-stage.is-fullscreen :global(.felt-board),
  .game-fullscreen-stage:fullscreen :global(.felt-board) {
    flex: 1;
    min-height: calc(100dvh - 90px);
    display: flex;
    flex-direction: column;
    padding: clamp(16px, 2.2vh, 30px) clamp(18px, 2.4vw, 38px);
    --card-step: clamp(28px, 3.2vh, 46px);
    --card-down-step: clamp(12px, 1.3vh, 18px);
    --waste-step: clamp(28px, 2.2vw, 44px);
  }

  /* FreeCell top row + 8 cascades scale proportionally */
  .game-fullscreen-stage.is-fullscreen :global(.top-row),
  .game-fullscreen-stage:fullscreen :global(.top-row) {
    gap: clamp(14px, 1.8vw, 32px);
    margin-bottom: clamp(18px, 2.4vh, 32px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.cell-group),
  .game-fullscreen-stage:fullscreen :global(.cell-group) {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: clamp(10px, 1.1vw, 20px);
    flex: 1;
  }

  .game-fullscreen-stage.is-fullscreen :global(.cascades-row),
  .game-fullscreen-stage:fullscreen :global(.cascades-row) {
    gap: clamp(10px, 1.1vw, 20px);
    flex: 1;
  }

  .game-fullscreen-stage.is-fullscreen :global(.cascade-col),
  .game-fullscreen-stage:fullscreen :global(.cascade-col),
  .game-fullscreen-stage.is-fullscreen :global(.tableau-col),
  .game-fullscreen-stage:fullscreen :global(.tableau-col),
  .game-fullscreen-stage.is-fullscreen :global(.spider-col),
  .game-fullscreen-stage:fullscreen :global(.spider-col) {
    min-height: calc(100dvh - 340px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.cell-group .card-slot),
  .game-fullscreen-stage:fullscreen :global(.cell-group .card-slot),
  .game-fullscreen-stage.is-fullscreen :global(.cascade-col .card-slot),
  .game-fullscreen-stage:fullscreen :global(.cascade-col .card-slot),
  .game-fullscreen-stage.is-fullscreen :global(.cascade-col .playing-card),
  .game-fullscreen-stage:fullscreen :global(.cascade-col .playing-card),
  .game-fullscreen-stage.is-fullscreen :global(.tableau-col .card-slot),
  .game-fullscreen-stage:fullscreen :global(.tableau-col .card-slot),
  .game-fullscreen-stage.is-fullscreen :global(.tableau-col .playing-card),
  .game-fullscreen-stage:fullscreen :global(.tableau-col .playing-card) {
    width: 100%;
    height: auto;
    aspect-ratio: 5 / 7;
    max-height: 24vh;
    border-radius: 10px;
    padding: clamp(6px, 0.7vw, 12px) clamp(7px, 0.8vw, 14px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.cell-group .card-slot .playing-card),
  .game-fullscreen-stage:fullscreen :global(.cell-group .card-slot .playing-card) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    max-height: none;
    border-radius: 8px;
    padding: clamp(6px, 0.7vw, 12px) clamp(7px, 0.8vw, 14px);
  }

  /* Solitaire top row cards & tableau */
  .game-fullscreen-stage.is-fullscreen :global(.stock-waste .card-slot),
  .game-fullscreen-stage:fullscreen :global(.stock-waste .card-slot),
  .game-fullscreen-stage.is-fullscreen :global(.stock-waste .playing-card),
  .game-fullscreen-stage:fullscreen :global(.stock-waste .playing-card),
  .game-fullscreen-stage.is-fullscreen :global(.foundations .card-slot),
  .game-fullscreen-stage:fullscreen :global(.foundations .card-slot),
  .game-fullscreen-stage.is-fullscreen :global(.foundations .playing-card),
  .game-fullscreen-stage:fullscreen :global(.foundations .playing-card) {
    width: clamp(96px, 11vw, 195px);
    height: auto;
    aspect-ratio: 5 / 7;
    max-height: 24vh;
    border-radius: 10px;
    padding: clamp(6px, 0.7vw, 12px) clamp(7px, 0.8vw, 14px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.waste-fan),
  .game-fullscreen-stage:fullscreen :global(.waste-fan) {
    width: clamp(160px, 18vw, 310px);
    height: auto;
    min-height: clamp(134px, 15.4vw, 24vh);
  }

  .game-fullscreen-stage.is-fullscreen :global(.tableau-row),
  .game-fullscreen-stage:fullscreen :global(.tableau-row) {
    gap: clamp(12px, 1.3vw, 24px);
    flex: 1;
  }

  /* Spider Solitaire 10 columns & cards */
  .game-fullscreen-stage.is-fullscreen :global(.spider-tableau),
  .game-fullscreen-stage:fullscreen :global(.spider-tableau) {
    gap: clamp(8px, 0.9vw, 16px);
    flex: 1;
    --card-step: clamp(26px, 2.8vh, 40px);
    --card-down-step: clamp(10px, 1.1vh, 15px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.spider-card),
  .game-fullscreen-stage:fullscreen :global(.spider-card),
  .game-fullscreen-stage.is-fullscreen :global(.empty-col-slot),
  .game-fullscreen-stage:fullscreen :global(.empty-col-slot) {
    height: auto;
    aspect-ratio: 5 / 7;
    max-height: 21vh;
    border-radius: 9px;
    padding: clamp(5px, 0.55vw, 10px) clamp(6px, 0.65vw, 12px);
  }

  /* Scaled card typography in fullscreen */
  .game-fullscreen-stage.is-fullscreen :global(.card-corner),
  .game-fullscreen-stage:fullscreen :global(.card-corner) {
    font-size: clamp(16px, 1.5vw, 28px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.card-center),
  .game-fullscreen-stage:fullscreen :global(.card-center) {
    font-size: clamp(38px, 4vw, 76px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.card-top),
  .game-fullscreen-stage:fullscreen :global(.card-top) {
    font-size: clamp(14px, 1.25vw, 24px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.card-mid),
  .game-fullscreen-stage:fullscreen :global(.card-mid) {
    font-size: clamp(30px, 3vw, 60px);
  }

  .game-fullscreen-stage.is-fullscreen :global(.slot-label),
  .game-fullscreen-stage:fullscreen :global(.slot-label) {
    font-size: clamp(14px, 1.2vw, 22px);
  }

  /* TriPeaks & Pyramid Solitaire fullscreen scaling */
  .game-fullscreen-stage.is-fullscreen :global(.tripeaks-felt),
  .game-fullscreen-stage:fullscreen :global(.tripeaks-felt) {
    --tp-card-w: clamp(82px, min(8.2vw, 13.5vh), 140px);
    --tp-card-h: calc(var(--tp-card-w) * 1.4);
    --tp-col: calc(var(--tp-card-w) * 1.08);
    --tp-row-step: calc(var(--tp-card-h) * 0.48);
  }

  .game-fullscreen-stage.is-fullscreen :global(.pyramid-felt),
  .game-fullscreen-stage:fullscreen :global(.pyramid-felt) {
    --py-card-w: clamp(78px, min(9.8vw, 11.2vh), 132px);
    --py-card-h: calc(var(--py-card-w) * 1.4);
    --py-col: calc(var(--py-card-w) * 1.1);
    --py-row-step: calc(var(--py-card-h) * 0.38);
  }
</style>

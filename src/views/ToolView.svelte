<script lang="ts">
  import type { Component } from "svelte";
  import Icon from "../lib/components/Icon.svelte";
  import HistoryDrawer from "../lib/components/HistoryDrawer.svelte";
  import { getToolById, getCategoryById } from "../lib/tools/registry";
  import { router } from "../lib/router/router.svelte";
  import { historyStore, type HistoryEntry } from "../lib/storage/history.svelte";
  import { t } from "../lib/i18n/i18n.svelte";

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
  let restoreTick = $state(0);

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
    {#key `${tool.id}-${restoreTick}`}
      <LoadedComponent />
    {/key}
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
</style>

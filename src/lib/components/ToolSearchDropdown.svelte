<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import { CATEGORIES, TOOLS, getCategoryById, getToolsByCategory } from "../tools/registry";
  import { router } from "../router/router.svelte";
  import { historyStore } from "../storage/history.svelte";
  import { t } from "../i18n/i18n.svelte";

  interface Props {
    open: boolean;
    onclose: () => void;
  }

  let { open, onclose }: Props = $props();

  let query = $state("");
  let activeIndex = $state(0);
  let inputEl = $state<HTMLInputElement | null>(null);
  let resultsEl = $state<HTMLElement | null>(null);

  let trimmedQuery = $derived(query.trim());

  let matchingTools = $derived.by(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return [];
    return TOOLS.filter((tool) => {
      const name = t(tool.nameKey).toLowerCase();
      const desc = t(tool.descKey).toLowerCase();
      const cat = getCategoryById(tool.category);
      const catName = cat ? t(cat.nameKey).toLowerCase() : "";
      return (
        name.includes(q) ||
        desc.includes(q) ||
        catName.includes(q) ||
        tool.id.includes(q) ||
        tool.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  });

  $effect(() => {
    if (open) {
      activeIndex = 0;
      tick().then(() => {
        inputEl?.focus();
        inputEl?.select();
      });
    } else {
      query = "";
      activeIndex = 0;
    }
  });

  $effect(() => {
    void matchingTools;
    activeIndex = 0;
  });

  function navigateTo(e: MouseEvent, path: string) {
    e.preventDefault();
    onclose();
    router.navigate(path);
  }

  function selectTool(toolId: string) {
    onclose();
    router.navigate(`/tool/${toolId}`);
  }

  function scrollActiveIntoView() {
    resultsEl?.querySelector<HTMLElement>(`[data-search-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onclose();
      return;
    }
    if (!trimmedQuery || matchingTools.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % matchingTools.length;
      scrollActiveIntoView();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + matchingTools.length) % matchingTools.length;
      scrollActiveIntoView();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const tool = matchingTools[activeIndex];
      if (tool) {
        selectTool(tool.id);
      }
    }
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="search-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget) onclose();
    }}
  >
    <div class="search-panel" role="dialog" aria-label={t("nav.searchTools")}>
      <div class="search-panel-top">
        <div class="search-bar-inner">
          <div class="search-input-wrap">
            <Icon name="search" size={16} class="search-field-icon" />
            <input
              bind:this={inputEl}
              type="search"
              class="search-field"
              placeholder={t("nav.searchPlaceholder")}
              bind:value={query}
              onkeydown={handleKeydown}
              aria-label={t("nav.searchTools")}
            />
            {#if query}
              <button
                type="button"
                class="clear-btn"
                onclick={() => {
                  query = "";
                  inputEl?.focus();
                }}
                aria-label={t("nav.clearSearch")}
              >
                <Icon name="x" size={14} />
              </button>
            {/if}
          </div>
          <button type="button" class="btn btn-sm btn-ghost close-btn" onclick={onclose} aria-label={t("nav.close")}>
            <Icon name="x" size={16} />
          </button>
        </div>
      </div>

      <div class="search-panel-body" bind:this={resultsEl}>
        <div class="search-body-inner">
          {#if trimmedQuery}
            {#if matchingTools.length === 0}
              <div class="search-empty">{t("nav.noResults")}</div>
            {:else}
              <div class="results-grid" role="listbox">
                {#each matchingTools as tool, idx (tool.id)}
                  {@const cat = getCategoryById(tool.category)}
                  <a
                    href="/tool/{tool.id}"
                    role="option"
                    aria-selected={idx === activeIndex}
                    data-search-index={idx}
                    class="result-card"
                    class:active={idx === activeIndex}
                    class:current={router.route.view === "tool" && router.route.toolId === tool.id}
                    onmouseenter={() => (activeIndex = idx)}
                    onclick={(e) => navigateTo(e, `/tool/${tool.id}`)}
                  >
                    <span class="rc-icon"><Icon name={tool.icon} size={17} /></span>
                    <span class="rc-text">
                      <span class="rc-top">
                        <span class="rc-name">{t(tool.nameKey)}</span>
                        {#if cat}
                          <span class="rc-cat">{t(cat.nameKey)}</span>
                        {/if}
                      </span>
                      <span class="rc-desc">{t(tool.descKey)}</span>
                    </span>
                  </a>
                {/each}
              </div>
            {/if}
          {:else}
            <div class="categories-grid">
              {#each CATEGORIES as cat (cat.id)}
                {@const tools = getToolsByCategory(cat.id)}
                <div class="cat-column">
                  <a
                    href="/category/{cat.id}"
                    class="cat-col-header"
                    class:active={router.route.view === "category" && router.route.categoryId === cat.id}
                    onclick={(e) => navigateTo(e, `/category/${cat.id}`)}
                  >
                    <span class="cat-col-icon"><Icon name={cat.icon} size={14} /></span>
                    <span class="cat-col-name">{t(cat.nameKey)}</span>
                    <span class="cat-col-count">{tools.length}</span>
                  </a>
                  <div class="cat-col-list">
                    {#each tools as tool (tool.id)}
                      {@const isCurrent = router.route.view === "tool" && router.route.toolId === tool.id}
                      {@const isFav = historyStore.isFavorite(tool.id)}
                      <a
                        href="/tool/{tool.id}"
                        class="tool-row"
                        class:active={isCurrent}
                        title={t(tool.descKey)}
                        onclick={(e) => navigateTo(e, `/tool/${tool.id}`)}
                      >
                        <span class="tr-icon"><Icon name={tool.icon} size={15} /></span>
                        <span class="tr-name">{t(tool.nameKey)}</span>
                        {#if isFav}
                          <span class="tr-fav" aria-hidden="true"><Icon name="star-filled" size={12} /></span>
                        {/if}
                      </a>
                    {/each}
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .search-backdrop {
    position: fixed;
    top: var(--header-height);
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 40;
    background: rgba(15, 23, 42, 0.36);
    backdrop-filter: blur(2px);
    display: flex;
    flex-direction: column;
    align-items: stretch;
  }

  .search-panel {
    width: 100%;
    max-height: min(75vh, 540px);
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    animation: panelSlideDown 0.14s ease-out;
  }

  @keyframes panelSlideDown {
    from {
      opacity: 0;
      transform: translateY(-6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .search-panel-top {
    flex-shrink: 0;
    border-bottom: 1px solid var(--border);
    padding: 12px 24px;
    background: var(--bg-elevated);
  }

  .search-bar-inner {
    max-width: 1360px;
    margin: 0 auto;
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .search-input-wrap {
    position: relative;
    flex: 1;
    display: flex;
    align-items: center;
  }

  .search-input-wrap :global(.search-field-icon) {
    position: absolute;
    left: 12px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-field {
    width: 100%;
    padding: 9px 36px 9px 38px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    font-size: 14px;
    color: var(--text);
  }

  .search-field:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .clear-btn {
    position: absolute;
    right: 8px;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 50%;
    background: var(--bg-subtle);
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .clear-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .close-btn {
    flex-shrink: 0;
  }

  .search-panel-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px 24px 20px;
  }

  .search-body-inner {
    max-width: 1360px;
    margin: 0 auto;
  }

  .categories-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 16px;
  }

  .cat-column {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .cat-col-header {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
    transition:
      background 0.12s,
      color 0.12s;
  }

  .cat-col-header:hover,
  .cat-col-header.active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .cat-col-icon {
    display: inline-flex;
    color: var(--primary);
    flex-shrink: 0;
  }

  .cat-col-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cat-col-count {
    margin-left: auto;
    font-size: 11px;
    font-weight: 500;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .cat-col-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .tool-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    color: var(--text-secondary);
    transition:
      background 0.12s,
      color 0.12s;
    min-width: 0;
  }

  .tool-row:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .tool-row.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .tr-icon {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    background: var(--primary-soft);
    color: var(--primary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .tr-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }

  .tr-fav {
    color: var(--warning);
    display: inline-flex;
    flex-shrink: 0;
  }

  .search-empty {
    padding: 28px 16px;
    text-align: center;
    font-size: 13.5px;
    color: var(--text-muted);
  }

  .results-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 8px;
  }

  .result-card {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg);
    transition:
      background 0.12s,
      border-color 0.12s;
    min-width: 0;
  }

  .result-card:hover,
  .result-card.active {
    background: var(--primary-soft);
    border-color: color-mix(in srgb, var(--primary) 40%, var(--border));
  }

  .result-card.active .rc-name,
  .result-card.current .rc-name {
    color: var(--primary);
  }

  .rc-icon {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .rc-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1;
  }

  .rc-top {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .rc-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rc-cat {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .rc-desc {
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  @media (max-width: 1120px) {
    .categories-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }

  @media (max-width: 960px) {
    .search-panel {
      max-height: min(76dvh, calc(100dvh - var(--header-height) - 12px));
    }
    .search-panel-top {
      padding: 10px 14px;
    }
    .search-panel-body {
      padding: 12px 14px 16px;
    }
    .categories-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
  }

  @media (max-width: 600px) {
    .categories-grid {
      grid-template-columns: 1fr;
    }
  }
</style>

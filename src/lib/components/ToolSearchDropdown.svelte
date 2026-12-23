<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import {
    CATEGORIES,
    TOOLS,
    getToolsByCategory,
    type CategoryMeta,
    type ToolMeta,
  } from "../tools/registry";
  import { router } from "../router/router.svelte";
  import { historyStore } from "../storage/history.svelte";
  import { t } from "../i18n/i18n.svelte";

  interface Props {
    open: boolean;
    onclose: () => void;
  }

  interface CategoryGroup {
    category: CategoryMeta;
    tools: ToolMeta[];
    totalCount: number;
  }

  let { open, onclose }: Props = $props();

  let query = $state("");
  let activeIndex = $state(-1);
  let inputEl = $state<HTMLInputElement | null>(null);
  let resultsEl = $state<HTMLElement | null>(null);

  let trimmedQuery = $derived(query.trim());

  let groupedSections = $derived.by<CategoryGroup[]>(() => {
    const q = trimmedQuery.toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

    const sections: CategoryGroup[] = [];
    for (const category of CATEGORIES) {
      const allCatTools = getToolsByCategory(category.id);
      if (tokens.length === 0) {
        sections.push({ category, tools: allCatTools, totalCount: allCatTools.length });
        continue;
      }

      const catName = t(category.nameKey).toLowerCase();
      const matched = allCatTools.filter((tool) => {
        const name = t(tool.nameKey).toLowerCase();
        const desc = t(tool.descKey).toLowerCase();
        const id = tool.id.toLowerCase();
        return tokens.every(
          (tok) =>
            name.includes(tok) ||
            desc.includes(tok) ||
            catName.includes(tok) ||
            id.includes(tok) ||
            tool.keywords.some((k) => k.toLowerCase().includes(tok)),
        );
      });

      if (matched.length > 0) {
        sections.push({ category, tools: matched, totalCount: allCatTools.length });
      }
    }
    return sections;
  });

  let visibleTools = $derived(groupedSections.flatMap((section) => section.tools));

  let toolIndexMap = $derived.by(() => {
    const map = new Map<string, number>();
    visibleTools.forEach((tool, idx) => map.set(tool.id, idx));
    return map;
  });

  $effect(() => {
    if (open) {
      activeIndex = -1;
      tick().then(() => {
        inputEl?.focus();
        inputEl?.select();
      });
    } else {
      query = "";
      activeIndex = -1;
    }
  });

  $effect(() => {
    void visibleTools;
    activeIndex = trimmedQuery && visibleTools.length > 0 ? 0 : -1;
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
    if (activeIndex < 0) return;
    resultsEl?.querySelector<HTMLElement>(`[data-search-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onclose();
      return;
    }
    if (visibleTools.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % visibleTools.length;
      scrollActiveIntoView();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIndex = activeIndex <= 0 ? visibleTools.length - 1 : activeIndex - 1;
      scrollActiveIntoView();
    } else if (e.key === "Enter") {
      const targetIndex = activeIndex >= 0 ? activeIndex : trimmedQuery ? 0 : -1;
      if (targetIndex < 0) return;
      e.preventDefault();
      const tool = visibleTools[targetIndex];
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
            <div class="search-input-actions">
              {#if trimmedQuery}
                <span class="search-match-count" aria-live="polite">
                  {visibleTools.length} / {TOOLS.length}
                </span>
              {/if}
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
          </div>
          <button type="button" class="btn btn-sm btn-ghost close-btn" onclick={onclose} aria-label={t("nav.close")}>
            <Icon name="x" size={16} />
          </button>
        </div>
      </div>

      <div class="search-panel-body" bind:this={resultsEl}>
        {#if groupedSections.length === 0}
          <div class="search-empty">{t("nav.noResults")}</div>
        {:else}
          <div class="sections-list" role="listbox" aria-label={t("nav.searchTools")}>
            {#each groupedSections as group (group.category.id)}
              <section class="cat-section" role="group" aria-label={t(group.category.nameKey)}>
                <a
                  href="/category/{group.category.id}"
                  class="cat-header"
                  class:active={router.route.view === "category" && router.route.categoryId === group.category.id}
                  onclick={(e) => navigateTo(e, `/category/${group.category.id}`)}
                >
                  <span class="cat-icon"><Icon name={group.category.icon} size={14} /></span>
                  <span class="cat-name">{t(group.category.nameKey)}</span>
                  <span class="cat-count">{group.tools.length}</span>
                </a>

                <div class="cat-tools-grid">
                  {#each group.tools as tool (tool.id)}
                    {@const idx = toolIndexMap.get(tool.id) ?? -1}
                    {@const isCurrent = router.route.view === "tool" && router.route.toolId === tool.id}
                    {@const isActive = idx >= 0 && idx === activeIndex}
                    {@const isFav = historyStore.isFavorite(tool.id)}
                    <a
                      href="/tool/{tool.id}"
                      role="option"
                      aria-selected={isActive}
                      data-search-index={idx}
                      class="tool-tile"
                      class:active={isActive}
                      class:current={isCurrent}
                      title={t(tool.descKey)}
                      onmouseenter={() => {
                        if (trimmedQuery || activeIndex >= 0) {
                          activeIndex = idx;
                        }
                      }}
                      onclick={(e) => navigateTo(e, `/tool/${tool.id}`)}
                    >
                      <span class="tt-icon"><Icon name={tool.icon} size={15} /></span>
                      <span class="tt-name">{t(tool.nameKey)}</span>
                      {#if isFav}
                        <span class="tt-fav" aria-hidden="true"><Icon name="star-filled" size={12} /></span>
                      {/if}
                    </a>
                  {/each}
                </div>
              </section>
            {/each}
          </div>
        {/if}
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
    max-height: min(84vh, calc(100dvh - var(--header-height) - 16px));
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
    padding: 10px 24px;
    background: var(--bg-elevated);
  }

  .search-bar-inner {
    width: 100%;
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
    padding: 8px 96px 8px 38px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    font-size: 14px;
    color: var(--text);
  }

  .search-field::-webkit-search-cancel-button {
    display: none;
  }

  .search-field:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .search-input-actions {
    position: absolute;
    right: 8px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .search-match-count {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 2px 7px;
    border-radius: 999px;
    pointer-events: none;
    white-space: nowrap;
  }

  .clear-btn {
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
    padding: 6px 24px 14px;
  }

  .sections-list {
    width: 100%;
    display: flex;
    flex-direction: column;
  }

  .cat-section {
    display: grid;
    grid-template-columns: 184px minmax(0, 1fr);
    gap: 14px;
    align-items: start;
    padding: 10px 0;
    border-bottom: 1px solid var(--border);
  }

  .cat-section:last-child {
    border-bottom: none;
    padding-bottom: 2px;
  }

  .cat-header {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text);
    transition:
      background 0.12s,
      color 0.12s;
    min-width: 0;
  }

  .cat-header:hover,
  .cat-header.active {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .cat-icon {
    display: inline-flex;
    color: var(--primary);
    flex-shrink: 0;
  }

  .cat-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cat-count {
    margin-left: auto;
    font-size: 11px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .cat-tools-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 5px 6px;
    min-width: 0;
  }

  .tool-tile {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    font-size: 13px;
    color: var(--text-secondary);
    transition:
      background 0.12s,
      border-color 0.12s,
      color 0.12s;
    min-width: 0;
  }

  .tool-tile:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .tool-tile.current {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .tool-tile.active {
    background: var(--primary-soft);
    border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
    color: var(--primary);
  }

  .tt-icon {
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

  .tt-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
  }

  .tt-fav {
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

  @media (max-width: 860px) {
    .search-panel {
      max-height: min(82dvh, calc(100dvh - var(--header-height) - 10px));
    }

    .search-panel-top {
      padding: 10px 14px;
    }

    .search-panel-body {
      padding: 6px 14px 14px;
    }

    .cat-section {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding: 9px 0;
    }

    .cat-tools-grid {
      grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
      gap: 6px;
    }

    .tool-tile {
      background: var(--bg);
      border-color: var(--border);
      padding: 6px 8px;
    }

    .tool-tile:hover {
      background: var(--bg-subtle);
      border-color: var(--border-strong);
    }
  }

  @media (max-width: 600px) {
    .search-panel {
      max-height: calc(100dvh - var(--header-height) - 8px);
    }

    .search-panel-top {
      padding: 8px 12px;
    }

    .search-panel-body {
      padding: 4px 12px 12px;
    }

    .cat-section {
      gap: 6px;
      padding: 8px 0;
    }

    .cat-header {
      padding: 5px 8px;
      font-size: 12px;
    }

    .cat-tools-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .tool-tile {
      padding: 7px 8px;
      gap: 6px;
      font-size: 12.5px;
    }

    .tt-icon {
      width: 22px;
      height: 22px;
      border-radius: 5px;
    }
  }
</style>

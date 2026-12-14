<script lang="ts">
  import Icon from "./Icon.svelte";
  import { i18n, t } from "../i18n/i18n.svelte";
  import { LOCALES } from "../i18n/translations";
  import { themeStore, type ThemeMode } from "../theme/theme.svelte";
  import { pwaStore } from "../pwa/pwa.svelte";
  import { CATEGORIES, TOOLS, getToolsByCategory, getToolById } from "../tools/registry";
  import { router } from "../router/router.svelte";
  import { historyStore } from "../storage/history.svelte";

  interface Props {
    onToggleMenu: () => void;
  }

  let { onToggleMenu }: Props = $props();

  let openCategoryId = $state<string | null>(null);
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let searchQuery = $state("");
  let searchFocused = $state(false);
  let activeSearchIndex = $state(0);
  let searchInputEl = $state<HTMLInputElement | null>(null);
  let searchDropdownEl = $state<HTMLElement | null>(null);
  let navEl = $state<HTMLElement | null>(null);
  let moreMenuOpen = $state(false);
  let moreMenuEl = $state<HTMLElement | null>(null);

  const THEME_OPTIONS: { mode: ThemeMode; icon: string; shortKey: string; titleKey: string }[] = [
    { mode: "light", icon: "sun", shortKey: "theme.lightShort", titleKey: "theme.light" },
    { mode: "dark", icon: "moon", shortKey: "theme.darkShort", titleKey: "theme.dark" },
    { mode: "system", icon: "monitor", shortKey: "theme.systemShort", titleKey: "theme.system" },
  ];

  let activeToolCategory = $derived.by(() => {
    const r = router.route;
    if (r.view === "category") return r.categoryId;
    if (r.view === "tool") return getToolById(r.toolId)?.category ?? null;
    return null;
  });

  let matchingTools = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return TOOLS.filter((tool) => {
      const name = t(tool.nameKey).toLowerCase();
      const desc = t(tool.descKey).toLowerCase();
      return (
        name.includes(q) ||
        desc.includes(q) ||
        tool.id.includes(q) ||
        tool.keywords.some((k) => k.toLowerCase().includes(q))
      );
    }).slice(0, 8);
  });

  $effect(() => {
    void matchingTools;
    activeSearchIndex = 0;
  });

  function clearCloseTimer() {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  function openCategory(catId: string) {
    clearCloseTimer();
    openCategoryId = catId;
  }

  function scheduleCloseCategory() {
    clearCloseTimer();
    closeTimer = setTimeout(() => {
      openCategoryId = null;
      closeTimer = null;
    }, 120);
  }

  function closeCategory() {
    clearCloseTimer();
    openCategoryId = null;
  }

  function goTo(e: MouseEvent, path: string) {
    e.preventDefault();
    closeCategory();
    router.navigate(path);
  }

  function selectTool(toolId: string) {
    searchQuery = "";
    searchFocused = false;
    activeSearchIndex = 0;
    openCategoryId = null;
    searchInputEl?.blur();
    router.navigate(`/tool/${toolId}`);
  }

  function scrollActiveSearchResultIntoView() {
    searchDropdownEl
      ?.querySelector<HTMLElement>(`[data-search-index="${activeSearchIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }

  function handleSearchKeydown(e: KeyboardEvent) {
    if (e.isComposing || !searchFocused || !searchQuery.trim() || matchingTools.length === 0) {
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeSearchIndex = (activeSearchIndex + 1) % matchingTools.length;
      scrollActiveSearchResultIntoView();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeSearchIndex = (activeSearchIndex - 1 + matchingTools.length) % matchingTools.length;
      scrollActiveSearchResultIntoView();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const tool = matchingTools[activeSearchIndex];
      if (tool) {
        selectTool(tool.id);
      }
    }
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openCategoryId = null;
      searchInputEl?.focus();
    }
    if (e.key === "Escape") {
      if (openCategoryId) openCategoryId = null;
      if (moreMenuOpen) moreMenuOpen = false;
      if (searchFocused) {
        searchFocused = false;
        searchInputEl?.blur();
      }
    }
  }

  function handleWindowClick(e: MouseEvent) {
    const target = e.target as Node;
    if (openCategoryId && navEl && !navEl.contains(target)) {
      openCategoryId = null;
    }
    if (moreMenuOpen && moreMenuEl && !moreMenuEl.contains(target)) {
      moreMenuOpen = false;
    }
  }
</script>

<svelte:window onkeydown={handleGlobalKeydown} onclick={handleWindowClick} />

<header class="topbar">
  <div class="topbar-inner">
    <div class="topbar-left">
      <button type="button" class="menu-btn btn btn-ghost btn-sm" onclick={onToggleMenu} aria-label={t("nav.menu")}>
        <Icon name="menu" size={20} />
      </button>

      <a href="/" class="brand-link" onclick={(e) => goTo(e, "/")}>
        <img src="/favicon.svg" alt="PWAUtil" class="brand-logo" width="26" height="26" />
        <span class="brand-name">{t("app.name")}</span>
      </a>

      <nav class="desktop-nav" bind:this={navEl} aria-label={t("nav.categories")}>
        {#each CATEGORIES as cat}
          {@const tools = getToolsByCategory(cat.id)}
          {@const isOpen = openCategoryId === cat.id}
          {@const isActive = activeToolCategory === cat.id}
          <div
            class="dropdown-wrap"
            role="presentation"
            onmouseenter={() => openCategory(cat.id)}
            onmouseleave={scheduleCloseCategory}
          >
            <button
              type="button"
              class="nav-trigger"
              class:open={isOpen}
              class:active={isActive}
              aria-expanded={isOpen}
              aria-haspopup="menu"
              onclick={() => openCategory(cat.id)}
            >
              <Icon name={cat.icon} size={15} />
              <span>{t(cat.nameKey)}</span>
              <Icon name="chevron-down" size={13} class={isOpen ? "chev rotated" : "chev"} />
            </button>

            {#if isOpen}
              <div class="dropdown-menu" role="menu">
                <a
                  href="/category/{cat.id}"
                  class="dropdown-header"
                  role="menuitem"
                  onclick={(e) => goTo(e, `/category/${cat.id}`)}
                >
                  <span class="dh-title">{t(cat.nameKey)}</span>
                  <span class="dh-all">{t("common.toolCount", { count: tools.length })} →</span>
                </a>
                <div class="dropdown-list">
                  {#each tools as tool}
                    <a
                      href="/tool/{tool.id}"
                      class="dropdown-item"
                      class:active={router.route.view === "tool" && router.route.toolId === tool.id}
                      role="menuitem"
                      onclick={(e) => goTo(e, `/tool/${tool.id}`)}
                    >
                      <span class="di-icon"><Icon name={tool.icon} size={16} /></span>
                      <span class="di-text">
                        <span class="di-name">{t(tool.nameKey)}</span>
                        <span class="di-desc">{t(tool.descKey)}</span>
                      </span>
                    </a>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/each}
      </nav>
    </div>

    <div class="topbar-right">
      <div class="search-wrap">
        <Icon name="search" size={14} class="search-icon" />
        <input
          bind:this={searchInputEl}
          type="search"
          class="search-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={searchFocused && Boolean(searchQuery.trim())}
          aria-controls="header-search-results"
          aria-activedescendant={searchFocused && matchingTools.length > 0 && matchingTools[activeSearchIndex]
            ? `header-search-option-${matchingTools[activeSearchIndex].id}`
            : undefined}
          placeholder={t("nav.searchShort")}
          title={t("nav.searchPlaceholder")}
          bind:value={searchQuery}
          onkeydown={handleSearchKeydown}
          onfocus={() => {
            openCategoryId = null;
            moreMenuOpen = false;
            searchFocused = true;
            activeSearchIndex = 0;
          }}
          onblur={() => setTimeout(() => (searchFocused = false), 150)}
        />
        {#if searchFocused && searchQuery.trim()}
          <div class="search-dropdown" id="header-search-results" role="listbox" bind:this={searchDropdownEl}>
            {#if matchingTools.length === 0}
              <div class="search-empty">{t("nav.noResults")}</div>
            {:else}
              {#each matchingTools as tool, idx}
                <button
                  type="button"
                  id="header-search-option-{tool.id}"
                  role="option"
                  aria-selected={idx === activeSearchIndex}
                  data-search-index={idx}
                  class="search-result"
                  class:active={idx === activeSearchIndex}
                  onmouseenter={() => (activeSearchIndex = idx)}
                  onmousedown={(e) => {
                    e.preventDefault();
                    selectTool(tool.id);
                  }}
                >
                  <span class="sr-icon"><Icon name={tool.icon} size={16} /></span>
                  <span class="sr-text">
                    <span class="sr-name">{t(tool.nameKey)}</span>
                    <span class="sr-desc">{t(tool.descKey)}</span>
                  </span>
                </button>
              {/each}
            {/if}
          </div>
        {/if}
      </div>

      <a
        href="/history"
        class="btn btn-sm btn-ghost desktop-only"
        class:history-active={router.route.view === "history"}
        title={t("nav.history")}
        aria-label={t("nav.history")}
        onclick={(e) => goTo(e, "/history")}
      >
        <Icon name="history" size={16} />
        {#if historyStore.entries.length > 0}
          <span class="mini-count">{historyStore.entries.length}</span>
        {/if}
      </a>

      {#if !pwaStore.isOnline}
        <span class="badge badge-warning hide-sm">
          <Icon name="wifi-off" size={12} />
          {t("pwa.offline")}
        </span>
      {/if}

      {#if pwaStore.needRefresh}
        <button type="button" class="btn btn-sm btn-primary" onclick={() => pwaStore.reloadForUpdate()}>
          <Icon name="refresh" size={14} />
          <span class="hide-sm">{t("pwa.reload")}</span>
        </button>
      {/if}

      <div class="more-menu-wrap" bind:this={moreMenuEl}>
        <button
          type="button"
          class="btn btn-sm btn-ghost more-btn"
          class:active={moreMenuOpen}
          title={t("nav.more")}
          aria-label={t("nav.more")}
          aria-expanded={moreMenuOpen}
          aria-haspopup="menu"
          onclick={() => {
            openCategoryId = null;
            searchFocused = false;
            moreMenuOpen = !moreMenuOpen;
          }}
        >
          <Icon name="more-horizontal" size={18} />
        </button>

        {#if moreMenuOpen}
          <div class="more-dropdown" role="menu" aria-label={t("nav.more")}>
            <div class="more-section">
              <div class="more-label">{t("theme.label")}</div>
              <div class="segmented-group" role="group" aria-label={t("theme.label")}>
                {#each THEME_OPTIONS as opt}
                  <button
                    type="button"
                    class:active={themeStore.mode === opt.mode}
                    title={t(opt.titleKey)}
                    onclick={() => themeStore.setMode(opt.mode)}
                  >
                    <Icon name={opt.icon} size={13} />
                    <span>{t(opt.shortKey)}</span>
                  </button>
                {/each}
              </div>
            </div>

            <div class="more-divider"></div>

            <div class="more-section">
              <div class="more-label">{t("lang.label")}</div>
              <div class="segmented-group" role="group" aria-label={t("lang.label")}>
                {#each LOCALES as loc}
                  <button
                    type="button"
                    class:active={i18n.locale === loc.code}
                    onclick={() => i18n.setLocale(loc.code)}
                  >
                    <span>{loc.label}</span>
                  </button>
                {/each}
              </div>
            </div>

            <div class="more-divider"></div>

            <a
              href="/data"
              class="more-menu-item"
              class:active={router.route.view === "data"}
              role="menuitem"
              onclick={(e) => {
                moreMenuOpen = false;
                goTo(e, "/data");
              }}
            >
              <Icon name="hard-drive" size={15} />
              <span>{t("nav.dataManagement")}</span>
              <Icon name="chevron-right" size={14} class="more-item-chev" />
            </a>
          </div>
        {/if}
      </div>
    </div>
  </div>
</header>

<style>
  .topbar {
    position: relative;
    z-index: 35;
    flex-shrink: 0;
    height: var(--header-height);
    background: color-mix(in srgb, var(--bg-elevated) 90%, transparent);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border);
  }

  .topbar-inner {
    height: 100%;
    width: 100%;
    padding: 0 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .topbar-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .menu-btn {
    display: none;
  }

  .brand-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    margin-right: 6px;
  }

  .brand-logo {
    border-radius: 6px;
  }

  .brand-name {
    font-weight: 700;
    font-size: 15.5px;
    letter-spacing: -0.02em;
  }

  .desktop-nav {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .dropdown-wrap {
    position: relative;
  }

  .nav-trigger {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    transition:
      background 0.12s,
      color 0.12s;
  }

  .nav-trigger:hover,
  .nav-trigger.open {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .nav-trigger.active {
    color: var(--primary);
    background: var(--primary-soft);
    font-weight: 600;
  }

  .nav-trigger :global(.chev) {
    opacity: 0.65;
    transition: transform 0.15s ease;
  }

  .nav-trigger :global(.chev.rotated) {
    transform: rotate(180deg);
  }

  .dropdown-menu {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    width: 310px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 6px;
    z-index: 60;
  }

  .dropdown-menu::before {
    content: "";
    position: absolute;
    top: -10px;
    left: 0;
    right: 0;
    height: 10px;
  }

  .dropdown-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    margin-bottom: 4px;
    background: var(--bg-subtle);
    font-size: 12px;
    transition: background 0.12s;
  }

  .dropdown-header:hover {
    background: var(--bg-hover);
  }

  .dh-title {
    font-weight: 600;
    color: var(--text);
  }

  .dh-all {
    color: var(--primary);
    font-weight: 500;
  }

  .dropdown-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .dropdown-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    transition: background 0.12s;
  }

  .dropdown-item:hover {
    background: var(--bg-subtle);
  }

  .dropdown-item.active {
    background: var(--primary-soft);
  }

  .di-icon {
    width: 30px;
    height: 30px;
    border-radius: 7px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 1px;
  }

  .di-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .di-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    line-height: 1.3;
  }

  .dropdown-item.active .di-name {
    color: var(--primary);
  }

  .di-desc {
    font-size: 11.5px;
    color: var(--text-muted);
    line-height: 1.35;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .topbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .search-wrap {
    position: relative;
    width: 250px;
    display: flex;
    align-items: center;
  }

  .search-wrap :global(.search-icon) {
    position: absolute;
    left: 10px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-input {
    width: 100%;
    padding: 6px 10px 6px 31px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg);
    font-size: 13px;
    color: var(--text);
  }

  .search-input:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 3px var(--primary-soft);
  }

  .search-dropdown {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: min(360px, 88vw);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 6px;
    z-index: 60;
    max-height: 360px;
    overflow-y: auto;
  }

  .search-empty {
    padding: 14px;
    text-align: center;
    font-size: 13px;
    color: var(--text-muted);
  }

  .search-result {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border: none;
    background: transparent;
    border-radius: var(--radius-sm);
    text-align: left;
  }

  .search-result:hover,
  .search-result.active {
    background: var(--primary-soft);
  }

  .search-result.active .sr-name {
    color: var(--primary);
  }

  .sr-icon {
    width: 30px;
    height: 30px;
    border-radius: 7px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .sr-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .sr-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .sr-desc {
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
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

  .more-menu-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .more-btn.active {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .more-dropdown {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    width: 236px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 10px;
    z-index: 60;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .more-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .more-label {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
    padding-left: 2px;
  }

  .more-divider {
    height: 1px;
    background: var(--border);
  }

  .more-menu-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 8px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    font-weight: 500;
    color: var(--text-secondary);
    transition:
      background 0.12s,
      color 0.12s;
  }

  .more-menu-item:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .more-menu-item.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .more-menu-item :global(.more-item-chev) {
    margin-left: auto;
    opacity: 0.65;
  }

  .segmented-group {
    display: flex;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 2px;
    gap: 2px;
  }

  .segmented-group button {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    border: none;
    background: transparent;
    padding: 5px 6px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 500;
    color: var(--text-secondary);
    white-space: nowrap;
    transition:
      background 0.12s,
      color 0.12s;
  }

  .segmented-group button:hover {
    color: var(--text);
  }

  .segmented-group button.active {
    background: var(--bg-elevated);
    color: var(--text);
    box-shadow: var(--shadow-sm);
  }

  @media (max-width: 1140px) {
    .search-wrap {
      width: 150px;
    }
  }

  @media (max-width: 960px) {
    .topbar-inner {
      padding: 0 12px;
    }
    .menu-btn {
      display: inline-flex;
    }
    .desktop-nav,
    .desktop-only {
      display: none;
    }
    .topbar-left {
      flex: 0 0 auto;
    }
    .topbar-right {
      flex: 1;
      justify-content: flex-end;
    }
    .search-wrap {
      flex: 1;
      max-width: 260px;
      width: auto;
    }
  }

  @media (max-width: 640px) {
    .brand-name {
      display: none;
    }
    .hide-sm {
      display: none;
    }
    .search-dropdown {
      position: fixed;
      top: calc(var(--header-height) + 4px);
      left: 12px;
      right: 12px;
      width: auto;
      max-height: calc(100dvh - var(--header-height) - 24px);
    }
  }
</style>

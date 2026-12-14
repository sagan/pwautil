<script lang="ts">
  import { version as VERSION } from "../../../package.json";
  import Icon from "./Icon.svelte";
  import ToolSearchDropdown from "./ToolSearchDropdown.svelte";
  import { i18n, t } from "../i18n/i18n.svelte";
  import { LOCALES } from "../i18n/translations";
  import { themeStore, type ThemeMode } from "../theme/theme.svelte";
  import { pwaStore } from "../pwa/pwa.svelte";
  import { getCategoryById, getToolById } from "../tools/registry";
  import { router } from "../router/router.svelte";
  import { historyStore } from "../storage/history.svelte";
  import { copyToClipboard } from "../utils/clipboard";

  interface Props {
    onToggleMenu: () => void;
    onOpenToolHistory: () => void;
    toolHistoryOpen?: boolean;
  }

  let { onToggleMenu, onOpenToolHistory, toolHistoryOpen = false }: Props = $props();

  let infoOpen = $state(false);
  let infoWrapEl = $state<HTMLElement | null>(null);
  let moreMenuOpen = $state(false);
  let moreMenuEl = $state<HTMLElement | null>(null);
  let searchOpen = $state(false);
  let linkCopied = $state(false);

  const isMac =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

  const THEME_OPTIONS: { mode: ThemeMode; icon: string; shortKey: string; titleKey: string }[] = [
    { mode: "light", icon: "sun", shortKey: "theme.lightShort", titleKey: "theme.light" },
    { mode: "dark", icon: "moon", shortKey: "theme.darkShort", titleKey: "theme.dark" },
    { mode: "system", icon: "monitor", shortKey: "theme.systemShort", titleKey: "theme.system" },
  ];

  let currentTool = $derived(router.route.view === "tool" ? getToolById(router.route.toolId) : undefined);
  let currentCategory = $derived(
    currentTool
      ? getCategoryById(currentTool.category)
      : router.route.view === "category"
        ? getCategoryById(router.route.categoryId)
        : undefined,
  );
  let isFav = $derived(currentTool ? historyStore.isFavorite(currentTool.id) : false);
  let toolHistoryCount = $derived(currentTool ? historyStore.forTool(currentTool.id).length : 0);

  $effect(() => {
    void router.pathname;
    infoOpen = false;
    moreMenuOpen = false;
    linkCopied = false;
  });

  function closePopovers() {
    infoOpen = false;
    moreMenuOpen = false;
    searchOpen = false;
  }

  function goTo(e: MouseEvent, path: string) {
    e.preventDefault();
    closePopovers();
    router.navigate(path);
  }

  function toggleSearch() {
    infoOpen = false;
    moreMenuOpen = false;
    searchOpen = !searchOpen;
  }

  async function shareLink() {
    const ok = await copyToClipboard(window.location.href);
    if (!ok) return;
    linkCopied = true;
    setTimeout(() => {
      linkCopied = false;
    }, 1500);
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      toggleSearch();
      return;
    }
    if (e.key === "Escape") {
      if (searchOpen) searchOpen = false;
      if (infoOpen) infoOpen = false;
      if (moreMenuOpen) moreMenuOpen = false;
    }
  }

  function handleWindowClick(e: MouseEvent) {
    const target = e.target as Node;
    if (infoOpen && infoWrapEl && !infoWrapEl.contains(target)) {
      infoOpen = false;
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
        <span class="app-version">v{VERSION}</span>
      </a>

      {#if currentTool}
        <div class="desktop-context">
          <span class="header-divider" aria-hidden="true"></span>

          <div class="tool-breadcrumb">
            {#if currentCategory}
              <a
                href="/category/{currentCategory.id}"
                class="ctx-category"
                onclick={(e) => goTo(e, `/category/${currentCategory.id}`)}
              >
                {t(currentCategory.nameKey)}
              </a>
              <span class="ctx-sep" aria-hidden="true">/</span>
            {/if}
            <span class="ctx-tool-name">{t(currentTool.nameKey)}</span>
          </div>

          <div class="info-wrap" bind:this={infoWrapEl}>
            <button
              type="button"
              class="btn btn-sm btn-ghost icon-btn"
              class:active={infoOpen}
              title={t("nav.toolInfo")}
              aria-label={t("nav.toolInfo")}
              aria-expanded={infoOpen}
              onclick={() => {
                moreMenuOpen = false;
                searchOpen = false;
                infoOpen = !infoOpen;
              }}
            >
              <Icon name="info" size={16} />
            </button>

            {#if infoOpen}
              <div class="info-popover" role="tooltip">
                <p class="info-desc">{t(currentTool.descKey)}</p>
              </div>
            {/if}
          </div>

          <button
            type="button"
            class="btn btn-sm btn-ghost icon-btn"
            class:fav-active={isFav}
            onclick={() => historyStore.toggleFavorite(currentTool.id)}
            title={isFav ? t("common.unfavorite") : t("common.favorite")}
            aria-label={isFav ? t("common.unfavorite") : t("common.favorite")}
          >
            <Icon name={isFav ? "star-filled" : "star"} size={16} />
          </button>
        </div>
      {:else if router.route.view === "category" && currentCategory}
        <div class="desktop-context">
          <span class="header-divider" aria-hidden="true"></span>
          <span class="ctx-page-title">{t(currentCategory.nameKey)}</span>
        </div>
      {:else if router.route.view === "history"}
        <div class="desktop-context">
          <span class="header-divider" aria-hidden="true"></span>
          <span class="ctx-page-title">{t("nav.history")}</span>
        </div>
      {:else if router.route.view === "data"}
        <div class="desktop-context">
          <span class="header-divider" aria-hidden="true"></span>
          <span class="ctx-page-title">{t("nav.dataManagement")}</span>
        </div>
      {/if}
    </div>

    <div class="topbar-right">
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

      {#if currentTool}
        <button
          type="button"
          class="btn btn-sm btn-ghost desktop-only"
          class:history-active={toolHistoryOpen}
          title={t("common.history")}
          aria-label={t("common.history")}
          aria-expanded={toolHistoryOpen}
          onclick={() => {
            closePopovers();
            onOpenToolHistory();
          }}
        >
          <Icon name="history" size={16} />
          {#if toolHistoryCount > 0}
            <span class="mini-count">{toolHistoryCount}</span>
          {/if}
        </button>
      {:else}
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
            infoOpen = false;
            searchOpen = false;
            moreMenuOpen = !moreMenuOpen;
          }}
        >
          <Icon name="more-horizontal" size={18} />
        </button>

        {#if moreMenuOpen}
          <div class="more-dropdown" role="menu" aria-label={t("nav.more")}>
            {#if currentTool}
              <button
                type="button"
                class="more-menu-item more-menu-btn"
                class:copied={linkCopied}
                role="menuitem"
                onclick={shareLink}
              >
                <Icon name={linkCopied ? "check" : "share"} size={15} />
                <span>{linkCopied ? t("common.linkCopied") : t("common.shareLink")}</span>
              </button>

              <div class="more-divider"></div>
            {/if}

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

      <button
        type="button"
        class="btn btn-sm btn-ghost search-trigger"
        class:active={searchOpen}
        title={t("nav.searchPlaceholder")}
        aria-label={t("nav.searchTools")}
        aria-expanded={searchOpen}
        onclick={toggleSearch}
      >
        <Icon name="search" size={16} />
        <kbd class="shortcut-kbd desktop-only">{isMac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
    </div>
  </div>
</header>

<ToolSearchDropdown open={searchOpen} onclose={() => (searchOpen = false)} />

<style>
  .topbar {
    position: relative;
    z-index: 45;
    flex-shrink: 0;
    height: var(--header-height);
    background: color-mix(in srgb, var(--bg-elevated) 92%, transparent);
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
    flex: 1;
  }

  .menu-btn {
    display: none;
  }

  .brand-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .brand-logo {
    border-radius: 6px;
  }

  .brand-name {
    font-weight: 700;
    font-size: 15.5px;
    letter-spacing: -0.02em;
  }

  .desktop-context {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .header-divider {
    width: 1px;
    height: 20px;
    background: var(--border-strong);
    margin: 0 4px;
    flex-shrink: 0;
  }

  .tool-breadcrumb {
    display: flex;
    align-items: center;
    min-width: 0;
    font-size: 14.5px;
    line-height: 1.3;
    white-space: nowrap;
  }

  .ctx-category {
    color: var(--text-secondary);
    font-weight: 500;
    flex-shrink: 0;
    transition: color 0.12s;
  }

  .ctx-category:hover {
    color: var(--primary);
  }

  .ctx-sep {
    margin: 0 6px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .ctx-tool-name,
  .ctx-page-title {
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ctx-page-title {
    font-size: 14.5px;
  }

  .icon-btn {
    padding: 5px 6px;
    color: var(--text-secondary);
    flex-shrink: 0;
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

  .info-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .info-popover {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    width: min(380px, 70vw);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 12px 14px;
    z-index: 60;
  }

  .info-desc {
    margin: 0;
    font-size: 13px;
    line-height: 1.55;
    color: var(--text-secondary);
    white-space: normal;
  }

  .topbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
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

  .more-menu-btn {
    width: 100%;
    border: none;
    background: transparent;
    text-align: left;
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

  .more-menu-item.copied {
    color: var(--success);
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

  .search-trigger {
    gap: 6px;
    border-color: var(--border);
    background: var(--bg);
    color: var(--text-secondary);
  }

  .search-trigger:hover,
  .search-trigger.active {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .shortcut-kbd {
    font-family: var(--font-sans);
    font-size: 11px;
    font-weight: 500;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-muted);
    line-height: 1.3;
  }

  .search-trigger.active .shortcut-kbd,
  .search-trigger:hover .shortcut-kbd {
    border-color: color-mix(in srgb, var(--primary) 30%, var(--border));
    color: var(--primary);
  }

  @media (max-width: 960px) {
    .topbar-inner {
      padding: 0 12px;
    }
    .menu-btn {
      display: inline-flex;
    }
    .desktop-context,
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
    .search-trigger {
      border-color: transparent;
      background: transparent;
      padding: 5px 7px;
    }
  }

  @media (max-width: 640px) {
    .hide-sm {
      display: none;
    }
  }
</style>

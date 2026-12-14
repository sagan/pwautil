<script lang="ts">
  import Icon from "./Icon.svelte";
  import { CATEGORIES, getToolsByCategory } from "../tools/registry";
  import { router } from "../router/router.svelte";
  import { historyStore } from "../storage/history.svelte";
  import { t } from "../i18n/i18n.svelte";

  interface Props {
    mobileOpen: boolean;
    onclose: () => void;
  }

  let { mobileOpen, onclose }: Props = $props();

  function nav(e: MouseEvent, path: string) {
    e.preventDefault();
    router.navigate(path);
    onclose();
  }
</script>

{#if mobileOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="sidebar-backdrop" onclick={onclose}></div>
{/if}

<aside class="sidebar" class:open={mobileOpen}>
  <div class="sidebar-brand">
    <a href="/" class="brand-link" onclick={(e) => nav(e, "/")}>
      <img src="/favicon.svg" alt="PWAUtil" class="brand-logo" width="28" height="28" />
      <div class="brand-text">
        <span class="brand-name">{t("app.name")}</span>
        <span class="brand-sub">PWA · Offline</span>
      </div>
    </a>
    <button type="button" class="close-mobile btn btn-ghost btn-sm" onclick={onclose} aria-label={t("nav.close")}>
      <Icon name="x" size={18} />
    </button>
  </div>

  <nav class="sidebar-nav">
    <a href="/" class="nav-item" class:active={router.route.view === "home"} onclick={(e) => nav(e, "/")}>
      <Icon name="home" size={16} />
      <span>{t("nav.home")}</span>
    </a>

    <a
      href="/history"
      class="nav-item"
      class:active={router.route.view === "history"}
      onclick={(e) => nav(e, "/history")}
    >
      <Icon name="history" size={16} />
      <span>{t("nav.history")}</span>
      {#if historyStore.entries.length > 0}
        <span class="nav-count">{historyStore.entries.length}</span>
      {/if}
    </a>

    <a
      href="/data"
      class="nav-item"
      class:active={router.route.view === "data"}
      onclick={(e) => nav(e, "/data")}
    >
      <Icon name="hard-drive" size={16} />
      <span>{t("nav.dataManagement")}</span>
    </a>

    <div class="nav-section-title">{t("nav.categories")}</div>

    {#each CATEGORIES as cat}
      {@const tools = getToolsByCategory(cat.id)}
      <div class="cat-group">
        <a
          href="/category/{cat.id}"
          class="nav-item cat-item"
          class:active={router.route.view === "category" && router.route.categoryId === cat.id}
          onclick={(e) => nav(e, `/category/${cat.id}`)}
        >
          <Icon name={cat.icon} size={15} />
          <span>{t(cat.nameKey)}</span>
          <span class="nav-count">{tools.length}</span>
        </a>
        <div class="cat-tools">
          {#each tools as tool}
            <a
              href="/tool/{tool.id}"
              class="nav-subitem"
              class:active={router.route.view === "tool" && router.route.toolId === tool.id}
              onclick={(e) => nav(e, `/tool/${tool.id}`)}
            >
              <span class="sub-dot"></span>
              <span class="truncate">{t(tool.nameKey)}</span>
            </a>
          {/each}
        </div>
      </div>
    {/each}
  </nav>

  <div class="sidebar-footer">
    <p><a href="https://github.com/sagan/pwautil" target="_blank" rel="noopener noreferrer">GitHub</a></p>
  </div>
</aside>

<style>
  .sidebar-backdrop {
    display: none;
  }

  .sidebar {
    display: none;
  }

  .sidebar-brand {
    height: var(--header-height);
    padding: 0 14px;
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .brand-link {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .brand-logo {
    border-radius: 7px;
  }

  .brand-text {
    display: flex;
    flex-direction: column;
    line-height: 1.15;
  }

  .brand-name {
    font-weight: 700;
    font-size: 15px;
    letter-spacing: -0.02em;
  }

  .brand-sub {
    font-size: 11px;
    color: var(--text-muted);
  }

  .close-mobile {
    display: none;
  }

  .sidebar-nav {
    flex: 1;
    overflow-y: auto;
    padding: 12px 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .nav-section-title {
    margin: 14px 8px 6px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .nav-item {
    display: flex;
    align-items: center;
    gap: 9px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    font-weight: 500;
    color: var(--text-secondary);
    transition:
      background 0.12s,
      color 0.12s;
  }

  .nav-item:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .nav-item.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .nav-count {
    margin-left: auto;
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .nav-item.active .nav-count {
    background: color-mix(in srgb, var(--primary) 18%, transparent);
    color: var(--primary);
  }

  .cat-group {
    margin-bottom: 4px;
  }

  .cat-tools {
    display: flex;
    flex-direction: column;
    padding-left: 14px;
    margin-top: 2px;
    gap: 1px;
  }

  .nav-subitem {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    color: var(--text-muted);
    transition:
      background 0.12s,
      color 0.12s;
  }

  .nav-subitem:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .nav-subitem.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .sub-dot {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: currentColor;
    opacity: 0.6;
    flex-shrink: 0;
  }

  .truncate {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sidebar-footer {
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    font-size: 11px;
    color: var(--text-muted);
    line-height: 1.4;
  }

  .sidebar-footer p {
    margin: 0;
  }

  @media (max-width: 960px) {
    .sidebar-backdrop {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 45;
      background: rgba(15, 23, 42, 0.5);
    }

    .sidebar {
      position: fixed;
      top: 0;
      left: 0;
      bottom: 0;
      width: var(--sidebar-width);
      background: var(--bg-elevated);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      z-index: 50;
      transform: translateX(-100%);
      box-shadow: var(--shadow-lg);
      transition: transform 0.2s ease;
    }

    .sidebar.open {
      transform: translateX(0);
    }

    .close-mobile {
      display: inline-flex;
    }
  }
</style>

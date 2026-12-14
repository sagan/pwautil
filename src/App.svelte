<script lang="ts">
  import Sidebar from "./lib/components/Sidebar.svelte";
  import Header from "./lib/components/Header.svelte";
  import HomeView from "./views/HomeView.svelte";
  import CategoryView from "./views/CategoryView.svelte";
  import ToolView from "./views/ToolView.svelte";
  import HistoryView from "./views/HistoryView.svelte";
  import DataManagementView from "./views/DataManagementView.svelte";
  import { router } from "./lib/router/router.svelte";
  import { i18n, t } from "./lib/i18n/i18n.svelte";
  import { getToolById, getCategoryById } from "./lib/tools/registry";
  import "./lib/pwa/pwa.svelte";

  let mobileMenuOpen = $state(false);
  let toolHistoryOpen = $state(false);
  let scrollEl: HTMLElement | undefined = $state();

  $effect(() => {
    void router.navigationTick;
    toolHistoryOpen = false;
    scrollEl?.scrollTo({ top: 0, behavior: "instant" });
  });

  $effect(() => {
    void i18n.locale;
    const r = router.route;
    if (r.view === "tool") {
      const tool = getToolById(r.toolId);
      document.title = tool ? `${t(tool.nameKey)} · ${t("app.name")}` : t("app.name");
    } else if (r.view === "category") {
      const cat = getCategoryById(r.categoryId);
      document.title = cat ? `${t(cat.nameKey)} · ${t("app.name")}` : t("app.name");
    } else if (r.view === "history") {
      document.title = `${t("nav.history")} · ${t("app.name")}`;
    } else if (r.view === "data") {
      document.title = `${t("nav.dataManagement")} · ${t("app.name")}`;
    } else {
      document.title = `${t("app.name")} - ${t("app.tagline")}`;
    }
  });
</script>

<div class="app-shell">
  <Sidebar mobileOpen={mobileMenuOpen} onclose={() => (mobileMenuOpen = false)} />

  <div class="app-main">
    <Header
      onToggleMenu={() => (mobileMenuOpen = !mobileMenuOpen)}
      onOpenToolHistory={() => (toolHistoryOpen = !toolHistoryOpen)}
      {toolHistoryOpen}
    />
    <div class="app-scroll" bind:this={scrollEl}>
      <main class="content">
        {#if router.route.view === "home"}
          <HomeView />
        {:else if router.route.view === "category"}
          <CategoryView categoryId={router.route.categoryId} />
        {:else if router.route.view === "tool"}
          <ToolView
            toolId={router.route.toolId}
            historyOpen={toolHistoryOpen}
            onHistoryOpenChange={(open) => (toolHistoryOpen = open)}
          />
        {:else if router.route.view === "history"}
          <HistoryView />
        {:else if router.route.view === "data"}
          <DataManagementView />
        {/if}
      </main>
      {#if router.route.view === "home"}
        <footer class="app-footer">
          <a href="https://github.com/sagan/pwautil" target="_blank" rel="noopener noreferrer">GitHub</a> |
          <span>{t("common.privacyNote")}</span>
        </footer>
      {/if}
    </div>
  </div>
</div>

<style>
  .app-shell {
    height: 100%;
    height: 100dvh;
    overflow: hidden;
  }

  .app-main {
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .app-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior-y: contain;
    display: flex;
    flex-direction: column;
  }

  .content {
    flex: 1;
    width: 100%;
    padding: 22px 24px 48px;
  }

  .app-footer {
    border-top: 1px solid var(--border);
    padding: 14px 24px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
  }

  @media (max-width: 960px) {
    .content {
      padding: 14px 14px 40px;
    }
    .app-footer {
      padding: 12px 14px;
    }
  }
</style>

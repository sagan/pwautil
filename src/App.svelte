<script lang="ts">
  import Sidebar from './lib/components/Sidebar.svelte';
  import Header from './lib/components/Header.svelte';
  import HomeView from './views/HomeView.svelte';
  import CategoryView from './views/CategoryView.svelte';
  import ToolView from './views/ToolView.svelte';
  import HistoryView from './views/HistoryView.svelte';
  import { router } from './lib/router/router.svelte';
  import { i18n, t } from './lib/i18n/i18n.svelte';
  import { getToolById, getCategoryById } from './lib/tools/registry';
  import './lib/pwa/pwa.svelte';

  let mobileMenuOpen = $state(false);

  $effect(() => {
    void i18n.locale;
    const r = router.route;
    if (r.view === 'tool') {
      const tool = getToolById(r.toolId);
      document.title = tool ? `${t(tool.nameKey)} · ${t('app.name')}` : t('app.name');
    } else if (r.view === 'category') {
      const cat = getCategoryById(r.categoryId);
      document.title = cat ? `${t(cat.nameKey)} · ${t('app.name')}` : t('app.name');
    } else if (r.view === 'history') {
      document.title = `${t('nav.history')} · ${t('app.name')}`;
    } else {
      document.title = `${t('app.name')} - ${t('app.tagline')}`;
    }
  });
</script>

<div class="app-shell">
  <Sidebar mobileOpen={mobileMenuOpen} onclose={() => (mobileMenuOpen = false)} />

  <div class="app-main">
    <Header onToggleMenu={() => (mobileMenuOpen = !mobileMenuOpen)} />
    <main class="content">
      {#if router.route.view === 'home'}
        <HomeView />
      {:else if router.route.view === 'category'}
        <CategoryView categoryId={router.route.categoryId} />
      {:else if router.route.view === 'tool'}
        <ToolView toolId={router.route.toolId} />
      {:else if router.route.view === 'history'}
        <HistoryView />
      {/if}
    </main>
    {#if router.route.view === 'home'}
      <footer class="app-footer">
        <span>{t('common.privacyNote')}</span>
      </footer>
    {/if}
  </div>
</div>

<style>
  .app-shell {
    min-height: 100vh;
  }

  .app-main {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  .content {
    flex: 1;
    width: 100%;
    max-width: 1280px;
    margin: 0 auto;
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

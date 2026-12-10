<script lang="ts">
  import Icon from '../lib/components/Icon.svelte';
  import ToolCard from '../lib/components/ToolCard.svelte';
  import { CATEGORIES, TOOLS, getToolById } from '../lib/tools/registry';
  import { historyStore } from '../lib/storage/history.svelte';
  import { router } from '../lib/router/router.svelte';
  import { t } from '../lib/i18n/i18n.svelte';

  let activeCategory = $state<string>('all');
  let filterText = $state('');

  let favoriteTools = $derived(
    historyStore.favorites.map((id) => getToolById(id)).filter((x): x is NonNullable<typeof x> => !!x)
  );

  let recentItems = $derived(
    historyStore
      .recentToolIds(4)
      .map((id) => {
        const tool = getToolById(id);
        if (!tool) return null;
        return { tool, params: historyStore.latestForTool(id)?.params };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
  );

  let filteredTools = $derived.by(() => {
    const q = filterText.trim().toLowerCase();
    return TOOLS.filter((tool) => {
      if (activeCategory !== 'all' && tool.category !== activeCategory) return false;
      if (!q) return true;
      return (
        t(tool.nameKey).toLowerCase().includes(q) ||
        t(tool.descKey).toLowerCase().includes(q) ||
        tool.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  });
</script>

{#if favoriteTools.length > 0}
  <section class="section">
    <div class="section-header">
      <h2><Icon name="star-filled" size={16} /> {t('nav.favorites')}</h2>
    </div>
    <div class="tool-grid">
      {#each favoriteTools as tool (tool.id)}
        <ToolCard {tool} />
      {/each}
    </div>
  </section>
{/if}

{#if recentItems.length > 0}
  <section class="section">
    <div class="section-header">
      <h2><Icon name="clock" size={16} /> {t('common.recentUsed')}</h2>
      <a
        href="/history"
        class="section-link"
        onclick={(e) => {
          e.preventDefault();
          router.navigate('/history');
        }}
      >
        {t('nav.history')} →
      </a>
    </div>
    <div class="tool-grid">
      {#each recentItems as item (item.tool.id)}
        <ToolCard tool={item.tool} params={item.params} />
      {/each}
    </div>
  </section>
{/if}

<section class="section">
  <div class="filter-bar">
    <div class="category-pills">
      <button
        type="button"
        class="pill"
        class:active={activeCategory === 'all'}
        onclick={() => (activeCategory = 'all')}
      >
        {t('common.allTools')} ({TOOLS.length})
      </button>
      {#each CATEGORIES as cat}
        <button
          type="button"
          class="pill"
          class:active={activeCategory === cat.id}
          onclick={() => (activeCategory = cat.id)}
        >
          <Icon name={cat.icon} size={14} />
          <span>{t(cat.nameKey)}</span>
        </button>
      {/each}
    </div>

    <div class="inline-search">
      <input
        type="search"
        class="input"
        placeholder={t('nav.searchShort')}
        bind:value={filterText}
      />
    </div>
  </div>

  {#if filteredTools.length === 0}
    <div class="empty-box">
      <p>{t('nav.noResults')}</p>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => {
          filterText = '';
          activeCategory = 'all';
        }}
      >
        {t('nav.clearSearch')}
      </button>
    </div>
  {:else}
    <div class="tool-grid">
      {#each filteredTools as tool (tool.id)}
        <ToolCard {tool} />
      {/each}
    </div>
  {/if}
</section>

<style>
  .section {
    margin-bottom: 26px;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }

  .section-header h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--text);
  }

  .section-link {
    font-size: 13px;
    color: var(--primary);
    font-weight: 500;
  }

  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 14px;
  }

  .category-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 500;
    transition: all 0.14s;
  }

  .pill:hover {
    border-color: var(--primary);
    color: var(--text);
  }

  .pill.active {
    background: var(--primary);
    border-color: var(--primary);
    color: var(--primary-text);
  }

  .inline-search {
    width: 220px;
  }

  .tool-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 14px;
  }

  .empty-box {
    text-align: center;
    padding: 40px 16px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    color: var(--text-muted);
  }

  @media (max-width: 640px) {
    .inline-search {
      width: 100%;
    }
  }
</style>

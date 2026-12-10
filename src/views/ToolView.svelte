<script lang="ts">
  import type { Component } from 'svelte';
  import Icon from '../lib/components/Icon.svelte';
  import HistoryDrawer from '../lib/components/HistoryDrawer.svelte';
  import { getToolById, getCategoryById } from '../lib/tools/registry';
  import { router } from '../lib/router/router.svelte';
  import { historyStore, type HistoryEntry } from '../lib/storage/history.svelte';
  import { copyToClipboard } from '../lib/utils/clipboard';
  import { t } from '../lib/i18n/i18n.svelte';

  interface Props {
    toolId: string;
  }

  let { toolId }: Props = $props();

  let tool = $derived(getToolById(toolId));
  let category = $derived(tool ? getCategoryById(tool.category) : undefined);
  let isFav = $derived(tool ? historyStore.isFavorite(tool.id) : false);
  let toolHistoryCount = $derived(tool ? historyStore.forTool(tool.id).length : 0);

  let LoadedComponent = $state<Component<Record<string, never>> | null>(null);
  let loading = $state(true);
  let loadError = $state('');
  let historyOpen = $state(false);
  let linkCopied = $state(false);
  let restoreTick = $state(0);

  $effect(() => {
    const currentTool = tool;
    LoadedComponent = null;
    loadError = '';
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

  async function shareLink() {
    const ok = await copyToClipboard(window.location.href);
    if (!ok) return;
    linkCopied = true;
    setTimeout(() => (linkCopied = false), 1500);
  }

  function handleRestore(entry: HistoryEntry) {
    router.replaceQuery(entry.params);
    restoreTick += 1;
  }
</script>

{#if !tool}
  <div class="panel not-found">
    <h2>{t('common.toolNotFound')}</h2>
    <button type="button" class="btn btn-primary" onclick={() => router.navigate('/')}>
      {t('common.backHome')}
    </button>
  </div>
{:else}
  <div class="tool-header">
    <div class="tool-header-main">
      <div class="title-row">
        <div class="tool-icon">
          <Icon name={tool.icon} size={22} />
        </div>
        <div>
          <h1>
            {#if category}<a
                class="title-category"
                href="/category/{category.id}"
                onclick={(e) => {
                  e.preventDefault();
                  router.navigate(`/category/${category.id}`);
                }}>{t(category.nameKey)}</a
              ><span class="title-sep">/</span>{/if}{t(tool.nameKey)}
          </h1>
          <p class="tool-desc">{t(tool.descKey)}</p>
        </div>
      </div>
    </div>

    <div class="tool-actions">
      <button type="button" class="btn btn-sm" onclick={shareLink}>
        <Icon name={linkCopied ? 'check' : 'share'} size={14} />
        <span>{linkCopied ? t('common.linkCopied') : t('common.shareLink')}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => (historyOpen = true)}
      >
        <Icon name="history" size={14} />
        <span>{t('common.history')}</span>
        {#if toolHistoryCount > 0}
          <span class="badge">{toolHistoryCount}</span>
        {/if}
      </button>
      <button
        type="button"
        class="btn btn-sm"
        class:fav-active={isFav}
        onclick={() => historyStore.toggleFavorite(tool.id)}
        title={isFav ? t('common.unfavorite') : t('common.favorite')}
        aria-label={isFav ? t('common.unfavorite') : t('common.favorite')}
      >
        <Icon name={isFav ? 'star-filled' : 'star'} size={14} />
      </button>
    </div>
  </div>

  {#if loading}
    <div class="panel loading-box">
      <div class="spinner"></div>
      <span>{t('common.loadingTool')}</span>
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
    open={historyOpen}
    onclose={() => (historyOpen = false)}
    onrestore={handleRestore}
  />
{/if}

<style>
  .tool-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin-bottom: 18px;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .title-category {
    color: var(--text-secondary);
    font-weight: 500;
    text-decoration: none;
    transition: color 0.15s;
  }

  .title-category:hover {
    color: var(--primary);
  }

  .title-sep {
    margin: 0 6px;
    color: var(--text-muted);
    font-weight: 400;
  }

  .tool-icon {
    width: 42px;
    height: 42px;
    border-radius: 10px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .tool-header h1 {
    margin: 0;
    font-size: 20px;
    line-height: 1.25;
  }

  .tool-desc {
    margin: 2px 0 0;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .tool-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .fav-active {
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 45%, var(--border));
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

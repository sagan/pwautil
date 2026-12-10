<script lang="ts">
  import Icon from '../lib/components/Icon.svelte';
  import { historyStore, type HistoryEntry } from '../lib/storage/history.svelte';
  import { getToolById, TOOLS } from '../lib/tools/registry';
  import { router } from '../lib/router/router.svelte';
  import { i18n, t } from '../lib/i18n/i18n.svelte';
  import { formatRelativeTime } from '../lib/utils/clipboard';

  let selectedToolId = $state('all');
  let query = $state('');

  let filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return historyStore.entries.filter((e) => {
      if (selectedToolId !== 'all' && e.toolId !== selectedToolId) return false;
      if (!q) return true;
      return (
        e.summary.toLowerCase().includes(q) ||
        e.inputPreview.toLowerCase().includes(q) ||
        e.outputPreview.toLowerCase().includes(q) ||
        e.toolId.includes(q)
      );
    });
  });

  function restoreEntry(entry: HistoryEntry) {
    router.navigate(`/tool/${entry.toolId}`, entry.params);
  }

  function clearAll() {
    if (historyStore.entries.length === 0) return;
    if (confirm(t('common.confirmClearAll'))) {
      historyStore.clearAll(selectedToolId === 'all' ? undefined : selectedToolId);
    }
  }
</script>

<div class="page-header">
  <div>
    <h1>{t('nav.history')}</h1>
    <p>{t('common.noHistoryHint')}</p>
  </div>
  {#if historyStore.entries.length > 0}
    <button type="button" class="btn btn-danger btn-sm" onclick={clearAll}>
      <Icon name="trash" size={14} />
      <span>{t('common.clearAll')}</span>
    </button>
  {/if}
</div>

<div class="toolbar">
  <select class="select filter-select" bind:value={selectedToolId}>
    <option value="all">{t('common.allTools')}</option>
    {#each TOOLS as tool}
      <option value={tool.id}>{t(tool.nameKey)}</option>
    {/each}
  </select>
  <input
    type="search"
    class="input filter-input"
    placeholder={t('nav.searchShort')}
    bind:value={query}
  />
</div>

{#if filtered.length === 0}
  <div class="panel empty-state">
    <Icon name="history" size={34} />
    <h3>{t('common.noHistory')}</h3>
    <p>{t('common.noHistoryHint')}</p>
  </div>
{:else}
  <div class="history-grid">
    {#each filtered as entry (entry.id)}
      {@const tool = getToolById(entry.toolId)}
      <div class="panel history-card">
        <div class="card-head">
          <div class="tool-badge">
            {#if tool}
              <Icon name={tool.icon} size={15} />
              <span>{t(tool.nameKey)}</span>
            {:else}
              <span>{entry.toolId}</span>
            {/if}
          </div>
          <span class="time">{formatRelativeTime(entry.timestamp, i18n.locale)}</span>
        </div>

        <div class="summary">{entry.summary}</div>

        {#if entry.inputPreview}
          <div class="preview">
            <span class="label">{t('common.input')}</span>
            <code class="mono">{entry.inputPreview}</code>
          </div>
        {/if}
        {#if entry.outputPreview}
          <div class="preview">
            <span class="label">{t('common.output')}</span>
            <code class="mono">{entry.outputPreview}</code>
          </div>
        {/if}

        <div class="card-actions">
          <button type="button" class="btn btn-sm btn-primary" onclick={() => restoreEntry(entry)}>
            {t('common.restore')}
          </button>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            onclick={() => historyStore.remove(entry.id)}
            aria-label={t('common.delete')}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .page-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
  }

  .page-header h1 {
    margin: 0 0 4px;
    font-size: 20px;
  }

  .page-header p {
    margin: 0;
    color: var(--text-secondary);
    font-size: 13px;
  }

  .filter-select {
    width: auto;
    min-width: 180px;
  }

  .filter-input {
    max-width: 260px;
  }

  .empty-state {
    text-align: center;
    padding: 48px 16px;
    color: var(--text-muted);
  }

  .empty-state h3 {
    margin: 12px 0 4px;
    color: var(--text-secondary);
  }

  .empty-state p {
    margin: 0;
    font-size: 13px;
  }

  .history-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 12px;
  }

  .history-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .tool-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--primary);
    background: var(--primary-soft);
    padding: 3px 9px;
    border-radius: 999px;
  }

  .time {
    font-size: 11px;
    color: var(--text-muted);
  }

  .summary {
    font-weight: 600;
    font-size: 13.5px;
  }

  .preview {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .preview .label {
    font-size: 10px;
    text-transform: uppercase;
    color: var(--text-muted);
    font-weight: 600;
  }

  .preview code {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 6px 8px;
    font-size: 12px;
    max-height: 64px;
    overflow: hidden;
    word-break: break-all;
    color: var(--text-secondary);
  }

  .card-actions {
    margin-top: auto;
    padding-top: 4px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
</style>

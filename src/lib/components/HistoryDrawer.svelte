<script lang="ts">
  import Icon from "./Icon.svelte";
  import { historyStore, type HistoryEntry } from "../storage/history.svelte";
  import { router } from "../router/router.svelte";
  import { i18n, t } from "../i18n/i18n.svelte";
  import { formatRelativeTime } from "../utils/clipboard";

  interface Props {
    toolId: string;
    open: boolean;
    onclose: () => void;
    onrestore: (entry: HistoryEntry) => void;
  }

  let { toolId, open, onclose, onrestore }: Props = $props();
  let entries = $derived(historyStore.forTool(toolId));

  function handleClearTool() {
    if (entries.length === 0) return;
    historyStore.clearAll(toolId);
  }

  function openAllHistory(e: MouseEvent) {
    e.preventDefault();
    onclose();
    router.navigate("/history");
  }

  function handleKeydown(e: KeyboardEvent) {
    if (open && e.key === "Escape") {
      onclose();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="drawer-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget) onclose();
    }}
  >
    <aside class="drawer" aria-label={t("common.history")}>
      <div class="drawer-header">
        <div class="drawer-title">
          <Icon name="history" size={18} />
          <span>{t("common.history")}</span>
          <span class="badge">{entries.length}</span>
        </div>
        <div class="drawer-actions">
          {#if entries.length > 0}
            <button type="button" class="btn btn-sm btn-danger" onclick={handleClearTool}>
              {t("common.clearAll")}
            </button>
          {/if}
          <button type="button" class="btn btn-sm btn-ghost" onclick={onclose} aria-label={t("nav.close")}>
            <Icon name="x" size={16} />
          </button>
        </div>
      </div>

      <div class="drawer-body">
        {#if entries.length === 0}
          <div class="empty-state">
            <Icon name="history" size={32} />
            <p class="empty-title">{t("common.noHistory")}</p>
            <p class="empty-hint">{t("common.noHistoryHint")}</p>
          </div>
        {:else}
          <div class="history-list">
            {#each entries as entry (entry.id)}
              <div class="history-item">
                <div class="history-meta">
                  <span class="history-summary">{entry.summary}</span>
                  <span class="history-time">{formatRelativeTime(entry.timestamp, i18n.locale)}</span>
                </div>
                {#if entry.inputPreview}
                  <div class="preview-block">
                    <span class="preview-tag">{t("common.input")}</span>
                    <code class="mono preview-text">{entry.inputPreview}</code>
                  </div>
                {/if}
                {#if entry.outputPreview}
                  <div class="preview-block">
                    <span class="preview-tag">{t("common.output")}</span>
                    <code class="mono preview-text">{entry.outputPreview}</code>
                  </div>
                {/if}
                <div class="history-item-actions">
                  <button
                    type="button"
                    class="btn btn-sm btn-primary"
                    onclick={() => {
                      onrestore(entry);
                      onclose();
                    }}
                  >
                    {t("common.restore")}
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    onclick={() => historyStore.remove(entry.id)}
                    aria-label={t("common.delete")}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <div class="drawer-footer">
        <a href="/history" class="all-history-link" onclick={openAllHistory}>
          <span>{t("nav.viewAllHistory")}</span>
          {#if historyStore.entries.length > 0}
            <span class="badge">{historyStore.entries.length}</span>
          {/if}
          <Icon name="arrow-right" size={14} class="all-history-arrow" />
        </a>
      </div>
    </aside>
  </div>
{/if}

<style>
  .drawer-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(15, 23, 42, 0.45);
    display: flex;
    justify-content: flex-end;
  }

  .drawer {
    width: min(420px, 92vw);
    height: 100%;
    background: var(--bg-elevated);
    border-left: 1px solid var(--border);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
  }

  .drawer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
  }

  .drawer-title {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 15px;
  }

  .drawer-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .drawer-body {
    flex: 1;
    overflow-y: auto;
    padding: 14px;
  }

  .empty-state {
    text-align: center;
    padding: 48px 16px;
    color: var(--text-muted);
  }

  .empty-title {
    margin: 12px 0 4px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .empty-hint {
    margin: 0;
    font-size: 12px;
  }

  .history-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .history-item {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .history-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .history-summary {
    font-weight: 600;
    font-size: 13px;
    color: var(--text);
  }

  .history-time {
    font-size: 11px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .preview-block {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .preview-tag {
    font-size: 10px;
    text-transform: uppercase;
    color: var(--text-muted);
    font-weight: 600;
  }

  .preview-text {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 5px 8px;
    font-size: 12px;
    max-height: 60px;
    overflow: hidden;
    word-break: break-all;
    color: var(--text-secondary);
  }

  .history-item-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 2px;
  }

  .drawer-footer {
    flex-shrink: 0;
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .all-history-link {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: 13px;
    font-weight: 500;
    color: var(--primary);
    background: var(--primary-soft);
    transition: background 0.12s;
  }

  .all-history-link:hover {
    background: color-mix(in srgb, var(--primary) 18%, transparent);
  }

  .all-history-link :global(.all-history-arrow) {
    margin-left: auto;
  }
</style>

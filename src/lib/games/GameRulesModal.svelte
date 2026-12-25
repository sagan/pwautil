<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { t } from "../i18n/i18n.svelte";

  export interface RuleSection {
    heading: string;
    items: string[];
  }

  interface Props {
    title: string;
    summary: string;
    sections: RuleSection[];
  }

  let { title, summary, sections }: Props = $props();
  let open = $state(false);

  function handleKeydown(e: KeyboardEvent) {
    if (open && e.key === "Escape") {
      e.stopPropagation();
      open = false;
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<button
  type="button"
  class="btn btn-sm rules-trigger"
  onclick={() => (open = true)}
  title={t("game.rules")}
  aria-label={t("game.rules")}
>
  <Icon name="book-open" size={14} />
  <span>{t("game.rules")}</span>
</button>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="rules-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget) open = false;
    }}
  >
    <div class="rules-dialog" role="dialog" aria-modal="true" aria-labelledby="rules-dialog-title">
      <div class="rules-header">
        <div class="rules-title-row">
          <Icon name="book-open" size={18} />
          <h2 id="rules-dialog-title">{title} · {t("game.rules")}</h2>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-ghost rules-close"
          onclick={() => (open = false)}
          aria-label={t("common.close")}
        >
          ✕
        </button>
      </div>

      <div class="rules-body">
        <p class="rules-summary">{summary}</p>
        {#each sections as section}
          <div class="rules-section">
            <h3>{section.heading}</h3>
            <ul>
              {#each section.items as item}
                <li>{item}</li>
              {/each}
            </ul>
          </div>
        {/each}
      </div>

      <div class="rules-footer">
        <button type="button" class="btn btn-sm btn-primary" onclick={() => (open = false)}>
          {t("game.rulesGotIt")}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .rules-trigger {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .rules-backdrop {
    position: fixed;
    inset: 0;
    z-index: 10050;
    background: rgba(15, 23, 42, 0.58);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .rules-dialog {
    width: 100%;
    max-width: 520px;
    max-height: min(82vh, 640px);
    background: var(--bg-elevated);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .rules-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
  }

  .rules-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--primary);
  }

  .rules-header h2 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: var(--text);
  }

  .rules-close {
    padding: 4px 8px;
    font-size: 14px;
    line-height: 1;
    color: var(--text-muted);
  }

  .rules-body {
    padding: 16px 18px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .rules-summary {
    margin: 0;
    font-size: 13.5px;
    line-height: 1.6;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    padding: 10px 12px;
    border-radius: var(--radius-sm);
  }

  .rules-section h3 {
    margin: 0 0 6px;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--text);
  }

  .rules-section ul {
    margin: 0;
    padding-left: 18px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .rules-section li {
    font-size: 13px;
    line-height: 1.55;
    color: var(--text-secondary);
  }

  .rules-footer {
    display: flex;
    justify-content: flex-end;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
  }
</style>

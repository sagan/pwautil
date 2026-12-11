<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { ToolMeta } from "../tools/registry";
  import { router } from "../router/router.svelte";
  import { historyStore } from "../storage/history.svelte";
  import { t } from "../i18n/i18n.svelte";

  interface Props {
    tool: ToolMeta;
    params?: Record<string, string | number | boolean>;
  }

  let { tool, params }: Props = $props();
  let isFav = $derived(historyStore.isFavorite(tool.id));

  let toolHref = $derived.by(() => {
    const base = `/tool/${tool.id}`;
    if (!params) return base;
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === "") continue;
      const str = String(v);
      if (str.length > 4096) continue;
      sp.set(k, str);
    }
    const qs = sp.toString();
    return qs ? `${base}?${qs}` : base;
  });

  function openTool(e: MouseEvent) {
    e.preventDefault();
    router.navigate(toolHref);
  }

  function toggleFav(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    historyStore.toggleFavorite(tool.id);
  }
</script>

<a href={toolHref} class="tool-card" onclick={openTool}>
  <div class="card-top">
    <div class="tool-icon">
      <Icon name={tool.icon} size={20} />
    </div>
    <button
      type="button"
      class="fav-btn"
      class:active={isFav}
      title={isFav ? t("common.unfavorite") : t("common.favorite")}
      aria-label={isFav ? t("common.unfavorite") : t("common.favorite")}
      onclick={toggleFav}
    >
      <Icon name={isFav ? "star-filled" : "star"} size={15} />
    </button>
  </div>
  <h3 class="tool-title">{t(tool.nameKey)}</h3>
  <p class="tool-desc">{t(tool.descKey)}</p>
</a>

<style>
  .tool-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
    transition:
      transform 0.14s ease,
      border-color 0.14s ease,
      box-shadow 0.14s ease;
  }

  .tool-card:hover {
    transform: translateY(-2px);
    border-color: var(--primary);
    box-shadow: var(--shadow-md);
  }

  .card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .tool-icon {
    width: 38px;
    height: 38px;
    border-radius: 10px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .fav-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 6px;
    border-radius: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition:
      color 0.15s,
      background 0.15s;
  }

  .fav-btn:hover {
    background: var(--bg-subtle);
    color: var(--warning);
  }

  .fav-btn.active {
    color: var(--warning);
  }

  .tool-title {
    margin: 2px 0 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--text);
  }

  .tool-desc {
    margin: 0;
    font-size: 13px;
    color: var(--text-secondary);
    line-height: 1.45;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
</style>

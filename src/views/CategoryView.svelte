<script lang="ts">
  import Icon from "../lib/components/Icon.svelte";
  import ToolCard from "../lib/components/ToolCard.svelte";
  import { getCategoryById, getToolsByCategory } from "../lib/tools/registry";
  import { router } from "../lib/router/router.svelte";
  import { t } from "../lib/i18n/i18n.svelte";

  interface Props {
    categoryId: string;
  }

  let { categoryId }: Props = $props();
  let category = $derived(getCategoryById(categoryId));
  let tools = $derived(getToolsByCategory(categoryId));
</script>

{#if !category}
  <div class="panel not-found">
    <h2>{t("common.toolNotFound")}</h2>
    <button type="button" class="btn btn-primary" onclick={() => router.navigate("/")}>
      {t("common.backHome")}
    </button>
  </div>
{:else}
  <div class="cat-header">
    <div class="cat-icon">
      <Icon name={category.icon} size={24} />
    </div>
    <div>
      <h1>{t(category.nameKey)}</h1>
      <p>{t(category.descKey)} · {t("common.toolCount", { count: tools.length })}</p>
    </div>
  </div>

  <div class="tool-grid">
    {#each tools as tool (tool.id)}
      <ToolCard {tool} />
    {/each}
  </div>
{/if}

<style>
  .cat-header {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-bottom: 20px;
  }

  .cat-icon {
    width: 48px;
    height: 48px;
    border-radius: 12px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .cat-header h1 {
    margin: 0 0 3px;
    font-size: 20px;
  }

  .cat-header p {
    margin: 0;
    font-size: 13.5px;
    color: var(--text-secondary);
  }

  .tool-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 14px;
  }

  .not-found {
    text-align: center;
    padding: 40px;
  }
</style>

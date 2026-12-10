<script lang="ts">
  import TreeView from './TreeView.svelte';

  interface Props {
    value: unknown;
    label?: string;
    depth?: number;
  }

  let { value, label = '', depth = 0 }: Props = $props();
  let expanded = $state(true);

  $effect(() => {
    if (depth >= 2) {
      expanded = false;
    }
  });

  let isObject = $derived(value !== null && typeof value === 'object' && !(value instanceof Date));
  let isArray = $derived(Array.isArray(value));
  let entries = $derived.by(() => {
    if (!isObject) return [] as [string, unknown][];
    if (isArray) {
      return (value as unknown[]).map((v, i) => [String(i), v] as [string, unknown]);
    }
    return Object.entries(value as Record<string, unknown>);
  });

  function valueTypeClass(v: unknown): string {
    if (v === null || v === undefined) return 'tv-null';
    if (typeof v === 'boolean') return 'tv-bool';
    if (typeof v === 'number') return 'tv-num';
    if (typeof v === 'string') return 'tv-str';
    return '';
  }

  function formatPrimitive(v: unknown): string {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (typeof v === 'string') return JSON.stringify(v);
    if (v instanceof Date) return v.toISOString();
    return String(v);
  }
</script>

<div class="tv-node" style:--depth={depth}>
  {#if isObject}
    <button
      type="button"
      class="tv-toggle"
      onclick={() => (expanded = !expanded)}
      aria-expanded={expanded}
    >
      <span class="tv-caret">{expanded ? '▾' : '▸'}</span>
      {#if label !== ''}
        <span class="tv-key">{label}</span><span class="tv-colon">:</span>
      {/if}
      <span class="tv-bracket">
        {isArray ? `Array(${entries.length})` : `Object(${entries.length})`}
      </span>
    </button>
    {#if expanded}
      <div class="tv-children">
        {#each entries as [k, v]}
          <TreeView value={v} label={k} depth={depth + 1} />
        {/each}
      </div>
    {/if}
  {:else}
    <div class="tv-leaf">
      {#if label !== ''}
        <span class="tv-key">{label}</span><span class="tv-colon">:</span>
      {/if}
      <span class={valueTypeClass(value)}>{formatPrimitive(value)}</span>
    </div>
  {/if}
</div>

<style>
  .tv-node {
    font-family: var(--font-mono);
    font-size: 12.5px;
    line-height: 1.6;
  }

  .tv-toggle {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: transparent;
    border: none;
    padding: 1px 4px;
    border-radius: 4px;
    text-align: left;
  }

  .tv-toggle:hover {
    background: var(--bg-subtle);
  }

  .tv-caret {
    color: var(--text-muted);
    font-size: 11px;
    width: 10px;
    display: inline-block;
  }

  .tv-children {
    padding-left: 16px;
    border-left: 1px dashed var(--border-strong);
    margin-left: 7px;
  }

  .tv-leaf {
    padding: 1px 4px 1px 19px;
    word-break: break-word;
  }

  .tv-key {
    color: var(--primary);
    font-weight: 500;
  }

  .tv-colon {
    color: var(--text-muted);
    margin-right: 6px;
  }

  .tv-bracket {
    color: var(--text-muted);
    font-size: 11.5px;
  }

  .tv-str {
    color: var(--success);
  }

  .tv-num {
    color: var(--warning);
  }

  .tv-bool {
    color: #8b5cf6;
  }

  .tv-null {
    color: var(--text-muted);
    font-style: italic;
  }
</style>

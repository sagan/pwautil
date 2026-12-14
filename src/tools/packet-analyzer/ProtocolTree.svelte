<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import type { ProtocolField, ProtocolLayer } from "./types";

  interface Props {
    layers: ProtocolLayer[];
    selectedNodeId: string | null;
    onselectrange: (nodeId: string, offset: number, length: number) => void;
    onapplyfilter: (expr: string) => void;
  }

  let { layers, selectedNodeId, onselectrange, onapplyfilter }: Props = $props();

  let expanded = $state<Record<string, boolean>>({});

  // Auto-expand upper layers (IP/TCP/UDP/App) when packet changes
  $effect(() => {
    const next: Record<string, boolean> = {};
    layers.forEach((layer, idx) => {
      // Expand transport/app layers by default, keep Frame/Eth collapsed unless few layers
      next[layer.id] = layers.length <= 3 || idx >= 2;
    });
    expanded = next;
  });

  function toggle(id: string) {
    expanded = { ...expanded, [id]: !expanded[id] };
  }

  function expandAll() {
    const next: Record<string, boolean> = {};
    const visitFields = (fields?: ProtocolField[]) => {
      if (!fields) return;
      for (const f of fields) {
        if (f.children?.length) {
          next[f.id] = true;
          visitFields(f.children);
        }
      }
    };
    for (const layer of layers) {
      next[layer.id] = true;
      visitFields(layer.fields);
    }
    expanded = next;
  }

  function collapseAll() {
    expanded = {};
  }
</script>

{#snippet fieldRow(field: ProtocolField, depth: number)}
  {@const hasChildren = Boolean(field.children && field.children.length > 0)}
  {@const isOpen = Boolean(expanded[field.id])}
  <div class="tree-item">
    <div
      class="tree-row"
      class:selected={selectedNodeId === field.id}
      class:sev-error={field.severity === "error"}
      class:sev-warn={field.severity === "warn"}
      style:padding-left={`${depth * 16 + 8}px`}
      role="button"
      tabindex="0"
      onclick={() => {
        if (hasChildren) toggle(field.id);
        onselectrange(field.id, field.offset, field.length);
      }}
      onkeydown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (hasChildren) toggle(field.id);
          onselectrange(field.id, field.offset, field.length);
        }
      }}
    >
      <span class="caret" class:invisible={!hasChildren} class:open={isOpen}>
        <Icon name="chevron-right" size={12} />
      </span>
      <span class="field-text">
        <span class="field-key">{field.label}{#if field.value !== undefined}:{/if}</span>
        {#if field.value !== undefined}
          <span class="field-val">{field.value}</span>
        {/if}
      </span>
      {#if field.filterExpr}
        <button
          type="button"
          class="filter-chip"
          title={`${t("pcap.applyAsFilter")}: ${field.filterExpr}`}
          onclick={(e) => {
            e.stopPropagation();
            if (field.filterExpr) onapplyfilter(field.filterExpr);
          }}
        >
          <Icon name="search" size={11} />
          <span>{t("pcap.filterBtn")}</span>
        </button>
      {/if}
    </div>
    {#if hasChildren && isOpen && field.children}
      {#each field.children as child (child.id)}
        {@render fieldRow(child, depth + 1)}
      {/each}
    {/if}
  </div>
{/snippet}

<div class="pane-shell">
  <div class="pane-header">
    <span class="pane-title">{t("pcap.packetDetails")}</span>
    <div class="pane-actions">
      <button type="button" class="mini-btn" onclick={expandAll}>{t("pcap.expandAll")}</button>
      <button type="button" class="mini-btn" onclick={collapseAll}>{t("pcap.collapseAll")}</button>
    </div>
  </div>
  <div class="tree-scroll">
    {#if layers.length === 0}
      <div class="pane-empty">{t("pcap.selectPacketHint")}</div>
    {:else}
      {#each layers as layer (layer.id)}
        {@const isOpen = Boolean(expanded[layer.id])}
        <div class="layer-block">
          <div
            class="tree-row layer-row"
            class:selected={selectedNodeId === layer.id}
            role="button"
            tabindex="0"
            onclick={() => {
              toggle(layer.id);
              onselectrange(layer.id, layer.offset, layer.length);
            }}
            onkeydown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggle(layer.id);
                onselectrange(layer.id, layer.offset, layer.length);
              }
            }}
          >
            <span class="caret" class:open={isOpen}>
              <Icon name="chevron-right" size={13} />
            </span>
            <span class="layer-name">{layer.name}</span>
            {#if layer.summary}
              <span class="layer-summary">, {layer.summary}</span>
            {/if}
          </div>
          {#if isOpen}
            {#each layer.fields as field (field.id)}
              {@render fieldRow(field, 1)}
            {/each}
          {/if}
        </div>
      {/each}
    {/if}
  </div>
</div>

<style>
  .pane-shell {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-elevated);
  }

  .pane-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-shrink: 0;
  }

  .pane-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
  }

  .pane-actions {
    display: flex;
    gap: 4px;
  }

  .mini-btn {
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    border-radius: 4px;
    padding: 1px 7px;
    font-size: 11px;
    line-height: 1.5;
  }

  .mini-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .tree-scroll {
    flex: 1;
    overflow: auto;
    padding: 4px 0;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.45;
  }

  .pane-empty {
    padding: 24px;
    text-align: center;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 13px;
  }

  .tree-row {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px 10px 2px 6px;
    cursor: pointer;
    user-select: text;
    white-space: nowrap;
  }

  .tree-row:hover {
    background: var(--bg-subtle);
  }

  .tree-row.selected {
    background: var(--primary-soft);
    color: var(--text);
  }

  .layer-row {
    font-weight: 600;
    color: var(--text);
  }

  .layer-name {
    color: var(--text);
  }

  .layer-summary {
    color: var(--text-secondary);
    font-weight: 400;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .caret {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    color: var(--text-muted);
    transition: transform 0.12s ease;
  }

  .caret.open {
    transform: rotate(90deg);
  }

  .caret.invisible {
    visibility: hidden;
  }

  .field-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .field-key {
    color: var(--text-secondary);
  }

  .field-val {
    margin-left: 5px;
    color: var(--text);
  }

  .sev-error .field-val {
    color: var(--danger);
    font-weight: 600;
  }

  .sev-warn .field-val {
    color: var(--warning);
    font-weight: 600;
  }

  .filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    opacity: 0;
    border: 1px solid var(--border-strong);
    background: var(--bg-elevated);
    color: var(--primary);
    border-radius: 4px;
    padding: 0 5px;
    font-family: var(--font-sans);
    font-size: 10px;
    line-height: 1.5;
    flex-shrink: 0;
    transition: opacity 0.1s;
  }

  .tree-row:hover .filter-chip,
  .tree-row.selected .filter-chip {
    opacity: 1;
  }

  .filter-chip:hover {
    background: var(--primary);
    color: var(--primary-text);
    border-color: var(--primary);
  }
</style>

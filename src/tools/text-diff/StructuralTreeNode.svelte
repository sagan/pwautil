<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { formatInlineValue, type StructuralDiffNode } from "./structural-diff";
  import StructuralTreeNode from "./StructuralTreeNode.svelte";

  interface Props {
    node: StructuralDiffNode;
    depth?: number;
    onlyChanges?: boolean;
    expandSignal?: { mode: "auto" | "expand" | "collapse"; tick: number };
    onCopyPath?: (path: string) => void;
  }

  let {
    node,
    depth = 0,
    onlyChanges = false,
    expandSignal = { mode: "auto", tick: 0 },
    onCopyPath,
  }: Props = $props();

  let hasChildren = $derived(Boolean(node.children && node.children.length > 0));
  let visibleChildren = $derived.by(() => {
    if (!node.children) return [];
    if (!onlyChanges) return node.children;
    return node.children.filter((c) => c.kind !== "unchanged");
  });

  let expanded = $state(true);

  $effect(() => {
    // Re-sync expansion whenever expandSignal.tick changes or on initial mount
    const sig = expandSignal;
    if (sig.mode === "expand") {
      expanded = true;
    } else if (sig.mode === "collapse") {
      expanded = depth === 0;
    } else {
      expanded = depth < 2 || node.changeCount > 0;
    }
  });

  function getContainerLabel(n: StructuralDiffNode): string {
    const t = n.newType ?? n.oldType;
    const count = n.children?.length ?? 0;
    if (t === "array") return `[${count}]`;
    if (t === "object") return `{${count}}`;
    return "";
  }

  function formatFullValue(value: unknown): string {
    if (value === undefined) return "undefined";
    if (value === null) return "null";
    if (typeof value === "object") {
      try {
        return JSON.stringify(value, null, 2);
      } catch {
        return String(value);
      }
    }
    return formatInlineValue(value, 200);
  }

  let isComplexLeaf = $derived(
    !hasChildren &&
      ((node.kind === "added" && (node.newType === "object" || node.newType === "array")) ||
        (node.kind === "removed" && (node.oldType === "object" || node.oldType === "array"))),
  );

  let showComplexPreview = $state(false);
</script>

{#if !onlyChanges || node.kind !== "unchanged"}
  <div class="tree-node" class:is-root={depth === 0}>
    <div
      class="tree-row"
      class:kind-added={node.kind === "added"}
      class:kind-removed={node.kind === "removed"}
      class:kind-modified={node.kind === "modified"}
      class:kind-nested={node.kind === "nested"}
      class:kind-unchanged={node.kind === "unchanged"}
      style:padding-left={`${depth * 18 + 8}px`}
    >
      {#if hasChildren}
        <button
          type="button"
          class="toggle-btn"
          onclick={() => (expanded = !expanded)}
          aria-label={expanded ? "Collapse" : "Expand"}
        >
          <Icon name={expanded ? "chevron-down" : "chevron-right"} size={13} />
        </button>
      {:else if isComplexLeaf}
        <button
          type="button"
          class="toggle-btn"
          onclick={() => (showComplexPreview = !showComplexPreview)}
          aria-label={showComplexPreview ? "Collapse" : "Expand"}
        >
          <Icon name={showComplexPreview ? "chevron-down" : "chevron-right"} size={13} />
        </button>
      {:else}
        <span class="toggle-spacer"></span>
      {/if}

      <span class="kind-sign">
        {#if node.kind === "added"}+{:else if node.kind === "removed"}-{:else if node.kind === "modified"}~{:else if node.kind === "nested"}•{:else}&nbsp;{/if}
      </span>

      <span class="node-key">{node.key}</span>

      {#if hasChildren}
        <span class="node-meta">{getContainerLabel(node)}</span>
        {#if node.changeCount > 0}
          <span class="change-pill">{node.changeCount}</span>
        {/if}
      {:else if node.kind === "modified"}
        <span class="colon">:</span>
        <span class="val-old">{formatInlineValue(node.oldValue)}</span>
        <span class="arrow">→</span>
        <span class="val-new">{formatInlineValue(node.newValue)}</span>
        {#if node.oldType !== node.newType}
          <span class="type-change">({node.oldType} → {node.newType})</span>
        {/if}
      {:else if node.kind === "added"}
        <span class="colon">:</span>
        <span class="val-new">{formatInlineValue(node.newValue)}</span>
      {:else if node.kind === "removed"}
        <span class="colon">:</span>
        <span class="val-old">{formatInlineValue(node.oldValue)}</span>
      {:else}
        <span class="colon">:</span>
        <span class="val-same">{formatInlineValue(node.newValue ?? node.oldValue)}</span>
      {/if}

      {#if depth > 0 && onCopyPath}
        <button
          type="button"
          class="path-btn"
          title={node.path}
          onclick={() => onCopyPath?.(node.path)}
        >
          <Icon name="copy" size={11} />
        </button>
      {/if}
    </div>

    {#if isComplexLeaf && showComplexPreview}
      <pre
        class="complex-preview mono"
        class:kind-added={node.kind === "added"}
        class:kind-removed={node.kind === "removed"}
        style:margin-left={`${(depth + 1) * 18 + 20}px`}
      >{formatFullValue(node.kind === "added" ? node.newValue : node.oldValue)}</pre>
    {/if}

    {#if hasChildren && expanded}
      {#each visibleChildren as child (child.id)}
        <StructuralTreeNode
          node={child}
          depth={depth + 1}
          {onlyChanges}
          {expandSignal}
          {onCopyPath}
        />
      {/each}
    {/if}
  </div>
{/if}

<style>
  .tree-node {
    font-family: var(--font-mono);
    font-size: 12.5px;
    line-height: 1.55;
  }

  .tree-row {
    display: flex;
    align-items: baseline;
    gap: 5px;
    padding-top: 2px;
    padding-bottom: 2px;
    padding-right: 10px;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 45%, transparent);
    flex-wrap: wrap;
  }

  .tree-row:hover {
    background: color-mix(in srgb, var(--bg-subtle) 70%, transparent);
  }

  .tree-row.kind-added {
    background: var(--success-soft);
  }

  .tree-row.kind-removed {
    background: var(--danger-soft);
  }

  .tree-row.kind-modified {
    background: var(--warning-soft);
  }

  .toggle-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-muted);
    border-radius: 3px;
    flex-shrink: 0;
  }

  .toggle-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .toggle-spacer {
    display: inline-block;
    width: 16px;
    flex-shrink: 0;
  }

  .kind-sign {
    width: 12px;
    text-align: center;
    font-weight: 700;
    flex-shrink: 0;
    user-select: none;
  }

  .kind-added .kind-sign {
    color: var(--success);
  }

  .kind-removed .kind-sign {
    color: var(--danger);
  }

  .kind-modified .kind-sign {
    color: var(--warning);
  }

  .kind-nested .kind-sign {
    color: var(--primary);
  }

  .node-key {
    font-weight: 600;
    color: var(--text);
  }

  .node-meta {
    color: var(--text-muted);
    font-size: 11.5px;
  }

  .change-pill {
    font-size: 10.5px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .colon {
    color: var(--text-muted);
  }

  .val-old {
    color: var(--danger);
    text-decoration: line-through;
    word-break: break-all;
  }

  .kind-removed .val-old {
    text-decoration: none;
  }

  .arrow {
    color: var(--text-muted);
    user-select: none;
  }

  .val-new {
    color: var(--success);
    word-break: break-all;
  }

  .val-same {
    color: var(--text-secondary);
    word-break: break-all;
  }

  .type-change {
    font-size: 11px;
    color: var(--text-muted);
  }

  .path-btn {
    margin-left: auto;
    opacity: 0;
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px 4px;
    border-radius: 3px;
    display: inline-flex;
    align-items: center;
    transition: opacity 0.12s;
  }

  .tree-row:hover .path-btn {
    opacity: 1;
  }

  .path-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .complex-preview {
    margin: 4px 10px 6px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    overflow-x: auto;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .complex-preview.kind-added {
    border-color: color-mix(in srgb, var(--success) 35%, transparent);
    background: var(--success-soft);
    color: var(--success);
  }

  .complex-preview.kind-removed {
    border-color: color-mix(in srgb, var(--danger) 35%, transparent);
    background: var(--danger-soft);
    color: var(--danger);
  }
</style>

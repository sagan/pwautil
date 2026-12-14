<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import type { FolderTreeNode } from "./archive-tree";
  import Self from "./FolderTreeNode.svelte";

  interface Props {
    node: FolderTreeNode;
    currentPath: string;
    expandedPaths: Set<string>;
    depth?: number;
    onSelect: (path: string) => void;
    onToggle: (path: string) => void;
  }

  let { node, currentPath, expandedPaths, depth = 0, onSelect, onToggle }: Props = $props();

  let hasChildren = $derived(node.children.length > 0);
  let isExpanded = $derived(expandedPaths.has(node.path));
  let isSelected = $derived(currentPath === node.path);
</script>

<div class="tree-node">
  <div
    class="tree-row"
    class:active={isSelected}
    style="padding-left: {depth * 14 + 6}px"
    role="treeitem"
    aria-selected={isSelected}
    aria-expanded={hasChildren ? isExpanded : undefined}
    tabindex="0"
    onclick={() => onSelect(node.path)}
    onkeydown={(e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect(node.path);
      } else if (e.key === "ArrowRight" && hasChildren && !isExpanded) {
        e.preventDefault();
        onToggle(node.path);
      } else if (e.key === "ArrowLeft" && hasChildren && isExpanded) {
        e.preventDefault();
        onToggle(node.path);
      }
    }}
  >
    <button
      type="button"
      class="tree-caret"
      class:invisible={!hasChildren}
      aria-label="Toggle folder"
      onclick={(e) => {
        e.stopPropagation();
        if (hasChildren) onToggle(node.path);
      }}
    >
      <Icon name={isExpanded ? "chevron-down" : "chevron-right"} size={13} />
    </button>

    <span class="tree-icon" class:root-icon={depth === 0}>
      <Icon name={depth === 0 ? "archive" : isExpanded && hasChildren ? "folder-open" : "folder"} size={15} />
    </span>

    <span class="tree-label" title={node.path || node.name}>{node.name}</span>

    {#if node.fileCount > 0}
      <span class="tree-count">{node.fileCount}</span>
    {/if}
  </div>

  {#if hasChildren && isExpanded}
    <div class="tree-children" role="group">
      {#each node.children as child (child.path)}
        <Self
          node={child}
          {currentPath}
          {expandedPaths}
          depth={depth + 1}
          {onSelect}
          {onToggle}
        />
      {/each}
    </div>
  {/if}
</div>

<style>
  .tree-node {
    user-select: none;
  }

  .tree-row {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 5px 8px 5px 6px;
    border-radius: var(--radius-sm);
    cursor: pointer;
    font-size: 13px;
    color: var(--text-secondary);
    transition:
      background 0.12s,
      color 0.12s;
    min-height: 29px;
  }

  .tree-row:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .tree-row.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .tree-caret {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border: none;
    background: transparent;
    padding: 0;
    color: var(--text-muted);
    border-radius: 4px;
    flex-shrink: 0;
  }

  .tree-caret:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .tree-caret.invisible {
    visibility: hidden;
  }

  .tree-icon {
    display: inline-flex;
    align-items: center;
    color: #d97706;
    flex-shrink: 0;
  }

  .tree-icon.root-icon {
    color: var(--primary);
  }

  .tree-label {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tree-count {
    font-size: 11px;
    font-family: var(--font-mono);
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 0 5px;
    border-radius: 999px;
    flex-shrink: 0;
  }

  .tree-row.active .tree-count {
    background: color-mix(in srgb, var(--primary) 16%, transparent);
    color: var(--primary);
  }
</style>

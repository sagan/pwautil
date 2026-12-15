<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import {
    encodeInspectorValue,
    inspectBytes,
    type InspectorFieldId,
    type InspectorRow,
  } from "./data-inspector";

  interface Props {
    bytes: Uint8Array;
    offset: number;
    hasData: boolean;
    littleEndian: boolean;
    onEndianChange: (le: boolean) => void;
    onApplyEdit: (encodedBytes: Uint8Array) => void;
    onHoverByteSpan?: (byteLength: number) => void;
  }

  let {
    bytes,
    offset,
    hasData,
    littleEndian,
    onEndianChange,
    onApplyEdit,
    onHoverByteSpan,
  }: Props = $props();

  let rows = $derived(inspectBytes(bytes, littleEndian));

  let editingId = $state<InspectorFieldId | null>(null);
  let editDraft = $state("");
  let editError = $state(false);
  let copiedId = $state<InspectorFieldId | null>(null);
  let editInputEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (editingId && editInputEl) {
      editInputEl.focus();
      editInputEl.select();
    }
  });

  $effect(() => {
    void offset;
    void bytes;
    // Cancel edit when cursor moves
    editingId = null;
    editError = false;
  });

  function startEdit(row: InspectorRow) {
    if (!hasData || !row.editable) return;
    editingId = row.id;
    editError = false;
    if (row.id === "utf8" || row.id === "utf16") {
      // Extract just the character if formatted like "A (U+0041)"
      const match = row.value.match(/^(.+) \(U\+[0-9A-F]+\)$/);
      editDraft = match && match[1].length <= 2 ? match[1] : "";
    } else {
      editDraft = row.available ? row.value : "";
    }
  }

  function cancelEdit() {
    editingId = null;
    editError = false;
  }

  function commitEdit(row: InspectorRow) {
    const encoded = encodeInspectorValue(row.id, editDraft, littleEndian);
    if (!encoded) {
      editError = true;
      return;
    }
    editingId = null;
    editError = false;
    onApplyEdit(encoded);
  }

  async function handleCopy(row: InspectorRow) {
    if (!row.available) return;
    const ok = await copyToClipboard(row.value);
    if (ok) {
      copiedId = row.id;
      setTimeout(() => {
        if (copiedId === row.id) copiedId = null;
      }, 1200);
    }
  }
</script>

<aside class="inspector" aria-label={t("hex.inspector.title")}>
  <div class="inspector-header">
    <span class="inspector-title">{t("hex.inspector.title")}</span>
    <span class="inspector-offset mono">
      {#if hasData}
        0x{offset.toString(16).toUpperCase().padStart(8, "0")}
      {:else}
        —
      {/if}
    </span>
  </div>

  <div class="endian-bar" role="radiogroup" aria-label={t("hex.inspector.endian")}>
    <button
      type="button"
      class="endian-btn"
      class:active={littleEndian}
      role="radio"
      aria-checked={littleEndian}
      onclick={() => onEndianChange(true)}
    >
      {t("hex.inspector.littleEndian")}
    </button>
    <button
      type="button"
      class="endian-btn"
      class:active={!littleEndian}
      role="radio"
      aria-checked={!littleEndian}
      onclick={() => onEndianChange(false)}
    >
      {t("hex.inspector.bigEndian")}
    </button>
  </div>

  <div class="inspector-list">
    {#each rows as row (row.id)}
      <div
        class="inspector-row"
        class:unavailable={!row.available}
        onmouseenter={() => onHoverByteSpan?.(row.available ? row.byteLength : 0)}
        onmouseleave={() => onHoverByteSpan?.(0)}
        role="group"
      >
        <div class="row-label" title={`${row.label} (${row.byteLength}B)`}>
          <span>{row.label}</span>
          <span class="row-size">{row.byteLength}B</span>
        </div>

        <div class="row-value-cell">
          {#if editingId === row.id}
            <input
              bind:this={editInputEl}
              type="text"
              class="inspector-input mono"
              class:invalid={editError}
              bind:value={editDraft}
              oninput={() => (editError = false)}
              onkeydown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitEdit(row);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancelEdit();
                }
              }}
              onblur={() => cancelEdit()}
            />
          {:else}
            <button
              type="button"
              class="row-value mono"
              title={row.editable && hasData ? t("hex.inspector.clickToEdit") : row.value}
              ondblclick={() => startEdit(row)}
              onclick={() => handleCopy(row)}
            >
              {row.value}
            </button>
            <div class="row-actions">
              {#if row.editable && hasData}
                <button
                  type="button"
                  class="mini-action"
                  title={t("hex.inspector.edit")}
                  onclick={() => startEdit(row)}
                >
                  <Icon name="pencil" size={12} />
                </button>
              {/if}
              {#if row.available}
                <button
                  type="button"
                  class="mini-action"
                  title={t("common.copy")}
                  onclick={() => handleCopy(row)}
                >
                  <Icon name={copiedId === row.id ? "check" : "copy"} size={12} />
                </button>
              {/if}
            </div>
          {/if}
        </div>
      </div>
    {/each}
  </div>

  <div class="inspector-hint">
    {t("hex.inspector.hint")}
  </div>
</aside>

<style>
  .inspector {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-elevated);
    border-left: 1px solid var(--border);
    user-select: none;
  }

  .inspector-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-shrink: 0;
  }

  .inspector-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-secondary);
  }

  .inspector-offset {
    font-size: 11px;
    color: var(--primary);
  }

  .endian-bar {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    flex-shrink: 0;
  }

  .endian-btn {
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text-secondary);
    border-radius: 4px;
    padding: 4px 6px;
    font-size: 11px;
    font-weight: 500;
    transition:
      background 0.12s,
      color 0.12s,
      border-color 0.12s;
  }

  .endian-btn:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .endian-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
    font-weight: 600;
  }

  .inspector-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 0;
  }

  .inspector-row {
    display: grid;
    grid-template-columns: 92px 1fr;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 55%, transparent);
    min-height: 28px;
  }

  .inspector-row:hover {
    background: var(--bg-subtle);
  }

  .inspector-row.unavailable .row-value {
    color: var(--text-muted);
  }

  .row-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .row-size {
    font-size: 10px;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .row-value-cell {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-width: 0;
  }

  .row-value {
    flex: 1;
    min-width: 0;
    text-align: left;
    border: none;
    background: transparent;
    padding: 1px 2px;
    font-size: 12px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    user-select: text;
  }

  .row-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.12s;
    flex-shrink: 0;
  }

  .inspector-row:hover .row-actions {
    opacity: 1;
  }

  .mini-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted);
    padding: 0;
  }

  .mini-action:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .inspector-input {
    width: 100%;
    padding: 2px 6px;
    font-size: 12px;
    background: var(--bg);
    border: 1px solid var(--primary);
    border-radius: 4px;
    color: var(--text);
    outline: none;
  }

  .inspector-input.invalid {
    border-color: var(--danger);
    box-shadow: 0 0 0 2px var(--danger-soft);
  }

  .inspector-hint {
    padding: 6px 10px;
    font-size: 11px;
    color: var(--text-muted);
    border-top: 1px solid var(--border);
    background: var(--bg);
    flex-shrink: 0;
  }
</style>

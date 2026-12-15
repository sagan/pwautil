<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    createDefaultTableModel,
    serializeMarkdownTable,
    type ColumnAlign,
    type MarkdownTableModel,
  } from "./table-utils";

  interface Props {
    open: boolean;
    initialModel: MarkdownTableModel | null;
    isEditingExisting?: boolean;
    onclose: () => void;
    onapply: (markdown: string) => void;
  }

  let { open, initialModel, isEditingExisting = false, onclose, onapply }: Props = $props();

  let headers = $state<string[]>(["Column 1", "Column 2", "Column 3"]);
  let alignments = $state<ColumnAlign[]>(["default", "default", "default"]);
  let rows = $state<string[][]>([
    ["", "", ""],
    ["", "", ""],
  ]);

  let previewMarkdown = $derived(
    serializeMarkdownTable({
      headers,
      alignments,
      rows,
    }),
  );

  $effect(() => {
    if (open) {
      const src = initialModel ?? createDefaultTableModel();
      headers = [...src.headers];
      alignments = [...src.alignments];
      rows = src.rows.length > 0 ? src.rows.map((r) => [...r]) : [Array(src.headers.length).fill("")];
    }
  });

  function addRow(atIndex?: number) {
    const newRow = Array(headers.length).fill("");
    if (typeof atIndex === "number") {
      rows = [...rows.slice(0, atIndex + 1), newRow, ...rows.slice(atIndex + 1)];
    } else {
      rows = [...rows, newRow];
    }
  }

  function removeRow(index: number) {
    if (rows.length <= 1) {
      rows = [Array(headers.length).fill("")];
      return;
    }
    rows = rows.filter((_, i) => i !== index);
  }

  function moveRow(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    rows = next;
  }

  function addColumn(atIndex?: number) {
    const idx = typeof atIndex === "number" ? atIndex + 1 : headers.length;
    const label = `${t("markdown.table.colPrefix")} ${headers.length + 1}`;
    headers = [...headers.slice(0, idx), label, ...headers.slice(idx)];
    alignments = [...alignments.slice(0, idx), "default", ...alignments.slice(idx)];
    rows = rows.map((r) => [...r.slice(0, idx), "", ...r.slice(idx)]);
  }

  function removeColumn(index: number) {
    if (headers.length <= 1) return;
    headers = headers.filter((_, i) => i !== index);
    alignments = alignments.filter((_, i) => i !== index);
    rows = rows.map((r) => r.filter((_, i) => i !== index));
  }

  function moveColumn(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= headers.length) return;
    const swap = <T,>(arr: T[]): T[] => {
      const copy = [...arr];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    };
    headers = swap(headers);
    alignments = swap(alignments);
    rows = rows.map((r) => swap(r));
  }

  function cycleAlignment(colIndex: number) {
    const order: ColumnAlign[] = ["default", "left", "center", "right"];
    const cur = alignments[colIndex] ?? "default";
    const next = order[(order.indexOf(cur) + 1) % order.length];
    alignments = alignments.map((a, i) => (i === colIndex ? next : a));
  }

  function setAlignment(colIndex: number, align: ColumnAlign) {
    alignments = alignments.map((a, i) => (i === colIndex ? align : a));
  }

  function handleHeaderInput(colIndex: number, value: string) {
    headers = headers.map((h, i) => (i === colIndex ? value : h));
  }

  function handleCellInput(rowIndex: number, colIndex: number, value: string) {
    rows = rows.map((r, ri) => (ri === rowIndex ? r.map((c, ci) => (ci === colIndex ? value : c)) : r));
  }

  function handleCellKeydown(e: KeyboardEvent, rowIndex: number, colIndex: number) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (rowIndex === rows.length - 1) {
        addRow();
      }
      const nextRow = rowIndex + 1;
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLInputElement>(
          `[data-table-cell="${nextRow}-${colIndex}"]`,
        );
        el?.focus();
      });
    }
  }

  function handleApply() {
    onapply(previewMarkdown);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onclose();
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleApply();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="modal-backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
    <div class="modal-card" role="dialog" aria-modal="true" aria-label={t("markdown.table.title")}>
      <div class="modal-header">
        <div class="modal-title-group">
          <Icon name="table" size={18} />
          <h3>{isEditingExisting ? t("markdown.table.editTitle") : t("markdown.table.title")}</h3>
          <span class="dim-badge">{rows.length} × {headers.length}</span>
        </div>
        <button type="button" class="btn btn-sm btn-ghost icon-only" onclick={onclose} aria-label={t("common.close")}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div class="modal-toolbar">
        <button type="button" class="btn btn-sm" onclick={() => addRow()}>
          <Icon name="plus" size={14} />
          <span>{t("markdown.table.addRow")}</span>
        </button>
        <button type="button" class="btn btn-sm" onclick={() => addColumn()}>
          <Icon name="plus" size={14} />
          <span>{t("markdown.table.addCol")}</span>
        </button>
        <span class="toolbar-hint">{t("markdown.table.hint")}</span>
      </div>

      <div class="grid-scroll">
        <table class="visual-table">
          <thead>
            <tr class="col-controls-row">
              <th class="row-index-col"></th>
              {#each headers as _, ci (ci)}
                <th>
                  <div class="col-controls">
                    <div class="align-group" role="group" aria-label={t("markdown.table.alignment")}>
                      <button
                        type="button"
                        class="mini-btn"
                        class:active={alignments[ci] === "left"}
                        onclick={() => setAlignment(ci, alignments[ci] === "left" ? "default" : "left")}
                        title={t("markdown.table.alignLeft")}
                      >
                        <Icon name="align-left" size={12} />
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        class:active={alignments[ci] === "center"}
                        onclick={() => setAlignment(ci, alignments[ci] === "center" ? "default" : "center")}
                        title={t("markdown.table.alignCenter")}
                      >
                        <Icon name="align-center" size={12} />
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        class:active={alignments[ci] === "right"}
                        onclick={() => setAlignment(ci, alignments[ci] === "right" ? "default" : "right")}
                        title={t("markdown.table.alignRight")}
                      >
                        <Icon name="align-right" size={12} />
                      </button>
                    </div>
                    <div class="col-move-group">
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={ci === 0}
                        onclick={() => moveColumn(ci, -1)}
                        title={t("markdown.table.moveColLeft")}
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        class="mini-btn"
                        disabled={ci === headers.length - 1}
                        onclick={() => moveColumn(ci, 1)}
                        title={t("markdown.table.moveColRight")}
                      >
                        →
                      </button>
                      <button
                        type="button"
                        class="mini-btn danger"
                        disabled={headers.length <= 1}
                        onclick={() => removeColumn(ci)}
                        title={t("markdown.table.deleteCol")}
                      >
                        <Icon name="trash" size={12} />
                      </button>
                    </div>
                  </div>
                </th>
              {/each}
            </tr>
            <tr class="header-inputs-row">
              <th class="row-index-col">H</th>
              {#each headers as header, ci (ci)}
                <th>
                  <input
                    type="text"
                    class="cell-input header-cell-input"
                    style:text-align={alignments[ci] === "default" ? "left" : alignments[ci]}
                    value={header}
                    placeholder={`${t("markdown.table.colPrefix")} ${ci + 1}`}
                    oninput={(e) => handleHeaderInput(ci, (e.currentTarget as HTMLInputElement).value)}
                    ondblclick={() => cycleAlignment(ci)}
                  />
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each rows as row, ri (ri)}
              <tr>
                <td class="row-index-col">
                  <div class="row-controls">
                    <span class="row-num">{ri + 1}</span>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={ri === 0}
                      onclick={() => moveRow(ri, -1)}
                      title={t("markdown.table.moveRowUp")}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="mini-btn"
                      disabled={ri === rows.length - 1}
                      onclick={() => moveRow(ri, 1)}
                      title={t("markdown.table.moveRowDown")}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      class="mini-btn danger"
                      onclick={() => removeRow(ri)}
                      title={t("markdown.table.deleteRow")}
                    >
                      <Icon name="trash" size={12} />
                    </button>
                  </div>
                </td>
                {#each row as cell, ci (ci)}
                  <td>
                    <input
                      type="text"
                      class="cell-input"
                      data-table-cell={`${ri}-${ci}`}
                      style:text-align={alignments[ci] === "default" ? "left" : alignments[ci]}
                      value={cell}
                      oninput={(e) => handleCellInput(ri, ci, (e.currentTarget as HTMLInputElement).value)}
                      onkeydown={(e) => handleCellKeydown(e, ri, ci)}
                    />
                  </td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      <div class="preview-box">
        <div class="preview-label">{t("markdown.table.markdownPreview")}</div>
        <pre class="mono preview-code">{previewMarkdown}</pre>
      </div>

      <div class="modal-footer">
        <button type="button" class="btn" onclick={onclose}>{t("common.cancel")}</button>
        <button type="button" class="btn btn-primary" onclick={handleApply}>
          <Icon name="check" size={14} />
          <span>{isEditingExisting ? t("markdown.table.updateTable") : t("markdown.table.insertTable")}</span>
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.55);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    z-index: 120;
  }

  .modal-card {
    width: min(920px, 100%);
    max-height: min(86vh, 780px);
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 16px;
    border-bottom: 1px solid var(--border);
  }

  .modal-title-group {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .modal-title-group h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .dim-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .icon-only {
    padding: 5px;
  }

  .modal-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 16px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
  }

  .toolbar-hint {
    margin-left: auto;
    font-size: 12px;
    color: var(--text-muted);
  }

  .grid-scroll {
    flex: 1;
    overflow: auto;
    padding: 14px 16px;
  }

  .visual-table {
    width: 100%;
    border-collapse: collapse;
    min-width: 460px;
  }

  .visual-table th,
  .visual-table td {
    border: 1px solid var(--border);
    padding: 0;
    vertical-align: middle;
  }

  .col-controls-row th {
    background: var(--bg-subtle);
    padding: 4px 6px;
  }

  .col-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }

  .align-group,
  .col-move-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .row-index-col {
    width: 96px;
    min-width: 96px;
    background: var(--bg-subtle);
    text-align: center;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    padding: 4px 6px !important;
  }

  .row-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 2px;
  }

  .row-num {
    min-width: 18px;
    text-align: center;
  }

  .mini-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    line-height: 1;
  }

  .mini-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text);
  }

  .mini-btn.active {
    background: var(--primary-soft);
    border-color: var(--primary);
    color: var(--primary);
  }

  .mini-btn.danger:hover:not(:disabled) {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .mini-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .cell-input {
    width: 100%;
    min-width: 120px;
    padding: 7px 10px;
    border: none;
    background: var(--bg-elevated);
    color: var(--text);
    font-size: 13px;
    outline: none;
  }

  .cell-input:focus {
    background: var(--bg);
    box-shadow: inset 0 0 0 2px var(--primary);
  }

  .header-cell-input {
    font-weight: 600;
    background: var(--bg);
  }

  .preview-box {
    border-top: 1px solid var(--border);
    padding: 10px 16px;
    background: var(--bg);
  }

  .preview-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin-bottom: 6px;
  }

  .preview-code {
    margin: 0;
    max-height: 110px;
    overflow: auto;
    font-size: 12px;
    line-height: 1.45;
    color: var(--text-secondary);
    white-space: pre;
  }

  .modal-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
  }
</style>

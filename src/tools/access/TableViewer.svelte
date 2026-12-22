<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { copyToClipboard } from "../../lib/utils/clipboard";
  import { formatByteSize } from "../../lib/storage/documents";
  import {
    compareCellValues,
    exportRowsToCsv,
    extractAttachments,
    formatCellForCsv,
    formatCellValue,
    isAttachmentArray,
    triggerFileDownload,
    type AccessSession,
  } from "./access-engine";
  import type { AccessColumnInfo, AccessTableData, AccessTableSummary } from "./types";

  interface Props {
    session: AccessSession;
    table: AccessTableSummary;
    onExported?: (msg: string) => void;
  }

  let { session, table, onExported }: Props = $props();

  let subTab = $state<"data" | "schema">("data");
  let searchQuery = $state("");
  let sortCol = $state<string | null>(null);
  let sortDir = $state<"asc" | "desc">("asc");
  let page = $state(1);
  let pageSize = $state(100);

  let tableData = $state.raw<AccessTableData | null>(null);
  let loadError = $state("");
  let selectedCell = $state<{
    rowIdx: number;
    col: AccessColumnInfo;
    value: unknown;
  } | null>(null);
  let copiedCell = $state(false);

  // Load table rows whenever table or session changes
  $effect(() => {
    const currentSession = session;
    const currentTable = table;
    subTab = "data";
    searchQuery = "";
    sortCol = null;
    sortDir = "asc";
    page = 1;
    selectedCell = null;
    loadError = "";
    tableData = null;

    if (currentTable.error) {
      loadError = currentTable.error;
      return;
    }

    try {
      tableData = currentSession.getTableData(currentTable.name);
    } catch (err) {
      loadError = err instanceof Error ? err.message : String(err);
    }
  });

  let columns = $derived(tableData?.columns ?? table.columns);
  let allRows = $derived(tableData?.rows ?? []);

  let filteredRows = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allRows;
    const colNames = columns.map((c) => c.name);
    return allRows.filter((row) => {
      for (let i = 0; i < colNames.length; i++) {
        const val = row[colNames[i]];
        if (val === null || val === undefined) continue;
        if (formatCellForCsv(val).toLowerCase().includes(q)) {
          return true;
        }
      }
      return false;
    });
  });

  let sortedRows = $derived.by(() => {
    if (!sortCol) return filteredRows;
    const col = sortCol;
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filteredRows].sort((a, b) => compareCellValues(a[col], b[col]) * dir);
  });

  let totalPages = $derived(Math.max(1, Math.ceil(sortedRows.length / pageSize)));

  $effect(() => {
    if (page > totalPages) {
      page = totalPages;
    }
  });

  let pageRows = $derived.by(() => {
    const start = (page - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  });

  let isFiltered = $derived(searchQuery.trim().length > 0);

  function handleSort(colName: string) {
    if (sortCol === colName) {
      if (sortDir === "asc") {
        sortDir = "desc";
      } else {
        sortCol = null;
        sortDir = "asc";
      }
    } else {
      sortCol = colName;
      sortDir = "asc";
    }
    page = 1;
  }

  function sanitizeFileName(name: string): string {
    return name.replace(/[\\/:*?"<>|]/g, "_") || "table";
  }

  function handleExportCsv(filteredOnly: boolean) {
    const targetRows = filteredOnly ? sortedRows : allRows;
    const csv = exportRowsToCsv(columns, targetRows, true);
    const suffix = filteredOnly && isFiltered ? "_filtered" : "";
    const fileName = `${sanitizeFileName(table.name)}${suffix}.csv`;
    triggerFileDownload(csv, fileName, "text/csv;charset=utf-8");
    onExported?.(
      t("access.status.exportedCsv", {
        name: fileName,
        rows: String(targetRows.length),
      }),
    );
  }

  async function handleCopySelectedCell() {
    if (!selectedCell) return;
    const text = formatCellForCsv(selectedCell.value);
    const ok = await copyToClipboard(text);
    if (ok) {
      copiedCell = true;
      setTimeout(() => {
        copiedCell = false;
      }, 1500);
    }
  }

  function handleDownloadBinary(bytes: Uint8Array, colName: string) {
    const safeBytes = new Uint8Array(bytes.byteLength);
    safeBytes.set(bytes);
    triggerFileDownload(
      safeBytes,
      `${sanitizeFileName(table.name)}_${sanitizeFileName(colName)}.bin`,
      "application/octet-stream",
    );
  }

  function handleDownloadAttachment(name: string, data: Uint8Array) {
    const safeBytes = new Uint8Array(data.byteLength);
    safeBytes.set(data);
    triggerFileDownload(safeBytes, name || "attachment.bin", "application/octet-stream");
  }

  function formatColumnFlags(col: AccessColumnInfo): string[] {
    const flags: string[] = [];
    if (col.autoLong) flags.push("AutoNumber");
    if (col.autoUUID) flags.push("AutoUUID");
    if (!col.nullable) flags.push("NOT NULL");
    if (col.fixedLength) flags.push("Fixed");
    return flags;
  }
</script>

<div class="viewer">
  <div class="viewer-header">
    <div class="viewer-title-row">
      <div class="viewer-title">
        <Icon name="table" size={16} />
        <span class="table-name mono" title={table.name}>{table.name}</span>
        {#if table.kind === "system"}
          <span class="kind-pill kind-system">{t("access.kind.system")}</span>
        {:else if table.kind === "linked"}
          <span class="kind-pill kind-linked">{t("access.kind.linked")}</span>
        {/if}
        <span class="meta-text">
          {t("access.tableMeta", {
            rows: String(allRows.length || table.rowCount),
            cols: String(columns.length),
          })}
        </span>
      </div>

      <div class="subtab-bar" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "data"}
          class="subtab-btn"
          class:active={subTab === "data"}
          onclick={() => (subTab = "data")}
        >
          <Icon name="table" size={14} />
          <span>{t("access.tab.data")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "schema"}
          class="subtab-btn"
          class:active={subTab === "schema"}
          onclick={() => (subTab = "schema")}
        >
          <Icon name="columns" size={14} />
          <span>{t("access.tab.schema")}</span>
        </button>
      </div>
    </div>

    {#if subTab === "data"}
      <div class="viewer-toolbar">
        <div class="search-box">
          <Icon name="search" size={14} />
          <input
            type="text"
            class="search-input"
            bind:value={searchQuery}
            placeholder={t("access.searchPlaceholder")}
            oninput={() => (page = 1)}
          />
          {#if searchQuery}
            <button
              type="button"
              class="search-clear"
              onclick={() => {
                searchQuery = "";
                page = 1;
              }}
              aria-label={t("common.clear")}
            >
              <Icon name="x" size={13} />
            </button>
          {/if}
        </div>

        <div class="toolbar-actions">
          {#if isFiltered}
            <span class="filter-count">
              {t("access.filteredCount", {
                shown: String(sortedRows.length),
                total: String(allRows.length),
              })}
            </span>
            <button
              type="button"
              class="btn btn-sm btn-primary"
              disabled={columns.length === 0 || sortedRows.length === 0}
              onclick={() => handleExportCsv(true)}
            >
              <Icon name="download" size={14} />
              <span>{t("access.exportFilteredCsv")}</span>
            </button>
          {/if}
          <button
            type="button"
            class="btn btn-sm"
            class:btn-primary={!isFiltered}
            disabled={columns.length === 0}
            onclick={() => handleExportCsv(false)}
          >
            <Icon name="download" size={14} />
            <span>{isFiltered ? t("access.exportAllCsv") : t("access.exportCsv")}</span>
          </button>
        </div>
      </div>
    {/if}
  </div>

  {#if loadError}
    <div class="viewer-message">
      <div class="alert alert-error">
        <Icon name="alert-triangle" size={16} />
        <span>{loadError}</span>
      </div>
    </div>
  {:else if subTab === "data"}
    {#if tableData?.usedCorruptFallback}
      <div class="corrupt-banner">
        <Icon name="alert-triangle" size={14} />
        <span>{t("access.corruptFallbackNotice")}</span>
      </div>
    {/if}

    <div class="grid-scroll">
      {#if columns.length === 0}
        <div class="empty-grid">{t("access.emptyColumns")}</div>
      {:else if pageRows.length === 0}
        <div class="empty-grid">
          {isFiltered ? t("access.noFilterMatches") : t("access.emptyTable")}
        </div>
      {:else}
        <table class="data-table">
          <thead>
            <tr>
              <th class="rownum-col">#</th>
              {#each columns as col (col.name)}
                <th class="sortable-th" onclick={() => handleSort(col.name)}>
                  <div class="th-inner">
                    <span class="th-name">{col.name}</span>
                    <span class="th-type">{col.type}</span>
                    {#if sortCol === col.name}
                      <span class="sort-indicator">{sortDir === "asc" ? "▲" : "▼"}</span>
                    {/if}
                  </div>
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each pageRows as row, rIdx ((page - 1) * pageSize + rIdx)}
              {@const globalRowNum = (page - 1) * pageSize + rIdx + 1}
              <tr>
                <td class="rownum-col mono">{globalRowNum}</td>
                {#each columns as col (col.name)}
                  {@const rawVal = row[col.name]}
                  {@const formatted = formatCellValue(rawVal)}
                  {@const isSelected =
                    selectedCell?.rowIdx === globalRowNum && selectedCell?.col.name === col.name}
                  <td
                    class="data-cell cell-{formatted.kind}"
                    class:selected={isSelected}
                    onclick={() => {
                      selectedCell = { rowIdx: globalRowNum, col, value: rawVal };
                      copiedCell = false;
                    }}
                    title={formatted.text}
                  >
                    <span class="cell-text">{formatted.text}</span>
                  </td>
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>

    {#if selectedCell}
      {@const rawVal = selectedCell.value}
      {@const formatted = formatCellValue(rawVal)}
      <div class="cell-inspector">
        <div class="inspector-head">
          <div class="inspector-meta">
            <span class="mono inspector-col">{selectedCell.col.name}</span>
            <span class="badge">{selectedCell.col.type}</span>
            <span class="inspector-row">#{selectedCell.rowIdx}</span>
          </div>
          <div class="inspector-actions">
            {#if rawVal instanceof Uint8Array}
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={() => handleDownloadBinary(rawVal, selectedCell!.col.name)}
              >
                <Icon name="download" size={13} />
                <span>{t("access.downloadBinary")}</span>
              </button>
            {/if}
            <button type="button" class="btn btn-sm btn-ghost" onclick={handleCopySelectedCell}>
              <Icon name={copiedCell ? "check" : "copy"} size={13} />
              <span>{copiedCell ? t("common.copied") : t("common.copy")}</span>
            </button>
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              onclick={() => (selectedCell = null)}
              aria-label={t("nav.close")}
            >
              <Icon name="x" size={13} />
            </button>
          </div>
        </div>

        {#if isAttachmentArray(rawVal)}
          {@const attachments = extractAttachments(rawVal)}
          <div class="attachment-list">
            {#each attachments as att, idx (idx)}
              <button
                type="button"
                class="btn btn-sm attachment-chip"
                onclick={() => handleDownloadAttachment(att.name, att.data)}
              >
                <Icon name="download" size={13} />
                <span>{att.name}</span>
                <span class="att-size">({formatByteSize(att.data.byteLength)})</span>
              </button>
            {/each}
          </div>
        {:else}
          <pre class="inspector-body mono">{formatted.text}</pre>
        {/if}
      </div>
    {/if}

    <div class="pager-bar">
      <div class="pager-info">
        {#if sortedRows.length > 0}
          {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, sortedRows.length)} / {sortedRows.length}
        {:else}
          0 / 0
        {/if}
      </div>

      <div class="pager-controls">
        <label class="page-size-label">
          <span>{t("access.rowsPerPage")}</span>
          <select
            class="page-size-select"
            value={pageSize}
            onchange={(e) => {
              pageSize = Number((e.currentTarget as HTMLSelectElement).value);
              page = 1;
            }}
          >
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={250}>250</option>
            <option value={500}>500</option>
          </select>
        </label>

        <div class="page-buttons">
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            disabled={page <= 1}
            onclick={() => (page = 1)}
            title={t("access.firstPage")}
          >
            «
          </button>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            disabled={page <= 1}
            onclick={() => (page = Math.max(1, page - 1))}
            aria-label={t("access.prevPage")}
          >
            <Icon name="chevron-left" size={14} />
          </button>
          <span class="page-num mono">{page} / {totalPages}</span>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            disabled={page >= totalPages}
            onclick={() => (page = Math.min(totalPages, page + 1))}
            aria-label={t("access.nextPage")}
          >
            <Icon name="chevron-right" size={14} />
          </button>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            disabled={page >= totalPages}
            onclick={() => (page = totalPages)}
            title={t("access.lastPage")}
          >
            »
          </button>
        </div>
      </div>
    </div>
  {:else}
    <div class="grid-scroll">
      <table class="data-table schema-table">
        <thead>
          <tr>
            <th class="rownum-col">#</th>
            <th>{t("access.schema.name")}</th>
            <th>{t("access.schema.type")}</th>
            <th>{t("access.schema.size")}</th>
            <th>{t("access.schema.nullable")}</th>
            <th>{t("access.schema.attributes")}</th>
          </tr>
        </thead>
        <tbody>
          {#each columns as col, idx (col.name)}
            {@const flags = formatColumnFlags(col)}
            <tr>
              <td class="rownum-col mono">{idx + 1}</td>
              <td class="mono">{col.name}</td>
              <td>
                <span class="type-pill mono">{col.type}</span>
                {#if col.precision !== undefined}
                  <span class="meta-inline mono">({col.precision}{col.scale !== undefined ? `, ${col.scale}` : ""})</span>
                {/if}
              </td>
              <td class="mono">{col.size}</td>
              <td>{col.nullable ? t("access.yes") : t("access.no")}</td>
              <td>
                <div class="flag-list">
                  {#each flags as flag}
                    <span class="flag-pill">{flag}</span>
                  {/each}
                  {#if flags.length === 0}
                    <span class="text-muted">—</span>
                  {/if}
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-elevated);
  }

  .viewer-header {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    flex-shrink: 0;
  }

  .viewer-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .viewer-title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .table-name {
    font-weight: 600;
    font-size: 14px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta-text {
    font-size: 12px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .kind-pill {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 999px;
    font-weight: 500;
  }

  .kind-system {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .kind-linked {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .subtab-bar {
    display: flex;
    align-items: center;
    gap: 4px;
    background: var(--bg-subtle);
    padding: 2px;
    border-radius: var(--radius-sm);
  }

  .subtab-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    transition: background 0.12s, color 0.12s;
  }

  .subtab-btn:hover {
    color: var(--text);
  }

  .subtab-btn.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .viewer-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  .search-box {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
    height: 30px;
    min-width: 220px;
    max-width: 360px;
    flex: 1;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text-muted);
  }

  .search-box:focus-within {
    border-color: var(--primary);
  }

  .search-input {
    border: none;
    background: transparent;
    outline: none;
    width: 100%;
    font-size: 12.5px;
    color: var(--text);
  }

  .search-clear {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px;
    display: inline-flex;
    align-items: center;
    border-radius: 4px;
  }

  .search-clear:hover {
    color: var(--text);
    background: var(--bg-hover);
  }

  .toolbar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .filter-count {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .corrupt-banner {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px;
    font-size: 12px;
    background: var(--warning-soft);
    color: var(--warning);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .viewer-message {
    padding: 16px;
  }

  .grid-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    position: relative;
  }

  .empty-grid {
    padding: 48px 16px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }

  .data-table {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    font-size: 12.5px;
  }

  .data-table thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-strong);
    border-right: 1px solid var(--border);
    padding: 6px 10px;
    text-align: left;
    font-weight: 600;
    white-space: nowrap;
    user-select: none;
  }

  .sortable-th {
    cursor: pointer;
  }

  .sortable-th:hover {
    background: var(--bg-hover);
  }

  .th-inner {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .th-name {
    color: var(--text);
  }

  .th-type {
    font-size: 10.5px;
    font-weight: 500;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .sort-indicator {
    font-size: 10px;
    color: var(--primary);
    margin-left: auto;
  }

  .data-table tbody td {
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    padding: 5px 10px;
    vertical-align: middle;
  }

  .data-table tbody tr:hover td {
    background: var(--bg-subtle);
  }

  .rownum-col {
    width: 50px;
    min-width: 44px;
    text-align: right !important;
    color: var(--text-muted);
    background: var(--bg-subtle);
    user-select: none;
  }

  .data-cell {
    max-width: 340px;
    cursor: pointer;
  }

  .data-cell.selected {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
    background: var(--primary-soft) !important;
  }

  .cell-text {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cell-null .cell-text {
    color: var(--text-muted);
    font-style: italic;
    font-size: 11.5px;
  }

  .cell-number .cell-text {
    font-family: var(--font-mono);
    text-align: right;
  }

  .cell-bool .cell-text {
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--primary);
  }

  .cell-date .cell-text {
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .cell-binary .cell-text,
  .cell-attachment .cell-text {
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .cell-inspector {
    border-top: 1px solid var(--border-strong);
    background: var(--bg);
    padding: 8px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 170px;
    flex-shrink: 0;
  }

  .inspector-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .inspector-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }

  .inspector-col {
    font-weight: 600;
    color: var(--text);
  }

  .inspector-row {
    color: var(--text-muted);
  }

  .inspector-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .inspector-body {
    margin: 0;
    padding: 6px 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 12px;
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-word;
    overflow: auto;
    max-height: 110px;
  }

  .attachment-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    overflow: auto;
  }

  .attachment-chip {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
  }

  .att-size {
    color: var(--text-muted);
    font-size: 11px;
  }

  .pager-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
    font-size: 12px;
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .pager-info {
    color: var(--text-secondary);
  }

  .pager-controls {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .page-size-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-muted);
  }

  .page-size-select {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 2px 6px;
    font-size: 12px;
  }

  .page-buttons {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .page-num {
    padding: 0 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .schema-table td {
    padding: 7px 10px;
  }

  .type-pill {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 11.5px;
  }

  .meta-inline {
    margin-left: 4px;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .flag-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .flag-pill {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .text-muted {
    color: var(--text-muted);
  }
</style>

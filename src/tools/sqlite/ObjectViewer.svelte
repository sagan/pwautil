<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    exportRowsToCsv,
    exportRowsToJson,
    formatCellDisplay,
    triggerDownload,
    type SqliteClient,
  } from "./sqlite-client";
  import type { CellValue, TableDataPage, TableInfo } from "./types";

  interface Props {
    client: SqliteClient;
    table: TableInfo;
    subTab: "data" | "schema" | "ddl";
    onSubTabChange: (tab: "data" | "schema" | "ddl") => void;
    onOpenInConsole: (sql: string) => void;
    onAlterTable?: (table: TableInfo) => void;
    onImportCsv?: (tableName: string) => void;
    onDataMutated: () => void;
    refreshToken: number;
  }

  let {
    client,
    table,
    subTab,
    onSubTabChange,
    onOpenInConsole,
    onAlterTable,
    onImportCsv,
    onDataMutated,
    refreshToken,
  }: Props = $props();

  let page = $state(1);
  let pageSize = $state(100);
  let sortColumn = $state<string | null>(null);
  let sortDir = $state<"asc" | "desc">("asc");
  let whereInput = $state("");
  let appliedWhere = $state("");

  let dataPage = $state<TableDataPage | null>(null);
  let loading = $state(false);
  let errorMsg = $state("");
  let copiedDdl = $state(false);

  // Cell inspection & inline editing
  let selectedCell = $state<{ rowIdx: number; colIdx: number; colName: string; value: CellValue } | null>(null);
  let editingCell = $state<{ rowIdx: number; colIdx: number; rowid: number | string; colName: string; draft: string; isNull: boolean } | null>(null);

  // Insert row modal
  let insertOpen = $state(false);
  let insertDrafts = $state<Record<string, { value: string; isNull: boolean }>>({});
  let insertError = $state("");

  let totalPages = $derived(
    dataPage ? Math.max(1, Math.ceil(dataPage.totalRows / dataPage.pageSize)) : 1,
  );

  let lastLoadedKey = "";

  $effect(() => {
    const key = `${table.name}|${page}|${pageSize}|${sortColumn ?? ""}|${sortDir}|${appliedWhere}|${refreshToken}`;
    if (subTab === "data" && key !== lastLoadedKey) {
      lastLoadedKey = key;
      void loadPage();
    }
  });

  // Reset pagination/filter when switching to a different table
  let prevTableName = "";
  $effect(() => {
    if (table.name !== prevTableName) {
      prevTableName = table.name;
      page = 1;
      sortColumn = null;
      sortDir = "asc";
      whereInput = "";
      appliedWhere = "";
      selectedCell = null;
      editingCell = null;
      insertOpen = false;
      lastLoadedKey = "";
    }
  });

  async function loadPage() {
    loading = true;
    errorMsg = "";
    try {
      dataPage = await client.getTableData({
        tableName: table.name,
        page,
        pageSize,
        sortColumn,
        sortDir,
        whereClause: appliedWhere,
      });
      if (dataPage.page !== page) {
        page = dataPage.page;
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  function handleSort(col: string) {
    if (sortColumn === col) {
      sortDir = sortDir === "asc" ? "desc" : "asc";
    } else {
      sortColumn = col;
      sortDir = "asc";
    }
    page = 1;
  }

  function applyWhereFilter(e?: Event) {
    e?.preventDefault();
    appliedWhere = whereInput.trim();
    page = 1;
  }

  function clearWhereFilter() {
    whereInput = "";
    appliedWhere = "";
    page = 1;
  }

  function startInlineEdit(rowIdx: number, colIdx: number) {
    if (!dataPage || table.type !== "table" || !dataPage.hasRowid) return;
    const rowid = dataPage.rowids[rowIdx];
    if (rowid === null || rowid === undefined) return;
    const val = dataPage.rows[rowIdx][colIdx];
    if (val !== null && typeof val === "object" && val.__type === "blob") return;
    editingCell = {
      rowIdx,
      colIdx,
      rowid,
      colName: dataPage.columns[colIdx],
      draft: val === null ? "" : formatCellDisplay(val),
      isNull: val === null,
    };
  }

  async function commitInlineEdit() {
    if (!editingCell) return;
    const current = editingCell;
    editingCell = null;
    try {
      const nextVal: string | number | null = current.isNull ? null : current.draft;
      await client.updateCell(table.name, current.rowid, current.colName, nextVal);
      lastLoadedKey = "";
      await loadPage();
      onDataMutated();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function openInsertModal() {
    const drafts: Record<string, { value: string; isNull: boolean }> = {};
    for (const col of table.columns) {
      drafts[col.name] = {
        value: "",
        isNull: !col.notnull && col.defaultValue === null && col.pk === 0,
      };
    }
    insertDrafts = drafts;
    insertError = "";
    insertOpen = true;
  }

  async function submitInsertRow(e: Event) {
    e.preventDefault();
    insertError = "";
    const values: Record<string, string | number | null> = {};
    for (const col of table.columns) {
      const d = insertDrafts[col.name];
      if (!d) continue;
      // Skip empty PK or columns with defaults when left untouched so SQLite auto-generates them
      if (d.value === "" && !d.isNull && (col.pk > 0 || col.defaultValue !== null)) {
        continue;
      }
      values[col.name] = d.isNull ? null : d.value;
    }
    try {
      await client.insertRow(table.name, values);
      insertOpen = false;
      lastLoadedKey = "";
      await loadPage();
      onDataMutated();
    } catch (err) {
      insertError = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleDeleteRow(rowIdx: number) {
    if (!dataPage || table.type !== "table" || !dataPage.hasRowid) return;
    const rowid = dataPage.rowids[rowIdx];
    if (rowid === null || rowid === undefined) return;
    try {
      await client.deleteRow(table.name, rowid);
      lastLoadedKey = "";
      await loadPage();
      onDataMutated();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function handleExportCsv() {
    if (!dataPage) return;
    const csv = exportRowsToCsv(dataPage.columns, dataPage.rows);
    triggerDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), `${table.name}.csv`);
  }

  function handleExportJson() {
    if (!dataPage) return;
    const json = exportRowsToJson(dataPage.columns, dataPage.rows);
    triggerDownload(new Blob([json], { type: "application/json;charset=utf-8" }), `${table.name}.json`);
  }

  async function copyDdl() {
    if (!table.sql) return;
    try {
      await navigator.clipboard.writeText(`${table.sql};`);
      copiedDdl = true;
      setTimeout(() => (copiedDdl = false), 1500);
    } catch {
      // ignore
    }
  }
</script>

<div class="object-viewer">
  <div class="subtab-bar">
    <div class="subtabs">
      <button
        type="button"
        class="subtab"
        class:active={subTab === "data"}
        onclick={() => onSubTabChange("data")}
      >
        <Icon name="table" size={13} />
        <span>{t("sqlite.tab.data")}</span>
        {#if table.rowCount !== null}
          <span class="pill-count">{table.rowCount}</span>
        {/if}
      </button>
      <button
        type="button"
        class="subtab"
        class:active={subTab === "schema"}
        onclick={() => onSubTabChange("schema")}
      >
        <Icon name="columns" size={13} />
        <span>{t("sqlite.tab.schema")}</span>
        <span class="pill-count">{table.columns.length}</span>
      </button>
      <button
        type="button"
        class="subtab"
        class:active={subTab === "ddl"}
        onclick={() => onSubTabChange("ddl")}
      >
        <Icon name="code" size={13} />
        <span>DDL</span>
      </button>
    </div>

    <div class="subtab-actions">
      {#if table.type === "table" && onAlterTable}
        <button type="button" class="btn btn-sm" onclick={() => onAlterTable(table)}>
          <Icon name="pencil" size={12} />
          <span>{t("sqlite.designer.alterBtn")}</span>
        </button>
      {/if}
      {#if subTab === "data"}
        {#if table.type === "table" && dataPage?.hasRowid}
          <button type="button" class="btn btn-sm" onclick={openInsertModal}>
            <Icon name="plus" size={13} />
            <span>{t("sqlite.data.insertRow")}</span>
          </button>
        {/if}
        {#if table.type === "table" && onImportCsv}
          <button type="button" class="btn btn-sm" onclick={() => onImportCsv(table.name)}>
            <Icon name="upload" size={13} />
            <span>{t("sqlite.csv.importShort")}</span>
          </button>
        {/if}
        <button type="button" class="btn btn-sm" onclick={handleExportCsv} disabled={!dataPage}>
          CSV
        </button>
        <button type="button" class="btn btn-sm" onclick={handleExportJson} disabled={!dataPage}>
          JSON
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => {
            lastLoadedKey = "";
            void loadPage();
          }}
          disabled={loading}
          title={t("sqlite.refresh")}
        >
          <Icon name="refresh" size={13} class={loading ? "spin" : ""} />
        </button>
      {/if}
      <button
        type="button"
        class="btn btn-sm"
        onclick={() =>
          onOpenInConsole(`SELECT * FROM "${table.name.replaceAll('"', '""')}" LIMIT 100;`)}
      >
        <Icon name="play" size={12} />
        <span>SQL</span>
      </button>
    </div>
  </div>

  {#if subTab === "data"}
    <form class="filter-bar" onsubmit={applyWhereFilter}>
      <span class="where-prefix">WHERE</span>
      <input
        type="text"
        class="where-input"
        bind:value={whereInput}
        placeholder={t("sqlite.data.wherePlaceholder")}
      />
      <button type="submit" class="btn btn-sm btn-primary">{t("sqlite.data.applyFilter")}</button>
      {#if appliedWhere || whereInput}
        <button type="button" class="btn btn-sm" onclick={clearWhereFilter}>
          {t("common.clear")}
        </button>
      {/if}
    </form>

    {#if errorMsg}
      <div class="viewer-error">
        <span>{errorMsg}</span>
        <button type="button" class="dismiss-btn" onclick={() => (errorMsg = "")}>
          <Icon name="x" size={13} />
        </button>
      </div>
    {/if}

    <div class="grid-wrap">
      {#if loading && !dataPage}
        <div class="center-msg">{t("sqlite.loading")}</div>
      {:else if dataPage && dataPage.columns.length > 0}
        <table class="data-grid">
          <thead>
            <tr>
              <th class="rownum-col">#</th>
              {#each dataPage.columns as col (col)}
                <th class="sortable-th" onclick={() => handleSort(col)}>
                  <div class="th-inner">
                    <span>{col}</span>
                    {#if sortColumn === col}
                      <span class="sort-arrow">{sortDir === "asc" ? "▲" : "▼"}</span>
                    {/if}
                  </div>
                </th>
              {/each}
              {#if table.type === "table" && dataPage.hasRowid}
                <th class="action-col"></th>
              {/if}
            </tr>
          </thead>
          <tbody>
            {#if dataPage.rows.length === 0}
              <tr>
                <td colspan={dataPage.columns.length + 2} class="empty-grid-cell">
                  {t("sqlite.data.noRows")}
                </td>
              </tr>
            {:else}
              {#each dataPage.rows as row, rowIdx}
                {@const absNum = (dataPage.page - 1) * dataPage.pageSize + rowIdx + 1}
                <tr>
                  <td class="rownum-col">{absNum}</td>
                  {#each row as cell, colIdx}
                    {@const isEditing =
                      editingCell?.rowIdx === rowIdx && editingCell?.colIdx === colIdx}
                    {@const isSel =
                      selectedCell?.rowIdx === rowIdx && selectedCell?.colIdx === colIdx}
                    <td
                      class:cell-selected={isSel}
                      class:cell-num={typeof cell === "number" ||
                        (cell !== null && typeof cell === "object" && cell.__type === "bigint")}
                      onclick={() =>
                        (selectedCell = {
                          rowIdx,
                          colIdx,
                          colName: dataPage!.columns[colIdx],
                          value: cell,
                        })}
                      ondblclick={() => startInlineEdit(rowIdx, colIdx)}
                    >
                      {#if isEditing && editingCell}
                        <div class="inline-edit-box">
                          <input
                            type="text"
                            bind:value={editingCell.draft}
                            disabled={editingCell.isNull}
                            onkeydown={(e) => {
                              if (e.key === "Enter") void commitInlineEdit();
                              if (e.key === "Escape") editingCell = null;
                            }}
                          />
                          <label class="null-toggle" title="NULL">
                            <input type="checkbox" bind:checked={editingCell.isNull} />
                            <span>NULL</span>
                          </label>
                          <button
                            type="button"
                            class="inline-ok"
                            onclick={() => void commitInlineEdit()}
                            title={t("common.save")}
                          >
                            <Icon name="check" size={12} />
                          </button>
                          <button
                            type="button"
                            class="inline-cancel"
                            onclick={() => (editingCell = null)}
                            title={t("common.cancel")}
                          >
                            <Icon name="x" size={12} />
                          </button>
                        </div>
                      {:else if cell === null}
                        <span class="null-badge">NULL</span>
                      {:else if typeof cell === "object" && cell.__type === "blob"}
                        <span class="blob-badge" title={cell.hexPreview}>
                          BLOB ({cell.byteLength} B)
                        </span>
                      {:else}
                        <span class="cell-text">{formatCellDisplay(cell)}</span>
                      {/if}
                    </td>
                  {/each}
                  {#if table.type === "table" && dataPage.hasRowid}
                    <td class="action-col">
                      <button
                        type="button"
                        class="row-del-btn"
                        onclick={() => void handleDeleteRow(rowIdx)}
                        title={t("sqlite.data.deleteRow")}
                      >
                        <Icon name="trash" size={12} />
                      </button>
                    </td>
                  {/if}
                </tr>
              {/each}
            {/if}
          </tbody>
        </table>
      {:else}
        <div class="center-msg">{t("sqlite.data.noRows")}</div>
      {/if}
    </div>

    {#if selectedCell}
      <div class="cell-inspector">
        <span class="inspector-col">{selectedCell.colName}:</span>
        <span class="inspector-val">{formatCellDisplay(selectedCell.value)}</span>
        {#if table.type === "table" && dataPage?.hasRowid}
          <span class="inspector-hint">{t("sqlite.data.dblClickHint")}</span>
        {/if}
        <button type="button" class="dismiss-btn" onclick={() => (selectedCell = null)}>
          <Icon name="x" size={12} />
        </button>
      </div>
    {/if}

    <div class="pagination-bar">
      <div class="page-info">
        {#if dataPage}
          <span>
            {t("sqlite.data.totalRows", { count: dataPage.totalRows })} · {dataPage.durationMs} ms
          </span>
        {/if}
      </div>
      <div class="page-controls">
        <select
          class="page-size-select"
          bind:value={pageSize}
          onchange={() => (page = 1)}
          aria-label="Page size"
        >
          <option value={50}>50 / {t("sqlite.data.page")}</option>
          <option value={100}>100 / {t("sqlite.data.page")}</option>
          <option value={200}>200 / {t("sqlite.data.page")}</option>
          <option value={500}>500 / {t("sqlite.data.page")}</option>
        </select>
        <button
          type="button"
          class="btn btn-sm"
          disabled={page <= 1 || loading}
          onclick={() => (page = Math.max(1, page - 1))}
        >
          ‹
        </button>
        <span class="page-num">{page} / {totalPages}</span>
        <button
          type="button"
          class="btn btn-sm"
          disabled={page >= totalPages || loading}
          onclick={() => (page = Math.min(totalPages, page + 1))}
        >
          ›
        </button>
      </div>
    </div>
  {:else if subTab === "schema"}
    <div class="schema-scroll">
      <section class="schema-section">
        <h4>{t("sqlite.tree.columns")} ({table.columns.length})</h4>
        <table class="schema-table">
          <thead>
            <tr>
              <th>#</th>
              <th>{t("sqlite.schema.name")}</th>
              <th>{t("sqlite.schema.type")}</th>
              <th>{t("sqlite.schema.notNull")}</th>
              <th>{t("sqlite.schema.default")}</th>
              <th>PK</th>
            </tr>
          </thead>
          <tbody>
            {#each table.columns as col (col.name)}
              <tr>
                <td class="mono muted">{col.cid + 1}</td>
                <td class="mono strong">{col.name}</td>
                <td class="mono type-cell">{col.type || "ANY"}</td>
                <td>
                  {#if col.notnull}
                    <span class="tag tag-warn">NOT NULL</span>
                  {:else}
                    <span class="muted">—</span>
                  {/if}
                </td>
                <td class="mono">{col.defaultValue ?? "—"}</td>
                <td>
                  {#if col.pk > 0}
                    <span class="tag tag-pk">PK #{col.pk}</span>
                  {:else}
                    <span class="muted">—</span>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>

      {#if table.foreignKeys.length > 0}
        <section class="schema-section">
          <h4>{t("sqlite.tree.foreignKeys")} ({table.foreignKeys.length})</h4>
          <table class="schema-table">
            <thead>
              <tr>
                <th>{t("sqlite.schema.column")}</th>
                <th>{t("sqlite.schema.refTable")}</th>
                <th>{t("sqlite.schema.refColumn")}</th>
                <th>ON UPDATE</th>
                <th>ON DELETE</th>
              </tr>
            </thead>
            <tbody>
              {#each table.foreignKeys as fk (`${fk.id}-${fk.seq}`)}
                <tr>
                  <td class="mono strong">{fk.from}</td>
                  <td class="mono">{fk.table}</td>
                  <td class="mono">{fk.to || "—"}</td>
                  <td class="mono muted">{fk.onUpdate}</td>
                  <td class="mono muted">{fk.onDelete}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </section>
      {/if}

      {#if table.indexes.length > 0}
        <section class="schema-section">
          <h4>{t("sqlite.tree.indexes")} ({table.indexes.length})</h4>
          <table class="schema-table">
            <thead>
              <tr>
                <th>{t("sqlite.schema.name")}</th>
                <th>{t("sqlite.tree.columns")}</th>
                <th>{t("sqlite.schema.unique")}</th>
                <th>{t("sqlite.schema.origin")}</th>
              </tr>
            </thead>
            <tbody>
              {#each table.indexes as idx (idx.name)}
                <tr>
                  <td class="mono strong">{idx.name}</td>
                  <td class="mono">{idx.columns.join(", ")}</td>
                  <td>
                    {#if idx.unique}
                      <span class="tag tag-ok">UNIQUE</span>
                    {:else}
                      <span class="muted">NO</span>
                    {/if}
                  </td>
                  <td class="mono muted">{idx.origin}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </section>
      {/if}

      {#if table.triggers.length > 0}
        <section class="schema-section">
          <h4>{t("sqlite.tree.triggers")} ({table.triggers.length})</h4>
          {#each table.triggers as trg (trg.name)}
            <div class="trigger-card">
              <div class="trigger-name">{trg.name}</div>
              <pre class="ddl-code">{trg.sql ?? ""}</pre>
            </div>
          {/each}
        </section>
      {/if}
    </div>
  {:else}
    <div class="ddl-pane">
      <div class="ddl-toolbar">
        <span class="ddl-title">{table.type.toUpperCase()}: {table.name}</span>
        <div class="ddl-btns">
          <button type="button" class="btn btn-sm" onclick={copyDdl} disabled={!table.sql}>
            <Icon name={copiedDdl ? "check" : "copy"} size={13} />
            <span>{copiedDdl ? t("common.copied") : t("common.copy")}</span>
          </button>
          {#if table.sql}
            <button
              type="button"
              class="btn btn-sm"
              onclick={() => onOpenInConsole(`${table.sql};`)}
            >
              <Icon name="code" size={13} />
              <span>{t("sqlite.ddl.openInConsole")}</span>
            </button>
          {/if}
        </div>
      </div>
      <pre class="ddl-code full">{table.sql ? `${table.sql};` : "-- No DDL available"}</pre>
    </div>
  {/if}

  {#if insertOpen}
    <div class="modal-backdrop" role="presentation" onclick={() => (insertOpen = false)}>
      <div
        class="modal-card"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => {
          if (e.key === "Escape") insertOpen = false;
        }}
      >
        <div class="modal-header">
          <h4>{t("sqlite.data.insertRow")} — {table.name}</h4>
          <button type="button" class="dismiss-btn" onclick={() => (insertOpen = false)}>
            <Icon name="x" size={15} />
          </button>
        </div>
        <form class="modal-body" onsubmit={submitInsertRow}>
          {#if insertError}
            <div class="viewer-error">{insertError}</div>
          {/if}
          <div class="insert-fields">
            {#each table.columns as col (col.name)}
              {@const d = insertDrafts[col.name]}
              {#if d}
                <div class="field-row">
                  <label class="field-label" for={`ins-${col.name}`}>
                    <span class="mono">{col.name}</span>
                    <span class="field-meta">
                      {col.type || "ANY"}{col.pk > 0 ? " · PK" : ""}{col.notnull ? " · NOT NULL" : ""}
                    </span>
                  </label>
                  <div class="field-input-row">
                    <input
                      id={`ins-${col.name}`}
                      type="text"
                      bind:value={d.value}
                      disabled={d.isNull}
                      placeholder={
                        col.defaultValue !== null
                          ? `DEFAULT (${col.defaultValue})`
                          : col.pk > 0
                            ? "AUTO"
                            : ""
                      }
                    />
                    <label class="null-toggle">
                      <input type="checkbox" bind:checked={d.isNull} />
                      <span>NULL</span>
                    </label>
                  </div>
                </div>
              {/if}
            {/each}
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-sm" onclick={() => (insertOpen = false)}>
              {t("common.cancel")}
            </button>
            <button type="submit" class="btn btn-sm btn-primary">
              {t("sqlite.data.insertRow")}
            </button>
          </div>
        </form>
      </div>
    </div>
  {/if}
</div>

<style>
  .object-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    position: relative;
  }

  .subtab-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-wrap: wrap;
  }

  .subtabs {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .subtab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 500;
  }

  .subtab:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .subtab.active {
    background: var(--bg-elevated);
    border-color: var(--border);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .pill-count {
    font-size: 10.5px;
    font-family: var(--font-mono);
    padding: 0 5px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .subtab-actions {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .filter-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .where-prefix {
    font-family: var(--font-mono);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--primary);
    flex-shrink: 0;
  }

  .where-input {
    flex: 1;
    min-width: 0;
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .where-input:focus {
    outline: none;
    border-color: var(--primary);
  }

  .viewer-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 12px;
    background: var(--danger-soft);
    color: var(--danger);
    font-size: 12.5px;
    border-bottom: 1px solid var(--border);
  }

  .dismiss-btn {
    border: none;
    background: transparent;
    color: inherit;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    border-radius: 4px;
  }

  .grid-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--bg-elevated);
  }

  .center-msg {
    padding: 36px 16px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }

  .data-grid {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
    font-family: var(--font-mono);
  }

  .data-grid thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-strong);
    border-right: 1px solid var(--border);
    padding: 6px 10px;
    text-align: left;
    font-weight: 600;
    color: var(--text);
    white-space: nowrap;
  }

  .sortable-th {
    cursor: pointer;
    user-select: none;
  }

  .sortable-th:hover {
    background: var(--bg-hover);
  }

  .th-inner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .sort-arrow {
    font-size: 10px;
    color: var(--primary);
  }

  .data-grid tbody td {
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    padding: 4px 10px;
    max-width: 320px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    vertical-align: middle;
  }

  .data-grid tbody tr:hover td {
    background: var(--bg-subtle);
  }

  .data-grid tbody td.cell-selected {
    outline: 2px solid var(--primary);
    outline-offset: -2px;
    background: var(--primary-soft);
  }

  .rownum-col {
    width: 42px;
    text-align: right !important;
    color: var(--text-muted);
    background: var(--bg-subtle);
    user-select: none;
  }

  .action-col {
    width: 32px;
    text-align: center;
    padding: 2px 4px !important;
  }

  .row-del-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    opacity: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 3px;
    border-radius: 4px;
  }

  .data-grid tbody tr:hover .row-del-btn {
    opacity: 1;
  }

  .row-del-btn:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .cell-num {
    text-align: right;
  }

  .null-badge {
    font-size: 10.5px;
    font-style: italic;
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 1px 5px;
    border-radius: 3px;
  }

  .blob-badge {
    font-size: 10.5px;
    color: var(--primary);
    background: var(--primary-soft);
    padding: 1px 5px;
    border-radius: 3px;
  }

  .empty-grid-cell {
    text-align: center;
    padding: 28px !important;
    color: var(--text-muted);
    font-family: var(--font-sans);
  }

  .inline-edit-box {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .inline-edit-box input[type="text"] {
    min-width: 90px;
    flex: 1;
    padding: 2px 5px;
    border: 1px solid var(--primary);
    border-radius: 3px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .null-toggle {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 10.5px;
    color: var(--text-muted);
    cursor: pointer;
    flex-shrink: 0;
  }

  .inline-ok,
  .inline-cancel {
    border: none;
    border-radius: 3px;
    padding: 2px 4px;
    display: inline-flex;
    align-items: center;
  }

  .inline-ok {
    background: var(--success-soft);
    color: var(--success);
  }

  .inline-cancel {
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .cell-inspector {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 12px;
  }

  .inspector-col {
    font-family: var(--font-mono);
    font-weight: 600;
    color: var(--primary);
    flex-shrink: 0;
  }

  .inspector-val {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .inspector-hint {
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .pagination-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 12px;
    color: var(--text-secondary);
  }

  .page-controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .page-size-select {
    padding: 3px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    font-size: 12px;
  }

  .page-num {
    font-family: var(--font-mono);
    min-width: 52px;
    text-align: center;
  }

  /* Schema tab */
  .schema-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .schema-section h4 {
    margin: 0 0 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
  }

  .schema-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }

  .schema-table th {
    text-align: left;
    padding: 7px 10px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-weight: 600;
    color: var(--text-secondary);
  }

  .schema-table td {
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
  }

  .mono {
    font-family: var(--font-mono);
  }

  .strong {
    font-weight: 600;
  }

  .muted {
    color: var(--text-muted);
  }

  .type-cell {
    color: var(--primary);
  }

  .tag {
    display: inline-block;
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 4px;
    font-family: var(--font-mono);
  }

  .tag-pk {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .tag-warn {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .tag-ok {
    background: var(--success-soft);
    color: var(--success);
  }

  .trigger-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    margin-bottom: 8px;
  }

  .trigger-name {
    padding: 6px 10px;
    background: var(--bg-subtle);
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 600;
    border-bottom: 1px solid var(--border);
  }

  /* DDL tab */
  .ddl-pane {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 12px;
    gap: 10px;
  }

  .ddl-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .ddl-title {
    font-family: var(--font-mono);
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .ddl-btns {
    display: flex;
    gap: 6px;
  }

  .ddl-code {
    margin: 0;
    padding: 12px 14px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: 12.5px;
    line-height: 1.55;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .ddl-code.full {
    flex: 1;
    min-height: 0;
  }

  /* Insert Row Modal */
  .modal-backdrop {
    position: absolute;
    inset: 0;
    background: rgba(15, 23, 42, 0.45);
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .modal-card {
    width: 100%;
    max-width: 460px;
    max-height: 90%;
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .modal-header h4 {
    margin: 0;
    font-size: 13.5px;
  }

  .modal-body {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }

  .insert-fields {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .field-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .field-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    font-weight: 600;
  }

  .field-meta {
    font-weight: 400;
    font-size: 11px;
    color: var(--text-muted);
  }

  .field-input-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .field-input-row input[type="text"] {
    flex: 1;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12.5px;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
  }
</style>

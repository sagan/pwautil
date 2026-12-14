<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { SQL_SNIPPETS } from "./sample-db";
  import {
    exportRowsToCsv,
    exportRowsToJson,
    formatCellDisplay,
    triggerDownload,
    type SqliteClient,
  } from "./sqlite-client";
  import type { QueryExecutionResult, QueryHistoryItem } from "./types";

  interface Props {
    client: SqliteClient;
    sql: string;
    onSqlChange: (next: string) => void;
    history: QueryHistoryItem[];
    onQueryExecuted: (item: QueryHistoryItem, schemaChanged: boolean, dataMayHaveChanged: boolean) => void;
  }

  let { client, sql, onSqlChange, history, onQueryExecuted }: Props = $props();

  let editorEl = $state<HTMLTextAreaElement | null>(null);
  let containerEl = $state<HTMLDivElement | null>(null);

  let running = $state(false);
  let errorMsg = $state("");
  let execResult = $state<QueryExecutionResult | null>(null);
  let activeResultIdx = $state(0);

  let editorHeightPct = $state(42);
  let snippetsOpen = $state(false);
  let historyOpen = $state(false);
  let hasSelection = $state(false);

  let activeStmt = $derived(
    execResult && execResult.results.length > 0
      ? execResult.results[Math.min(activeResultIdx, execResult.results.length - 1)]
      : null,
  );

  function updateSelectionState() {
    if (!editorEl) {
      hasSelection = false;
      return;
    }
    hasSelection = editorEl.selectionStart !== editorEl.selectionEnd;
  }

  function getSqlToExecute(): string {
    if (editorEl && editorEl.selectionStart !== editorEl.selectionEnd) {
      const sel = editorEl.value.slice(editorEl.selectionStart, editorEl.selectionEnd).trim();
      if (sel) return sel;
    }
    return sql.trim();
  }

  export async function runQuery() {
    const queryText = getSqlToExecute();
    if (!queryText || running) return;

    running = true;
    errorMsg = "";
    snippetsOpen = false;
    historyOpen = false;
    const started = performance.now();

    try {
      const res = await client.execSql(queryText);
      execResult = res;
      // Prefer the last result set with rows, otherwise last statement
      let preferred = res.results.length - 1;
      for (let i = res.results.length - 1; i >= 0; i--) {
        if (res.results[i].hasResultSet) {
          preferred = i;
          break;
        }
      }
      activeResultIdx = Math.max(0, preferred);

      const summaryParts = res.results.map((r) =>
        r.hasResultSet ? `${r.rowCount} rows` : `${r.changes} affected`,
      );
      const dataMayHaveChanged = res.results.some((r) => !r.hasResultSet);

      onQueryExecuted(
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          sql: queryText,
          timestamp: Date.now(),
          durationMs: res.totalDurationMs,
          ok: true,
          summary: summaryParts.join(", ") || "OK",
        },
        res.schemaChanged,
        dataMayHaveChanged,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errorMsg = msg;
      const durationMs = Math.round((performance.now() - started) * 100) / 100;
      onQueryExecuted(
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          sql: queryText,
          timestamp: Date.now(),
          durationMs,
          ok: false,
          summary: "Error",
          error: msg,
        },
        false,
        false,
      );
    } finally {
      running = false;
    }
  }

  function handleEditorKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void runQuery();
      return;
    }
    if (e.key === "Tab" && editorEl) {
      e.preventDefault();
      const start = editorEl.selectionStart;
      const end = editorEl.selectionEnd;
      const next = sql.slice(0, start) + "  " + sql.slice(end);
      onSqlChange(next);
      requestAnimationFrame(() => {
        if (editorEl) {
          editorEl.selectionStart = editorEl.selectionEnd = start + 2;
        }
      });
    }
  }

  function startResize(e: PointerEvent) {
    e.preventDefault();
    const container = containerEl;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      editorHeightPct = Math.max(18, Math.min(78, pct));
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function exportActiveCsv() {
    if (!activeStmt || !activeStmt.hasResultSet) return;
    const csv = exportRowsToCsv(activeStmt.columns, activeStmt.rows);
    triggerDownload(new Blob([csv], { type: "text/csv;charset=utf-8" }), "query-result.csv");
  }

  function exportActiveJson() {
    if (!activeStmt || !activeStmt.hasResultSet) return;
    const json = exportRowsToJson(activeStmt.columns, activeStmt.rows);
    triggerDownload(new Blob([json], { type: "application/json;charset=utf-8" }), "query-result.json");
  }
</script>

<div class="console-root" bind:this={containerEl}>
  <div class="console-toolbar">
    <button
      type="button"
      class="btn btn-sm btn-primary"
      onclick={() => void runQuery()}
      disabled={running || !sql.trim()}
    >
      <Icon name="play" size={13} />
      <span>{hasSelection ? t("sqlite.sql.runSelection") : t("sqlite.sql.run")}</span>
      <kbd class="kbd-hint">Ctrl+↵</kbd>
    </button>

    <div class="dropdown-wrap">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => {
          snippetsOpen = !snippetsOpen;
          historyOpen = false;
        }}
      >
        <Icon name="sparkles" size={13} />
        <span>{t("sqlite.sql.snippets")}</span>
      </button>
      {#if snippetsOpen}
        <div class="popover-menu">
          {#each SQL_SNIPPETS as sn (sn.id)}
            <button
              type="button"
              class="popover-item"
              onclick={() => {
                onSqlChange(sn.sql);
                snippetsOpen = false;
                editorEl?.focus();
              }}
            >
              <span>{t(sn.labelKey)}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <div class="dropdown-wrap">
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => {
          historyOpen = !historyOpen;
          snippetsOpen = false;
        }}
      >
        <Icon name="history" size={13} />
        <span>{t("sqlite.sql.history")}</span>
        {#if history.length > 0}
          <span class="mini-pill">{history.length}</span>
        {/if}
      </button>
      {#if historyOpen}
        <div class="popover-menu history-menu">
          {#if history.length === 0}
            <div class="popover-empty">{t("sqlite.sql.historyEmpty")}</div>
          {:else}
            {#each history as item (item.id)}
              <button
                type="button"
                class="popover-item history-item"
                onclick={() => {
                  onSqlChange(item.sql);
                  historyOpen = false;
                  editorEl?.focus();
                }}
              >
                <div class="hist-sql">{item.sql}</div>
                <div class="hist-meta">
                  <span class:hist-ok={item.ok} class:hist-err={!item.ok}>
                    {item.ok ? item.summary : item.error}
                  </span>
                  <span>{item.durationMs} ms</span>
                </div>
              </button>
            {/each}
          {/if}
        </div>
      {/if}
    </div>

    <button
      type="button"
      class="btn btn-sm"
      onclick={() => {
        onSqlChange("");
        editorEl?.focus();
      }}
      disabled={!sql}
    >
      {t("common.clear")}
    </button>

    <div class="toolbar-spacer"></div>

    {#if activeStmt?.hasResultSet}
      <button type="button" class="btn btn-sm" onclick={exportActiveCsv}>CSV</button>
      <button type="button" class="btn btn-sm" onclick={exportActiveJson}>JSON</button>
    {/if}
  </div>

  <div class="editor-section" style={`height: ${editorHeightPct}%`}>
    <textarea
      bind:this={editorEl}
      class="sql-textarea"
      value={sql}
      oninput={(e) => onSqlChange((e.currentTarget as HTMLTextAreaElement).value)}
      onkeydown={handleEditorKeydown}
      onselect={updateSelectionState}
      onclick={updateSelectionState}
      onkeyup={updateSelectionState}
      spellcheck="false"
      placeholder={t("sqlite.sql.placeholder")}
    ></textarea>
  </div>

  <div
    class="h-splitter"
    role="separator"
    aria-orientation="horizontal"
    onpointerdown={startResize}
  >
    <div class="splitter-grip"></div>
  </div>

  <div class="results-section">
    {#if errorMsg}
      <div class="sql-error-box">
        <div class="sql-error-title">{t("sqlite.sql.errorTitle")}</div>
        <pre class="sql-error-msg">{errorMsg}</pre>
      </div>
    {:else if execResult}
      {#if execResult.results.length > 1}
        <div class="result-tabs">
          {#each execResult.results as r, idx}
            <button
              type="button"
              class="result-tab"
              class:active={activeResultIdx === idx}
              onclick={() => (activeResultIdx = idx)}
            >
              <span>#{idx + 1}</span>
              <span class="result-tab-meta">
                {r.hasResultSet ? `${r.rowCount} rows` : `${r.changes} Δ`}
              </span>
            </button>
          {/each}
          <div class="toolbar-spacer"></div>
          <span class="total-time">{execResult.totalDurationMs} ms</span>
        </div>
      {/if}

      {#if activeStmt}
        {#if activeStmt.hasResultSet}
          <div class="result-grid-wrap">
            <table class="data-grid">
              <thead>
                <tr>
                  <th class="rownum-col">#</th>
                  {#each activeStmt.columns as col}
                    <th>{col}</th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#if activeStmt.rows.length === 0}
                  <tr>
                    <td colspan={activeStmt.columns.length + 1} class="empty-grid-cell">
                      {t("sqlite.data.noRows")}
                    </td>
                  </tr>
                {:else}
                  {#each activeStmt.rows as row, rIdx}
                    <tr>
                      <td class="rownum-col">{rIdx + 1}</td>
                      {#each row as cell}
                        <td
                          class:cell-num={typeof cell === "number" ||
                            (cell !== null && typeof cell === "object" && cell.__type === "bigint")}
                          title={formatCellDisplay(cell)}
                        >
                          {#if cell === null}
                            <span class="null-badge">NULL</span>
                          {:else if typeof cell === "object" && cell.__type === "blob"}
                            <span class="blob-badge">BLOB ({cell.byteLength} B)</span>
                          {:else}
                            {formatCellDisplay(cell)}
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                {/if}
              </tbody>
            </table>
          </div>
          <div class="result-footer">
            <span>
              {t("sqlite.sql.rowsReturned", { count: activeStmt.rowCount })}
              {#if activeStmt.truncated}
                · <strong>{t("sqlite.sql.truncated")}</strong>
              {/if}
            </span>
            <span>{activeStmt.durationMs} ms</span>
          </div>
        {:else}
          <div class="dml-summary">
            <div class="dml-badge">
              <Icon name="check" size={15} />
              <span>{t("sqlite.sql.executedOk")}</span>
            </div>
            <div class="dml-stats">
              <span>{t("sqlite.sql.rowsAffected", { count: activeStmt.changes })}</span>
              {#if activeStmt.lastInsertRowid}
                <span>· last_insert_rowid = {activeStmt.lastInsertRowid}</span>
              {/if}
              <span>· {activeStmt.durationMs} ms</span>
            </div>
            {#if activeStmt.sql}
              <pre class="dml-sql">{activeStmt.sql}</pre>
            {/if}
          </div>
        {/if}
      {:else}
        <div class="result-empty">{t("sqlite.sql.noStatements")}</div>
      {/if}
    {:else}
      <div class="result-empty">{t("sqlite.sql.readyHint")}</div>
    {/if}
  </div>
</div>

<style>
  .console-root {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .console-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-wrap: wrap;
  }

  .kbd-hint {
    font-size: 10px;
    font-family: var(--font-mono);
    opacity: 0.85;
    padding: 0 4px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.18);
  }

  .dropdown-wrap {
    position: relative;
  }

  .mini-pill {
    font-size: 10px;
    font-family: var(--font-mono);
    padding: 0 5px;
    border-radius: 999px;
    background: var(--bg-hover);
  }

  .popover-menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    min-width: 220px;
    max-height: 300px;
    overflow-y: auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 4px;
    z-index: 25;
  }

  .history-menu {
    min-width: 320px;
    max-width: 440px;
  }

  .popover-item {
    display: block;
    width: 100%;
    text-align: left;
    border: none;
    background: transparent;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    color: var(--text);
  }

  .popover-item:hover {
    background: var(--bg-subtle);
  }

  .popover-empty {
    padding: 14px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
  }

  .history-item {
    border-bottom: 1px solid var(--border);
    border-radius: 0;
  }

  .history-item:last-child {
    border-bottom: none;
  }

  .hist-sql {
    font-family: var(--font-mono);
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hist-meta {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 3px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .hist-ok {
    color: var(--success);
  }

  .hist-err {
    color: var(--danger);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .editor-section {
    min-height: 80px;
    display: flex;
    flex-direction: column;
  }

  .sql-textarea {
    flex: 1;
    width: 100%;
    height: 100%;
    border: none;
    resize: none;
    padding: 10px 12px;
    background: var(--bg);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 13px;
    line-height: 1.55;
    outline: none;
  }

  .h-splitter {
    height: 7px;
    background: var(--bg-subtle);
    border-top: 1px solid var(--border);
    border-bottom: 1px solid var(--border);
    cursor: row-resize;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .h-splitter:hover {
    background: var(--primary-soft);
  }

  .splitter-grip {
    width: 32px;
    height: 2px;
    border-radius: 2px;
    background: var(--border-strong);
  }

  .results-section {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
  }

  .result-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    overflow-x: auto;
  }

  .result-tab {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: 11.5px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .result-tab.active {
    background: var(--bg-elevated);
    border-color: var(--border);
    color: var(--primary);
  }

  .result-tab-meta {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--text-muted);
  }

  .total-time {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-muted);
  }

  .result-grid-wrap {
    flex: 1;
    min-height: 0;
    overflow: auto;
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
    white-space: nowrap;
  }

  .data-grid tbody td {
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    padding: 4px 10px;
    max-width: 340px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .data-grid tbody tr:hover td {
    background: var(--bg-subtle);
  }

  .rownum-col {
    width: 42px;
    text-align: right !important;
    color: var(--text-muted);
    background: var(--bg-subtle);
    user-select: none;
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
    padding: 24px !important;
    color: var(--text-muted);
    font-family: var(--font-sans);
  }

  .result-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 10px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 11.5px;
    font-family: var(--font-mono);
    color: var(--text-secondary);
  }

  .sql-error-box {
    margin: 12px;
    padding: 12px 14px;
    border-radius: var(--radius-md);
    background: var(--danger-soft);
    border: 1px solid var(--danger);
    color: var(--danger);
  }

  .sql-error-title {
    font-weight: 600;
    font-size: 12.5px;
    margin-bottom: 4px;
  }

  .sql-error-msg {
    margin: 0;
    font-family: var(--font-mono);
    font-size: 12px;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .dml-summary {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .dml-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--success);
    font-weight: 600;
    font-size: 13px;
  }

  .dml-stats {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-secondary);
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .dml-sql {
    margin: 4px 0 0;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    border: 1px solid var(--border);
    font-family: var(--font-mono);
    font-size: 12px;
    overflow: auto;
    max-height: 160px;
  }

  .result-empty {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    color: var(--text-muted);
    font-size: 13px;
    text-align: center;
  }
</style>

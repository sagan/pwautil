<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import {
    inferColumnTypes,
    parseCsv,
    sanitizeColumnName,
    sanitizeIdentifier,
    type CsvDelimiter,
  } from "./csv-parser";
  import type { SqliteClient } from "./sqlite-client";
  import type { ImportRowsResult, TableInfo } from "./types";

  interface Props {
    client: SqliteClient;
    tables: TableInfo[];
    initialTableName?: string | null;
    onClose: () => void;
    onImported: (tableName: string, result: ImportRowsResult, createdNew: boolean) => void;
  }

  let { client, tables, initialTableName = null, onClose, onImported }: Props = $props();

  let fileInputEl = $state<HTMLInputElement | null>(null);
  let isDragging = $state(false);

  let fileName = $state("");
  let rawText = $state("");
  let delimiterOption = $state<CsvDelimiter>("auto");
  let hasHeader = $state(true);
  let emptyAsNull = $state(true);

  let targetMode = $state<"existing" | "new">("new");
  let selectedTableName = $state("");
  let newTableName = $state("imported_csv");
  let truncateBefore = $state(false);
  let conflictAction = $state<"ABORT" | "IGNORE" | "REPLACE">("ABORT");

  // Column mapping (existing mode): csvColIdx -> targetTableColName ("" means skip)
  let columnMappings = $state<string[]>([]);
  // New table column definitions (new mode)
  let newColDefs = $state<{ name: string; type: string; include: boolean }[]>([]);

  let importing = $state(false);
  let errorMsg = $state("");

  // Sync initial target mode once
  $effect(() => {
    if (initialTableName && tables.some((tbl) => tbl.name === initialTableName)) {
      targetMode = "existing";
      selectedTableName = initialTableName;
    } else if (tables.length > 0 && !selectedTableName) {
      selectedTableName = tables[0].name;
      targetMode = "new";
    } else {
      targetMode = "new";
    }
  });

  let parsed = $derived.by(() => {
    if (!rawText) return null;
    return parseCsv(rawText, delimiterOption);
  });

  let maxCols = $derived.by(() => {
    if (!parsed || parsed.rows.length === 0) return 0;
    let max = 0;
    for (let i = 0; i < Math.min(parsed.rows.length, 50); i++) {
      if (parsed.rows[i].length > max) max = parsed.rows[i].length;
    }
    return max;
  });

  let csvHeaders = $derived.by(() => {
    if (!parsed || maxCols === 0) return [];
    if (hasHeader && parsed.rows.length > 0) {
      const headerRow = parsed.rows[0];
      return Array.from({ length: maxCols }, (_, i) => sanitizeColumnName(headerRow[i] ?? "", i));
    }
    return Array.from({ length: maxCols }, (_, i) => `col_${i + 1}`);
  });

  let dataRows = $derived.by(() => {
    if (!parsed) return [];
    return hasHeader ? parsed.rows.slice(1) : parsed.rows;
  });

  let previewRows = $derived(dataRows.slice(0, 8));

  let selectedTable = $derived(tables.find((tbl) => tbl.name === selectedTableName) ?? null);

  // Recompute auto-mapping & inferred column definitions whenever CSV structure or target table changes
  $effect(() => {
    const headers = csvHeaders;
    const rows = dataRows;
    if (headers.length === 0) {
      columnMappings = [];
      newColDefs = [];
      return;
    }

    // Inferred types for new table
    const inferred = inferColumnTypes(rows, headers.length);
    const seen = new Set<string>();
    newColDefs = headers.map((h, i) => {
      let uniqueName = h;
      let suffix = 2;
      while (seen.has(uniqueName.toLowerCase())) {
        uniqueName = `${h}_${suffix++}`;
      }
      seen.add(uniqueName.toLowerCase());
      return {
        name: uniqueName,
        type: inferred[i] ?? "TEXT",
        include: true,
      };
    });

    // Auto-map for existing table
    if (selectedTable) {
      const tblCols = selectedTable.columns.map((c) => c.name);
      const lowerMap = new Map(tblCols.map((c) => [c.toLowerCase(), c]));
      const used = new Set<string>();
      columnMappings = headers.map((h, i) => {
        const exact = lowerMap.get(h.toLowerCase());
        if (exact && !used.has(exact)) {
          used.add(exact);
          return exact;
        }
        if (!hasHeader && i < tblCols.length && !used.has(tblCols[i])) {
          used.add(tblCols[i]);
          return tblCols[i];
        }
        return "";
      });
    } else {
      columnMappings = headers.map(() => "");
    }
  });

  async function loadFile(file: File) {
    errorMsg = "";
    try {
      const text = await file.text();
      fileName = file.name;
      rawText = text;
      newTableName = sanitizeIdentifier(file.name, "imported_csv");
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function handleFileInput(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) void loadFile(file);
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) void loadFile(file);
  }

  function q(ident: string): string {
    return `"${ident.replaceAll('"', '""')}"`;
  }

  function coerceValue(raw: string, colType: string): string | number | null {
    if (raw === "" && emptyAsNull) return null;
    const upper = colType.toUpperCase();
    if (raw !== "" && (upper.includes("INT") || upper.includes("REAL") || upper.includes("FLOA") || upper.includes("DOUB") || upper.includes("NUM"))) {
      const trimmed = raw.trim();
      if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
        const num = Number(trimmed);
        if (Number.isFinite(num)) return num;
      }
    }
    return raw;
  }

  let canImport = $derived.by(() => {
    if (!parsed || dataRows.length === 0) return false;
    if (targetMode === "new") {
      return newTableName.trim() !== "" && newColDefs.some((c) => c.include && c.name.trim() !== "");
    }
    return !!selectedTable && columnMappings.some((m) => m !== "");
  });

  async function handleImport() {
    if (!canImport || importing) return;
    importing = true;
    errorMsg = "";

    try {
      if (targetMode === "new") {
        const tblName = newTableName.trim();
        const activeIndices: number[] = [];
        const cols: string[] = [];
        const colTypes: string[] = [];

        for (let i = 0; i < newColDefs.length; i++) {
          const def = newColDefs[i];
          if (def.include && def.name.trim() !== "") {
            activeIndices.push(i);
            cols.push(def.name.trim());
            colTypes.push(def.type.trim() || "TEXT");
          }
        }

        const createTableSql = `CREATE TABLE ${q(tblName)} (\n${cols
          .map((c, idx) => `  ${q(c)} ${colTypes[idx]}`)
          .join(",\n")}\n);`;

        const preparedRows = dataRows.map((row) =>
          activeIndices.map((csvIdx, outIdx) => coerceValue(row[csvIdx] ?? "", colTypes[outIdx])),
        );

        const result = await client.importRows({
          tableName: tblName,
          columns: cols,
          rows: preparedRows,
          createTableSql,
          conflictAction: "ABORT",
        });
        onImported(tblName, result, true);
      } else if (selectedTable) {
        const activeIndices: number[] = [];
        const cols: string[] = [];
        const colTypes: string[] = [];
        const typeLookup = new Map(selectedTable.columns.map((c) => [c.name, c.type || ""]));

        for (let i = 0; i < columnMappings.length; i++) {
          const targetCol = columnMappings[i];
          if (targetCol) {
            activeIndices.push(i);
            cols.push(targetCol);
            colTypes.push(typeLookup.get(targetCol) ?? "");
          }
        }

        const preparedRows = dataRows.map((row) =>
          activeIndices.map((csvIdx, outIdx) => coerceValue(row[csvIdx] ?? "", colTypes[outIdx])),
        );

        const result = await client.importRows({
          tableName: selectedTable.name,
          columns: cols,
          rows: preparedRows,
          truncateBefore,
          conflictAction,
        });
        onImported(selectedTable.name, result, false);
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      importing = false;
    }
  }
</script>

<div class="csv-backdrop" role="presentation" onclick={onClose}>
  <div
    class="csv-modal"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => {
      if (e.key === "Escape") onClose();
    }}
  >
    <input
      bind:this={fileInputEl}
      type="file"
      accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
      class="sr-only"
      onchange={handleFileInput}
    />

    <div class="csv-header">
      <div class="csv-title">
        <Icon name="upload" size={16} />
        <h3>{t("sqlite.csv.title")}</h3>
      </div>
      <button type="button" class="icon-close" onclick={onClose} aria-label={t("common.cancel")}>
        <Icon name="x" size={16} />
      </button>
    </div>

    <div class="csv-body">
      {#if errorMsg}
        <div class="csv-error">{errorMsg}</div>
      {/if}

      {#if !rawText}
        <div
          class="csv-dropzone"
          class:dragging={isDragging}
          role="button"
          tabindex="0"
          onclick={() => fileInputEl?.click()}
          onkeydown={(e) => {
            if (e.key === "Enter" || e.key === " ") fileInputEl?.click();
          }}
          ondragover={(e) => {
            e.preventDefault();
            isDragging = true;
          }}
          ondragleave={() => (isDragging = false)}
          ondrop={handleDrop}
        >
          <Icon name="upload" size={28} />
          <div class="drop-title">{t("sqlite.csv.pickFile")}</div>
          <div class="drop-sub">{t("sqlite.csv.dropHint")}</div>
        </div>
      {:else}
        <div class="file-bar">
          <div class="file-info">
            <Icon name="file-text" size={15} />
            <span class="file-name">{fileName}</span>
            <span class="file-stats">
              {t("sqlite.csv.stats", { rows: dataRows.length, cols: maxCols })}
            </span>
          </div>
          <button type="button" class="btn btn-sm" onclick={() => fileInputEl?.click()}>
            {t("sqlite.csv.changeFile")}
          </button>
        </div>

        <!-- Parsing options -->
        <div class="options-row">
          <label class="opt-item">
            <span>{t("sqlite.csv.delimiter")}</span>
            <select bind:value={delimiterOption}>
              <option value="auto">
                {t("sqlite.csv.delimAuto")} ({parsed?.delimiter === "\t" ? "Tab" : parsed?.delimiter ?? ","})
              </option>
              <option value=",">, (Comma)</option>
              <option value=";">; (Semicolon)</option>
              <option value={"\t"}>Tab (TSV)</option>
            </select>
          </label>
          <label class="opt-check">
            <input type="checkbox" bind:checked={hasHeader} />
            <span>{t("sqlite.csv.hasHeader")}</span>
          </label>
          <label class="opt-check">
            <input type="checkbox" bind:checked={emptyAsNull} />
            <span>{t("sqlite.csv.emptyAsNull")}</span>
          </label>
        </div>

        <!-- Target mode -->
        <div class="target-box">
          <div class="mode-tabs">
            <button
              type="button"
              class="mode-tab"
              class:active={targetMode === "existing"}
              disabled={tables.length === 0}
              onclick={() => (targetMode = "existing")}
            >
              {t("sqlite.csv.intoExisting")}
            </button>
            <button
              type="button"
              class="mode-tab"
              class:active={targetMode === "new"}
              onclick={() => (targetMode = "new")}
            >
              {t("sqlite.csv.createNew")}
            </button>
          </div>

          {#if targetMode === "existing"}
            <div class="target-controls">
              <label class="ctrl-item">
                <span>{t("sqlite.csv.targetTable")}</span>
                <select bind:value={selectedTableName}>
                  {#each tables as tbl (tbl.name)}
                    <option value={tbl.name}>{tbl.name}</option>
                  {/each}
                </select>
              </label>

              <label class="ctrl-item">
                <span>{t("sqlite.csv.onConflict")}</span>
                <select bind:value={conflictAction}>
                  <option value="ABORT">ABORT ({t("sqlite.csv.conflictAbort")})</option>
                  <option value="IGNORE">IGNORE ({t("sqlite.csv.conflictIgnore")})</option>
                  <option value="REPLACE">REPLACE ({t("sqlite.csv.conflictReplace")})</option>
                </select>
              </label>

              <label class="opt-check">
                <input type="checkbox" bind:checked={truncateBefore} />
                <span>{t("sqlite.csv.truncateBefore")}</span>
              </label>
            </div>

            {#if selectedTable && csvHeaders.length > 0}
              <div class="mapping-section">
                <div class="sub-heading">{t("sqlite.csv.columnMapping")}</div>
                <div class="mapping-grid">
                  {#each csvHeaders as h, i}
                    <div class="map-row">
                      <span class="map-src" title={h}>{h}</span>
                      <span class="map-arrow">→</span>
                      <select class="map-dst" bind:value={columnMappings[i]}>
                        <option value="">— {t("sqlite.csv.skipCol")} —</option>
                        {#each selectedTable.columns as col (col.name)}
                          <option value={col.name}>
                            {col.name} ({col.type || "ANY"})
                          </option>
                        {/each}
                      </select>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          {:else}
            <div class="target-controls">
              <label class="ctrl-item">
                <span>{t("sqlite.designer.tableName")}</span>
                <input type="text" bind:value={newTableName} spellcheck="false" />
              </label>
            </div>

            {#if newColDefs.length > 0}
              <div class="mapping-section">
                <div class="sub-heading">{t("sqlite.csv.newColumns")}</div>
                <div class="new-cols-grid">
                  {#each newColDefs as def, i}
                    <div class="new-col-row">
                      <input type="checkbox" bind:checked={def.include} aria-label={`Include ${def.name}`} />
                      <input
                        type="text"
                        class="col-name-in"
                        bind:value={def.name}
                        disabled={!def.include}
                        spellcheck="false"
                      />
                      <select class="col-type-in" bind:value={def.type} disabled={!def.include}>
                        <option value="TEXT">TEXT</option>
                        <option value="INTEGER">INTEGER</option>
                        <option value="REAL">REAL</option>
                        <option value="NUMERIC">NUMERIC</option>
                        <option value="BLOB">BLOB</option>
                      </select>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          {/if}
        </div>

        <!-- Data preview -->
        {#if previewRows.length > 0}
          <div class="preview-section">
            <div class="sub-heading">
              {t("sqlite.csv.preview", { shown: previewRows.length, total: dataRows.length })}
            </div>
            <div class="preview-wrap">
              <table class="preview-table">
                <thead>
                  <tr>
                    <th class="rn">#</th>
                    {#each csvHeaders as h}
                      <th>{h}</th>
                    {/each}
                  </tr>
                </thead>
                <tbody>
                  {#each previewRows as row, rIdx}
                    <tr>
                      <td class="rn">{rIdx + 1}</td>
                      {#each csvHeaders as _, cIdx}
                        {@const cell = row[cIdx] ?? ""}
                        <td>
                          {#if cell === "" && emptyAsNull}
                            <span class="null-pill">NULL</span>
                          {:else}
                            {cell}
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          </div>
        {/if}
      {/if}
    </div>

    <div class="csv-footer">
      <button type="button" class="btn btn-sm" onclick={onClose}>
        {t("common.cancel")}
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        disabled={!canImport || importing}
        onclick={() => void handleImport()}
      >
        <Icon name="upload" size={14} />
        <span>
          {importing
            ? t("sqlite.csv.importing")
            : t("sqlite.csv.importBtn", { count: dataRows.length })}
        </span>
      </button>
    </div>
  </div>
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
  }

  .csv-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.5);
    backdrop-filter: blur(2px);
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .csv-modal {
    width: 100%;
    max-width: 820px;
    max-height: 88dvh;
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .csv-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .csv-title {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .csv-title h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .icon-close {
    border: none;
    background: transparent;
    color: var(--text-muted);
    display: inline-flex;
    padding: 4px;
    border-radius: 5px;
  }

  .icon-close:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .csv-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .csv-error {
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    border: 1px solid var(--danger);
    color: var(--danger);
    font-size: 12.5px;
    font-family: var(--font-mono);
    white-space: pre-wrap;
  }

  .csv-dropzone {
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-md);
    padding: 44px 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    color: var(--text-secondary);
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s;
  }

  .csv-dropzone:hover,
  .csv-dropzone.dragging {
    border-color: var(--primary);
    background: var(--primary-soft);
    color: var(--primary);
  }

  .drop-title {
    font-size: 14px;
    font-weight: 600;
  }

  .drop-sub {
    font-size: 12px;
    color: var(--text-muted);
  }

  .file-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .file-info {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .file-name {
    font-weight: 600;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-stats {
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .options-row {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    font-size: 12.5px;
  }

  .opt-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .opt-item select {
    padding: 4px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-size: 12px;
  }

  .opt-check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
    user-select: none;
  }

  .target-box {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--bg);
  }

  .mode-tabs {
    display: inline-flex;
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    align-self: flex-start;
  }

  .mode-tab {
    border: none;
    background: transparent;
    padding: 5px 12px;
    border-radius: 5px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .mode-tab.active {
    background: var(--bg-elevated);
    color: var(--primary);
    box-shadow: var(--shadow-sm);
  }

  .mode-tab:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .target-controls {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    font-size: 12.5px;
  }

  .ctrl-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .ctrl-item select,
  .ctrl-item input[type="text"] {
    padding: 5px 8px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    font-family: var(--font-mono);
    font-size: 12.5px;
  }

  .sub-heading {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    margin-bottom: 6px;
  }

  .mapping-grid,
  .new-cols-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
    gap: 8px;
    max-height: 180px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .map-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    font-size: 12px;
  }

  .map-src {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .map-arrow {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .map-dst {
    flex: 1.2;
    min-width: 0;
    padding: 3px 5px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 11.5px;
  }

  .new-col-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
  }

  .col-name-in {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .col-type-in {
    padding: 3px 5px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 11.5px;
  }

  .preview-wrap {
    overflow: auto;
    max-height: 200px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .preview-table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--font-mono);
    font-size: 11.5px;
  }

  .preview-table th {
    position: sticky;
    top: 0;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    padding: 5px 8px;
    text-align: left;
    white-space: nowrap;
  }

  .preview-table td {
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    padding: 4px 8px;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rn {
    width: 34px;
    text-align: right !important;
    color: var(--text-muted);
    background: var(--bg-subtle);
  }

  .null-pill {
    font-size: 10px;
    font-style: italic;
    color: var(--text-muted);
    background: var(--bg-subtle);
    padding: 0 4px;
    border-radius: 3px;
  }

  .csv-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 10px 16px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
  }
</style>

<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import type { SqliteClient } from "./sqlite-client";
  import type { TableInfo } from "./types";

  interface Props {
    client: SqliteClient;
    mode: "create" | "alter";
    table?: TableInfo | null;
    onClose: () => void;
    onApplied: (nextTableName: string, isCreate: boolean) => void;
  }

  interface NewColumnDraft {
    id: string;
    name: string;
    type: string;
    pk: boolean;
    autoincrement: boolean;
    notnull: boolean;
    unique: boolean;
    defaultValue: string;
  }

  interface ExistingColumnDraft {
    originalName: string;
    name: string;
    type: string;
    pk: number;
    notnull: boolean;
    defaultValue: string | null;
    dropped: boolean;
  }

  const COMMON_TYPES = ["INTEGER", "TEXT", "REAL", "BLOB", "NUMERIC"];

  let { client, mode, table = null, onClose, onApplied }: Props = $props();

  let tableName = $state("");
  let newColumns = $state<NewColumnDraft[]>([]);
  let existingColumns = $state<ExistingColumnDraft[]>([]);

  let submitting = $state(false);
  let errorMsg = $state("");
  let colIdCounter = 1;

  function makeNewCol(partial?: Partial<NewColumnDraft>): NewColumnDraft {
    return {
      id: `col-${colIdCounter++}`,
      name: "",
      type: "TEXT",
      pk: false,
      autoincrement: false,
      notnull: false,
      unique: false,
      defaultValue: "",
      ...partial,
    };
  }

  // Initialize form state once when modal mounts / props change
  $effect(() => {
    errorMsg = "";
    if (mode === "create") {
      tableName = "new_table";
      existingColumns = [];
      newColumns = [
        makeNewCol({ name: "id", type: "INTEGER", pk: true, autoincrement: true, notnull: true }),
        makeNewCol({ name: "name", type: "TEXT", notnull: true }),
      ];
    } else if (mode === "alter" && table) {
      tableName = table.name;
      existingColumns = table.columns.map((c) => ({
        originalName: c.name,
        name: c.name,
        type: c.type || "ANY",
        pk: c.pk,
        notnull: c.notnull,
        defaultValue: c.defaultValue,
        dropped: false,
      }));
      newColumns = [];
    }
  });

  function q(ident: string): string {
    return `"${ident.replaceAll('"', '""')}"`;
  }

  function formatColumnDef(col: NewColumnDraft, includeInlinePk: boolean): string {
    const parts: string[] = [q(col.name.trim())];
    const colType = col.type.trim();
    if (colType) parts.push(colType);
    if (includeInlinePk && col.pk) {
      parts.push("PRIMARY KEY");
      if (col.autoincrement && colType.toUpperCase() === "INTEGER") {
        parts.push("AUTOINCREMENT");
      }
    }
    if (col.notnull && !(includeInlinePk && col.pk && col.autoincrement)) {
      parts.push("NOT NULL");
    }
    if (col.unique && !col.pk) {
      parts.push("UNIQUE");
    }
    const def = col.defaultValue.trim();
    if (def !== "") {
      parts.push(`DEFAULT ${def}`);
    }
    return parts.join(" ");
  }

  let previewSql = $derived.by(() => {
    const targetName = tableName.trim();
    if (!targetName) return "";

    if (mode === "create") {
      const validCols = newColumns.filter((c) => c.name.trim() !== "");
      if (validCols.length === 0) return "";
      const pkCols = validCols.filter((c) => c.pk);
      const useCompositePk = pkCols.length > 1;
      const lines = validCols.map((c) => `  ${formatColumnDef(c, !useCompositePk)}`);
      if (useCompositePk) {
        lines.push(`  PRIMARY KEY (${pkCols.map((c) => q(c.name.trim())).join(", ")})`);
      }
      return `CREATE TABLE ${q(targetName)} (\n${lines.join(",\n")}\n);`;
    }

    if (mode === "alter" && table) {
      const stmts: string[] = [];
      let currentTbl = table.name;

      // 1. Rename columns
      for (const col of existingColumns) {
        if (col.dropped) continue;
        const nextColName = col.name.trim();
        if (nextColName && nextColName !== col.originalName) {
          stmts.push(`ALTER TABLE ${q(currentTbl)} RENAME COLUMN ${q(col.originalName)} TO ${q(nextColName)};`);
        }
      }

      // 2. Drop columns
      for (const col of existingColumns) {
        if (col.dropped) {
          stmts.push(`ALTER TABLE ${q(currentTbl)} DROP COLUMN ${q(col.originalName)};`);
        }
      }

      // 3. Add new columns
      for (const col of newColumns) {
        if (!col.name.trim()) continue;
        stmts.push(`ALTER TABLE ${q(currentTbl)} ADD COLUMN ${formatColumnDef(col, false)};`);
      }

      // 4. Rename table last
      if (targetName !== table.name) {
        stmts.push(`ALTER TABLE ${q(currentTbl)} RENAME TO ${q(targetName)};`);
      }

      return stmts.join("\n");
    }

    return "";
  });

  let validationError = $derived.by(() => {
    const targetName = tableName.trim();
    if (!targetName) return t("sqlite.designer.errTableName");
    if (mode === "create") {
      const validCols = newColumns.filter((c) => c.name.trim() !== "");
      if (validCols.length === 0) return t("sqlite.designer.errNeedColumn");
      const seen = new Set<string>();
      for (const c of validCols) {
        const key = c.name.trim().toLowerCase();
        if (seen.has(key)) return t("sqlite.designer.errDuplicateCol", { name: c.name.trim() });
        seen.add(key);
      }
    } else if (mode === "alter") {
      const remaining = existingColumns.filter((c) => !c.dropped);
      const added = newColumns.filter((c) => c.name.trim() !== "");
      if (remaining.length + added.length === 0) return t("sqlite.designer.errNeedColumn");
      const seen = new Set<string>();
      for (const c of remaining) {
        const nm = c.name.trim();
        if (!nm) return t("sqlite.designer.errEmptyColName");
        const key = nm.toLowerCase();
        if (seen.has(key)) return t("sqlite.designer.errDuplicateCol", { name: nm });
        seen.add(key);
      }
      for (const c of added) {
        const nm = c.name.trim();
        const key = nm.toLowerCase();
        if (seen.has(key)) return t("sqlite.designer.errDuplicateCol", { name: nm });
        seen.add(key);
      }
      if (!previewSql) return t("sqlite.designer.errNoChanges");
    }
    return "";
  });

  function addNewColumn() {
    newColumns = [...newColumns, makeNewCol()];
  }

  function removeNewColumn(id: string) {
    newColumns = newColumns.filter((c) => c.id !== id);
  }

  function moveNewColumn(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= newColumns.length) return;
    const copy = [...newColumns];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    newColumns = copy;
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (validationError || !previewSql || submitting) return;
    submitting = true;
    errorMsg = "";
    try {
      const sqlToRun =
        mode === "alter" && previewSql.includes("\n")
          ? `BEGIN TRANSACTION;\n${previewSql}\nCOMMIT;`
          : previewSql;
      try {
        await client.execSql(sqlToRun);
      } catch (err) {
        if (mode === "alter" && previewSql.includes("\n")) {
          try {
            await client.execSql("ROLLBACK;");
          } catch {
            // ignore rollback error
          }
        }
        throw err;
      }
      onApplied(tableName.trim(), mode === "create");
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      submitting = false;
    }
  }

  let pkCount = $derived(newColumns.filter((c) => c.pk && c.name.trim() !== "").length);
</script>

<div class="designer-backdrop" role="presentation" onclick={onClose}>
  <div
    class="designer-modal"
    role="dialog"
    aria-modal="true"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => {
      if (e.key === "Escape") onClose();
    }}
  >
    <div class="designer-header">
      <div class="designer-title">
        <Icon name="table" size={16} />
        <h3>
          {mode === "create"
            ? t("sqlite.designer.createTitle")
            : t("sqlite.designer.alterTitle", { name: table?.name ?? "" })}
        </h3>
      </div>
      <button type="button" class="icon-close" onclick={onClose} aria-label={t("common.cancel")}>
        <Icon name="x" size={16} />
      </button>
    </div>

    <form class="designer-form" onsubmit={handleSubmit}>
      <div class="designer-body">
        {#if errorMsg}
          <div class="designer-error">{errorMsg}</div>
        {/if}

        <div class="name-field">
          <label for="tbl-name-input">{t("sqlite.designer.tableName")}</label>
          <input
            id="tbl-name-input"
            type="text"
            bind:value={tableName}
            placeholder="users"
            spellcheck="false"
            required
          />
        </div>

        {#if mode === "alter"}
          <div class="section-block">
            <div class="section-head">
              <span>{t("sqlite.designer.existingCols")} ({existingColumns.length})</span>
              <span class="section-hint">{t("sqlite.designer.alterHint")}</span>
            </div>
            <div class="col-table-wrap">
              <table class="col-editor-table">
                <thead>
                  <tr>
                    <th>{t("sqlite.schema.name")}</th>
                    <th>{t("sqlite.schema.type")}</th>
                    <th>{t("sqlite.designer.constraints")}</th>
                    <th class="col-act"></th>
                  </tr>
                </thead>
                <tbody>
                  {#each existingColumns as col (col.originalName)}
                    <tr class:row-dropped={col.dropped}>
                      <td>
                        <input
                          type="text"
                          class="cell-input"
                          bind:value={col.name}
                          disabled={col.dropped}
                          spellcheck="false"
                        />
                      </td>
                      <td class="mono muted">{col.type}</td>
                      <td>
                        <div class="badge-row">
                          {#if col.pk > 0}<span class="mini-tag pk">PK</span>{/if}
                          {#if col.notnull}<span class="mini-tag nn">NOT NULL</span>{/if}
                          {#if col.defaultValue !== null}
                            <span class="mini-tag def">DEF: {col.defaultValue}</span>
                          {/if}
                          {#if col.pk === 0 && !col.notnull && col.defaultValue === null}
                            <span class="muted">—</span>
                          {/if}
                        </div>
                      </td>
                      <td class="col-act">
                        <button
                          type="button"
                          class="row-icon-btn"
                          class:danger={!col.dropped}
                          onclick={() => (col.dropped = !col.dropped)}
                          title={col.dropped ? t("sqlite.designer.undoDrop") : t("sqlite.designer.dropCol")}
                        >
                          <Icon name={col.dropped ? "undo" : "trash"} size={13} />
                        </button>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          </div>
        {/if}

        <div class="section-block">
          <div class="section-head">
            <span>
              {mode === "create" ? t("sqlite.tree.columns") : t("sqlite.designer.newCols")}
              ({newColumns.length})
            </span>
            <button type="button" class="btn btn-sm" onclick={addNewColumn}>
              <Icon name="plus" size={13} />
              <span>{t("sqlite.designer.addCol")}</span>
            </button>
          </div>

          {#if newColumns.length > 0}
            <div class="col-table-wrap">
              <table class="col-editor-table">
                <thead>
                  <tr>
                    <th>{t("sqlite.schema.name")}</th>
                    <th>{t("sqlite.schema.type")}</th>
                    {#if mode === "create"}
                      <th class="chk-col" title="PRIMARY KEY">PK</th>
                      <th class="chk-col" title="AUTOINCREMENT">AI</th>
                    {/if}
                    <th class="chk-col" title="NOT NULL">NN</th>
                    {#if mode === "create"}
                      <th class="chk-col" title="UNIQUE">UQ</th>
                    {/if}
                    <th>{t("sqlite.schema.default")}</th>
                    <th class="col-act"></th>
                  </tr>
                </thead>
                <tbody>
                  {#each newColumns as col, idx (col.id)}
                    {@const canAi =
                      mode === "create" &&
                      col.pk &&
                      pkCount === 1 &&
                      col.type.trim().toUpperCase() === "INTEGER"}
                    <tr>
                      <td>
                        <input
                          type="text"
                          class="cell-input"
                          bind:value={col.name}
                          placeholder="column_name"
                          spellcheck="false"
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          class="cell-input type-input"
                          list="sqlite-common-types"
                          bind:value={col.type}
                          spellcheck="false"
                        />
                      </td>
                      {#if mode === "create"}
                        <td class="chk-col">
                          <input
                            type="checkbox"
                            bind:checked={col.pk}
                            onchange={() => {
                              if (!col.pk) col.autoincrement = false;
                            }}
                          />
                        </td>
                        <td class="chk-col">
                          <input
                            type="checkbox"
                            bind:checked={col.autoincrement}
                            disabled={!canAi}
                          />
                        </td>
                      {/if}
                      <td class="chk-col">
                        <input type="checkbox" bind:checked={col.notnull} />
                      </td>
                      {#if mode === "create"}
                        <td class="chk-col">
                          <input type="checkbox" bind:checked={col.unique} disabled={col.pk} />
                        </td>
                      {/if}
                      <td>
                        <input
                          type="text"
                          class="cell-input"
                          bind:value={col.defaultValue}
                          placeholder="0 / 'abc' / (datetime('now'))"
                          spellcheck="false"
                        />
                      </td>
                      <td class="col-act">
                        <div class="act-group">
                          {#if mode === "create"}
                            <button
                              type="button"
                              class="row-icon-btn"
                              disabled={idx === 0}
                              onclick={() => moveNewColumn(idx, -1)}
                              title="Up"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              class="row-icon-btn"
                              disabled={idx === newColumns.length - 1}
                              onclick={() => moveNewColumn(idx, 1)}
                              title="Down"
                            >
                              ↓
                            </button>
                          {/if}
                          <button
                            type="button"
                            class="row-icon-btn danger"
                            onclick={() => removeNewColumn(col.id)}
                            title={t("common.delete")}
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {:else if mode === "alter"}
            <div class="empty-new-cols">{t("sqlite.designer.noNewCols")}</div>
          {/if}
        </div>

        <datalist id="sqlite-common-types">
          {#each COMMON_TYPES as tp}
            <option value={tp}></option>
          {/each}
        </datalist>

        <div class="section-block">
          <div class="section-head">
            <span>{t("sqlite.designer.sqlPreview")}</span>
          </div>
          <pre class="sql-preview">{previewSql || `-- ${validationError || t("sqlite.designer.errNoChanges")}`}</pre>
        </div>
      </div>

      <div class="designer-footer">
        <span class="footer-validation">
          {#if validationError}
            {validationError}
          {/if}
        </span>
        <div class="footer-btns">
          <button type="button" class="btn btn-sm" onclick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            class="btn btn-sm btn-primary"
            disabled={!!validationError || !previewSql || submitting}
          >
            <Icon name="check" size={14} />
            <span>
              {mode === "create"
                ? t("sqlite.designer.createBtn")
                : t("sqlite.designer.applyAlterBtn")}
            </span>
          </button>
        </div>
      </div>
    </form>
  </div>
</div>

<style>
  .designer-backdrop {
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

  .designer-modal {
    width: 100%;
    max-width: 780px;
    max-height: 88dvh;
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }

  .designer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .designer-title {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text);
  }

  .designer-title h3 {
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

  .designer-form {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
    overflow: hidden;
  }

  .designer-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .designer-error {
    padding: 9px 12px;
    border-radius: var(--radius-sm);
    background: var(--danger-soft);
    border: 1px solid var(--danger);
    color: var(--danger);
    font-size: 12.5px;
    font-family: var(--font-mono);
    white-space: pre-wrap;
  }

  .name-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .name-field label {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .name-field input {
    max-width: 340px;
    padding: 7px 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 13px;
  }

  .name-field input:focus {
    outline: none;
    border-color: var(--primary);
  }

  .section-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-secondary);
    flex-wrap: wrap;
  }

  .section-hint {
    font-weight: 400;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .col-table-wrap {
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .col-editor-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }

  .col-editor-table th {
    text-align: left;
    padding: 6px 8px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-weight: 600;
    font-size: 11.5px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .col-editor-table td {
    padding: 5px 6px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }

  .col-editor-table tbody tr:last-child td {
    border-bottom: none;
  }

  .row-dropped td {
    opacity: 0.5;
    text-decoration: line-through;
    background: var(--danger-soft);
  }

  .cell-input {
    width: 100%;
    min-width: 110px;
    padding: 5px 7px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  .cell-input:focus {
    outline: none;
    border-color: var(--primary);
  }

  .type-input {
    min-width: 96px;
    width: 108px;
  }

  .chk-col {
    width: 36px;
    text-align: center !important;
  }

  .col-act {
    width: 78px;
    text-align: right;
  }

  .act-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .row-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
  }

  .row-icon-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text);
  }

  .row-icon-btn.danger:hover:not(:disabled) {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .row-icon-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .badge-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .mini-tag {
    font-family: var(--font-mono);
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 3px;
  }

  .mini-tag.pk {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .mini-tag.nn {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .mini-tag.def {
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .mono {
    font-family: var(--font-mono);
  }

  .muted {
    color: var(--text-muted);
  }

  .empty-new-cols {
    padding: 10px 12px;
    border: 1px dashed var(--border);
    border-radius: var(--radius-sm);
    font-size: 12px;
    color: var(--text-muted);
    text-align: center;
  }

  .sql-preview {
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    border: 1px solid var(--border);
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.5;
    max-height: 140px;
    overflow: auto;
    white-space: pre-wrap;
    color: var(--text);
  }

  .designer-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 16px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .footer-validation {
    font-size: 12px;
    color: var(--warning);
  }

  .footer-btns {
    display: flex;
    align-items: center;
    gap: 8px;
  }
</style>

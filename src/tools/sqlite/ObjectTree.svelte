<script lang="ts">
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import type { DatabaseSchema, IndexInfo, TableInfo, TriggerInfo } from "./types";

  interface Props {
    schema: DatabaseSchema;
    selectedObjectKey: string | null;
    onSelectTable: (table: TableInfo, initialSubTab?: "data" | "schema" | "ddl") => void;
    onSelectDdlObject: (kind: "index" | "trigger", name: string, sql: string | null, tableName: string) => void;
    onQueryTable: (tableName: string) => void;
    onCreateTable: () => void;
    onAlterTable: (table: TableInfo) => void;
    onRefresh: () => void;
    refreshing?: boolean;
  }

  let {
    schema,
    selectedObjectKey,
    onSelectTable,
    onSelectDdlObject,
    onQueryTable,
    onCreateTable,
    onAlterTable,
    onRefresh,
    refreshing = false,
  }: Props = $props();

  let search = $state("");
  let expandedGroups = $state<Record<string, boolean>>({
    tables: true,
    views: true,
    indexes: false,
    triggers: false,
  });
  let expandedTables = $state<Record<string, boolean>>({});
  let expandedSubNodes = $state<Record<string, boolean>>({});

  let needle = $derived(search.trim().toLowerCase());

  let filteredTables = $derived(
    needle
      ? schema.tables.filter(
          (tbl) =>
            tbl.name.toLowerCase().includes(needle) ||
            tbl.columns.some((c) => c.name.toLowerCase().includes(needle)),
        )
      : schema.tables,
  );

  let filteredViews = $derived(
    needle
      ? schema.views.filter(
          (v) =>
            v.name.toLowerCase().includes(needle) ||
            v.columns.some((c) => c.name.toLowerCase().includes(needle)),
        )
      : schema.views,
  );

  let filteredIndexes = $derived(
    needle
      ? schema.indexes.filter(
          (i) => i.name.toLowerCase().includes(needle) || i.tableName.toLowerCase().includes(needle),
        )
      : schema.indexes,
  );

  let filteredTriggers = $derived(
    needle
      ? schema.triggers.filter(
          (tr) => tr.name.toLowerCase().includes(needle) || tr.tableName.toLowerCase().includes(needle),
        )
      : schema.triggers,
  );

  function toggleGroup(key: string) {
    expandedGroups = { ...expandedGroups, [key]: !expandedGroups[key] };
  }

  function toggleTable(key: string) {
    const next = !expandedTables[key];
    expandedTables = { ...expandedTables, [key]: next };
    if (next && expandedSubNodes[`${key}:cols`] === undefined) {
      expandedSubNodes = { ...expandedSubNodes, [`${key}:cols`]: true };
    }
  }

  function toggleSub(key: string) {
    expandedSubNodes = { ...expandedSubNodes, [key]: !expandedSubNodes[key] };
  }

  function isFkColumn(tbl: TableInfo, colName: string): boolean {
    return tbl.foreignKeys.some((fk) => fk.from === colName);
  }
</script>

<div class="tree-pane">
  <div class="tree-header">
    <div class="tree-db-title" title={schema.info.name}>
      <Icon name="database" size={15} />
      <span class="tree-db-name">{schema.info.name}</span>
      <span
        class="storage-pill"
        class:opfs={schema.info.storageMode === "opfs"}
        class:mem={schema.info.storageMode === "memory"}
      >
        {schema.info.storageMode === "opfs" ? "OPFS" : t("sqlite.badge.memoryShort")}
      </span>
    </div>
    <button
      type="button"
      class="icon-action"
      onclick={onRefresh}
      disabled={refreshing}
      title={t("sqlite.refreshSchema")}
      aria-label={t("sqlite.refreshSchema")}
    >
      <Icon name="refresh" size={14} class={refreshing ? "spin" : ""} />
    </button>
  </div>

  <div class="tree-search">
    <Icon name="search" size={13} />
    <input
      type="text"
      bind:value={search}
      placeholder={t("sqlite.tree.filterPlaceholder")}
      aria-label={t("sqlite.tree.filterPlaceholder")}
    />
    {#if search}
      <button type="button" class="clear-search" onclick={() => (search = "")} aria-label={t("common.clear")}>
        <Icon name="x" size={12} />
      </button>
    {/if}
  </div>

  <div class="tree-scroll" role="tree" aria-label={t("sqlite.tree.navigator")}>
    <!-- TABLES -->
    <div class="tree-group">
      <div class="group-header-row">
        <button type="button" class="tree-row group-row" onclick={() => toggleGroup("tables")}>
          <Icon name={expandedGroups.tables ? "chevron-down" : "chevron-right"} size={13} />
          <Icon name="folder" size={14} class="folder-icon" />
          <span class="row-label">{t("sqlite.tree.tables")}</span>
          <span class="count-badge">{filteredTables.length}</span>
        </button>
        <button
          type="button"
          class="group-add-btn"
          onclick={onCreateTable}
          title={t("sqlite.designer.createTitle")}
          aria-label={t("sqlite.designer.createTitle")}
        >
          <Icon name="plus" size={13} />
        </button>
      </div>

      {#if expandedGroups.tables}
        {#if filteredTables.length === 0}
          <div class="tree-empty">{t("sqlite.tree.empty")}</div>
        {:else}
          {#each filteredTables as tbl (tbl.name)}
            {@const tblKey = `table:${tbl.name}`}
            {@const isOpen = !!expandedTables[tblKey]}
            {@const isSelected = selectedObjectKey === tblKey}
            <div class="tree-branch">
              <div class="tree-row item-row" class:selected={isSelected}>
                <button
                  type="button"
                  class="twisty"
                  onclick={() => toggleTable(tblKey)}
                  aria-label="Toggle table details"
                >
                  <Icon name={isOpen ? "chevron-down" : "chevron-right"} size={12} />
                </button>
                <button
                  type="button"
                  class="item-main"
                  onclick={() => onSelectTable(tbl, "data")}
                  title={`${tbl.name}${tbl.rowCount !== null ? ` (${tbl.rowCount})` : ""}`}
                >
                  <Icon name="table" size={13} class="table-icon" />
                  <span class="row-label">{tbl.name}</span>
                  {#if tbl.rowCount !== null}
                    <span class="row-meta">{tbl.rowCount}</span>
                  {/if}
                </button>
                <div class="item-hover-actions">
                  <button
                    type="button"
                    class="mini-btn"
                    title={t("sqlite.designer.alterBtn")}
                    onclick={() => onAlterTable(tbl)}
                  >
                    <Icon name="pencil" size={11} />
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    title={t("sqlite.tree.viewSchema")}
                    onclick={() => onSelectTable(tbl, "schema")}
                  >
                    <Icon name="columns" size={12} />
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    title={t("sqlite.tree.newSelect")}
                    onclick={() => onQueryTable(tbl.name)}
                  >
                    <Icon name="play" size={11} />
                  </button>
                </div>
              </div>

              {#if isOpen}
                <div class="tree-children">
                  <!-- Columns -->
                  <button
                    type="button"
                    class="tree-row sub-group-row"
                    onclick={() => toggleSub(`${tblKey}:cols`)}
                  >
                    <Icon
                      name={expandedSubNodes[`${tblKey}:cols`] ? "chevron-down" : "chevron-right"}
                      size={11}
                    />
                    <span class="sub-label">{t("sqlite.tree.columns")}</span>
                    <span class="count-badge">{tbl.columns.length}</span>
                  </button>
                  {#if expandedSubNodes[`${tblKey}:cols`]}
                    {#each tbl.columns as col (col.name)}
                      <div class="tree-row leaf-row" title={`${col.name} ${col.type}${col.notnull ? " NOT NULL" : ""}`}>
                        {#if col.pk > 0}
                          <span class="col-icon pk" title="PRIMARY KEY"><Icon name="key" size={11} /></span>
                        {:else if isFkColumn(tbl, col.name)}
                          <span class="col-icon fk" title="FOREIGN KEY"><Icon name="link" size={11} /></span>
                        {:else}
                          <span class="col-dot"></span>
                        {/if}
                        <span class="col-name">{col.name}</span>
                        <span class="col-type">{col.type || "ANY"}</span>
                      </div>
                    {/each}
                  {/if}

                  <!-- Table Indexes -->
                  {#if tbl.indexes.length > 0}
                    <button
                      type="button"
                      class="tree-row sub-group-row"
                      onclick={() => toggleSub(`${tblKey}:idx`)}
                    >
                      <Icon
                        name={expandedSubNodes[`${tblKey}:idx`] ? "chevron-down" : "chevron-right"}
                        size={11}
                      />
                      <span class="sub-label">{t("sqlite.tree.indexes")}</span>
                      <span class="count-badge">{tbl.indexes.length}</span>
                    </button>
                    {#if expandedSubNodes[`${tblKey}:idx`]}
                      {#each tbl.indexes as idx (idx.name)}
                        <button
                          type="button"
                          class="tree-row leaf-row clickable"
                          onclick={() => onSelectTable(tbl, "schema")}
                          title={`${idx.name} (${idx.columns.join(", ")})`}
                        >
                          <Icon name="layers" size={11} class="idx-icon" />
                          <span class="col-name">{idx.name}</span>
                          {#if idx.unique}<span class="col-type">UQ</span>{/if}
                        </button>
                      {/each}
                    {/if}
                  {/if}

                  <!-- Table Foreign Keys -->
                  {#if tbl.foreignKeys.length > 0}
                    <button
                      type="button"
                      class="tree-row sub-group-row"
                      onclick={() => toggleSub(`${tblKey}:fk`)}
                    >
                      <Icon
                        name={expandedSubNodes[`${tblKey}:fk`] ? "chevron-down" : "chevron-right"}
                        size={11}
                      />
                      <span class="sub-label">{t("sqlite.tree.foreignKeys")}</span>
                      <span class="count-badge">{tbl.foreignKeys.length}</span>
                    </button>
                    {#if expandedSubNodes[`${tblKey}:fk`]}
                      {#each tbl.foreignKeys as fk (`${fk.id}-${fk.seq}`)}
                        <button
                          type="button"
                          class="tree-row leaf-row clickable"
                          onclick={() => onSelectTable(tbl, "schema")}
                          title={`${fk.from} → ${fk.table}.${fk.to}`}
                        >
                          <Icon name="link" size={11} class="fk-icon" />
                          <span class="col-name">{fk.from} → {fk.table}</span>
                        </button>
                      {/each}
                    {/if}
                  {/if}

                  <!-- Table Triggers -->
                  {#if tbl.triggers.length > 0}
                    <button
                      type="button"
                      class="tree-row sub-group-row"
                      onclick={() => toggleSub(`${tblKey}:trg`)}
                    >
                      <Icon
                        name={expandedSubNodes[`${tblKey}:trg`] ? "chevron-down" : "chevron-right"}
                        size={11}
                      />
                      <span class="sub-label">{t("sqlite.tree.triggers")}</span>
                      <span class="count-badge">{tbl.triggers.length}</span>
                    </button>
                    {#if expandedSubNodes[`${tblKey}:trg`]}
                      {#each tbl.triggers as trg (trg.name)}
                        <button
                          type="button"
                          class="tree-row leaf-row clickable"
                          onclick={() => onSelectDdlObject("trigger", trg.name, trg.sql, trg.tableName)}
                          title={trg.name}
                        >
                          <Icon name="zap" size={11} class="trg-icon" />
                          <span class="col-name">{trg.name}</span>
                        </button>
                      {/each}
                    {/if}
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      {/if}
    </div>

    <!-- VIEWS -->
    <div class="tree-group">
      <button type="button" class="tree-row group-row" onclick={() => toggleGroup("views")}>
        <Icon name={expandedGroups.views ? "chevron-down" : "chevron-right"} size={13} />
        <Icon name="eye" size={14} class="view-icon" />
        <span class="row-label">{t("sqlite.tree.views")}</span>
        <span class="count-badge">{filteredViews.length}</span>
      </button>

      {#if expandedGroups.views}
        {#if filteredViews.length === 0}
          <div class="tree-empty">{t("sqlite.tree.empty")}</div>
        {:else}
          {#each filteredViews as view (view.name)}
            {@const viewKey = `view:${view.name}`}
            {@const isOpen = !!expandedTables[viewKey]}
            {@const isSelected = selectedObjectKey === viewKey}
            <div class="tree-branch">
              <div class="tree-row item-row" class:selected={isSelected}>
                <button
                  type="button"
                  class="twisty"
                  onclick={() => toggleTable(viewKey)}
                  aria-label="Toggle view columns"
                >
                  <Icon name={isOpen ? "chevron-down" : "chevron-right"} size={12} />
                </button>
                <button
                  type="button"
                  class="item-main"
                  onclick={() => onSelectTable(view, "data")}
                  title={view.name}
                >
                  <Icon name="eye" size={13} class="view-icon" />
                  <span class="row-label">{view.name}</span>
                </button>
                <div class="item-hover-actions">
                  <button
                    type="button"
                    class="mini-btn"
                    title={t("sqlite.tree.viewSchema")}
                    onclick={() => onSelectTable(view, "schema")}
                  >
                    <Icon name="columns" size={12} />
                  </button>
                  <button
                    type="button"
                    class="mini-btn"
                    title={t("sqlite.tree.newSelect")}
                    onclick={() => onQueryTable(view.name)}
                  >
                    <Icon name="play" size={11} />
                  </button>
                </div>
              </div>

              {#if isOpen}
                <div class="tree-children">
                  {#each view.columns as col (col.name)}
                    <div class="tree-row leaf-row" title={`${col.name} ${col.type}`}>
                      <span class="col-dot"></span>
                      <span class="col-name">{col.name}</span>
                      <span class="col-type">{col.type || "ANY"}</span>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      {/if}
    </div>

    <!-- INDEXES -->
    <div class="tree-group">
      <button type="button" class="tree-row group-row" onclick={() => toggleGroup("indexes")}>
        <Icon name={expandedGroups.indexes ? "chevron-down" : "chevron-right"} size={13} />
        <Icon name="layers" size={14} class="idx-icon" />
        <span class="row-label">{t("sqlite.tree.indexes")}</span>
        <span class="count-badge">{filteredIndexes.length}</span>
      </button>
      {#if expandedGroups.indexes}
        {#if filteredIndexes.length === 0}
          <div class="tree-empty">{t("sqlite.tree.empty")}</div>
        {:else}
          {#each filteredIndexes as idx (idx.name)}
            {@const idxKey = `index:${idx.name}`}
            <button
              type="button"
              class="tree-row item-row flat-item"
              class:selected={selectedObjectKey === idxKey}
              onclick={() => onSelectDdlObject("index", idx.name, idx.sql, idx.tableName)}
              title={`${idx.name} ON ${idx.tableName} (${idx.columns.join(", ")})`}
            >
              <Icon name="layers" size={12} class="idx-icon" />
              <span class="row-label">{idx.name}</span>
              <span class="row-meta">{idx.tableName}</span>
            </button>
          {/each}
        {/if}
      {/if}
    </div>

    <!-- TRIGGERS -->
    <div class="tree-group">
      <button type="button" class="tree-row group-row" onclick={() => toggleGroup("triggers")}>
        <Icon name={expandedGroups.triggers ? "chevron-down" : "chevron-right"} size={13} />
        <Icon name="zap" size={14} class="trg-icon" />
        <span class="row-label">{t("sqlite.tree.triggers")}</span>
        <span class="count-badge">{filteredTriggers.length}</span>
      </button>
      {#if expandedGroups.triggers}
        {#if filteredTriggers.length === 0}
          <div class="tree-empty">{t("sqlite.tree.empty")}</div>
        {:else}
          {#each filteredTriggers as trg (trg.name)}
            {@const trgKey = `trigger:${trg.name}`}
            <button
              type="button"
              class="tree-row item-row flat-item"
              class:selected={selectedObjectKey === trgKey}
              onclick={() => onSelectDdlObject("trigger", trg.name, trg.sql, trg.tableName)}
              title={`${trg.name} ON ${trg.tableName}`}
            >
              <Icon name="zap" size={12} class="trg-icon" />
              <span class="row-label">{trg.name}</span>
              <span class="row-meta">{trg.tableName}</span>
            </button>
          {/each}
        {/if}
      {/if}
    </div>
  </div>

  <div class="tree-footer">
    <span>{formatByteSize(schema.info.sizeBytes)}</span>
    <span>·</span>
    <span>{schema.info.encoding}</span>
    <span>·</span>
    <span>SQLite {schema.info.sqliteVersion}</span>
  </div>
</div>

<style>
  .tree-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-elevated);
    user-select: none;
  }

  .tree-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .tree-db-title {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    color: var(--text);
    font-weight: 600;
    font-size: 12.5px;
  }

  .tree-db-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .storage-pill {
    flex-shrink: 0;
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .storage-pill.opfs {
    background: var(--success-soft);
    color: var(--success);
  }

  .storage-pill.mem {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .icon-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .icon-action:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .tree-search {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    color: var(--text-muted);
  }

  .tree-search input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    font-size: 12.5px;
    color: var(--text);
    outline: none;
  }

  .clear-search {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 2px;
    border-radius: 4px;
  }

  .clear-search:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .tree-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 4px;
  }

  .tree-group {
    margin-bottom: 4px;
  }

  .tree-row {
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    border: none;
    background: transparent;
    color: var(--text);
    text-align: left;
    border-radius: 5px;
    font-size: 12.5px;
    line-height: 1.3;
  }

  .group-header-row {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .group-header-row .group-row {
    flex: 1;
    min-width: 0;
  }

  .group-add-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .group-add-btn:hover {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .group-row {
    padding: 5px 6px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .group-row:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .item-row {
    padding: 2px 4px 2px 12px;
    position: relative;
  }

  .flat-item {
    padding: 4px 8px 4px 24px;
  }

  .item-row:hover {
    background: var(--bg-subtle);
  }

  .item-row.selected {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .twisty {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 22px;
    border: none;
    background: transparent;
    color: var(--text-muted);
    flex-shrink: 0;
    border-radius: 4px;
    padding: 0;
  }

  .twisty:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .item-main {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 3px 2px;
  }

  .row-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count-badge,
  .row-meta {
    flex-shrink: 0;
    font-size: 11px;
    font-family: var(--font-mono);
    color: var(--text-muted);
  }

  .count-badge {
    padding: 0 5px;
    border-radius: 999px;
    background: var(--bg-subtle);
  }

  .item-hover-actions {
    display: none;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .item-row:hover .item-hover-actions,
  .item-row.selected .item-hover-actions {
    display: flex;
  }

  .mini-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    padding: 0;
  }

  .mini-btn:hover {
    background: var(--bg-hover);
    color: var(--primary);
  }

  .tree-children {
    padding-left: 22px;
  }

  .sub-group-row {
    padding: 3px 6px;
    font-size: 11.5px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .sub-group-row:hover {
    background: var(--bg-subtle);
    color: var(--text-secondary);
  }

  .sub-label {
    flex: 1;
  }

  .leaf-row {
    padding: 2.5px 6px 2.5px 18px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .leaf-row.clickable:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .col-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    flex-shrink: 0;
  }

  .col-icon.pk {
    color: var(--warning);
  }

  .col-icon.fk {
    color: var(--primary);
  }

  .col-dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--border-strong);
    margin: 0 4.5px;
    flex-shrink: 0;
  }

  .col-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: 11.5px;
  }

  .col-type {
    flex-shrink: 0;
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--text-muted);
    text-transform: uppercase;
  }

  .tree-empty {
    padding: 4px 28px;
    font-size: 11.5px;
    color: var(--text-muted);
    font-style: italic;
  }

  .tree-footer {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    border-top: 1px solid var(--border);
    font-size: 11px;
    font-family: var(--font-mono);
    color: var(--text-muted);
    background: var(--bg-subtle);
    overflow: hidden;
    white-space: nowrap;
  }

  :global(.folder-icon) {
    color: var(--warning);
    flex-shrink: 0;
  }

  :global(.table-icon) {
    color: var(--primary);
    flex-shrink: 0;
  }

  :global(.view-icon) {
    color: #8b5cf6;
    flex-shrink: 0;
  }

  :global(.idx-icon) {
    color: var(--success);
    flex-shrink: 0;
  }

  :global(.trg-icon) {
    color: #f59e0b;
    flex-shrink: 0;
  }

  :global(.fk-icon) {
    color: var(--primary);
    flex-shrink: 0;
  }

  :global(.spin) {
    animation: sqlite-spin 0.8s linear infinite;
  }

  @keyframes sqlite-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>

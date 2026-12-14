<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import ObjectTree from "./ObjectTree.svelte";
  import ObjectViewer from "./ObjectViewer.svelte";
  import SqlConsole from "./SqlConsole.svelte";
  import TableDesignerModal from "./TableDesignerModal.svelte";
  import CsvImportModal from "./CsvImportModal.svelte";
  import {
    getLastOpfsPath,
    setLastOpfsPath,
    SqliteClient,
    triggerDownload,
  } from "./sqlite-client";
  import type {
    DatabaseSchema,
    ImportRowsResult,
    OpfsDbEntry,
    QueryHistoryItem,
    TableInfo,
  } from "./types";

  type WorkspaceTab =
    | { id: string; kind: "sql"; title: string; sql: string }
    | { id: string; kind: "object"; objectType: "table" | "view"; objectName: string; subTab: "data" | "schema" | "ddl" }
    | { id: string; kind: "ddl"; objectType: "index" | "trigger"; objectName: string; tableName: string; sql: string | null };

  let fileInputEl = $state<HTMLInputElement | null>(null);
  let workbenchEl = $state<HTMLDivElement | null>(null);

  let client = $state<SqliteClient | null>(null);
  let initializing = $state(true);
  let busy = $state(false);
  let refreshing = $state(false);
  let isDragging = $state(false);

  let sqliteVersion = $state("");
  let opfsAvailable = $state(false);
  let opfsError = $state("");
  let savedDatabases = $state<OpfsDbEntry[]>([]);
  let schema = $state<DatabaseSchema | null>(null);

  let errorMsg = $state("");
  let statusMsg = $state("");
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  let newMenuOpen = $state(false);
  let opfsMenuOpen = $state(false);
  let leftPaneWidth = $state(265);

  let tabs = $state<WorkspaceTab[]>([]);
  let activeTabId = $state<string>("");
  let sqlTabCounter = $state(1);
  let queryHistory = $state<QueryHistoryItem[]>([]);
  let dataRefreshToken = $state(0);
  let designerState = $state<{ mode: "create" | "alter"; table: TableInfo | null } | null>(null);
  let csvImportTarget = $state<{ open: boolean; tableName: string | null }>({
    open: false,
    tableName: null,
  });

  let activeTab = $derived(tabs.find((tab) => tab.id === activeTabId) ?? null);

  let selectedObjectKey = $derived.by(() => {
    if (!activeTab) return null;
    if (activeTab.kind === "object") return `${activeTab.objectType}:${activeTab.objectName}`;
    if (activeTab.kind === "ddl") return `${activeTab.objectType}:${activeTab.objectName}`;
    return null;
  });

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 3500);
  }

  function resetTabsForNewDb(nextSchema: DatabaseSchema) {
    const firstTable = nextSchema.tables[0];
    const defaultSql = firstTable
      ? `SELECT * FROM "${firstTable.name.replaceAll('"', '""')}" LIMIT 100;`
      : "SELECT sqlite_version() AS version;";
    sqlTabCounter = 1;
    const sqlTab: WorkspaceTab = {
      id: "sql-1",
      kind: "sql",
      title: `${t("sqlite.tab.sql")} 1`,
      sql: defaultSql,
    };
    if (firstTable) {
      const objTab: WorkspaceTab = {
        id: `obj:table:${firstTable.name}`,
        kind: "object",
        objectType: "table",
        objectName: firstTable.name,
        subTab: "data",
      };
      tabs = [sqlTab, objTab];
      activeTabId = objTab.id;
    } else {
      tabs = [sqlTab];
      activeTabId = sqlTab.id;
    }
    queryHistory = [];
    dataRefreshToken += 1;
  }

  async function refreshSavedList() {
    if (!client) return;
    try {
      savedDatabases = await client.listOpfs();
    } catch {
      // ignore
    }
  }

  async function refreshSchema() {
    if (!client || !schema) return;
    refreshing = true;
    try {
      const next = await client.getSchema();
      schema = next;
      dataRefreshToken += 1;
      await refreshSavedList();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      refreshing = false;
    }
  }

  onMount(async () => {
    client = new SqliteClient();
    try {
      const info = await client.init();
      sqliteVersion = info.sqliteVersion;
      opfsAvailable = info.opfsAvailable;
      opfsError = info.opfsError ?? "";
      savedDatabases = info.savedDatabases;

      // Auto-reopen last opened OPFS database if it still exists
      const lastPath = getLastOpfsPath();
      if (opfsAvailable && lastPath && savedDatabases.some((d) => d.opfsPath === lastPath)) {
        const opened = await client.openOpfs(lastPath);
        schema = opened;
        resetTabsForNewDb(opened);
        await refreshSavedList();
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      initializing = false;
    }
  });

  onDestroy(() => {
    if (statusTimer) clearTimeout(statusTimer);
    client?.dispose();
    client = null;
  });

  async function handleFileSelected(file: File) {
    if (!client) return;
    busy = true;
    errorMsg = "";
    newMenuOpen = false;
    opfsMenuOpen = false;
    try {
      const buf = await file.arrayBuffer();
      const opened = await client.openFile(file.name, buf, opfsAvailable);
      schema = opened;
      setLastOpfsPath(opened.info.opfsPath);
      resetTabsForNewDb(opened);
      await refreshSavedList();
      flashStatus(
        opened.info.storageMode === "opfs"
          ? t("sqlite.status.openedOpfs", { name: opened.info.name })
          : t("sqlite.status.openedMem", { name: opened.info.name }),
      );
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) void handleFileSelected(file);
  }

  async function handleCreateDb(mode: "memory" | "opfs", sample: boolean) {
    if (!client) return;
    busy = true;
    errorMsg = "";
    newMenuOpen = false;
    opfsMenuOpen = false;
    try {
      const defaultName = sample ? "sample.db" : mode === "opfs" ? "local.db" : "memory.db";
      const opened =
        mode === "opfs" && opfsAvailable
          ? await client.createOpfs(defaultName, sample)
          : await client.createMemory(defaultName, sample);
      schema = opened;
      setLastOpfsPath(opened.info.opfsPath);
      resetTabsForNewDb(opened);
      await refreshSavedList();
      flashStatus(
        sample ? t("sqlite.status.createdSample") : t("sqlite.status.createdBlank"),
      );
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleOpenOpfs(opfsPath: string) {
    if (!client) return;
    busy = true;
    errorMsg = "";
    opfsMenuOpen = false;
    try {
      const opened = await client.openOpfs(opfsPath);
      schema = opened;
      setLastOpfsPath(opened.info.opfsPath);
      resetTabsForNewDb(opened);
      await refreshSavedList();
      flashStatus(t("sqlite.status.openedOpfs", { name: opened.info.name }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleSaveMemoryToOpfs() {
    if (!client || !schema || !opfsAvailable) return;
    busy = true;
    errorMsg = "";
    try {
      const opened = await client.saveMemoryToOpfs(schema.info.name || "database.db");
      schema = opened;
      setLastOpfsPath(opened.info.opfsPath);
      await refreshSavedList();
      flashStatus(t("sqlite.status.savedToOpfs", { name: opened.info.name }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  async function handleDeleteOpfs(opfsPath: string, e: MouseEvent) {
    e.stopPropagation();
    if (!client) return;
    try {
      const wasActive = schema?.info.opfsPath === opfsPath;
      savedDatabases = await client.deleteOpfs(opfsPath);
      if (wasActive) {
        schema = null;
        tabs = [];
        activeTabId = "";
        setLastOpfsPath(null);
      }
      flashStatus(t("sqlite.status.deletedOpfs"));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleExportDb() {
    if (!client || !schema) return;
    busy = true;
    errorMsg = "";
    try {
      const { name, buffer } = await client.exportDb();
      triggerDownload(new Blob([buffer], { type: "application/x-sqlite3" }), name);
      flashStatus(t("sqlite.status.exported", { name }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function addSqlTab(initialSql = "") {
    sqlTabCounter += 1;
    const id = `sql-${sqlTabCounter}`;
    tabs = [
      ...tabs,
      {
        id,
        kind: "sql",
        title: `${t("sqlite.tab.sql")} ${sqlTabCounter}`,
        sql: initialSql,
      },
    ];
    activeTabId = id;
  }

  function openTableTab(table: TableInfo, subTab: "data" | "schema" | "ddl" = "data") {
    const id = `obj:${table.type}:${table.name}`;
    const existing = tabs.find((tab) => tab.id === id);
    if (existing && existing.kind === "object") {
      tabs = tabs.map((tab) => (tab.id === id ? { ...tab, subTab } : tab));
      activeTabId = id;
    } else {
      tabs = [
        ...tabs,
        {
          id,
          kind: "object",
          objectType: table.type,
          objectName: table.name,
          subTab,
        },
      ];
      activeTabId = id;
    }
  }

  function openDdlTab(
    kind: "index" | "trigger",
    name: string,
    sql: string | null,
    tableName: string,
  ) {
    const id = `ddl:${kind}:${name}`;
    const existing = tabs.find((tab) => tab.id === id);
    if (!existing) {
      tabs = [
        ...tabs,
        {
          id,
          kind: "ddl",
          objectType: kind,
          objectName: name,
          tableName,
          sql,
        },
      ];
    }
    activeTabId = id;
  }

  function openCreateTable() {
    designerState = { mode: "create", table: null };
  }

  function openAlterTable(table: TableInfo) {
    designerState = { mode: "alter", table };
  }

  async function handleDesignerApplied(nextTableName: string, isCreate: boolean) {
    const prevName = designerState?.table?.name ?? null;
    designerState = null;
    await refreshSchema();
    if (!isCreate && prevName && prevName !== nextTableName) {
      const oldTabId = `obj:table:${prevName}`;
      const newTabId = `obj:table:${nextTableName}`;
      tabs = tabs.map((tab) =>
        tab.id === oldTabId && tab.kind === "object"
          ? { ...tab, id: newTabId, objectName: nextTableName }
          : tab,
      );
      if (activeTabId === oldTabId) {
        activeTabId = newTabId;
      }
    }
    const createdOrAltered = schema?.tables.find((tbl) => tbl.name === nextTableName);
    if (createdOrAltered) {
      openTableTab(createdOrAltered, "schema");
    }
    flashStatus(
      isCreate
        ? t("sqlite.designer.statusCreated", { name: nextTableName })
        : t("sqlite.designer.statusAltered", { name: nextTableName }),
    );
  }

  function openCsvImport(tableName: string | null = null) {
    csvImportTarget = { open: true, tableName };
  }

  async function handleCsvImported(
    tableName: string,
    result: ImportRowsResult,
    _createdNew: boolean,
  ) {
    csvImportTarget = { open: false, tableName: null };
    await refreshSchema();
    const targetTbl = schema?.tables.find((tbl) => tbl.name === tableName);
    if (targetTbl) {
      openTableTab(targetTbl, "data");
    }
    flashStatus(
      t("sqlite.csv.statusImported", {
        rows: result.insertedRows,
        name: tableName,
        ms: result.durationMs,
      }),
    );
  }

  function openQueryForTable(tableName: string) {
    addSqlTab(`SELECT * FROM "${tableName.replaceAll('"', '""')}" LIMIT 100;`);
  }

  function closeTab(id: string, e: MouseEvent) {
    e.stopPropagation();
    const idx = tabs.findIndex((tab) => tab.id === id);
    if (idx === -1) return;
    const next = tabs.filter((tab) => tab.id !== id);
    tabs = next;
    if (activeTabId === id) {
      activeTabId = next[Math.min(idx, next.length - 1)]?.id ?? "";
    }
  }

  function findTableInSchema(type: "table" | "view", name: string): TableInfo | null {
    if (!schema) return null;
    const list = type === "table" ? schema.tables : schema.views;
    return list.find((item) => item.name === name) ?? null;
  }

  function handleQueryExecuted(
    item: QueryHistoryItem,
    schemaChanged: boolean,
    dataMayHaveChanged: boolean,
  ) {
    queryHistory = [item, ...queryHistory].slice(0, 40);
    if (schemaChanged || dataMayHaveChanged) {
      void refreshSchema();
    }
  }

  function startPaneResize(e: PointerEvent) {
    e.preventDefault();
    const wb = workbenchEl;
    if (!wb) return;
    const rect = wb.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      const w = ev.clientX - rect.left;
      leftPaneWidth = Math.max(190, Math.min(480, w));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    isDragging = true;
  }

  function handleDragLeave(e: DragEvent) {
    if (e.currentTarget === e.target) {
      isDragging = false;
    }
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleFileSelected(file);
  }

  function handleWindowClick() {
    newMenuOpen = false;
    opfsMenuOpen = false;
  }
</script>

<svelte:window onclick={handleWindowClick} />

<div
  class="sqlite-studio"
  class:dragging={isDragging}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
  role="region"
  aria-label="SQLite Studio"
>
  <input
    bind:this={fileInputEl}
    type="file"
    accept=".db,.sqlite,.sqlite3,.s3db,.sl3,application/x-sqlite3,application/vnd.sqlite3"
    class="sr-only"
    onchange={handleFileInputChange}
  />

  <!-- TOP TOOLBAR -->
  <div class="studio-toolbar">
    <button
      type="button"
      class="btn btn-sm btn-primary"
      onclick={() => fileInputEl?.click()}
      disabled={initializing || busy}
    >
      <Icon name="folder-open" size={14} />
      <span>{t("sqlite.openFile")}</span>
    </button>

    <div class="menu-wrap">
      <button
        type="button"
        class="btn btn-sm"
        disabled={initializing || busy}
        onclick={(e) => {
          e.stopPropagation();
          newMenuOpen = !newMenuOpen;
          opfsMenuOpen = false;
        }}
      >
        <Icon name="plus" size={14} />
        <span>{t("sqlite.newDb")}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      {#if newMenuOpen}
        <div
          class="dropdown-panel"
          role="menu"
          tabindex="-1"
          onclick={(e) => e.stopPropagation()}
          onkeydown={(e) => {
            if (e.key === "Escape") newMenuOpen = false;
          }}
        >
          <button
            type="button"
            class="dropdown-item"
            onclick={() => void handleCreateDb("memory", true)}
          >
            <Icon name="sparkles" size={14} />
            <div>
              <div class="item-title">{t("sqlite.newSampleMem")}</div>
              <div class="item-sub">{t("sqlite.newSampleMemDesc")}</div>
            </div>
          </button>
          <button
            type="button"
            class="dropdown-item"
            onclick={() => void handleCreateDb("memory", false)}
          >
            <Icon name="database" size={14} />
            <div>
              <div class="item-title">{t("sqlite.newBlankMem")}</div>
              <div class="item-sub">{t("sqlite.newBlankMemDesc")}</div>
            </div>
          </button>
          {#if opfsAvailable}
            <div class="dropdown-sep"></div>
            <button
              type="button"
              class="dropdown-item"
              onclick={() => void handleCreateDb("opfs", true)}
            >
              <Icon name="hard-drive" size={14} />
              <div>
                <div class="item-title">{t("sqlite.newSampleOpfs")}</div>
                <div class="item-sub">{t("sqlite.newSampleOpfsDesc")}</div>
              </div>
            </button>
            <button
              type="button"
              class="dropdown-item"
              onclick={() => void handleCreateDb("opfs", false)}
            >
              <Icon name="hard-drive" size={14} />
              <div>
                <div class="item-title">{t("sqlite.newBlankOpfs")}</div>
                <div class="item-sub">{t("sqlite.newBlankOpfsDesc")}</div>
              </div>
            </button>
          {/if}
        </div>
      {/if}
    </div>

    {#if opfsAvailable}
      <div class="menu-wrap">
        <button
          type="button"
          class="btn btn-sm"
          disabled={initializing || busy}
          onclick={(e) => {
            e.stopPropagation();
            opfsMenuOpen = !opfsMenuOpen;
            newMenuOpen = false;
            if (opfsMenuOpen) void refreshSavedList();
          }}
        >
          <Icon name="hard-drive" size={14} />
          <span>{t("sqlite.opfsSaved")}</span>
          <span class="count-chip">{savedDatabases.length}</span>
        </button>
        {#if opfsMenuOpen}
          <div
            class="dropdown-panel opfs-panel"
            role="menu"
            tabindex="-1"
            onclick={(e) => e.stopPropagation()}
            onkeydown={(e) => {
              if (e.key === "Escape") opfsMenuOpen = false;
            }}
          >
            <div class="panel-head">{t("sqlite.opfsSavedTitle")}</div>
            {#if savedDatabases.length === 0}
              <div class="panel-empty">{t("sqlite.opfsEmpty")}</div>
            {:else}
              {#each savedDatabases as db (db.opfsPath)}
                <div class="opfs-row" class:active={db.active}>
                  <button
                    type="button"
                    class="opfs-open-btn"
                    onclick={() => void handleOpenOpfs(db.opfsPath)}
                  >
                    <Icon name="database" size={13} />
                    <span class="opfs-name">{db.name}</span>
                    <span class="opfs-size">{formatByteSize(db.sizeBytes)}</span>
                  </button>
                  <button
                    type="button"
                    class="opfs-del-btn"
                    onclick={(e) => void handleDeleteOpfs(db.opfsPath, e)}
                    title={t("common.delete")}
                  >
                    <Icon name="trash" size={12} />
                  </button>
                </div>
              {/each}
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    <div class="toolbar-spacer"></div>

    {#if schema}
      <button
        type="button"
        class="btn btn-sm"
        onclick={openCreateTable}
        disabled={busy}
      >
        <Icon name="plus" size={13} />
        <span>{t("sqlite.designer.createTitle")}</span>
      </button>

      <button
        type="button"
        class="btn btn-sm"
        onclick={() => openCsvImport(null)}
        disabled={busy}
      >
        <Icon name="upload" size={13} />
        <span>{t("sqlite.csv.importShort")}</span>
      </button>

      {#if schema.info.storageMode === "opfs"}
        <span class="status-pill opfs" title={t("sqlite.opfsAutoSaveTip")}>
          <Icon name="check" size={12} />
          <span>{t("sqlite.badge.opfsAutosaved")}</span>
        </span>
      {:else}
        <span class="status-pill mem" title={t("sqlite.memoryTip")}>
          <span>{t("sqlite.badge.memory")}</span>
        </span>
        {#if opfsAvailable}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => void handleSaveMemoryToOpfs()}
            disabled={busy}
          >
            <Icon name="save" size={13} />
            <span>{t("sqlite.saveToOpfs")}</span>
          </button>
        {/if}
      {/if}

      <button
        type="button"
        class="btn btn-sm"
        onclick={() => void handleExportDb()}
        disabled={busy}
      >
        <Icon name="download" size={14} />
        <span>{t("sqlite.exportDb")}</span>
      </button>
    {/if}
  </div>

  {#if errorMsg}
    <div class="banner-error">
      <span>{errorMsg}</span>
      <button type="button" class="banner-close" onclick={() => (errorMsg = "")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <!-- MAIN AREA -->
  {#if initializing}
    <div class="welcome-shell">
      <div class="spinner"></div>
      <p class="welcome-sub">{t("sqlite.loadingEngine")}</p>
    </div>
  {:else if !schema}
    <div class="welcome-shell">
      <div class="welcome-card">
        <div class="welcome-icon">
          <Icon name="database" size={32} />
        </div>
        <h2>{t("sqlite.welcome.title")}</h2>
        <p class="welcome-sub">{t("sqlite.welcome.desc")}</p>

        <div class="welcome-actions">
          <button type="button" class="btn btn-primary" onclick={() => fileInputEl?.click()}>
            <Icon name="folder-open" size={16} />
            <span>{t("sqlite.openFile")}</span>
          </button>
          <button
            type="button"
            class="btn"
            onclick={() => void handleCreateDb("memory", true)}
          >
            <Icon name="sparkles" size={16} />
            <span>{t("sqlite.newSampleMem")}</span>
          </button>
          <button
            type="button"
            class="btn"
            onclick={() => void handleCreateDb("memory", false)}
          >
            <Icon name="plus" size={16} />
            <span>{t("sqlite.newBlankMem")}</span>
          </button>
        </div>

        <p class="drop-hint">{t("sqlite.welcome.dropHint")}</p>

        {#if savedDatabases.length > 0}
          <div class="saved-box">
            <div class="saved-box-title">
              <Icon name="hard-drive" size={14} />
              <span>{t("sqlite.opfsSavedTitle")}</span>
            </div>
            <div class="saved-list">
              {#each savedDatabases as db (db.opfsPath)}
                <div class="saved-item">
                  <button
                    type="button"
                    class="saved-open"
                    onclick={() => void handleOpenOpfs(db.opfsPath)}
                  >
                    <Icon name="database" size={14} />
                    <span class="saved-name">{db.name}</span>
                    <span class="saved-size">{formatByteSize(db.sizeBytes)}</span>
                  </button>
                  <button
                    type="button"
                    class="opfs-del-btn"
                    onclick={(e) => void handleDeleteOpfs(db.opfsPath, e)}
                    title={t("common.delete")}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <div class="engine-meta">
          <span>SQLite WASM {sqliteVersion}</span>
          <span>·</span>
          <span>
            {opfsAvailable ? t("sqlite.opfsReady") : t("sqlite.opfsUnavailable")}
          </span>
        </div>
        {#if opfsError}
          <div class="opfs-warn">{opfsError}</div>
        {/if}
      </div>
    </div>
  {:else}
    <div class="workbench" bind:this={workbenchEl}>
      <aside class="nav-pane" style={`width: ${leftPaneWidth}px`}>
        <ObjectTree
          {schema}
          {selectedObjectKey}
          onSelectTable={openTableTab}
          onSelectDdlObject={openDdlTab}
          onQueryTable={openQueryForTable}
          onCreateTable={openCreateTable}
          onAlterTable={openAlterTable}
          onRefresh={() => void refreshSchema()}
          {refreshing}
        />
      </aside>

      <div
        class="v-splitter"
        role="separator"
        aria-orientation="vertical"
        onpointerdown={startPaneResize}
      ></div>

      <section class="workspace-pane">
        <!-- WORKSPACE TABS -->
        <div class="ws-tabbar">
          <div class="ws-tabs" role="tablist">
            {#each tabs as tab (tab.id)}
              <div
                class="ws-tab"
                class:active={activeTabId === tab.id}
                role="tab"
                aria-selected={activeTabId === tab.id}
                tabindex="0"
                onclick={() => (activeTabId = tab.id)}
                onkeydown={(e) => {
                  if (e.key === "Enter" || e.key === " ") activeTabId = tab.id;
                }}
              >
                <Icon
                  name={
                    tab.kind === "sql"
                      ? "code"
                      : tab.kind === "object"
                        ? tab.objectType === "view"
                          ? "eye"
                          : "table"
                        : tab.objectType === "trigger"
                          ? "zap"
                          : "layers"
                  }
                  size={13}
                />
                <span class="ws-tab-label">
                  {tab.kind === "sql" ? tab.title : tab.objectName}
                </span>
                <button
                  type="button"
                  class="ws-tab-close"
                  onclick={(e) => closeTab(tab.id, e)}
                  aria-label="Close tab"
                >
                  <Icon name="x" size={11} />
                </button>
              </div>
            {/each}
          </div>
          <button
            type="button"
            class="add-tab-btn"
            onclick={() => addSqlTab()}
            title={t("sqlite.tab.newSql")}
          >
            <Icon name="plus" size={14} />
            <span>SQL</span>
          </button>
        </div>

        <!-- TAB CONTENT -->
        <div class="ws-body">
          {#if !activeTab}
            <div class="empty-ws">
              <p>{t("sqlite.workspaceEmpty")}</p>
              <button type="button" class="btn btn-sm btn-primary" onclick={() => addSqlTab()}>
                <Icon name="plus" size={14} />
                <span>{t("sqlite.tab.newSql")}</span>
              </button>
            </div>
          {:else if activeTab.kind === "sql" && client}
            {#key activeTab.id}
              <SqlConsole
                {client}
                sql={activeTab.sql}
                onSqlChange={(next) => {
                  tabs = tabs.map((item) =>
                    item.id === activeTab.id && item.kind === "sql"
                      ? { ...item, sql: next }
                      : item,
                  );
                }}
                history={queryHistory}
                onQueryExecuted={handleQueryExecuted}
              />
            {/key}
          {:else if activeTab.kind === "object" && client}
            {@const tbl = findTableInSchema(activeTab.objectType, activeTab.objectName)}
            {#if tbl}
              <ObjectViewer
                {client}
                table={tbl}
                subTab={activeTab.subTab}
                onSubTabChange={(nextSub) => {
                  tabs = tabs.map((item) =>
                    item.id === activeTab.id && item.kind === "object"
                      ? { ...item, subTab: nextSub }
                      : item,
                  );
                }}
                onOpenInConsole={(sqlText) => addSqlTab(sqlText)}
                onAlterTable={openAlterTable}
                onImportCsv={(name) => openCsvImport(name)}
                onDataMutated={() => void refreshSchema()}
                refreshToken={dataRefreshToken}
              />
            {:else}
              <div class="empty-ws">{t("sqlite.objectNotFound")}</div>
            {/if}
          {:else if activeTab.kind === "ddl"}
            <div class="ddl-tab-view">
              <div class="ddl-tab-head">
                <span>
                  <strong>{activeTab.objectType.toUpperCase()}</strong>: {activeTab.objectName}
                  <span class="muted"> (ON {activeTab.tableName})</span>
                </span>
                {#if activeTab.sql}
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={() => addSqlTab(`${activeTab.sql};`)}
                  >
                    <Icon name="code" size={13} />
                    <span>{t("sqlite.ddl.openInConsole")}</span>
                  </button>
                {/if}
              </div>
              <pre class="ddl-tab-code">{activeTab.sql ? `${activeTab.sql};` : "-- No DDL available"}</pre>
            </div>
          {/if}
        </div>
      </section>
    </div>

    <!-- STATUS BAR -->
    <div class="status-bar">
      <span>
        {schema.tables.length} {t("sqlite.tree.tables")} · {schema.views.length} {t("sqlite.tree.views")} · {schema.indexes.length} {t("sqlite.tree.indexes")} · {schema.triggers.length} {t("sqlite.tree.triggers")}
      </span>
      <div class="toolbar-spacer"></div>
      {#if statusMsg}
        <span class="status-flash">{statusMsg}</span>
      {/if}
      <span class="status-meta">
        {formatByteSize(schema.info.sizeBytes)} · {schema.info.journalMode.toUpperCase()}
      </span>
    </div>
  {/if}

  {#if designerState && client}
    <TableDesignerModal
      {client}
      mode={designerState.mode}
      table={designerState.table}
      onClose={() => (designerState = null)}
      onApplied={(nextName, isCreate) => void handleDesignerApplied(nextName, isCreate)}
    />
  {/if}

  {#if csvImportTarget.open && client && schema}
    <CsvImportModal
      {client}
      tables={schema.tables}
      initialTableName={csvImportTarget.tableName}
      onClose={() => (csvImportTarget = { open: false, tableName: null })}
      onImported={(tblName, res, createdNew) => void handleCsvImported(tblName, res, createdNew)}
    />
  {/if}

  {#if isDragging}
    <div class="drop-overlay">
      <div class="drop-box">
        <Icon name="upload" size={28} />
        <span>{t("sqlite.dropToOpen")}</span>
      </div>
    </div>
  {/if}
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
  }

  .sqlite-studio {
    position: relative;
    display: flex;
    flex-direction: column;
    height: calc(100dvh - var(--header-height) - 44px);
    min-height: 540px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    box-shadow: var(--shadow-sm);
  }

  .studio-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
    flex-wrap: wrap;
    flex-shrink: 0;
  }

  .menu-wrap {
    position: relative;
  }

  .count-chip {
    font-size: 11px;
    font-family: var(--font-mono);
    padding: 0 5px;
    border-radius: 999px;
    background: var(--bg-hover);
  }

  .dropdown-panel {
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    min-width: 260px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 5px;
    z-index: 30;
  }

  .opfs-panel {
    min-width: 290px;
    max-width: 360px;
  }

  .dropdown-item {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    width: 100%;
    text-align: left;
    border: none;
    background: transparent;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    color: var(--text);
  }

  .dropdown-item:hover {
    background: var(--bg-subtle);
  }

  .item-title {
    font-size: 13px;
    font-weight: 500;
  }

  .item-sub {
    font-size: 11.5px;
    color: var(--text-muted);
    margin-top: 1px;
  }

  .dropdown-sep {
    height: 1px;
    background: var(--border);
    margin: 4px 6px;
  }

  .panel-head {
    padding: 6px 10px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
    border-bottom: 1px solid var(--border);
    margin-bottom: 4px;
  }

  .panel-empty {
    padding: 16px 10px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
  }

  .opfs-row {
    display: flex;
    align-items: center;
    gap: 4px;
    border-radius: var(--radius-sm);
  }

  .opfs-row.active {
    background: var(--primary-soft);
  }

  .opfs-open-btn {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 7px;
    border: none;
    background: transparent;
    padding: 7px 8px;
    text-align: left;
    font-size: 12.5px;
    color: var(--text);
    border-radius: var(--radius-sm);
  }

  .opfs-open-btn:hover {
    background: var(--bg-subtle);
  }

  .opfs-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .opfs-size {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .opfs-del-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 6px;
    border-radius: var(--radius-sm);
    flex-shrink: 0;
  }

  .opfs-del-btn:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 999px;
  }

  .status-pill.opfs {
    background: var(--success-soft);
    color: var(--success);
  }

  .status-pill.mem {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .banner-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 14px;
    background: var(--danger-soft);
    color: var(--danger);
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
  }

  .banner-close {
    border: none;
    background: transparent;
    color: inherit;
    display: inline-flex;
    padding: 2px;
  }

  /* Welcome screen */
  .welcome-shell {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 28px 18px;
    background: var(--bg);
  }

  .welcome-card {
    width: 100%;
    max-width: 560px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 28px 24px;
    text-align: center;
    box-shadow: var(--shadow-md);
  }

  .welcome-icon {
    width: 56px;
    height: 56px;
    margin: 0 auto 14px;
    border-radius: 14px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .welcome-card h2 {
    margin: 0 0 8px;
    font-size: 19px;
  }

  .welcome-sub {
    margin: 0 0 20px;
    color: var(--text-secondary);
    font-size: 13.5px;
    line-height: 1.55;
  }

  .welcome-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-bottom: 14px;
  }

  .drop-hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .saved-box {
    margin-top: 20px;
    text-align: left;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .saved-box-title {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .saved-list {
    max-height: 170px;
    overflow-y: auto;
  }

  .saved-item {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border);
    padding-right: 4px;
  }

  .saved-item:last-child {
    border-bottom: none;
  }

  .saved-open {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    border: none;
    background: transparent;
    padding: 8px 12px;
    text-align: left;
    font-size: 13px;
    color: var(--text);
  }

  .saved-open:hover {
    background: var(--bg-subtle);
  }

  .saved-name {
    flex: 1;
    font-weight: 500;
  }

  .saved-size {
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .engine-meta {
    margin-top: 18px;
    display: flex;
    justify-content: center;
    gap: 6px;
    font-size: 11.5px;
    font-family: var(--font-mono);
    color: var(--text-muted);
  }

  .opfs-warn {
    margin-top: 6px;
    font-size: 11.5px;
    color: var(--warning);
  }

  .spinner {
    width: 24px;
    height: 24px;
    border: 2.5px solid var(--border-strong);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: sqlite-spin 0.7s linear infinite;
    margin-bottom: 12px;
  }

  /* Split workbench */
  .workbench {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }

  .nav-pane {
    flex-shrink: 0;
    min-width: 190px;
    max-width: 480px;
    height: 100%;
    overflow: hidden;
  }

  .v-splitter {
    width: 5px;
    background: var(--border);
    cursor: col-resize;
    flex-shrink: 0;
    transition: background 0.15s;
  }

  .v-splitter:hover {
    background: var(--primary);
  }

  .workspace-pane {
    flex: 1;
    min-width: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .ws-tabbar {
    display: flex;
    align-items: center;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    padding: 4px 6px 0;
    gap: 4px;
    flex-shrink: 0;
  }

  .ws-tabs {
    display: flex;
    align-items: center;
    gap: 3px;
    overflow-x: auto;
    flex: 1;
    min-width: 0;
  }

  .ws-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px 6px 10px;
    border: 1px solid transparent;
    border-bottom: none;
    border-radius: 7px 7px 0 0;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12.5px;
    cursor: pointer;
    max-width: 200px;
    flex-shrink: 0;
  }

  .ws-tab:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .ws-tab.active {
    background: var(--bg-elevated);
    border-color: var(--border);
    color: var(--primary);
    font-weight: 500;
  }

  .ws-tab-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ws-tab-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 17px;
    height: 17px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted);
    padding: 0;
  }

  .ws-tab-close:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }

  .add-tab-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    margin-bottom: 4px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 12px;
    flex-shrink: 0;
  }

  .add-tab-btn:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .ws-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .empty-ws {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-muted);
    font-size: 13px;
  }

  .ddl-tab-view {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 14px;
    gap: 10px;
  }

  .ddl-tab-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
  }

  .ddl-tab-code {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 14px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: 12.5px;
    line-height: 1.55;
    overflow: auto;
    white-space: pre-wrap;
  }

  .muted {
    color: var(--text-muted);
  }

  .status-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 11.5px;
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .status-flash {
    color: var(--success);
    font-weight: 500;
  }

  .status-meta {
    font-family: var(--font-mono);
    color: var(--text-muted);
  }

  .drop-overlay {
    position: absolute;
    inset: 0;
    background: rgba(37, 99, 235, 0.12);
    backdrop-filter: blur(2px);
    z-index: 40;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .drop-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 28px 40px;
    border: 2px dashed var(--primary);
    border-radius: var(--radius-lg);
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 600;
    box-shadow: var(--shadow-lg);
  }

  @media (max-width: 820px) {
    .sqlite-studio {
      height: auto;
      min-height: 75dvh;
    }
    .workbench {
      flex-direction: column;
    }
    .nav-pane {
      width: 100% !important;
      max-width: none;
      height: 220px;
      border-bottom: 1px solid var(--border);
    }
    .v-splitter {
      display: none;
    }
    .workspace-pane {
      min-height: 460px;
    }
  }
</style>

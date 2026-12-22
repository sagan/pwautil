<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import TableViewer from "./TableViewer.svelte";
  import { AccessSession, formatDateValue, isPasswordError } from "./access-engine";
  import {
    deleteAccessRecord,
    ensureHandlePermission,
    findExistingAccessRecordByHandle,
    generateAccessRecordId,
    getAccessRecord,
    listAccessRecords,
    pickAccessFileWithFsa,
    saveAccessRecord,
    supportsOpenFilePicker,
  } from "./access-storage";
  import type { AccessFileRecord, AccessTableSummary } from "./types";

  const TOOL_ID = "access";
  const hasFsaSupport = supportsOpenFilePicker();

  let fileInputEl = $state<HTMLInputElement | null>(null);

  // Use $state.raw so MDBReader / FileSystemFileHandle are never deep-proxied
  let session = $state.raw<AccessSession | null>(null);
  let currentRecord = $state.raw<AccessFileRecord | null>(null);
  let recentRecords = $state.raw<AccessFileRecord[]>([]);
  let pendingPermissionRecord = $state.raw<AccessFileRecord | null>(null);

  let selectedTableName = $state<string | null>(null);
  let tableSearch = $state("");
  let showSystemTables = $state(false);

  let busy = $state(false);
  let isDragOver = $state(false);
  let errorMsg = $state("");
  let statusMsg = $state("");
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  // Password prompt state
  let passwordPrompt = $state.raw<{
    file: File;
    fileHandle?: FileSystemFileHandle;
    existingRecord?: AccessFileRecord | null;
  } | null>(null);
  let passwordInput = $state("");
  let passwordError = $state("");

  let dbInfo = $derived(session?.info ?? null);

  let allTables = $derived.by<AccessTableSummary[]>(() => {
    if (!dbInfo) return [];
    return [...dbInfo.normalTables, ...dbInfo.linkedTables, ...dbInfo.systemTables];
  });

  let selectedTable = $derived(
    selectedTableName ? allTables.find((tb) => tb.name === selectedTableName) ?? null : null,
  );

  let filteredNormalTables = $derived.by(() => {
    if (!dbInfo) return [];
    const q = tableSearch.trim().toLowerCase();
    if (!q) return dbInfo.normalTables;
    return dbInfo.normalTables.filter((tb) => tb.name.toLowerCase().includes(q));
  });

  let filteredLinkedTables = $derived.by(() => {
    if (!dbInfo) return [];
    const q = tableSearch.trim().toLowerCase();
    if (!q) return dbInfo.linkedTables;
    return dbInfo.linkedTables.filter((tb) => tb.name.toLowerCase().includes(q));
  });

  let filteredSystemTables = $derived.by(() => {
    if (!dbInfo) return [];
    const q = tableSearch.trim().toLowerCase();
    if (!q) return dbInfo.systemTables;
    return dbInfo.systemTables.filter((tb) => tb.name.toLowerCase().includes(q));
  });

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 3500);
  }

  async function refreshRecentRecords() {
    recentRecords = await listAccessRecords();
  }

  async function syncRecordToHistory(record: AccessFileRecord) {
    const modeLabel =
      record.storageMode === "fsa" ? t("access.badge.fsaShort") : t("access.badge.memoryShort");
    await historyStore.upsert({
      id: record.id,
      toolId: TOOL_ID,
      timestamp: record.lastOpenedAt,
      summary: record.name,
      inputPreview: `${modeLabel} · ${formatByteSize(record.size)} · ${record.tableCount} ${t("access.tablesUnit")}`,
      outputPreview: record.lastTable ? `${t("access.tableLabel")}: ${record.lastTable}` : t("access.readOnly"),
      params: { fileId: record.id },
    });
  }

  async function persistSelectedTable(tableName: string) {
    if (!currentRecord) return;
    const updated: AccessFileRecord = {
      ...currentRecord,
      lastTable: tableName,
      lastOpenedAt: Date.now(),
    };
    currentRecord = updated;
    if (updated.storageMode === "fsa") {
      try {
        await saveAccessRecord(updated);
      } catch {
        // ignore IndexedDB errors
      }
      await refreshRecentRecords();
    }
    try {
      await syncRecordToHistory(updated);
    } catch {
      // ignore history errors
    }
  }

  function selectTable(tableName: string) {
    selectedTableName = tableName;
    void persistSelectedTable(tableName);
  }

  async function openBufferAsSession(
    file: File,
    opts?: {
      fileHandle?: FileSystemFileHandle;
      existingRecord?: AccessFileRecord | null;
      password?: string;
    },
  ) {
    busy = true;
    errorMsg = "";
    passwordError = "";
    try {
      const arrayBuffer = await file.arrayBuffer();
      const nextSession = await AccessSession.open(file.name, arrayBuffer, opts?.password);

      session?.dispose();
      session = nextSession;
      passwordPrompt = null;
      passwordInput = "";
      pendingPermissionRecord = null;

      const info = nextSession.info;
      const preferredTable = opts?.existingRecord?.lastTable;
      const availableNames = new Set([
        ...info.normalTables.map((tb) => tb.name),
        ...info.linkedTables.map((tb) => tb.name),
        ...info.systemTables.map((tb) => tb.name),
      ]);

      let initialTable: string | null = null;
      if (preferredTable && availableNames.has(preferredTable)) {
        initialTable = preferredTable;
        if (info.systemTables.some((tb) => tb.name === preferredTable)) {
          showSystemTables = true;
        }
      } else if (info.normalTables.length > 0) {
        initialTable = info.normalTables[0].name;
      } else if (info.linkedTables.length > 0) {
        initialTable = info.linkedTables[0].name;
      } else if (info.systemTables.length > 0) {
        showSystemTables = true;
        initialTable = info.systemTables[0].name;
      }

      selectedTableName = initialTable;
      tableSearch = "";

      const now = Date.now();
      const hasHandle = Boolean(opts?.fileHandle);
      let existing = opts?.existingRecord ?? null;
      if (!existing && opts?.fileHandle) {
        existing = await findExistingAccessRecordByHandle(opts.fileHandle);
      }

      const record: AccessFileRecord = {
        id: existing?.id ?? generateAccessRecordId(),
        name: file.name,
        size: file.size,
        storageMode: hasHandle ? "fsa" : "memory",
        fileHandle: opts?.fileHandle,
        tableCount: info.normalTables.length,
        lastTable: initialTable ?? undefined,
        createdAt: existing?.createdAt ?? now,
        lastOpenedAt: now,
      };

      currentRecord = record;
      if (hasHandle) {
        await saveAccessRecord(record);
        await syncRecordToHistory(record);
        router.replaceQuery({ fileId: record.id });
        await refreshRecentRecords();
        flashStatus(t("access.status.openedFsa", { name: file.name }));
      } else {
        await syncRecordToHistory(record);
        flashStatus(t("access.status.openedMem", { name: file.name }));
      }
    } catch (err) {
      if (isPasswordError(err)) {
        passwordPrompt = {
          file,
          fileHandle: opts?.fileHandle,
          existingRecord: opts?.existingRecord,
        };
        if (opts?.password !== undefined) {
          passwordError = t("access.passwordWrong");
        }
      } else {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } finally {
      busy = false;
    }
  }

  async function handleOpenClick() {
    errorMsg = "";
    if (hasFsaSupport) {
      try {
        const handle = await pickAccessFileWithFsa();
        if (!handle) return;
        const file = await handle.getFile();
        await openBufferAsSession(file, { fileHandle: handle });
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
    } else {
      fileInputEl?.click();
    }
  }

  function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) {
      void openBufferAsSession(file);
    }
  }

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragOver = false;
    errorMsg = "";

    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      for (const item of Array.from(items)) {
        if (item.kind !== "file") continue;
        const withHandle = item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
        };
        if (typeof withHandle.getAsFileSystemHandle === "function") {
          try {
            const handle = await withHandle.getAsFileSystemHandle();
            if (handle && handle.kind === "file") {
              const fileHandle = handle as FileSystemFileHandle;
              const file = await fileHandle.getFile();
              await openBufferAsSession(file, { fileHandle });
              return;
            }
          } catch {
            // Fall through to standard File API
          }
        }
        const file = item.getAsFile();
        if (file) {
          await openBufferAsSession(file);
          return;
        }
      }
    }

    const file = e.dataTransfer?.files?.[0];
    if (file) {
      await openBufferAsSession(file);
    }
  }

  async function resumeRecord(record: AccessFileRecord, requestPermission: boolean) {
    errorMsg = "";
    if (record.storageMode !== "fsa" || !record.fileHandle) {
      errorMsg = t("access.memoryRecordExpired");
      return;
    }
    const granted = await ensureHandlePermission(record.fileHandle, requestPermission);
    if (!granted) {
      pendingPermissionRecord = record;
      return;
    }
    try {
      const file = await record.fileHandle.getFile();
      await openBufferAsSession(file, {
        fileHandle: record.fileHandle,
        existingRecord: record,
      });
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleReloadCurrent() {
    if (!currentRecord || currentRecord.storageMode !== "fsa" || !currentRecord.fileHandle) return;
    await resumeRecord(currentRecord, true);
  }

  async function handleDeleteRecord(id: string) {
    await deleteAccessRecord(id);
    await historyStore.remove(id);
    if (pendingPermissionRecord?.id === id) {
      pendingPermissionRecord = null;
    }
    await refreshRecentRecords();
  }

  function handleCloseDatabase() {
    session?.dispose();
    session = null;
    currentRecord = null;
    selectedTableName = null;
    tableSearch = "";
    errorMsg = "";
    router.replaceQuery({});
  }

  async function handlePasswordSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!passwordPrompt) return;
    await openBufferAsSession(passwordPrompt.file, {
      fileHandle: passwordPrompt.fileHandle,
      existingRecord: passwordPrompt.existingRecord,
      password: passwordInput,
    });
  }

  // Restore saved file handle from URL query (?fileId=...) when clicking a Tool History entry
  let lastQueryFileId = "";
  $effect(() => {
    void router.navigationTick;
    const qid = new URLSearchParams(router.search).get("fileId") ?? "";
    if (qid && qid !== lastQueryFileId && qid !== currentRecord?.id) {
      lastQueryFileId = qid;
      void getAccessRecord(qid).then((rec) => {
        if (rec) {
          void resumeRecord(rec, false);
        } else {
          errorMsg = t("access.memoryRecordExpired");
        }
      });
    }
  });

  onMount(() => {
    void refreshRecentRecords();
  });

  onDestroy(() => {
    if (statusTimer) clearTimeout(statusTimer);
    session?.dispose();
    session = null;
  });
</script>

<input
  bind:this={fileInputEl}
  type="file"
  accept=".mdb,.accdb,.mde,.accde"
  class="sr-only"
  onchange={handleFileInputChange}
/>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="access-tool"
  class:drag-over={isDragOver}
  ondragover={(e) => {
    e.preventDefault();
    isDragOver = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragOver = false;
  }}
  ondrop={handleDrop}
>
  <!-- Top Toolbar -->
  <div class="top-bar">
    <div class="top-left">
      <button type="button" class="btn btn-sm btn-primary" onclick={handleOpenClick} disabled={busy}>
        <Icon name="folder-open" size={15} />
        <span>{t("access.openFile")}</span>
      </button>

      {#if dbInfo && currentRecord}
        <div class="file-meta-pill">
          <Icon name="database" size={14} />
          <span class="file-name mono" title={dbInfo.fileName}>{dbInfo.fileName}</span>
          <span class="file-size">{formatByteSize(dbInfo.fileSize)}</span>
        </div>

        <span class="pill pill-readonly" title={t("access.readOnlyTip")}>
          <Icon name="eye" size={12} />
          <span>{t("access.readOnly")}</span>
        </span>

        {#if currentRecord.storageMode === "fsa"}
          <span class="pill pill-fsa" title={t("access.fsaSavedTip")}>
            <Icon name="hard-drive" size={12} />
            <span>{t("access.badge.fsa")}</span>
          </span>
        {:else}
          <span class="pill pill-mem" title={t("access.memoryTip")}>
            <span>{t("access.badge.memory")}</span>
          </span>
        {/if}
      {/if}
    </div>

    <div class="top-right">
      {#if statusMsg}
        <span class="status-toast">{statusMsg}</span>
      {/if}
      {#if currentRecord?.storageMode === "fsa"}
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={handleReloadCurrent}
          disabled={busy}
          title={t("access.reloadFromDisk")}
        >
          <Icon name="refresh" size={14} />
          <span>{t("access.reload")}</span>
        </button>
      {/if}
      {#if dbInfo}
        <button type="button" class="btn btn-sm btn-ghost" onclick={handleCloseDatabase}>
          <Icon name="x" size={14} />
          <span>{t("access.closeFile")}</span>
        </button>
      {/if}
    </div>
  </div>

  {#if errorMsg}
    <div class="banner-wrap">
      <div class="alert alert-error">
        <Icon name="alert-triangle" size={16} />
        <span>{errorMsg}</span>
        <button type="button" class="btn btn-sm btn-ghost close-alert" onclick={() => (errorMsg = "")}>
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  {/if}

  {#if pendingPermissionRecord}
    <div class="banner-wrap">
      <div class="permission-banner">
        <div class="permission-info">
          <Icon name="lock" size={16} />
          <span>
            {t("access.permissionPrompt", { name: pendingPermissionRecord.name })}
          </span>
        </div>
        <div class="permission-actions">
          <button
            type="button"
            class="btn btn-sm btn-primary"
            onclick={() => pendingPermissionRecord && resumeRecord(pendingPermissionRecord, true)}
          >
            {t("access.grantAndOpen")}
          </button>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            onclick={() => (pendingPermissionRecord = null)}
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if !dbInfo}
    <!-- Empty / Welcome Screen -->
    <div class="welcome-wrap">
      <div class="drop-card">
        <div class="drop-icon">
          <Icon name="database" size={34} />
        </div>
        <h2>{t("access.welcomeTitle")}</h2>
        <p class="welcome-desc">{t("access.welcomeDesc")}</p>

        <div class="welcome-actions">
          <button type="button" class="btn btn-primary" onclick={handleOpenClick} disabled={busy}>
            <Icon name="folder-open" size={16} />
            <span>{busy ? t("access.loading") : t("access.openFile")}</span>
          </button>
        </div>

        <p class="welcome-hint">
          {hasFsaSupport ? t("access.fsaHintSupported") : t("access.fsaHintFallback")}
        </p>

        <div class="feature-pills">
          <span class="feature-pill"><Icon name="eye" size={13} /> {t("access.feature.readOnly")}</span>
          <span class="feature-pill"><Icon name="table" size={13} /> {t("access.feature.formats")}</span>
          <span class="feature-pill"><Icon name="download" size={13} /> {t("access.feature.exportCsv")}</span>
          {#if hasFsaSupport}
            <span class="feature-pill"><Icon name="hard-drive" size={13} /> {t("access.feature.fsa")}</span>
          {/if}
        </div>
      </div>

      {#if recentRecords.length > 0}
        <div class="recent-section">
          <div class="recent-header">
            <Icon name="history" size={15} />
            <span>{t("access.recentFiles")}</span>
            <span class="badge">{recentRecords.length}</span>
          </div>
          <div class="recent-list">
            {#each recentRecords as rec (rec.id)}
              <div class="recent-item">
                <button
                  type="button"
                  class="recent-main"
                  onclick={() => resumeRecord(rec, true)}
                >
                  <div class="recent-icon">
                    <Icon name="database" size={18} />
                  </div>
                  <div class="recent-info">
                    <div class="recent-name-row">
                      <span class="recent-name mono">{rec.name}</span>
                      {#if rec.storageMode === "fsa"}
                        <span class="pill pill-fsa-xs">{t("access.badge.fsaShort")}</span>
                      {/if}
                    </div>
                    <div class="recent-sub">
                      <span>{formatByteSize(rec.size)}</span>
                      <span>·</span>
                      <span>{rec.tableCount} {t("access.tablesUnit")}</span>
                      {#if rec.lastTable}
                        <span>·</span>
                        <span class="mono">{rec.lastTable}</span>
                      {/if}
                      <span>·</span>
                      <span>{formatRelativeTime(rec.lastOpenedAt, i18n.locale)}</span>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-ghost recent-del"
                  onclick={() => handleDeleteRecord(rec.id)}
                  aria-label={t("common.delete")}
                  title={t("common.delete")}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {:else}
    <!-- Main Workbench -->
    <div class="workbench">
      <aside class="table-sidebar">
        <div class="sidebar-search">
          <Icon name="search" size={14} />
          <input
            type="text"
            bind:value={tableSearch}
            placeholder={t("access.filterTables")}
          />
          {#if tableSearch}
            <button type="button" class="clear-mini" onclick={() => (tableSearch = "")}>
              <Icon name="x" size={12} />
            </button>
          {/if}
        </div>

        <div class="sidebar-list">
          <!-- User tables -->
          <div class="section-label">
            <span>{t("access.section.tables")}</span>
            <span class="count-badge">{filteredNormalTables.length}</span>
          </div>
          {#if filteredNormalTables.length === 0}
            <div class="sidebar-empty">{t("access.noTables")}</div>
          {:else}
            {#each filteredNormalTables as tb (tb.name)}
              <button
                type="button"
                class="table-item"
                class:active={selectedTableName === tb.name}
                onclick={() => selectTable(tb.name)}
                title={tb.name}
              >
                <Icon name="table" size={14} />
                <span class="item-name">{tb.name}</span>
                <span class="item-count mono">{tb.rowCount}</span>
              </button>
            {/each}
          {/if}

          <!-- Linked tables -->
          {#if dbInfo.linkedTables.length > 0}
            <div class="section-label section-spaced">
              <span>{t("access.section.linkedTables")}</span>
              <span class="count-badge">{filteredLinkedTables.length}</span>
            </div>
            {#each filteredLinkedTables as tb (tb.name)}
              <button
                type="button"
                class="table-item"
                class:active={selectedTableName === tb.name}
                onclick={() => selectTable(tb.name)}
                title={tb.name}
              >
                <Icon name="link" size={14} />
                <span class="item-name">{tb.name}</span>
                <span class="item-count mono">{tb.rowCount}</span>
              </button>
            {/each}
          {/if}

          <!-- System tables toggle -->
          {#if dbInfo.systemTables.length > 0}
            <button
              type="button"
              class="section-toggle"
              onclick={() => (showSystemTables = !showSystemTables)}
            >
              <Icon name={showSystemTables ? "chevron-down" : "chevron-right"} size={13} />
              <span>{t("access.section.systemTables")}</span>
              <span class="count-badge">{filteredSystemTables.length}</span>
            </button>
            {#if showSystemTables}
              {#each filteredSystemTables as tb (tb.name)}
                <button
                  type="button"
                  class="table-item system-item"
                  class:active={selectedTableName === tb.name}
                  onclick={() => selectTable(tb.name)}
                  title={tb.name}
                >
                  <Icon name="settings" size={13} />
                  <span class="item-name">{tb.name}</span>
                  <span class="item-count mono">{tb.rowCount}</span>
                </button>
              {/each}
            {/if}
          {/if}
        </div>

        <div class="sidebar-footer">
          {#if dbInfo.creationDate}
            <div class="footer-row">
              <span class="footer-k">{t("access.meta.created")}</span>
              <span class="footer-v mono">{formatDateValue(dbInfo.creationDate)}</span>
            </div>
          {/if}
          {#if dbInfo.sortOrder}
            <div class="footer-row">
              <span class="footer-k">{t("access.meta.sortOrder")}</span>
              <span class="footer-v mono">v{dbInfo.sortOrder.version} ({dbInfo.sortOrder.value})</span>
            </div>
          {/if}
        </div>
      </aside>

      <section class="viewer-pane">
        {#if session && selectedTable}
          <TableViewer
            {session}
            table={selectedTable}
            onExported={(msg) => flashStatus(msg)}
          />
        {:else}
          <div class="no-selection">
            <Icon name="table" size={28} />
            <p>{t("access.selectTablePrompt")}</p>
          </div>
        {/if}
      </section>
    </div>
  {/if}

  {#if isDragOver}
    <div class="drag-overlay">
      <div class="drag-overlay-box">
        <Icon name="upload" size={32} />
        <span>{t("access.dropToOpen")}</span>
      </div>
    </div>
  {/if}
</div>

<!-- Password Modal -->
{#if passwordPrompt}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="modal-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget) {
        passwordPrompt = null;
        passwordInput = "";
        passwordError = "";
      }
    }}
  >
    <form class="modal-card" onsubmit={handlePasswordSubmit}>
      <div class="modal-header">
        <Icon name="key" size={18} />
        <h3>{t("access.passwordTitle")}</h3>
      </div>
      <p class="modal-desc">
        {t("access.passwordDesc", { name: passwordPrompt.file.name })}
      </p>
      <input
        type="password"
        class="password-input"
        bind:value={passwordInput}
        placeholder={t("access.passwordPlaceholder")}
        autocomplete="off"
      />
      {#if passwordError}
        <p class="modal-error">{passwordError}</p>
      {/if}
      <div class="modal-actions">
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          onclick={() => {
            passwordPrompt = null;
            passwordInput = "";
            passwordError = "";
          }}
        >
          {t("common.cancel")}
        </button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={busy}>
          {t("access.unlock")}
        </button>
      </div>
    </form>
  </div>
{/if}

<style>
  .access-tool {
    position: relative;
    display: flex;
    flex-direction: column;
    height: calc(100vh - var(--header-height) - 36px);
    min-height: 520px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }

  .top-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .top-left,
  .top-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .file-meta-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    max-width: 300px;
  }

  .file-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .file-size {
    color: var(--text-muted);
    font-size: 11.5px;
    white-space: nowrap;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 500;
    white-space: nowrap;
  }

  .pill-readonly {
    background: var(--bg-subtle);
    color: var(--text-secondary);
    border: 1px solid var(--border);
  }

  .pill-fsa {
    background: var(--success-soft);
    color: var(--success);
  }

  .pill-fsa-xs {
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 500;
    background: var(--success-soft);
    color: var(--success);
  }

  .pill-mem {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .status-toast {
    font-size: 12px;
    color: var(--success);
    font-weight: 500;
  }

  .banner-wrap {
    padding: 8px 12px 0;
    flex-shrink: 0;
  }

  .close-alert {
    margin-left: auto;
  }

  .permission-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    border-radius: var(--radius-sm);
    background: var(--primary-soft);
    border: 1px solid color-mix(in srgb, var(--primary) 30%, transparent);
    flex-wrap: wrap;
  }

  .permission-info {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text);
  }

  .permission-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  /* Welcome screen */
  .welcome-wrap {
    flex: 1;
    overflow-y: auto;
    padding: 28px 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
  }

  .drop-card {
    width: 100%;
    max-width: 600px;
    border: 2px dashed var(--border-strong);
    border-radius: var(--radius-lg);
    background: var(--bg);
    padding: 36px 24px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }

  .drop-icon {
    width: 60px;
    height: 60px;
    border-radius: 16px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 4px;
  }

  .drop-card h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 600;
  }

  .welcome-desc {
    margin: 0;
    max-width: 460px;
    font-size: 13px;
    color: var(--text-secondary);
    line-height: 1.55;
  }

  .welcome-actions {
    margin-top: 8px;
  }

  .welcome-hint {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .feature-pills {
    margin-top: 8px;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }

  .feature-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: var(--text-secondary);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    padding: 4px 9px;
    border-radius: 999px;
  }

  .recent-section {
    width: 100%;
    max-width: 600px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .recent-header {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .recent-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .recent-item {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 6px 8px;
    transition: border-color 0.12s;
  }

  .recent-item:hover {
    border-color: var(--primary);
  }

  .recent-main {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px;
  }

  .recent-icon {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .recent-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .recent-name-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .recent-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .recent-sub {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: var(--text-muted);
    flex-wrap: wrap;
  }

  .recent-del {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .recent-del:hover {
    color: var(--danger);
  }

  /* Workbench */
  .workbench {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .table-sidebar {
    width: 248px;
    min-width: 200px;
    border-right: 1px solid var(--border);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
  }

  .sidebar-search {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    margin: 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    color: var(--text-muted);
  }

  .sidebar-search:focus-within {
    border-color: var(--primary);
  }

  .sidebar-search input {
    border: none;
    background: transparent;
    outline: none;
    width: 100%;
    font-size: 12.5px;
    color: var(--text);
  }

  .clear-mini {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 1px;
    display: inline-flex;
  }

  .sidebar-list {
    flex: 1;
    overflow-y: auto;
    padding: 0 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .section-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 6px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .section-spaced {
    margin-top: 10px;
  }

  .section-toggle {
    margin-top: 10px;
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    padding: 5px 6px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
    text-align: left;
  }

  .section-toggle:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .section-toggle .count-badge {
    margin-left: auto;
  }

  .count-badge {
    font-size: 10.5px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .sidebar-empty {
    padding: 10px 8px;
    font-size: 12px;
    color: var(--text-muted);
  }

  .table-item {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text-secondary);
    font-size: 12.5px;
    text-align: left;
    transition: background 0.1s, color 0.1s;
  }

  .table-item:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .table-item.active {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }

  .system-item {
    opacity: 0.85;
  }

  .item-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item-count {
    font-size: 11px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .table-item.active .item-count {
    color: var(--primary);
  }

  .sidebar-footer {
    border-top: 1px solid var(--border);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .footer-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .footer-v {
    color: var(--text-secondary);
  }

  .viewer-pane {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .no-selection {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-muted);
  }

  /* Drag overlay */
  .drag-overlay {
    position: absolute;
    inset: 0;
    z-index: 20;
    background: color-mix(in srgb, var(--primary) 12%, var(--bg-elevated) 82%);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .drag-overlay-box {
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
  }

  /* Password Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: rgba(15, 23, 42, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .modal-card {
    width: min(400px, 100%);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lg);
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .modal-header {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .modal-header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .modal-desc {
    margin: 0;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .password-input {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    outline: none;
  }

  .password-input:focus {
    border-color: var(--primary);
  }

  .modal-error {
    margin: 0;
    font-size: 12.5px;
    color: var(--danger);
  }

  .modal-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  @media (max-width: 768px) {
    .access-tool {
      height: auto;
      min-height: 75vh;
    }

    .workbench {
      flex-direction: column;
    }

    .table-sidebar {
      width: 100%;
      max-height: 210px;
      border-right: none;
      border-bottom: 1px solid var(--border);
    }
  }
</style>

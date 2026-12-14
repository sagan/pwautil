<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import jspreadsheet from "jspreadsheet-ce";
  import "jsuites/dist/jsuites.css";
  import "jspreadsheet-ce/dist/jspreadsheet.css";
  import "jspreadsheet-ce/dist/jspreadsheet.themes.css";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { historyStore } from "../../lib/storage/history.svelte";
  import {
    formatByteSize,
    generateDocId,
    getDocument,
    getLastOpenedDocId,
    getLatestDocument,
    saveDocument,
    scheduleIdle,
    setLastOpenedDocId,
  } from "../../lib/storage/documents";
  import {
    buildWorkbookPreview,
    coordsToCellName,
    createBlankWorksheets,
    createSampleWorksheets,
    deserializeWorkbook,
    exportWorkbookToXlsx,
    exportWorksheetToCsv,
    getJssDictionary,
    parseSpreadsheetFile,
    serializeWorkbook,
    serializeWorksheetOptions,
    stripExtension,
    type JssWorksheetInstance,
    type JssWorksheetOptions,
    type SerializedWorkbook,
  } from "./spreadsheet-io";

  interface SelectionBounds {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }

  type AutoSaveState = "idle" | "saving" | "saved" | "error";

  let sheetHost: HTMLDivElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();

  let fileName = $state("Workbook");
  let saveState = $state<AutoSaveState>("idle");
  let isDragging = $state(false);
  let loadingFile = $state(false);
  let errorMsg = $state("");
  let statusMsg = $state("");
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  let activeCellLabel = $state("A1");
  let formulaValue = $state("");
  let activeBounds = $state<SelectionBounds>({ x1: 0, y1: 0, x2: 0, y2: 0 });

  let activeSheetName = $state("Sheet1");
  let sheetRows = $state(0);
  let sheetCols = $state(0);
  let sheetCount = $state(1);

  let selectionCount = $state(0);
  let numericCount = $state(0);
  let selectionSum = $state(0);
  let selectionAvg = $state(0);

  let initialWorksheets: JssWorksheetInstance[] = [];
  let currentDocId = "";
  let docCreatedAt = Date.now();
  let isDirty = false;
  let isDestroyed = false;
  let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelIdleSave: (() => void) | null = null;
  let saveInFlight = false;
  let saveQueued = false;

  function defaultBlankName(): string {
    return i18n.locale === "zh-CN" ? "未命名表格" : "Workbook";
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 3000);
  }

  function clearScheduledSave() {
    if (saveDebounceTimer) {
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = null;
    }
    if (cancelIdleSave) {
      cancelIdleSave();
      cancelIdleSave = null;
    }
  }

  async function persistSnapshot(
    docId: string,
    name: string,
    createdAt: number,
    snapshot: SerializedWorkbook,
  ): Promise<void> {
    const now = Date.now();
    const cleanName = stripExtension(name.trim() || defaultBlankName());
    const meta = buildWorkbookPreview(snapshot);

    await saveDocument<SerializedWorkbook>({
      id: docId,
      toolId: "excel",
      fileName: cleanName,
      createdAt,
      updatedAt: now,
      size: meta.approxBytes,
      payload: snapshot,
    });

    const inputPreview = [
      t("excel.sheetsCount", { count: String(meta.sheetCount) }),
      t("excel.dimensions", { rows: String(meta.rows), cols: String(meta.cols) }),
      formatByteSize(meta.approxBytes),
    ].join(" · ");

    await historyStore.upsert({
      id: docId,
      toolId: "excel",
      timestamp: now,
      summary: `${cleanName}.xlsx`,
      inputPreview,
      outputPreview: meta.previewText,
      params: { docId },
    });

    setLastOpenedDocId("excel", docId);
  }

  async function runAutoSave(): Promise<void> {
    if (!currentDocId) return;
    if (saveInFlight) {
      saveQueued = true;
      return;
    }

    const list = getWorksheets();
    if (!list.length) return;

    saveInFlight = true;
    const targetDocId = currentDocId;
    const targetName = fileName;
    const targetCreatedAt = docCreatedAt;
    isDirty = false;
    if (!isDestroyed) saveState = "saving";

    try {
      const sp = getSpreadsheet();
      const activeIdx = sp?.getWorksheetActive ? sp.getWorksheetActive() : 0;
      const snapshot = serializeWorkbook(list, activeIdx);
      await persistSnapshot(targetDocId, targetName, targetCreatedAt, snapshot);
      if (!isDestroyed && targetDocId === currentDocId && !isDirty) {
        saveState = "saved";
      }
    } catch (err) {
      console.warn("Excel auto-save failed:", err);
      if (!isDestroyed && targetDocId === currentDocId) {
        saveState = "error";
      }
    } finally {
      saveInFlight = false;
      if (saveQueued && !isDestroyed) {
        saveQueued = false;
        void runAutoSave();
      }
    }
  }

  function scheduleAutoSave(delayMs = 700) {
    if (!currentDocId || isDestroyed) return;
    isDirty = true;
    saveState = "saving";
    clearScheduledSave();
    saveDebounceTimer = setTimeout(() => {
      saveDebounceTimer = null;
      cancelIdleSave = scheduleIdle(() => {
        cancelIdleSave = null;
        void runAutoSave();
      });
    }, delayMs);
  }

  function flushAutoSaveNow() {
    clearScheduledSave();
    if (!currentDocId || !isDirty) return;
    const list = getWorksheets();
    if (!list.length) return;
    const targetDocId = currentDocId;
    const targetName = fileName;
    const targetCreatedAt = docCreatedAt;
    const sp = getSpreadsheet();
    const activeIdx = sp?.getWorksheetActive ? sp.getWorksheetActive() : 0;
    isDirty = false;
    const snapshot = serializeWorkbook(list, activeIdx);
    void persistSnapshot(targetDocId, targetName, targetCreatedAt, snapshot).catch((err) => {
      console.warn("Excel flush auto-save failed:", err);
    });
  }

  function persistNewWorkbookInBackground(
    docId: string,
    name: string,
    createdAt: number,
    configs: JssWorksheetOptions[],
  ) {
    saveState = "saving";
    scheduleIdle(() => {
      const snapshot = serializeWorksheetOptions(configs, 0);
      void persistSnapshot(docId, name, createdAt, snapshot)
        .then(() => {
          if (!isDestroyed && currentDocId === docId && !isDirty) {
            saveState = "saved";
          }
        })
        .catch((err) => {
          console.warn("Excel initial auto-save failed:", err);
          if (!isDestroyed && currentDocId === docId) {
            saveState = "error";
          }
        });
    });
  }

  function getSpreadsheet() {
    return (sheetHost as jspreadsheet.JspreadsheetInstanceElement | undefined)?.spreadsheet;
  }

  function getWorksheets(): JssWorksheetInstance[] {
    const sp = getSpreadsheet();
    if (sp?.worksheets?.length) return sp.worksheets;
    return initialWorksheets;
  }

  function getActiveWorksheet(): JssWorksheetInstance | undefined {
    const sp = getSpreadsheet();
    const list = getWorksheets();
    if (!list.length) return undefined;
    const idx = sp?.getWorksheetActive ? sp.getWorksheetActive() : 0;
    return list[idx] ?? list[0];
  }

  function refreshSheetMeta(ws?: JssWorksheetInstance) {
    const list = getWorksheets();
    sheetCount = list.length;
    const current = ws ?? getActiveWorksheet();
    if (!current) return;
    activeSheetName = current.options?.worksheetName || "Sheet1";
    const data = current.getData(false, false) ?? [];
    sheetRows = data.length;
    sheetCols = data[0]?.length ?? current.options?.columns?.length ?? 0;
  }

  function refreshSelectionInfo(ws: JssWorksheetInstance, x1: number, y1: number, x2: number, y2: number) {
    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    activeBounds = { x1: left, y1: top, x2: right, y2: bottom };

    const startLabel = coordsToCellName(left, top);
    const endLabel = coordsToCellName(right, bottom);
    activeCellLabel = left === right && top === bottom ? startLabel : `${startLabel}:${endLabel}`;

    const rawVal = ws.getValueFromCoords(left, top, false);
    formulaValue = rawVal === null || rawVal === undefined ? "" : String(rawVal);

    // Compute selection summary stats (Excel status bar style)
    let count = 0;
    let numCount = 0;
    let sum = 0;
    const totalCells = (right - left + 1) * (bottom - top + 1);
    if (totalCells > 1 && totalCells <= 10000) {
      for (let r = top; r <= bottom; r++) {
        for (let c = left; c <= right; c++) {
          const val = ws.getValueFromCoords(c, r, true);
          if (val !== "" && val !== null && val !== undefined) {
            count++;
            const num = typeof val === "number" ? val : Number(String(val).replace(/,/g, "").trim());
            if (Number.isFinite(num) && String(val).trim() !== "") {
              numCount++;
              sum += num;
            }
          }
        }
      }
    }
    selectionCount = count;
    numericCount = numCount;
    selectionSum = sum;
    selectionAvg = numCount > 0 ? sum / numCount : 0;
  }

  function destroySpreadsheet() {
    if (!sheetHost) return;
    const el = sheetHost as jspreadsheet.JspreadsheetInstanceElement;
    if (el.spreadsheet) {
      try {
        jspreadsheet.destroy(el, false);
      } catch {
        // Ignore cleanup errors
      }
    }
    sheetHost.innerHTML = "";
    initialWorksheets = [];
  }

  const MUTATING_EVENTS = new Set([
    "onrenameworksheet",
    "onmoverow",
    "onmovecolumn",
    "onresizecolumn",
    "onresizerow",
    "onmerge",
    "onchangestyle",
    "onsort",
    "oncomments",
    "onchangemeta",
  ]);

  function mountWorksheets(worksheetsConfig: JssWorksheetOptions[], activeSheetIndex = 0) {
    if (!sheetHost) return;
    destroySpreadsheet();

    jspreadsheet.setDictionary(getJssDictionary(i18n.locale));

    initialWorksheets = jspreadsheet(sheetHost, {
      worksheets: worksheetsConfig,
      tabs: true,
      toolbar: false,
      about: false,
      parseFormulas: true,
      autoCasting: true,
      autoIncrement: true,
      allowExport: true,
      onselection(instance, x1, y1, x2, y2) {
        refreshSelectionInfo(instance, x1, y1, x2, y2);
        refreshSheetMeta(instance);
      },
      onafterchanges(instance) {
        refreshSelectionInfo(instance, activeBounds.x1, activeBounds.y1, activeBounds.x2, activeBounds.y2);
        refreshSheetMeta(instance);
        scheduleAutoSave();
      },
      onundo(instance) {
        refreshSelectionInfo(instance, activeBounds.x1, activeBounds.y1, activeBounds.x2, activeBounds.y2);
        refreshSheetMeta(instance);
        scheduleAutoSave();
      },
      onredo(instance) {
        refreshSelectionInfo(instance, activeBounds.x1, activeBounds.y1, activeBounds.x2, activeBounds.y2);
        refreshSheetMeta(instance);
        scheduleAutoSave();
      },
      oninsertrow(instance) {
        refreshSheetMeta(instance);
        scheduleAutoSave();
      },
      ondeleterow(instance) {
        refreshSheetMeta(instance);
        scheduleAutoSave();
      },
      oninsertcolumn(instance) {
        refreshSheetMeta(instance);
        scheduleAutoSave();
      },
      ondeletecolumn(instance) {
        refreshSheetMeta(instance);
        scheduleAutoSave();
      },
      oncreateworksheet() {
        setTimeout(() => refreshSheetMeta(), 0);
        scheduleAutoSave();
      },
      ondeleteworksheet() {
        setTimeout(() => refreshSheetMeta(), 0);
        scheduleAutoSave();
      },
      onevent(event) {
        if (event === "onopenworksheet" || event === "onrenameworksheet") {
          setTimeout(() => {
            const ws = getActiveWorksheet();
            if (ws) {
              refreshSheetMeta(ws);
              refreshSelectionInfo(ws, 0, 0, 0, 0);
            }
          }, 0);
        }
        if (MUTATING_EVENTS.has(event)) {
          scheduleAutoSave();
        }
      },
    });

    const first = initialWorksheets[0];
    if (activeSheetIndex > 0 && activeSheetIndex < initialWorksheets.length && first?.openWorksheet) {
      try {
        first.openWorksheet(activeSheetIndex);
      } catch {
        // Ignore if openWorksheet fails
      }
    }

    const active = initialWorksheets[activeSheetIndex] ?? initialWorksheets[0];
    if (active) {
      refreshSheetMeta(active);
      refreshSelectionInfo(active, 0, 0, 0, 0);
    }
  }

  function createAndPersistWorkbook(name: string, sheets: JssWorksheetOptions[], statusText?: string) {
    flushAutoSaveNow();
    errorMsg = "";
    const docId = generateDocId("excel");
    const now = Date.now();
    currentDocId = docId;
    docCreatedAt = now;
    isDirty = false;
    fileName = name;
    mountWorksheets(sheets, 0);
    setLastOpenedDocId("excel", docId);
    router.replaceQuery({ docId });
    persistNewWorkbookInBackground(docId, name, now, sheets);
    if (statusText) flashStatus(statusText);
  }

  function handleNewBlank() {
    createAndPersistWorkbook(defaultBlankName(), createBlankWorksheets(), t("excel.createdBlank"));
  }

  function handleLoadSample() {
    const sampleName = i18n.locale === "zh-CN" ? "示例工作簿" : "SampleWorkbook";
    createAndPersistWorkbook(sampleName, createSampleWorksheets(i18n.locale), t("excel.loadedSample"));
  }

  async function openFile(file: File) {
    flushAutoSaveNow();
    errorMsg = "";
    loadingFile = true;
    try {
      const sheets = await parseSpreadsheetFile(file);
      const name = stripExtension(file.name);
      createAndPersistWorkbook(
        name,
        sheets,
        t("excel.openedFile", { name: file.name, count: String(sheets.length) }),
      );
    } catch (err) {
      errorMsg = t("excel.openError", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      loadingFile = false;
    }
  }

  function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      void openFile(file);
    }
    input.value = "";
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      void openFile(file);
    }
  }

  function handleExportXlsx() {
    errorMsg = "";
    const list = getWorksheets();
    if (!list.length) return;
    try {
      exportWorkbookToXlsx(list, fileName);
      flashStatus(t("excel.savedFile", { name: `${stripExtension(fileName)}.xlsx` }));
    } catch (err) {
      errorMsg = t("excel.saveError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleExportCsv() {
    errorMsg = "";
    const ws = getActiveWorksheet();
    if (!ws) return;
    try {
      exportWorksheetToCsv(ws, fileName);
      flashStatus(t("excel.savedFile", { name: `${stripExtension(fileName)}.csv` }));
    } catch (err) {
      errorMsg = t("excel.saveError", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function commitFormulaBar() {
    const ws = getActiveWorksheet();
    if (!ws) return;
    const prevVal = ws.getValueFromCoords(activeBounds.x1, activeBounds.y1, false);
    const prevStr = prevVal === null || prevVal === undefined ? "" : String(prevVal);
    if (prevStr === formulaValue) return;
    ws.setValueFromCoords(activeBounds.x1, activeBounds.y1, formulaValue);
    refreshSelectionInfo(ws, activeBounds.x1, activeBounds.y1, activeBounds.x2, activeBounds.y2);
    scheduleAutoSave();
  }

  function handleFormulaKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      commitFormulaBar();
      (e.currentTarget as HTMLInputElement).blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      const ws = getActiveWorksheet();
      if (ws) {
        const rawVal = ws.getValueFromCoords(activeBounds.x1, activeBounds.y1, false);
        formulaValue = rawVal === null || rawVal === undefined ? "" : String(rawVal);
      }
      (e.currentTarget as HTMLInputElement).blur();
    }
  }

  function actionUndo() {
    getActiveWorksheet()?.undo();
  }

  function actionRedo() {
    getActiveWorksheet()?.redo();
  }

  function actionInsertRow() {
    const ws = getActiveWorksheet();
    if (!ws) return;
    ws.insertRow(1, activeBounds.y1);
  }

  function actionDeleteRow() {
    const ws = getActiveWorksheet();
    if (!ws) return;
    const count = activeBounds.y2 - activeBounds.y1 + 1;
    ws.deleteRow(activeBounds.y1, count);
  }

  function actionInsertCol() {
    const ws = getActiveWorksheet();
    if (!ws) return;
    ws.insertColumn(1, activeBounds.x1);
  }

  function actionDeleteCol() {
    const ws = getActiveWorksheet();
    if (!ws) return;
    const count = activeBounds.x2 - activeBounds.x1 + 1;
    ws.deleteColumn(activeBounds.x1, count);
  }

  function actionToggleMerge() {
    const ws = getActiveWorksheet();
    if (!ws) return;
    const cellName = coordsToCellName(activeBounds.x1, activeBounds.y1);
    const existing = (ws.options?.mergeCells as Record<string, [number, number]> | undefined)?.[cellName];
    if (existing) {
      ws.removeMerge(cellName);
      scheduleAutoSave();
      return;
    }
    const colspan = activeBounds.x2 - activeBounds.x1 + 1;
    const rowspan = activeBounds.y2 - activeBounds.y1 + 1;
    if (colspan > 1 || rowspan > 1) {
      ws.setMerge(cellName, colspan, rowspan);
      scheduleAutoSave();
    }
  }

  function applyStyleToSelection(prop: string, value: string, toggle = false) {
    const ws = getActiveWorksheet();
    if (!ws) return;
    const firstCell = coordsToCellName(activeBounds.x1, activeBounds.y1);
    let nextValue = value;
    if (toggle) {
      const current = String(ws.getStyle(firstCell, prop) || "");
      if (current.includes(value) || (value === "bold" && Number(current) >= 600)) {
        nextValue = prop === "font-weight" ? "normal" : "";
      }
    }
    for (let r = activeBounds.y1; r <= activeBounds.y2; r++) {
      for (let c = activeBounds.x1; c <= activeBounds.x2; c++) {
        ws.setStyle(coordsToCellName(c, r), prop, nextValue);
      }
    }
    scheduleAutoSave();
  }

  function handleGlobalKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      flushAutoSaveNow();
      flashStatus(t("excel.autoSaved"));
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === "hidden") {
      flushAutoSaveNow();
    }
  }

  function formatStatNumber(n: number): string {
    if (Number.isInteger(n)) return n.toLocaleString();
    return Number(n.toFixed(4)).toLocaleString();
  }

  async function initWorkbook() {
    loadingFile = true;
    try {
      const queryDocId = router.getQueryParams().get("docId");
      let stored = queryDocId ? await getDocument<SerializedWorkbook>(queryDocId) : null;
      if (!stored) {
        const lastId = getLastOpenedDocId("excel");
        if (lastId) {
          stored = await getDocument<SerializedWorkbook>(lastId);
        }
      }
      if (!stored) {
        stored = await getLatestDocument<SerializedWorkbook>("excel");
      }

      if (isDestroyed) return;

      if (stored && stored.toolId === "excel" && stored.payload) {
        currentDocId = stored.id;
        docCreatedAt = stored.createdAt;
        fileName = stored.fileName || defaultBlankName();
        isDirty = false;
        saveState = "saved";
        const sheets = deserializeWorkbook(stored.payload);
        mountWorksheets(sheets, stored.payload.activeSheetIndex ?? 0);
        setLastOpenedDocId("excel", stored.id);
        router.replaceQuery({ docId: stored.id });

        // Ensure history entry exists if IndexedDB document outlived history metadata
        if (!historyStore.forTool("excel").some((e) => e.id === stored.id)) {
          const meta = buildWorkbookPreview(stored.payload);
          void historyStore.upsert({
            id: stored.id,
            toolId: "excel",
            timestamp: stored.updatedAt,
            summary: `${fileName}.xlsx`,
            inputPreview: [
              t("excel.sheetsCount", { count: String(meta.sheetCount) }),
              t("excel.dimensions", { rows: String(meta.rows), cols: String(meta.cols) }),
              formatByteSize(meta.approxBytes),
            ].join(" · "),
            outputPreview: meta.previewText,
            params: { docId: stored.id },
          });
        }
        return;
      }

      // First visit or empty history: create a blank workbook and persist it
      createAndPersistWorkbook(defaultBlankName(), createBlankWorksheets());
    } catch (err) {
      console.warn("Excel restore failed, falling back to blank workbook:", err);
      if (!isDestroyed) {
        createAndPersistWorkbook(defaultBlankName(), createBlankWorksheets());
      }
    } finally {
      if (!isDestroyed) {
        loadingFile = false;
      }
    }
  }

  $effect(() => {
    jspreadsheet.setDictionary(getJssDictionary(i18n.locale));
  });

  onMount(() => {
    window.addEventListener("keydown", handleGlobalKeydown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    void initWorkbook();
  });

  onDestroy(() => {
    isDestroyed = true;
    window.removeEventListener("keydown", handleGlobalKeydown);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    flushAutoSaveNow();
    clearScheduledSave();
    if (statusTimer) clearTimeout(statusTimer);
    destroySpreadsheet();
  });
</script>

<input
  bind:this={fileInput}
  type="file"
  accept=".xlsx,.xls,.csv,.tsv,.ods,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
  class="hidden-file-input"
  onchange={handleFileChange}
/>

<div
  class="excel-shell panel"
  role="region"
  aria-label={t("tool.excel.name")}
  ondragover={(e) => {
    e.preventDefault();
    isDragging = true;
  }}
  ondragleave={(e) => {
    if (e.currentTarget === e.target) isDragging = false;
  }}
  ondrop={handleDrop}
>
  <!-- Primary File Toolbar -->
  <div class="excel-toolbar">
    <div class="toolbar-group">
      <button type="button" class="btn btn-sm" onclick={handleNewBlank} title={t("excel.newBlank")}>
        <Icon name="file-plus" size={14} />
        <span>{t("excel.newBlank")}</span>
      </button>
      <button
        type="button"
        class="btn btn-sm"
        onclick={() => fileInput?.click()}
        disabled={loadingFile}
        title={t("excel.openFile")}
      >
        <Icon name="folder-open" size={14} />
        <span>{loadingFile ? t("excel.opening") : t("excel.openFile")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handleLoadSample} title={t("common.sample")}>
        <Icon name="sparkles" size={14} />
        <span>{t("common.sample")}</span>
      </button>
    </div>

    <div class="filename-wrap">
      <Icon name="table" size={14} class="filename-icon" />
      <input
        type="text"
        class="filename-input"
        bind:value={fileName}
        oninput={() => scheduleAutoSave(500)}
        aria-label={t("excel.fileName")}
        placeholder={t("excel.fileNamePlaceholder")}
      />
      {#if saveState === "saving"}
        <span class="save-dot saving" title={t("excel.autoSaving")}></span>
      {:else if saveState === "saved"}
        <span class="save-dot saved" title={t("excel.autoSaved")}></span>
      {:else if saveState === "error"}
        <span class="save-dot error" title={t("excel.autoSaveError")}></span>
      {/if}
    </div>

    <div class="toolbar-spacer"></div>

    <div class="toolbar-group">
      <button type="button" class="btn btn-sm btn-primary" onclick={handleExportXlsx}>
        <Icon name="download" size={14} />
        <span>{t("excel.saveXlsx")}</span>
      </button>
      <button type="button" class="btn btn-sm" onclick={handleExportCsv}>
        <Icon name="download" size={14} />
        <span>{t("excel.saveCsv")}</span>
      </button>
    </div>
  </div>

  <!-- Secondary Quick-Edit Ribbon -->
  <div class="excel-ribbon">
    <div class="ribbon-group">
      <button type="button" class="btn btn-sm btn-ghost icon-btn" onclick={actionUndo} title={t("excel.undo")}>
        <Icon name="undo" size={14} />
      </button>
      <button type="button" class="btn btn-sm btn-ghost icon-btn" onclick={actionRedo} title={t("excel.redo")}>
        <Icon name="redo" size={14} />
      </button>
    </div>

    <span class="ribbon-sep"></span>

    <div class="ribbon-group">
      <button type="button" class="btn btn-sm btn-ghost" onclick={actionInsertRow} title={t("excel.insertRow")}>
        <Icon name="plus" size={13} />
        <span>{t("excel.row")}</span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={actionDeleteRow} title={t("excel.deleteRow")}>
        <Icon name="minus" size={13} />
        <span>{t("excel.row")}</span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={actionInsertCol} title={t("excel.insertCol")}>
        <Icon name="plus" size={13} />
        <span>{t("excel.col")}</span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={actionDeleteCol} title={t("excel.deleteCol")}>
        <Icon name="minus" size={13} />
        <span>{t("excel.col")}</span>
      </button>
    </div>

    <span class="ribbon-sep"></span>

    <div class="ribbon-group">
      <button
        type="button"
        class="btn btn-sm btn-ghost icon-btn"
        onclick={() => applyStyleToSelection("font-weight", "bold", true)}
        title={t("excel.bold")}
      >
        <Icon name="bold" size={14} />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost icon-btn"
        onclick={() => applyStyleToSelection("text-align", "left")}
        title={t("excel.alignLeft")}
      >
        <Icon name="align-left" size={14} />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost icon-btn"
        onclick={() => applyStyleToSelection("text-align", "center")}
        title={t("excel.alignCenter")}
      >
        <Icon name="align-center" size={14} />
      </button>
      <button
        type="button"
        class="btn btn-sm btn-ghost icon-btn"
        onclick={() => applyStyleToSelection("text-align", "right")}
        title={t("excel.alignRight")}
      >
        <Icon name="align-right" size={14} />
      </button>
      <button type="button" class="btn btn-sm btn-ghost" onclick={actionToggleMerge} title={t("excel.mergeCells")}>
        <span>{t("excel.mergeCells")}</span>
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    {#if statusMsg}
      <span class="badge badge-success">{statusMsg}</span>
    {/if}
  </div>

  <!-- Formula Bar -->
  <div class="formula-bar">
    <div class="cell-ref mono" title={t("excel.activeCell")}>{activeCellLabel}</div>
    <div class="fx-label mono" aria-hidden="true">fx</div>
    <input
      type="text"
      class="formula-input mono"
      bind:value={formulaValue}
      placeholder={t("excel.formulaPlaceholder")}
      aria-label={t("excel.formulaBar")}
      onkeydown={handleFormulaKeydown}
      onblur={commitFormulaBar}
    />
  </div>

  {#if errorMsg}
    <div class="alert alert-error excel-alert">
      <span>{errorMsg}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick={() => (errorMsg = "")} aria-label={t("nav.close")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  <!-- Spreadsheet Viewport -->
  <div class="sheet-stage">
    <div class="sheet-host" bind:this={sheetHost}></div>

    {#if isDragging}
      <div class="drop-overlay">
        <div class="drop-card">
          <Icon name="upload" size={28} />
          <p>{t("excel.dropHint")}</p>
        </div>
      </div>
    {/if}
  </div>

  <!-- Status Bar -->
  <div class="excel-statusbar">
    <div class="status-left">
      <span class="status-item">{activeSheetName}</span>
      <span class="status-dot">·</span>
      <span class="status-item">{t("excel.dimensions", { rows: String(sheetRows), cols: String(sheetCols) })}</span>
      <span class="status-dot">·</span>
      <span class="status-item">{t("excel.sheetsCount", { count: String(sheetCount) })}</span>
      {#if saveState === "saving"}
        <span class="status-dot">·</span>
        <span class="status-item status-saving">{t("excel.autoSaving")}</span>
      {:else if saveState === "saved"}
        <span class="status-dot">·</span>
        <span class="status-item status-saved">{t("excel.autoSaved")}</span>
      {:else if saveState === "error"}
        <span class="status-dot">·</span>
        <span class="status-item status-error">{t("excel.autoSaveError")}</span>
      {/if}
    </div>

    <div class="status-right">
      {#if selectionCount > 0}
        <span class="status-item">{t("excel.statCount", { val: String(selectionCount) })}</span>
        {#if numericCount > 0}
          <span class="status-dot">·</span>
          <span class="status-item">{t("excel.statSum", { val: formatStatNumber(selectionSum) })}</span>
          <span class="status-dot">·</span>
          <span class="status-item">{t("excel.statAvg", { val: formatStatNumber(selectionAvg) })}</span>
        {/if}
      {:else}
        <span class="status-item status-hint">{t("excel.dropShortHint")}</span>
      {/if}
    </div>
  </div>
</div>

<style>
  .hidden-file-input {
    display: none;
  }

  .excel-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
    min-height: 540px;
  }

  .excel-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .toolbar-group,
  .ribbon-group {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .filename-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    min-width: 150px;
    max-width: 240px;
  }

  .filename-wrap:focus-within {
    border-color: var(--primary);
    box-shadow: 0 0 0 2px var(--primary-soft);
  }

  .filename-wrap :global(.filename-icon) {
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .filename-input {
    border: none;
    background: transparent;
    outline: none;
    width: 100%;
    font-size: 13px;
    font-weight: 500;
    color: var(--text);
  }

  .save-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .save-dot.saving {
    background: var(--warning);
  }

  .save-dot.saved {
    background: var(--success);
  }

  .save-dot.error {
    background: var(--danger);
  }

  .excel-ribbon {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 5px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .ribbon-sep {
    width: 1px;
    height: 18px;
    background: var(--border-strong);
    margin: 0 4px;
  }

  .icon-btn {
    padding: 5px 7px;
  }

  .formula-bar {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    height: 34px;
  }

  .cell-ref {
    min-width: 76px;
    padding: 0 10px;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    border-right: 1px solid var(--border);
    background: var(--bg-subtle);
    user-select: none;
  }

  .fx-label {
    padding: 0 10px;
    font-size: 12px;
    font-style: italic;
    font-weight: 600;
    color: var(--text-muted);
    border-right: 1px solid var(--border);
    height: 100%;
    display: flex;
    align-items: center;
    user-select: none;
  }

  .formula-input {
    flex: 1;
    height: 100%;
    border: none;
    background: transparent;
    padding: 0 10px;
    font-size: 13px;
    color: var(--text);
    outline: none;
  }

  .excel-alert {
    margin: 8px 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .sheet-stage {
    position: relative;
    flex: 1;
    height: calc(100vh - 330px);
    min-height: 420px;
    background: var(--bg);
    overflow: hidden;
  }

  .sheet-host {
    width: 100%;
    height: 100%;

    /* Map Jspreadsheet CE theme tokens to PWAUtil design tokens */
    --border_color: var(--border-strong);
    --border_color_highlighted: var(--primary);
    --header_background: var(--bg-subtle);
    --header_color: var(--text-secondary);
    --header_background_highlighted: var(--primary-soft);
    --header_color_highlighted: var(--primary);
    --content_background: var(--bg-elevated);
    --content_color: var(--text);
    --content_background_highlighted: var(--bg-subtle);
    --content_color_highlighted: var(--text);
    --selection: var(--primary-soft);
    --cursor: var(--primary-soft);
    --menu_background: var(--bg-elevated);
    --menu_color: var(--text);
    --menu_background_highlighted: var(--bg-subtle);
    --menu_color_highlighted: var(--text);
    --menu_box_shadow: var(--shadow-md);
  }

  /* Make Jspreadsheet CE fill the viewport cleanly */
  .sheet-host :global(.jss_spreadsheet) {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--text);
  }

  .sheet-host :global(.jtabs) {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  .sheet-host :global(.jtabs-content) {
    flex: 1;
    min-height: 0;
    width: 100%;
    overflow: hidden;
  }

  .sheet-host :global(.jtabs-content > div) {
    width: 100%;
    height: 100%;
  }

  .sheet-host :global(.jss_container) {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    padding: 0;
  }

  .sheet-host :global(.jss_content) {
    flex: 1;
    width: 100% !important;
    height: 100% !important;
    max-width: 100% !important;
    max-height: 100% !important;
    border: none;
    overflow: auto !important;
  }

  .sheet-host :global(.jss_worksheet) {
    font-family: var(--font-sans);
    font-size: 13px;
  }

  .sheet-host :global(.jss_worksheet > tbody > tr > td) {
    padding: 4px 7px;
  }

  .sheet-host :global(.jss_worksheet > thead > tr > td) {
    font-weight: 600;
    font-size: 12px;
    padding: 5px 6px;
  }

  .sheet-host :global(.jss_worksheet > tbody > tr > td > input),
  .sheet-host :global(.jss_worksheet > tbody > tr > td > textarea) {
    background: var(--bg-elevated);
    color: var(--text);
  }

  /* Sheet tabs bar */
  .sheet-host :global(.jtabs-headers) {
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    padding: 4px 8px 0;
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .sheet-host :global(.jtabs-headers > div) {
    color: var(--text-secondary);
    background: transparent;
    border: 1px solid transparent;
    border-bottom: none;
    border-radius: 6px 6px 0 0;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }

  .sheet-host :global(.jtabs-headers > div:hover) {
    background: var(--bg-hover);
    color: var(--text);
  }

  .sheet-host :global(.jtabs-headers > div.jtabs-selected) {
    background: var(--bg-elevated);
    color: var(--primary);
    border-color: var(--border);
    font-weight: 600;
  }

  .sheet-host :global(.jss_corner) {
    background-color: var(--primary) !important;
    border-color: var(--bg-elevated) !important;
  }

  .drop-overlay {
    position: absolute;
    inset: 0;
    z-index: 40;
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .drop-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 28px 36px;
    border: 2px dashed var(--primary);
    border-radius: var(--radius-lg);
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 500;
    box-shadow: var(--shadow-md);
  }

  .drop-card p {
    margin: 0;
    font-size: 14px;
  }

  .excel-statusbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    border-top: 1px solid var(--border);
    background: var(--bg-subtle);
    font-size: 12px;
    color: var(--text-muted);
  }

  .status-left,
  .status-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .status-dot {
    opacity: 0.5;
  }

  .status-saving {
    color: var(--warning);
    font-weight: 500;
  }

  .status-saved {
    color: var(--success);
    font-weight: 500;
  }

  .status-error {
    color: var(--danger);
    font-weight: 500;
  }

  .status-hint {
    opacity: 0.85;
  }

  @media (max-width: 760px) {
    .filename-wrap {
      max-width: 100%;
      flex: 1 1 140px;
    }

    .sheet-stage {
      height: calc(100vh - 380px);
      min-height: 360px;
    }
  }
</style>

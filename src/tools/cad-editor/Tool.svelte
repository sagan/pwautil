<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    AcApDocManager,
    AcApI18n,
    AcEdOpenMode,
  } from "@mlightcad/cad-simple-viewer";
  import {
    AcDbDatabaseConverterManager,
    AcDbFileType,
    type AcDbDatabase,
  } from "@mlightcad/data-model";
  import { AcDbLibreDwgConverter } from "@mlightcad/libredwg-converter";
  import { AcApSvgConvertor, createSvgPlugin } from "@mlightcad/cad-svg-plugin";
  import Icon from "../../lib/components/Icon.svelte";
  import { i18n, t } from "../../lib/i18n/i18n.svelte";
  import { router } from "../../lib/router/router.svelte";
  import { formatByteSize } from "../../lib/storage/documents";
  import { historyStore } from "../../lib/storage/history.svelte";
  import { formatRelativeTime } from "../../lib/utils/clipboard";
  import {
    createBlankDxfBytes,
    inspectDatabaseStats,
    serializeDatabaseToDxf,
  } from "./blank-dxf";
  import {
    deleteCadRecord,
    detectCadFormat,
    findExistingCadHandleRecord,
    generateCadId,
    getCadRecord,
    getLastOpenedCadId,
    listCadRecords,
    openCadWithPicker,
    persistCadToBrowserStorage,
    readFileFromHandle,
    readFileFromOpfs,
    saveCadRecord,
    saveDxfWithPicker,
    setLastOpenedCadId,
    supportsFileSystemAccess,
    supportsOpfs,
    supportsSaveFilePicker,
    writeDataToHandle,
    type CadFormat,
    type CadStorageMode,
    type StoredCadRecord,
  } from "./cad-storage";

  const TOOL_ID = "cad-editor";
  const CAD_WORKER_BASE = "/assets/cad";

  type ToolbarTab = "draw" | "modify" | "annotate" | "view";

  interface CadCommandButton {
    cmd: string;
    labelKey: string;
    shortcut?: string;
  }

  const DRAW_COMMANDS: CadCommandButton[] = [
    { cmd: "line", labelKey: "cad.cmd.line", shortcut: "L" },
    { cmd: "pline", labelKey: "cad.cmd.pline", shortcut: "PL" },
    { cmd: "circle", labelKey: "cad.cmd.circle", shortcut: "C" },
    { cmd: "arc", labelKey: "cad.cmd.arc", shortcut: "A" },
    { cmd: "rectang", labelKey: "cad.cmd.rectang", shortcut: "REC" },
    { cmd: "polygon", labelKey: "cad.cmd.polygon", shortcut: "POL" },
    { cmd: "ellipse", labelKey: "cad.cmd.ellipse", shortcut: "EL" },
    { cmd: "spline", labelKey: "cad.cmd.spline", shortcut: "SPL" },
    { cmd: "point", labelKey: "cad.cmd.point", shortcut: "PO" },
    { cmd: "-hatch", labelKey: "cad.cmd.hatch", shortcut: "H" },
    { cmd: "revcloud", labelKey: "cad.cmd.revcloud" },
  ];

  const MODIFY_COMMANDS: CadCommandButton[] = [
    { cmd: "move", labelKey: "cad.cmd.move", shortcut: "M" },
    { cmd: "copy", labelKey: "cad.cmd.copy", shortcut: "CO" },
    { cmd: "rotate", labelKey: "cad.cmd.rotate", shortcut: "RO" },
    { cmd: "scale", labelKey: "cad.cmd.scale", shortcut: "SC" },
    { cmd: "mirror", labelKey: "cad.cmd.mirror", shortcut: "MI" },
    { cmd: "offset", labelKey: "cad.cmd.offset", shortcut: "O" },
    { cmd: "trim", labelKey: "cad.cmd.trim", shortcut: "TR" },
    { cmd: "extend", labelKey: "cad.cmd.extend", shortcut: "EX" },
    { cmd: "fillet", labelKey: "cad.cmd.fillet", shortcut: "F" },
    { cmd: "chamfer", labelKey: "cad.cmd.chamfer", shortcut: "CHA" },
    { cmd: "stretch", labelKey: "cad.cmd.stretch", shortcut: "S" },
    { cmd: "explode", labelKey: "cad.cmd.explode", shortcut: "X" },
    { cmd: "join", labelKey: "cad.cmd.join", shortcut: "J" },
    { cmd: "erase", labelKey: "cad.cmd.erase", shortcut: "E" },
  ];

  const ANNOTATE_COMMANDS: CadCommandButton[] = [
    { cmd: "mtext", labelKey: "cad.cmd.mtext", shortcut: "MT" },
    { cmd: "leader", labelKey: "cad.cmd.leader" },
    { cmd: "dimlinear", labelKey: "cad.cmd.dimlinear" },
    { cmd: "dimaligned", labelKey: "cad.cmd.dimaligned" },
    { cmd: "dimradius", labelKey: "cad.cmd.dimradius" },
    { cmd: "dimdiameter", labelKey: "cad.cmd.dimdiameter" },
    { cmd: "dimangular", labelKey: "cad.cmd.dimangular" },
    { cmd: "dimarc", labelKey: "cad.cmd.dimarc" },
  ];

  const VIEW_COMMANDS: CadCommandButton[] = [
    { cmd: "select", labelKey: "cad.cmd.select" },
    { cmd: "pan", labelKey: "cad.cmd.pan", shortcut: "P" },
    { cmd: "zoom", labelKey: "cad.cmd.zoom", shortcut: "Z" },
    { cmd: "3dorbit", labelKey: "cad.cmd.orbit" },
    { cmd: "layer", labelKey: "cad.cmd.layer", shortcut: "LA" },
    { cmd: "regen", labelKey: "cad.cmd.regen", shortcut: "RE" },
    { cmd: "readingmode", labelKey: "cad.cmd.readingMode" },
    { cmd: "switchbg", labelKey: "cad.cmd.switchBg" },
  ];

  let shellEl: HTMLDivElement | undefined = $state();
  let cadContainer: HTMLDivElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();
  let opfsImportInput: HTMLInputElement | undefined = $state();

  const hasFsa = supportsFileSystemAccess();
  const hasSavePicker = supportsSaveFilePicker();
  const hasOpfs = supportsOpfs();

  let engineReady = $state(false);
  let hasDrawing = $state(false);
  let activeDrawingId = $state<string | null>(null);
  let activeStorageMode = $state<CadStorageMode>("memory");
  let activeFileHandle = $state.raw<FileSystemFileHandle | null>(null);
  let activeOpfsFileName = $state<string | undefined>(undefined);

  let fileName = $state("Untitled.dxf");
  let fileFormat = $state<CadFormat>("dxf");
  let fileSize = $state(0);
  let entityCount = $state(0);
  let layerCount = $state(0);
  let isDirty = $state(false);
  let drawingCreatedAt = $state(Date.now());

  let loading = $state(false);
  let saving = $state(false);
  let exporting = $state(false);
  let isDragging = $state(false);
  let errorMsg = $state("");
  let statusMsg = $state("");

  let activeTab = $state<ToolbarTab>("draw");
  let commandInput = $state("");
  let lastCommand = $state("");
  let showSavedPanel = $state(false);
  let showExportMenu = $state(false);
  let isFullscreen = $state(false);

  let savedRecords = $state<StoredCadRecord[]>([]);
  let pendingPermission = $state<StoredCadRecord | null>(null);

  let docManager: AcApDocManager | null = null;
  let dbCleanups: Array<() => void> = [];
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let statsTimer: ReturnType<typeof setTimeout> | null = null;
  let openSeq = 0;
  let suppressDirty = false;

  let activeCommands = $derived.by(() => {
    switch (activeTab) {
      case "draw":
        return DRAW_COMMANDS;
      case "modify":
        return MODIFY_COMMANDS;
      case "annotate":
        return ANNOTATE_COMMANDS;
      case "view":
        return VIEW_COMMANDS;
    }
  });

  function defaultBlankFileName(): string {
    return i18n.locale === "zh-CN" ? "未命名图纸.dxf" : "Untitled.dxf";
  }

  function ensureDxfExtension(name: string): string {
    const trimmed = name.trim() || defaultBlankFileName();
    if (trimmed.toLowerCase().endsWith(".dxf")) return trimmed;
    return `${trimmed.replace(/\.[^.]+$/, "")}.dxf`;
  }

  function flashStatus(msg: string) {
    statusMsg = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusMsg = "";
    }, 3600);
  }

  function storageModeLabel(mode: CadStorageMode): string {
    switch (mode) {
      case "fsa":
        return t("cad.badgeFsa");
      case "opfs":
        return t("cad.badgeOpfs");
      case "idb":
        return t("cad.badgeStored");
      default:
        return t("cad.badgeMemory");
    }
  }

  async function refreshSavedRecords() {
    savedRecords = await listCadRecords();
  }

  async function syncRecordToHistory(record: StoredCadRecord) {
    const storageTag = storageModeLabel(record.storageMode);
    await historyStore.upsert({
      id: record.id,
      toolId: TOOL_ID,
      timestamp: record.updatedAt,
      summary: record.fileName,
      inputPreview: `${record.format.toUpperCase()} · ${formatByteSize(record.fileSize)} · ${storageTag}`,
      outputPreview: t("cad.statsSummary", {
        entities: record.entityCount,
        layers: record.layerCount,
      }),
      params: { drawingId: record.id },
    });
  }

  function ensureDwgConverterRegistered() {
    const manager = AcDbDatabaseConverterManager.instance;
    if (!manager.get(AcDbFileType.DWG)) {
      const converter = new AcDbLibreDwgConverter({
        useWorker: true,
        parserWorkerUrl: `${CAD_WORKER_BASE}/libredwg-parser-worker.js`,
      });
      manager.register(AcDbFileType.DWG, converter);
    }
  }

  function clearDbListeners() {
    for (const fn of dbCleanups) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
    dbCleanups = [];
  }

  function refreshStatsFromDatabase(db?: AcDbDatabase | null) {
    if (!db) return;
    const stats = inspectDatabaseStats(db);
    entityCount = stats.entityCount;
    layerCount = stats.layerCount;
  }

  function attachDatabaseListeners(db: AcDbDatabase) {
    clearDbListeners();

    const onChange = () => {
      if (suppressDirty) return;
      isDirty = true;
      if (statsTimer) clearTimeout(statsTimer);
      statsTimer = setTimeout(() => {
        refreshStatsFromDatabase(docManager?.curDocument?.database);
      }, 250);
    };

    const events = [
      db.events.entityAppended,
      db.events.entityModified,
      db.events.entityErased,
      db.events.layerAppended,
      db.events.layerModified,
      db.events.layerErased,
    ];

    for (const ev of events) {
      if (ev && typeof ev.addEventListener === "function") {
        ev.addEventListener(onChange);
        dbCleanups.push(() => ev.removeEventListener(onChange));
      }
    }
  }

  async function initCadEngine(): Promise<AcApDocManager | null> {
    if (docManager) return docManager;
    await tick();
    if (!cadContainer) return null;

    ensureDwgConverterRegistered();
    AcApI18n.setCurrentLocale(i18n.locale === "zh-CN" ? "zh" : "en");

    const svgPlugin = await createSvgPlugin();
    const instance = AcApDocManager.createInstance({
      container: cadContainer,
      autoResize: true,
      builtinOpenFileDialog: false,
      openFileProgressShowBrand: false,
      webworkerFileUrls: {
        mtextRender: `${CAD_WORKER_BASE}/mtext-renderer-worker.js`,
        dwgParser: `${CAD_WORKER_BASE}/libredwg-parser-worker.js`,
      },
      plugins: {
        fromConfig: [svgPlugin],
      },
      simpleUi: {
        host: cadContainer,
        dockPanel: {
          enabled: true,
          defaultOpen: false,
          defaultSide: "left",
          defaultWidth: 270,
        },
        toolbar: {
          placement: "right",
        },
      },
    });

    if (!instance) {
      throw new Error(t("cad.engineInitError"));
    }

    docManager = instance;
    engineReady = true;
    return instance;
  }

  async function loadBufferIntoViewer(params: {
    name: string;
    buffer: ArrayBuffer;
    storageMode: CadStorageMode;
    drawingId: string | null;
    fileHandle?: FileSystemFileHandle | null;
    opfsFileName?: string;
    createdAt?: number;
  }): Promise<boolean> {
    const seq = ++openSeq;
    loading = true;
    errorMsg = "";
    pendingPermission = null;

    try {
      const mgr = await initCadEngine();
      if (!mgr || seq !== openSeq) return false;

      suppressDirty = true;
      const ok = await mgr.openDocument(params.name, params.buffer, {
        mode: AcEdOpenMode.Write,
      });

      if (seq !== openSeq) return false;
      if (!ok) {
        throw new Error(t("cad.openError"));
      }

      const db = mgr.curDocument.database;
      attachDatabaseListeners(db);
      refreshStatsFromDatabase(db);

      hasDrawing = true;
      fileName = params.name;
      fileFormat = detectCadFormat(params.name);
      fileSize = params.buffer.byteLength;
      activeDrawingId = params.drawingId;
      activeStorageMode = params.storageMode;
      activeFileHandle = params.fileHandle ?? null;
      activeOpfsFileName = params.opfsFileName;
      drawingCreatedAt = params.createdAt ?? Date.now();
      isDirty = false;
      showSavedPanel = false;

      // Allow initial geometry events to settle before enabling dirty tracking
      setTimeout(() => {
        if (seq === openSeq) {
          suppressDirty = false;
          refreshStatsFromDatabase(mgr.curDocument?.database);
        }
      }, 400);

      return true;
    } catch (err) {
      suppressDirty = false;
      errorMsg = err instanceof Error ? err.message : t("cad.openError");
      return false;
    } finally {
      if (seq === openSeq) {
        loading = false;
      }
    }
  }

  async function handleNewDrawing() {
    errorMsg = "";
    const blankBytes = createBlankDxfBytes();
    const blankName = defaultBlankFileName();
    const ok = await loadBufferIntoViewer({
      name: blankName,
      buffer: blankBytes.buffer.slice(
        blankBytes.byteOffset,
        blankBytes.byteOffset + blankBytes.byteLength,
      ) as ArrayBuffer,
      storageMode: "memory",
      drawingId: null,
      fileHandle: null,
      createdAt: Date.now(),
    });
    if (ok) {
      flashStatus(t("cad.statusNew"));
    }
  }

  async function openFromFsaHandle(file: File, handle: FileSystemFileHandle) {
    const buffer = await file.arrayBuffer();
    const existing = await findExistingCadHandleRecord(handle);
    const id = existing?.id ?? generateCadId();
    const createdAt = existing?.createdAt ?? Date.now();

    const ok = await loadBufferIntoViewer({
      name: file.name,
      buffer,
      storageMode: "fsa",
      drawingId: id,
      fileHandle: handle,
      createdAt,
    });
    if (!ok) return;

    const record: StoredCadRecord = {
      id,
      fileName: file.name,
      format: detectCadFormat(file.name),
      fileSize: file.size,
      entityCount,
      layerCount,
      storageMode: "fsa",
      fileHandle: handle,
      createdAt,
      updatedAt: Date.now(),
    };
    await saveCadRecord(record);
    setLastOpenedCadId(id);
    await syncRecordToHistory(record);
    await refreshSavedRecords();
    flashStatus(t("cad.statusOpenedFsa", { name: file.name }));
  }

  async function handleOpenFileClick() {
    errorMsg = "";
    if (hasFsa) {
      try {
        const picked = await openCadWithPicker();
        if (!picked) return;
        await openFromFsaHandle(picked.file, picked.handle);
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : t("cad.openError");
      }
      return;
    }
    fileInput?.click();
  }

  async function handleFileInputChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const ok = await loadBufferIntoViewer({
      name: file.name,
      buffer,
      storageMode: "memory",
      drawingId: null,
      fileHandle: null,
      createdAt: Date.now(),
    });
    if (ok) {
      flashStatus(t("cad.statusOpenedMemory", { name: file.name }));
    }
  }

  function handleImportOpfsClick() {
    errorMsg = "";
    opfsImportInput?.click();
  }

  async function handleImportOpfsChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    loading = true;
    errorMsg = "";
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const id = generateCadId();
      const format = detectCadFormat(file.name);

      const ok = await loadBufferIntoViewer({
        name: file.name,
        buffer: buffer.slice(0),
        storageMode: hasOpfs ? "opfs" : "idb",
        drawingId: id,
        fileHandle: null,
        createdAt: Date.now(),
      });
      if (!ok) return;

      const record = await persistCadToBrowserStorage({
        id,
        fileName: file.name,
        format,
        entityCount,
        layerCount,
        bytes,
        createdAt: drawingCreatedAt,
      });

      activeStorageMode = record.storageMode;
      activeOpfsFileName = record.opfsFileName;
      setLastOpenedCadId(record.id);
      await syncRecordToHistory(record);
      await refreshSavedRecords();
      flashStatus(t("cad.statusImportedOpfs", { name: file.name }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("cad.openError");
    } finally {
      loading = false;
    }
  }

  async function openStoredRecord(record: StoredCadRecord, requestPermission = false) {
    errorMsg = "";
    if (record.storageMode === "fsa" && record.fileHandle) {
      try {
        const res = await readFileFromHandle(record.fileHandle, requestPermission);
        if ("needsPermission" in res) {
          pendingPermission = record;
          return;
        }
        const buffer = await res.file.arrayBuffer();
        const ok = await loadBufferIntoViewer({
          name: res.file.name,
          buffer,
          storageMode: "fsa",
          drawingId: record.id,
          fileHandle: record.fileHandle,
          createdAt: record.createdAt,
        });
        if (!ok) return;

        const updated: StoredCadRecord = {
          ...record,
          fileName: res.file.name,
          format: detectCadFormat(res.file.name),
          fileSize: res.file.size,
          entityCount,
          layerCount,
          updatedAt: Date.now(),
        };
        await saveCadRecord(updated);
        setLastOpenedCadId(updated.id);
        await syncRecordToHistory(updated);
        await refreshSavedRecords();
        flashStatus(t("cad.statusOpenedFsa", { name: res.file.name }));
      } catch (err) {
        errorMsg = err instanceof Error ? err.message : t("cad.openError");
      }
      return;
    }

    if (record.storageMode === "opfs" && record.opfsFileName) {
      const file = await readFileFromOpfs(record.opfsFileName, record.fileName);
      if (!file) {
        errorMsg = t("cad.opfsMissing");
        return;
      }
      const buffer = await file.arrayBuffer();
      const ok = await loadBufferIntoViewer({
        name: record.fileName,
        buffer,
        storageMode: "opfs",
        drawingId: record.id,
        opfsFileName: record.opfsFileName,
        createdAt: record.createdAt,
      });
      if (ok) {
        setLastOpenedCadId(record.id);
        flashStatus(t("cad.statusOpenedOpfs", { name: record.fileName }));
      }
      return;
    }

    if (record.storageMode === "idb" && record.fileData) {
      const ok = await loadBufferIntoViewer({
        name: record.fileName,
        buffer: record.fileData.slice(0),
        storageMode: "idb",
        drawingId: record.id,
        createdAt: record.createdAt,
      });
      if (ok) {
        setLastOpenedCadId(record.id);
        flashStatus(t("cad.statusOpenedOpfs", { name: record.fileName }));
      }
    }
  }

  async function handleSave() {
    if (!hasDrawing || !docManager?.curDocument || saving) return;
    saving = true;
    errorMsg = "";

    try {
      const db = docManager.curDocument.database;
      refreshStatsFromDatabase(db);
      const { text, bytes } = serializeDatabaseToDxf(db);

      // Case 1: Chrome File System Access API handle (DXF) -> directly overwrite original file
      if (activeStorageMode === "fsa" && activeFileHandle && fileFormat === "dxf") {
        await writeDataToHandle(activeFileHandle, text);
        const now = Date.now();
        const id = activeDrawingId ?? generateCadId();
        const record: StoredCadRecord = {
          id,
          fileName,
          format: "dxf",
          fileSize: bytes.byteLength,
          entityCount,
          layerCount,
          storageMode: "fsa",
          fileHandle: activeFileHandle,
          createdAt: drawingCreatedAt,
          updatedAt: now,
        };
        await saveCadRecord(record);
        activeDrawingId = id;
        fileSize = bytes.byteLength;
        isDirty = false;
        setLastOpenedCadId(id);
        await syncRecordToHistory(record);
        await refreshSavedRecords();
        flashStatus(t("cad.statusSavedFsa", { name: fileName }));
        return;
      }

      // Case 2: Chrome File System Access API handle (DWG) -> DWG is read-only for binary write,
      // so save as DXF via showSaveFilePicker and bind the new DXF handle for future direct saves.
      if (activeStorageMode === "fsa" && fileFormat === "dwg" && hasSavePicker) {
        const dxfName = ensureDxfExtension(fileName);
        const newHandle = await saveDxfWithPicker(dxfName, text);
        if (!newHandle) return;
        const now = Date.now();
        const existing = await findExistingCadHandleRecord(newHandle);
        const id = existing?.id ?? generateCadId();
        const createdAt = existing?.createdAt ?? now;
        const record: StoredCadRecord = {
          id,
          fileName: newHandle.name,
          format: "dxf",
          fileSize: bytes.byteLength,
          entityCount,
          layerCount,
          storageMode: "fsa",
          fileHandle: newHandle,
          createdAt,
          updatedAt: now,
        };
        await saveCadRecord(record);
        activeDrawingId = id;
        activeFileHandle = newHandle;
        activeStorageMode = "fsa";
        fileName = newHandle.name;
        fileFormat = "dxf";
        fileSize = bytes.byteLength;
        drawingCreatedAt = createdAt;
        isDirty = false;
        setLastOpenedCadId(id);
        await syncRecordToHistory(record);
        await refreshSavedRecords();
        flashStatus(t("cad.statusSavedDwgAsDxf", { name: newHandle.name }));
        return;
      }

      // Case 3: Save to OPFS (with IndexedDB fallback) for OPFS/memory/non-FSA browsers
      await saveCurrentToOpfs(bytes);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("cad.saveError");
    } finally {
      saving = false;
    }
  }

  async function saveCurrentToOpfs(precomputedBytes?: Uint8Array) {
    if (!hasDrawing || !docManager?.curDocument) return;
    const db = docManager.curDocument.database;
    refreshStatsFromDatabase(db);
    const bytes = precomputedBytes ?? serializeDatabaseToDxf(db).bytes;
    const dxfName = ensureDxfExtension(fileName);
    const id =
      activeStorageMode === "opfs" || activeStorageMode === "idb"
        ? (activeDrawingId ?? generateCadId())
        : generateCadId();

    const record = await persistCadToBrowserStorage({
      id,
      fileName: dxfName,
      format: "dxf",
      entityCount,
      layerCount,
      bytes,
      createdAt: activeStorageMode === "opfs" || activeStorageMode === "idb" ? drawingCreatedAt : Date.now(),
      previousOpfsFileName: activeOpfsFileName,
    });

    activeDrawingId = record.id;
    activeStorageMode = record.storageMode;
    activeFileHandle = null;
    activeOpfsFileName = record.opfsFileName;
    fileName = record.fileName;
    fileFormat = "dxf";
    fileSize = record.fileSize;
    drawingCreatedAt = record.createdAt;
    isDirty = false;
    setLastOpenedCadId(record.id);
    await syncRecordToHistory(record);
    await refreshSavedRecords();
    flashStatus(t("cad.statusSavedOpfs", { name: record.fileName }));
  }

  async function handleSaveToOpfsClick() {
    if (!hasDrawing || saving) return;
    saving = true;
    errorMsg = "";
    try {
      await saveCurrentToOpfs();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("cad.saveError");
    } finally {
      saving = false;
    }
  }

  async function handleSaveAsFsa() {
    if (!hasDrawing || !docManager?.curDocument || !hasSavePicker || saving) return;
    saving = true;
    errorMsg = "";
    showExportMenu = false;
    try {
      const db = docManager.curDocument.database;
      refreshStatsFromDatabase(db);
      const { text, bytes } = serializeDatabaseToDxf(db);
      const handle = await saveDxfWithPicker(ensureDxfExtension(fileName), text);
      if (!handle) return;

      const existing = await findExistingCadHandleRecord(handle);
      const id = existing?.id ?? generateCadId();
      const now = Date.now();
      const createdAt = existing?.createdAt ?? now;
      const record: StoredCadRecord = {
        id,
        fileName: handle.name,
        format: "dxf",
        fileSize: bytes.byteLength,
        entityCount,
        layerCount,
        storageMode: "fsa",
        fileHandle: handle,
        createdAt,
        updatedAt: now,
      };
      await saveCadRecord(record);
      activeDrawingId = id;
      activeFileHandle = handle;
      activeStorageMode = "fsa";
      activeOpfsFileName = undefined;
      fileName = handle.name;
      fileFormat = "dxf";
      fileSize = bytes.byteLength;
      drawingCreatedAt = createdAt;
      isDirty = false;
      setLastOpenedCadId(id);
      await syncRecordToHistory(record);
      await refreshSavedRecords();
      flashStatus(t("cad.statusSavedFsa", { name: handle.name }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("cad.saveError");
    } finally {
      saving = false;
    }
  }

  function downloadBlob(blob: Blob, downloadName: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function handleExportDxf() {
    if (!hasDrawing || !docManager?.curDocument) return;
    showExportMenu = false;
    try {
      const { text } = serializeDatabaseToDxf(docManager.curDocument.database);
      const outName = ensureDxfExtension(fileName);
      downloadBlob(new Blob([text], { type: "application/dxf;charset=utf-8" }), outName);
      flashStatus(t("cad.statusExported", { name: outName }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("cad.exportError");
    }
  }

  async function handleExportSvg() {
    if (!hasDrawing || !docManager || exporting) return;
    showExportMenu = false;
    exporting = true;
    errorMsg = "";
    try {
      const convertor = new AcApSvgConvertor();
      await convertor.convert(docManager.context);
      flashStatus(t("cad.statusExported", { name: `${fileName.replace(/\.[^.]+$/, "")}.svg` }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("cad.exportError");
    } finally {
      exporting = false;
    }
  }

  function handleExportPng() {
    if (!hasDrawing || !docManager) return;
    showExportMenu = false;
    try {
      docManager.sendStringToExecute("pngout");
      flashStatus(t("cad.statusExported", { name: `${fileName.replace(/\.[^.]+$/, "")}.png` }));
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : t("cad.exportError");
    }
  }

  async function handleDeleteRecord(record: StoredCadRecord, e: MouseEvent) {
    e.stopPropagation();
    await deleteCadRecord(record.id);
    await historyStore.remove(record.id);
    if (activeDrawingId === record.id) {
      activeDrawingId = null;
      activeStorageMode = "memory";
      activeFileHandle = null;
      activeOpfsFileName = undefined;
    }
    if (pendingPermission?.id === record.id) {
      pendingPermission = null;
    }
    await refreshSavedRecords();
  }

  function runCadCommand(cmd: string) {
    if (!docManager || !hasDrawing) return;
    const trimmed = cmd.trim();
    if (!trimmed) return;
    lastCommand = trimmed.toUpperCase();
    try {
      docManager.sendStringToExecute(trimmed);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function handleCommandSubmit(e: Event) {
    e.preventDefault();
    const cmd = commandInput.trim();
    if (!cmd) return;
    commandInput = "";
    runCadCommand(cmd);
  }

  function handleCancelCommand() {
    if (!cadContainer) return;
    cadContainer.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }),
    );
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }),
    );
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

  async function handleDrop(e: DragEvent) {
    e.preventDefault();
    isDragging = false;
    errorMsg = "";

    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      for (const item of Array.from(items)) {
        if (item.kind !== "file") continue;
        const itemWithHandle = item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
        };
        if (hasFsa && typeof itemWithHandle.getAsFileSystemHandle === "function") {
          try {
            const handle = await itemWithHandle.getAsFileSystemHandle();
            if (handle && handle.kind === "file") {
              const fileHandle = handle as FileSystemFileHandle;
              const file = await fileHandle.getFile();
              if (/\.(dwg|dxf)$/i.test(file.name)) {
                await openFromFsaHandle(file, fileHandle);
                return;
              }
            }
          } catch {
            // fall through to standard File reading
          }
        }
        const file = item.getAsFile();
        if (file && /\.(dwg|dxf)$/i.test(file.name)) {
          const buffer = await file.arrayBuffer();
          const ok = await loadBufferIntoViewer({
            name: file.name,
            buffer,
            storageMode: "memory",
            drawingId: null,
            fileHandle: null,
            createdAt: Date.now(),
          });
          if (ok) {
            flashStatus(t("cad.statusOpenedMemory", { name: file.name }));
          }
          return;
        }
      }
    }

    const file = e.dataTransfer?.files?.[0];
    if (file && /\.(dwg|dxf)$/i.test(file.name)) {
      const buffer = await file.arrayBuffer();
      const ok = await loadBufferIntoViewer({
        name: file.name,
        buffer,
        storageMode: "memory",
        drawingId: null,
        fileHandle: null,
        createdAt: Date.now(),
      });
      if (ok) {
        flashStatus(t("cad.statusOpenedMemory", { name: file.name }));
      }
    } else if (file) {
      errorMsg = t("cad.unsupportedFile");
    }
  }

  function notifyCanvasResize() {
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
  }

  async function toggleFullscreen() {
    if (isFullscreen) {
      if (typeof document !== "undefined" && document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // ignore
        }
      }
      isFullscreen = false;
      notifyCanvasResize();
      return;
    }

    isFullscreen = true;
    if (shellEl && typeof shellEl.requestFullscreen === "function") {
      try {
        await shellEl.requestFullscreen();
      } catch {
        // Fallback to CSS fixed fullscreen
      }
    }
    notifyCanvasResize();
  }

  function handleFullscreenChange() {
    if (typeof document === "undefined") return;
    if (!document.fullscreenElement && isFullscreen) {
      isFullscreen = false;
    } else if (document.fullscreenElement === shellEl) {
      isFullscreen = true;
    }
    notifyCanvasResize();
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      if (hasDrawing) {
        e.preventDefault();
        void handleSave();
      }
    }
  }

  function handleWindowClick() {
    if (showExportMenu) showExportMenu = false;
  }

  $effect(() => {
    const loc = i18n.locale === "zh-CN" ? "zh" : "en";
    if (engineReady) {
      AcApI18n.setCurrentLocale(loc);
    }
  });

  let lastNavTick = -1;

  $effect(() => {
    const tickVal = router.navigationTick;
    if (tickVal === lastNavTick) return;
    lastNavTick = tickVal;
    const drawingId = router.getQueryParams().get("drawingId");
    if (drawingId && drawingId !== activeDrawingId) {
      void (async () => {
        const rec = await getCadRecord(drawingId);
        if (rec) {
          await openStoredRecord(rec, true);
        }
      })();
    }
  });

  onMount(async () => {
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    await refreshSavedRecords();

    const restoreId = router.getQueryParams().get("drawingId");
    if (restoreId) {
      const rec = await getCadRecord(restoreId);
      if (rec) {
        await openStoredRecord(rec, false);
        return;
      }
    }

    const lastId = getLastOpenedCadId();
    if (lastId) {
      const rec = await getCadRecord(lastId);
      if (rec) {
        await openStoredRecord(rec, false);
      }
    }
  });

  onDestroy(() => {
    if (typeof document !== "undefined") {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      if (document.fullscreenElement === shellEl) {
        void document.exitFullscreen().catch(() => {});
      }
    }
    if (statusTimer) clearTimeout(statusTimer);
    if (statsTimer) clearTimeout(statsTimer);
    clearDbListeners();
    if (docManager) {
      const mgr = docManager;
      docManager = null;
      void mgr.destroy();
    }
  });
</script>

<svelte:window onkeydown={handleWindowKeydown} onclick={handleWindowClick} />

<div
  class="cad-tool"
  class:fullscreen={isFullscreen}
  class:dragging={isDragging}
  bind:this={shellEl}
  role="region"
  aria-label={t("tool.cad-editor.name")}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
>
  <input
    bind:this={fileInput}
    type="file"
    accept=".dwg,.dxf"
    class="sr-only"
    onchange={handleFileInputChange}
  />
  <input
    bind:this={opfsImportInput}
    type="file"
    accept=".dwg,.dxf"
    class="sr-only"
    onchange={handleImportOpfsChange}
  />

  <!-- Top File & Action Bar -->
  <header class="cad-topbar">
    <div class="topbar-group">
      <button class="btn-primary" type="button" onclick={handleOpenFileClick} disabled={loading}>
        <Icon name="folder-open" size={15} />
        <span>{t("cad.openFile")}</span>
      </button>

      <button
        class="btn-secondary"
        type="button"
        onclick={handleImportOpfsClick}
        disabled={loading}
        title={t("cad.importOpfsHint")}
      >
        <Icon name="upload" size={15} />
        <span>{t("cad.importOpfs")}</span>
      </button>

      <button class="btn-secondary" type="button" onclick={handleNewDrawing} disabled={loading}>
        <Icon name="file-plus" size={15} />
        <span>{t("cad.newDrawing")}</span>
      </button>

      <button
        class="btn-secondary"
        class:active={showSavedPanel}
        type="button"
        onclick={() => (showSavedPanel = !showSavedPanel)}
      >
        <Icon name="database" size={15} />
        <span>{t("cad.savedFiles")}</span>
        {#if savedRecords.length > 0}
          <span class="count-pill">{savedRecords.length}</span>
        {/if}
      </button>
    </div>

    {#if hasDrawing}
      <div class="topbar-doc-info">
        <input
          class="doc-name-input"
          type="text"
          bind:value={fileName}
          aria-label={t("cad.fileName")}
          title={fileName}
        />
        <span class="badge format-badge">{fileFormat.toUpperCase()}</span>
        <span
          class="badge storage-badge"
          class:fsa={activeStorageMode === "fsa"}
          class:opfs={activeStorageMode === "opfs" || activeStorageMode === "idb"}
        >
          {storageModeLabel(activeStorageMode)}
        </span>
        {#if isDirty}
          <span class="dirty-dot" title={t("cad.unsavedChanges")}>●</span>
        {/if}
      </div>

      <div class="topbar-group topbar-right">
        <button
          class="btn-save"
          type="button"
          onclick={handleSave}
          disabled={saving || loading}
          title={activeStorageMode === "fsa" && fileFormat === "dxf"
            ? t("cad.saveOverwriteTip")
            : activeStorageMode === "fsa" && fileFormat === "dwg"
              ? t("cad.saveDwgTip")
              : t("cad.saveOpfsTip")}
        >
          <Icon name="save" size={15} />
          <span>
            {#if saving}
              {t("cad.saving")}
            {:else if activeStorageMode === "fsa" && fileFormat === "dxf"}
              {t("cad.saveDirect")}
            {:else if activeStorageMode === "fsa" && fileFormat === "dwg"}
              {t("cad.saveAsDxf")}
            {:else}
              {t("cad.save")}
            {/if}
          </span>
        </button>

        {#if activeStorageMode !== "opfs"}
          <button
            class="btn-secondary"
            type="button"
            onclick={handleSaveToOpfsClick}
            disabled={saving || loading}
            title={t("cad.saveToOpfsTip")}
          >
            <Icon name="hard-drive" size={15} />
            <span class="hide-sm">{t("cad.saveToOpfs")}</span>
          </button>
        {/if}

        <div class="export-dropdown" onclick={(e) => e.stopPropagation()} role="presentation">
          <button
            class="btn-secondary"
            type="button"
            onclick={() => (showExportMenu = !showExportMenu)}
            disabled={exporting || loading}
          >
            <Icon name="download" size={15} />
            <span>{t("cad.export")}</span>
          </button>

          {#if showExportMenu}
            <div class="dropdown-menu">
              <button type="button" class="dropdown-item" onclick={handleExportDxf}>
                <Icon name="file-code" size={14} />
                <span>{t("cad.exportDxf")}</span>
              </button>
              <button type="button" class="dropdown-item" onclick={handleExportSvg}>
                <Icon name="image" size={14} />
                <span>{t("cad.exportSvg")}</span>
              </button>
              <button type="button" class="dropdown-item" onclick={handleExportPng}>
                <Icon name="camera" size={14} />
                <span>{t("cad.exportPng")}</span>
              </button>
              {#if hasSavePicker}
                <div class="dropdown-sep"></div>
                <button type="button" class="dropdown-item" onclick={handleSaveAsFsa}>
                  <Icon name="save" size={14} />
                  <span>{t("cad.saveAsLocalDxf")}</span>
                </button>
              {/if}
            </div>
          {/if}
        </div>

        <button
          class="btn-secondary"
          class:active={isFullscreen}
          type="button"
          onclick={toggleFullscreen}
          title={isFullscreen ? t("cad.exitFullscreen") : t("cad.fullscreen")}
        >
          <Icon name={isFullscreen ? "minimize" : "maximize"} size={15} />
          <span class="hide-sm">{isFullscreen ? t("cad.exitFullscreen") : t("cad.fullscreen")}</span>
        </button>
      </div>
    {/if}
  </header>

  <!-- CAD Ribbon / Command Toolbar -->
  {#if hasDrawing}
    <div class="cad-ribbon">
      <div class="ribbon-tabs">
        <button
          type="button"
          class="ribbon-tab"
          class:active={activeTab === "draw"}
          onclick={() => (activeTab = "draw")}
        >
          {t("cad.tab.draw")}
        </button>
        <button
          type="button"
          class="ribbon-tab"
          class:active={activeTab === "modify"}
          onclick={() => (activeTab = "modify")}
        >
          {t("cad.tab.modify")}
        </button>
        <button
          type="button"
          class="ribbon-tab"
          class:active={activeTab === "annotate"}
          onclick={() => (activeTab = "annotate")}
        >
          {t("cad.tab.annotate")}
        </button>
        <button
          type="button"
          class="ribbon-tab"
          class:active={activeTab === "view"}
          onclick={() => (activeTab = "view")}
        >
          {t("cad.tab.view")}
        </button>

        <div class="ribbon-quick-actions">
          <button
            type="button"
            class="cmd-chip"
            onclick={() => runCadCommand("undo")}
            title={t("cad.cmd.undo")}
          >
            <Icon name="undo" size={13} />
            <span>{t("cad.cmd.undo")}</span>
          </button>
          <button
            type="button"
            class="cmd-chip"
            onclick={() => runCadCommand("redo")}
            title={t("cad.cmd.redo")}
          >
            <Icon name="redo" size={13} />
            <span>{t("cad.cmd.redo")}</span>
          </button>
          <button
            type="button"
            class="cmd-chip danger-chip"
            onclick={handleCancelCommand}
            title="ESC"
          >
            <span>ESC</span>
          </button>
        </div>
      </div>

      <div class="ribbon-commands">
        {#each activeCommands as item (item.cmd)}
          <button
            type="button"
            class="cmd-btn"
            onclick={() => runCadCommand(item.cmd)}
            title={item.shortcut ? `${t(item.labelKey)} (${item.shortcut})` : t(item.labelKey)}
          >
            <span>{t(item.labelKey)}</span>
            {#if item.shortcut}
              <kbd>{item.shortcut}</kbd>
            {/if}
          </button>
        {/each}
      </div>
    </div>
  {/if}

  <!-- Status / Error / Permission Banners -->
  {#if errorMsg}
    <div class="banner banner-error">
      <span>{errorMsg}</span>
      <button type="button" class="banner-close" onclick={() => (errorMsg = "")}>
        <Icon name="x" size={14} />
      </button>
    </div>
  {/if}

  {#if statusMsg}
    <div class="banner banner-info">
      <span>{statusMsg}</span>
    </div>
  {/if}

  {#if pendingPermission}
    <div class="banner banner-warn">
      <span>{t("cad.permissionNeeded", { name: pendingPermission.fileName })}</span>
      <div class="banner-actions">
        <button
          type="button"
          class="btn-primary btn-xs"
          onclick={() => pendingPermission && openStoredRecord(pendingPermission, true)}
        >
          {t("cad.grantPermission")}
        </button>
        <button
          type="button"
          class="btn-secondary btn-xs"
          onclick={() => (pendingPermission = null)}
        >
          {t("common.cancel")}
        </button>
      </div>
    </div>
  {/if}

  <!-- Main Workspace -->
  <div class="cad-workspace">
    {#if showSavedPanel}
      <aside class="saved-sidebar">
        <div class="saved-header">
          <h3>{t("cad.savedFilesTitle")}</h3>
          <button
            type="button"
            class="icon-btn"
            onclick={() => (showSavedPanel = false)}
            aria-label={t("common.close")}
          >
            <Icon name="x" size={15} />
          </button>
        </div>
        <div class="saved-list">
          {#if savedRecords.length === 0}
            <p class="saved-empty">{t("cad.savedEmpty")}</p>
          {:else}
            {#each savedRecords as rec (rec.id)}
              <div
                class="saved-item"
                class:active={rec.id === activeDrawingId}
                role="button"
                tabindex="0"
                onclick={() => openStoredRecord(rec, true)}
                onkeydown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void openStoredRecord(rec, true);
                  }
                }}
              >
                <div class="saved-item-main">
                  <div class="saved-item-title">
                    <span class="saved-name">{rec.fileName}</span>
                    <span
                      class="mini-badge"
                      class:fsa={rec.storageMode === "fsa"}
                      class:opfs={rec.storageMode === "opfs" || rec.storageMode === "idb"}
                    >
                      {storageModeLabel(rec.storageMode)}
                    </span>
                  </div>
                  <div class="saved-item-meta">
                    <span>{rec.format.toUpperCase()}</span>
                    <span>·</span>
                    <span>{formatByteSize(rec.fileSize)}</span>
                    <span>·</span>
                    <span>{formatRelativeTime(rec.updatedAt, i18n.locale)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  class="icon-btn delete-btn"
                  onclick={(e) => handleDeleteRecord(rec, e)}
                  title={t("common.delete")}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            {/each}
          {/if}
        </div>
      </aside>
    {/if}

    <div class="canvas-stage">
      <!-- MLightCAD WebGL Canvas Host (always mounted) -->
      <div class="cad-canvas-host" bind:this={cadContainer}></div>

      {#if loading}
        <div class="stage-overlay loading-overlay">
          <div class="spinner"></div>
          <p>{t("cad.loading")}</p>
        </div>
      {/if}

      {#if !hasDrawing && !loading}
        <div class="stage-overlay welcome-overlay">
          <div class="welcome-card">
            <div class="welcome-icon">
              <Icon name="compass" size={34} />
            </div>
            <h2>{t("cad.welcomeTitle")}</h2>
            <p class="welcome-desc">{t("cad.welcomeDesc")}</p>

            <div class="welcome-actions">
              <button class="btn-primary" type="button" onclick={handleOpenFileClick}>
                <Icon name="folder-open" size={16} />
                <span>{t("cad.openFile")}</span>
              </button>
              <button class="btn-secondary" type="button" onclick={handleImportOpfsClick}>
                <Icon name="upload" size={16} />
                <span>{t("cad.importOpfs")}</span>
              </button>
              <button class="btn-secondary" type="button" onclick={handleNewDrawing}>
                <Icon name="file-plus" size={16} />
                <span>{t("cad.newDrawing")}</span>
              </button>
            </div>

            <div class="welcome-hints">
              {#if hasFsa}
                <div class="hint-row">
                  <Icon name="check-circle" size={14} />
                  <span>{t("cad.fsaSupportedHint")}</span>
                </div>
              {:else}
                <div class="hint-row">
                  <Icon name="info" size={14} />
                  <span>{t("cad.fsaFallbackHint")}</span>
                </div>
              {/if}
              <div class="hint-row">
                <Icon name="hard-drive" size={14} />
                <span>{t("cad.opfsHint")}</span>
              </div>
            </div>

            {#if savedRecords.length > 0}
              <div class="welcome-recent">
                <h4>{t("cad.recentFiles")}</h4>
                <div class="recent-grid">
                  {#each savedRecords.slice(0, 6) as rec (rec.id)}
                    <button
                      type="button"
                      class="recent-card"
                      onclick={() => openStoredRecord(rec, true)}
                    >
                      <span class="recent-name">{rec.fileName}</span>
                      <span class="recent-meta">
                        {rec.format.toUpperCase()} · {storageModeLabel(rec.storageMode)} · {formatByteSize(rec.fileSize)}
                      </span>
                    </button>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        </div>
      {/if}

      {#if isDragging}
        <div class="stage-overlay drop-overlay">
          <div class="drop-box">
            <Icon name="upload" size={28} />
            <span>{t("cad.dropHint")}</span>
          </div>
        </div>
      {/if}
    </div>
  </div>

  <!-- Bottom Command Line & Status Bar -->
  {#if hasDrawing}
    <footer class="cad-statusbar">
      <form class="cmdline-form" onsubmit={handleCommandSubmit}>
        <span class="cmdline-prompt">{t("cad.commandPrompt")}:</span>
        <input
          class="cmdline-input"
          type="text"
          bind:value={commandInput}
          placeholder={t("cad.commandPlaceholder")}
          autocomplete="off"
          spellcheck="false"
        />
        <button class="cmdline-run" type="submit">{t("cad.run")}</button>
      </form>

      <div class="status-meta">
        {#if lastCommand}
          <span class="status-chip">{lastCommand}</span>
        {/if}
        <span>{t("cad.statsSummary", { entities: entityCount, layers: layerCount })}</span>
        <span>·</span>
        <span>{formatByteSize(fileSize)}</span>
      </div>
    </footer>
  {/if}
</div>

<style>
  .cad-tool {
    display: flex;
    flex-direction: column;
    height: calc(100vh - 110px);
    min-height: 540px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
    position: relative;
  }

  .cad-tool.fullscreen {
    position: fixed;
    inset: 0;
    width: 100vw;
    height: 100dvh;
    min-height: 100dvh;
    border: none;
    border-radius: 0;
    z-index: 9999;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    border: 0;
  }

  .cad-topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: var(--bg-elevated, var(--bg-elevated));
    border-bottom: 1px solid var(--border);
    z-index: 20;
  }

  .topbar-group {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .topbar-right {
    margin-left: auto;
  }

  .topbar-doc-info {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1 1 180px;
  }

  .doc-name-input {
    min-width: 110px;
    max-width: 240px;
    width: 100%;
    padding: 4px 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    background: var(--bg-input, var(--bg-subtle));
    border: 1px solid var(--border);
    border-radius: 6px;
  }

  .doc-name-input:focus {
    outline: none;
    border-color: var(--primary);
  }

  .badge {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 999px;
    white-space: nowrap;
  }

  .format-badge {
    background: color-mix(in srgb, var(--primary) 14%, transparent);
    color: var(--primary);
  }

  .storage-badge {
    background: var(--bg-hover, rgba(148, 163, 184, 0.16));
    color: var(--text-secondary);
  }

  .storage-badge.fsa {
    background: rgba(16, 185, 129, 0.14);
    color: #059669;
  }

  .storage-badge.opfs {
    background: rgba(59, 130, 246, 0.14);
    color: #2563eb;
  }

  :global([data-theme="dark"]) .storage-badge.fsa {
    color: #34d399;
  }

  :global([data-theme="dark"]) .storage-badge.opfs {
    color: #60a5fa;
  }

  .dirty-dot {
    color: #f59e0b;
    font-size: 14px;
    line-height: 1;
  }

  .btn-primary,
  .btn-secondary,
  .btn-save {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 7px;
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    border: 1px solid transparent;
    transition: background 0.15s, border-color 0.15s, opacity 0.15s;
    white-space: nowrap;
  }

  .btn-primary {
    background: var(--primary);
    color: var(--primary-text);
    border-color: var(--primary);
  }

  .btn-primary:hover:not(:disabled) {
    background: var(--primary-hover);
    border-color: var(--primary-hover);
  }

  .btn-save {
    background: #059669;
    color: #fff;
  }

  .btn-save:hover:not(:disabled) {
    filter: brightness(1.06);
  }

  .btn-secondary {
    background: var(--bg-subtle);
    color: var(--text);
    border-color: var(--border-strong);
  }

  .btn-secondary:hover:not(:disabled),
  .btn-secondary.active {
    border-color: var(--primary);
    color: var(--primary);
  }

  .btn-xs {
    padding: 4px 8px;
    font-size: 12px;
  }

  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .count-pill {
    font-size: 11px;
    padding: 0 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary) 16%, transparent);
    color: var(--primary);
  }

  .export-dropdown {
    position: relative;
  }

  .dropdown-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    min-width: 170px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.18);
    padding: 4px;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .dropdown-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 12.5px;
    border-radius: 6px;
    cursor: pointer;
    text-align: left;
  }

  .dropdown-item:hover {
    background: var(--bg-hover, rgba(148, 163, 184, 0.14));
  }

  .dropdown-sep {
    height: 1px;
    background: var(--border);
    margin: 3px 0;
  }

  /* Ribbon */
  .cad-ribbon {
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border);
    padding: 4px 12px 6px;
    gap: 5px;
    z-index: 15;
  }

  .ribbon-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .ribbon-tab {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
    padding: 4px 10px;
    border-radius: 6px;
    cursor: pointer;
  }

  .ribbon-tab.active,
  .ribbon-tab:hover {
    color: var(--primary);
    background: color-mix(in srgb, var(--primary) 10%, transparent);
  }

  .ribbon-quick-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .cmd-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    font-size: 11.5px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text);
    cursor: pointer;
  }

  .cmd-chip:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .danger-chip:hover {
    border-color: #ef4444;
    color: #ef4444;
  }

  .ribbon-commands {
    display: flex;
    align-items: center;
    gap: 5px;
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .cmd-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text);
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }

  .cmd-btn:hover {
    border-color: var(--primary);
    color: var(--primary);
    background: color-mix(in srgb, var(--primary) 8%, var(--bg-subtle));
  }

  .cmd-btn kbd {
    font-size: 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    padding: 1px 4px;
    border-radius: 4px;
    background: var(--bg-elevated);
    color: var(--text-muted, var(--text-secondary));
    border: 1px solid var(--border);
  }

  /* Banners */
  .banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 7px 12px;
    font-size: 12.5px;
    border-bottom: 1px solid var(--border);
  }

  .banner-error {
    background: rgba(239, 68, 68, 0.12);
    color: #dc2626;
  }

  :global([data-theme="dark"]) .banner-error {
    color: #f87171;
  }

  .banner-info {
    background: rgba(59, 130, 246, 0.12);
    color: var(--primary);
  }

  .banner-warn {
    background: rgba(245, 158, 11, 0.14);
    color: #b45309;
  }

  :global([data-theme="dark"]) .banner-warn {
    color: #fbbf24;
  }

  .banner-actions {
    display: flex;
    gap: 6px;
  }

  .banner-close {
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    padding: 2px;
  }

  /* Workspace */
  .cad-workspace {
    flex: 1;
    min-height: 0;
    display: flex;
    position: relative;
    overflow: hidden;
  }

  .saved-sidebar {
    width: 270px;
    max-width: 80vw;
    border-right: 1px solid var(--border);
    background: var(--bg-elevated);
    display: flex;
    flex-direction: column;
    z-index: 12;
  }

  .saved-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
  }

  .saved-header h3 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
  }

  .saved-list {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .saved-empty {
    font-size: 12.5px;
    color: var(--text-secondary);
    text-align: center;
    padding: 24px 12px;
    margin: 0;
  }

  .saved-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    cursor: pointer;
  }

  .saved-item:hover,
  .saved-item.active {
    border-color: var(--primary);
  }

  .saved-item-main {
    flex: 1;
    min-width: 0;
  }

  .saved-item-title {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .saved-name {
    font-size: 12.5px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mini-badge {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--bg-elevated);
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .mini-badge.fsa {
    color: #059669;
    background: rgba(16, 185, 129, 0.14);
  }

  .mini-badge.opfs {
    color: #2563eb;
    background: rgba(59, 130, 246, 0.14);
  }

  .saved-item-meta {
    margin-top: 3px;
    display: flex;
    gap: 4px;
    font-size: 11px;
    color: var(--text-secondary);
  }

  .icon-btn {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    padding: 4px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .icon-btn:hover {
    background: var(--bg-hover, rgba(148, 163, 184, 0.16));
    color: var(--text);
  }

  .delete-btn:hover {
    color: #ef4444;
  }

  .canvas-stage {
    flex: 1;
    min-width: 0;
    min-height: 0;
    position: relative;
    background: #111827;
  }

  .cad-canvas-host {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  .stage-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    z-index: 10;
  }

  .loading-overlay {
    background: rgba(15, 23, 42, 0.72);
    color: #f8fafc;
    gap: 12px;
    backdrop-filter: blur(2px);
  }

  .spinner {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    border: 3px solid rgba(255, 255, 255, 0.25);
    border-top-color: #60a5fa;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .welcome-overlay {
    background: var(--bg-subtle);
    padding: 24px;
    overflow-y: auto;
  }

  .welcome-card {
    max-width: 600px;
    width: 100%;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
  }

  .welcome-icon {
    width: 64px;
    height: 64px;
    border-radius: 16px;
    background: color-mix(in srgb, var(--primary) 14%, transparent);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .welcome-card h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
  }

  .welcome-desc {
    margin: 0;
    font-size: 13.5px;
    color: var(--text-secondary);
    line-height: 1.55;
  }

  .welcome-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 4px;
  }

  .welcome-hints {
    width: 100%;
    margin-top: 6px;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 8px;
    text-align: left;
  }

  .hint-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.45;
  }

  .welcome-recent {
    width: 100%;
    text-align: left;
    margin-top: 4px;
  }

  .welcome-recent h4 {
    margin: 0 0 8px;
    font-size: 12.5px;
    color: var(--text-secondary);
  }

  .recent-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
    gap: 8px;
  }

  .recent-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 9px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    color: var(--text);
    cursor: pointer;
    text-align: left;
  }

  .recent-card:hover {
    border-color: var(--primary);
  }

  .recent-name {
    font-size: 12.5px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .recent-meta {
    font-size: 11px;
    color: var(--text-secondary);
  }

  .drop-overlay {
    background: rgba(37, 99, 235, 0.18);
    backdrop-filter: blur(2px);
    z-index: 30;
  }

  .drop-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 24px 36px;
    border-radius: 14px;
    border: 2px dashed var(--primary);
    background: var(--bg-elevated);
    color: var(--primary);
    font-weight: 600;
  }

  /* Bottom Command Line */
  .cad-statusbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 12px;
    background: var(--bg-elevated);
    border-top: 1px solid var(--border);
    flex-wrap: wrap;
  }

  .cmdline-form {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 260px;
  }

  .cmdline-prompt {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .cmdline-input {
    flex: 1;
    min-width: 140px;
    padding: 4px 8px;
    font-size: 12.5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--text);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: 6px;
  }

  .cmdline-input:focus {
    outline: none;
    border-color: var(--primary);
  }

  .cmdline-run {
    padding: 4px 10px;
    font-size: 12px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-subtle);
    color: var(--text);
    cursor: pointer;
  }

  .cmdline-run:hover {
    border-color: var(--primary);
    color: var(--primary);
  }

  .status-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .status-chip {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--primary) 12%, transparent);
    color: var(--primary);
  }

  @media (max-width: 720px) {
    .hide-sm {
      display: none;
    }
    .cad-tool {
      height: calc(100vh - 96px);
    }
  }
</style>

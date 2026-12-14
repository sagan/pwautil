<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import { ArchiveEngine, type CompressProgress } from "./archive-engine";
  import {
    buildFolderTree,
    collectDroppedItems,
    collectPastedItems,
    getDirectoryItems,
    getExtension,
    isQuickPreviewableByName,
    pickTargetDirectory,
    supportsDirectoryPicker,
    triggerBlobDownload,
    writeExtractedItemToDirectory,
    type BrowserItem,
    type CollectedInputItem,
    type FolderTreeNode as FolderTreeNodeData,
  } from "./archive-tree";
  import type {
    ArchiveEntry,
    ArchiveMetadata,
    CompressFormat,
    CompressionLevel,
    CompressResult,
    WorkspaceEntry,
  } from "./archive-types";
  import FolderTreeNode from "./FolderTreeNode.svelte";
  import PreviewModal from "./PreviewModal.svelte";

  type ToolMode = "extract" | "compress";
  type SortKey = "name" | "size" | "packedSize" | "modified";

  const params = createToolParams<{
    mode: ToolMode;
    format: CompressFormat;
    level: CompressionLevel;
  }>({
    mode: "extract",
    format: "zip",
    level: 5,
  });

  const engine = new ArchiveEngine();
  const hasDirPicker = supportsDirectoryPicker();

  onDestroy(() => {
    engine.dispose();
  });

  // ── Extract Mode State ──────────────────────────────────────────────────────
  let archiveFile = $state<File | null>(null);
  let archiveMeta = $state<ArchiveMetadata | null>(null);
  let archiveEntries = $state<ArchiveEntry[]>([]);
  let currentPath = $state("");
  let expandedPaths = $state<Set<string>>(new Set([""]));
  let selectedPaths = $state<Set<string>>(new Set());
  let searchQuery = $state("");
  let sortKey = $state<SortKey>("name");
  let sortAsc = $state(true);
  let showTree = $state(true);

  let extractPassword = $state("");
  let needsPassword = $state(false);
  let showPasswordBar = $state(false);
  let extractLoading = $state(false);
  let extractError = $state("");
  let extractStatus = $state("");
  let extractProgress = $state<{ current: number; total: number; fileName: string } | null>(null);
  let isDragOverExtract = $state(false);
  let busyFilePath = $state("");

  // Preview state
  let previewData = $state<{ fileName: string; filePath: string; data: Uint8Array } | null>(null);

  // File input refs
  let archiveInputEl = $state<HTMLInputElement | null>(null);

  let treeRoot = $derived<FolderTreeNodeData | null>(
    archiveMeta ? buildFolderTree(archiveEntries, archiveMeta.fileName) : null,
  );

  let breadcrumbs = $derived.by(() => {
    if (!currentPath) return [];
    const parts = currentPath.split("/");
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join("/"),
    }));
  });

  let browserItems = $derived.by<BrowserItem[]>(() => {
    if (!archiveMeta) return [];
    const q = searchQuery.trim().toLowerCase();
    let list: BrowserItem[];
    if (q) {
      // Search across entire archive
      list = archiveEntries
        .filter((e) => e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q))
        .map((e) => ({
          path: e.path,
          rawPath: e.rawPath,
          name: e.name,
          isDir: e.isDir,
          size: e.size,
          packedSize: e.packedSize,
          modified: e.modified,
          encrypted: e.encrypted,
          method: e.method,
          crc: e.crc,
        }));
    } else {
      list = getDirectoryItems(archiveEntries, currentPath, treeRoot);
    }

    const dirMult = sortAsc ? 1 : -1;
    return [...list].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      if (sortKey === "name") {
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * dirMult;
      }
      if (sortKey === "size") return (a.size - b.size) * dirMult;
      if (sortKey === "packedSize") return (a.packedSize - b.packedSize) * dirMult;
      return a.modified.localeCompare(b.modified) * dirMult;
    });
  });

  let allVisibleSelected = $derived(
    browserItems.length > 0 && browserItems.every((item) => selectedPaths.has(item.path)),
  );

  let compressionRatioPct = $derived.by(() => {
    if (!archiveMeta || archiveMeta.totalSize <= 0) return null;
    const pct = Math.round((archiveMeta.totalPackedSize / archiveMeta.totalSize) * 100);
    return Math.min(999, Math.max(0, pct));
  });

  function expandAncestors(folderPath: string) {
    const next = new Set(expandedPaths);
    next.add("");
    if (folderPath) {
      const parts = folderPath.split("/");
      let cur = "";
      for (const p of parts) {
        cur = cur ? `${cur}/${p}` : p;
        next.add(cur);
      }
    }
    expandedPaths = next;
  }

  function navigateTo(folderPath: string) {
    currentPath = folderPath;
    searchQuery = "";
    selectedPaths = new Set();
    expandAncestors(folderPath);
  }

  function navigateUp() {
    if (!currentPath) return;
    const idx = currentPath.lastIndexOf("/");
    navigateTo(idx === -1 ? "" : currentPath.slice(0, idx));
  }

  function toggleTreeNode(path: string) {
    const next = new Set(expandedPaths);
    if (next.has(path)) {
      next.delete(path);
    } else {
      next.add(path);
    }
    expandedPaths = next;
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      sortAsc = !sortAsc;
    } else {
      sortKey = key;
      sortAsc = key === "name";
    }
  }

  function toggleSelectPath(path: string) {
    const next = new Set(selectedPaths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    selectedPaths = next;
  }

  function toggleSelectAllVisible() {
    if (allVisibleSelected) {
      selectedPaths = new Set();
    } else {
      selectedPaths = new Set(browserItems.map((i) => i.path));
    }
  }

  async function openArchiveFile(file: File, password = "") {
    archiveFile = file;
    extractLoading = true;
    extractError = "";
    extractStatus = "";
    needsPassword = false;
    previewData = null;

    try {
      const result = await engine.openArchive(file, password, true);
      archiveMeta = result.metadata;
      archiveEntries = result.entries;
      currentPath = "";
      selectedPaths = new Set();
      searchQuery = "";
      // Auto-expand root and first-level folders if few
      const initExpanded = new Set<string>([""]);
      const rootNode = buildFolderTree(result.entries, result.metadata.fileName);
      if (rootNode.children.length <= 8) {
        for (const c of rootNode.children) initExpanded.add(c.path);
      }
      expandedPaths = initExpanded;
      showPasswordBar = result.metadata.hasEncryptedEntries || Boolean(password);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "PASSWORD_REQUIRED") {
        needsPassword = true;
        showPasswordBar = true;
        extractError = t("archive.passwordRequired");
      } else {
        extractError = t("archive.openError", { error: msg });
      }
    } finally {
      extractLoading = false;
    }
  }

  async function retryWithPassword() {
    if (!archiveFile) return;
    await openArchiveFile(archiveFile, extractPassword);
  }

  async function closeLoadedArchive() {
    await engine.closeArchive();
    archiveFile = null;
    archiveMeta = null;
    archiveEntries = [];
    currentPath = "";
    selectedPaths = new Set();
    searchQuery = "";
    extractPassword = "";
    needsPassword = false;
    showPasswordBar = false;
    extractError = "";
    extractStatus = "";
    extractProgress = null;
    previewData = null;
  }

  async function handleDownloadSingle(item: BrowserItem) {
    if (item.isDir || busyFilePath) return;
    busyFilePath = item.path;
    extractError = "";
    try {
      const res = await engine.extractSingle(item.rawPath, item.path, extractPassword || undefined);
      triggerBlobDownload(res.data, item.name);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "PASSWORD_REQUIRED") {
        needsPassword = true;
        showPasswordBar = true;
        extractError = t("archive.passwordRequired");
      } else {
        extractError = t("archive.extractError", { error: msg });
      }
    } finally {
      busyFilePath = "";
    }
  }

  async function handlePreviewFile(item: BrowserItem) {
    if (item.isDir || busyFilePath) return;
    busyFilePath = item.path;
    extractError = "";
    try {
      const res = await engine.extractSingle(item.rawPath, item.path, extractPassword || undefined);
      previewData = {
        fileName: item.name,
        filePath: item.path,
        data: res.data,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "PASSWORD_REQUIRED") {
        needsPassword = true;
        showPasswordBar = true;
        extractError = t("archive.passwordRequired");
      } else {
        extractError = t("archive.extractError", { error: msg });
      }
    } finally {
      busyFilePath = "";
    }
  }

  function collectSelectedRawPaths(): string[] {
    const rawPaths: string[] = [];
    const seen = new Set<string>();
    for (const sel of selectedPaths) {
      for (const e of archiveEntries) {
        if (e.path === sel || e.path.startsWith(sel + "/")) {
          if (!seen.has(e.rawPath)) {
            seen.add(e.rawPath);
            rawPaths.push(e.rawPath);
          }
        }
      }
    }
    return rawPaths;
  }

  async function handleExtractToFolder(selectedOnly: boolean) {
    if (!hasDirPicker || !archiveMeta || extractLoading) return;
    extractError = "";
    extractStatus = "";

    let dirHandle: FileSystemDirectoryHandle;
    try {
      dirHandle = await pickTargetDirectory();
    } catch (err: unknown) {
      // User cancelled picker
      if (err instanceof DOMException && err.name === "AbortError") return;
      extractError = err instanceof Error ? err.message : String(err);
      return;
    }

    const rawPaths = selectedOnly ? collectSelectedRawPaths() : undefined;
    if (selectedOnly && (!rawPaths || rawPaths.length === 0)) return;

    extractLoading = true;
    extractProgress = { current: 0, total: 0, fileName: "" };

    try {
      const result = await engine.extractBatch(
        { rawPaths, password: extractPassword || undefined },
        async (chunk) => {
          extractProgress = {
            current: chunk.index,
            total: chunk.total,
            fileName: chunk.path,
          };
          await writeExtractedItemToDirectory(dirHandle, chunk.path, chunk.isDir, chunk.data);
        },
      );
      extractStatus = t("archive.extractedToFolderSuccess", {
        files: String(result.totalFiles),
        folder: dirHandle.name,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "PASSWORD_REQUIRED") {
        needsPassword = true;
        showPasswordBar = true;
        extractError = t("archive.passwordRequired");
      } else {
        extractError = t("archive.extractError", { error: msg });
      }
    } finally {
      extractLoading = false;
      extractProgress = null;
    }
  }

  async function handleDownloadSelectedFiles() {
    const selectedFiles = browserItems.filter((i) => !i.isDir && selectedPaths.has(i.path));
    if (selectedFiles.length === 0) return;
    for (const item of selectedFiles) {
      await handleDownloadSingle(item);
    }
  }

  function handleArchiveDrop(e: DragEvent) {
    e.preventDefault();
    isDragOverExtract = false;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      openArchiveFile(files[0]);
    }
  }

  function getFileIconName(item: BrowserItem): string {
    if (item.isDir) return "folder";
    const ext = getExtension(item.name);
    if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"].includes(ext)) return "image";
    if (["mp4", "webm", "mov", "mkv", "avi", "mp3", "wav", "ogg", "flac"].includes(ext)) return "film";
    if (["7z", "zip", "rar", "tar", "gz", "tgz", "bz2", "xz", "zst", "cab", "iso"].includes(ext)) return "archive";
    if (isQuickPreviewableByName(item.name)) return "file-text";
    return "file";
  }

  // ── Compress Mode State ─────────────────────────────────────────────────────
  const FORMAT_OPTIONS: { value: CompressFormat; label: string; ext: string; supportsPassword: boolean; singleFileOnly: boolean }[] = [
    { value: "zip", label: "ZIP (.zip)", ext: ".zip", supportsPassword: true, singleFileOnly: false },
    { value: "7z", label: "7-Zip (.7z)", ext: ".7z", supportsPassword: true, singleFileOnly: false },
    { value: "tar.gz", label: "TAR.GZ (.tar.gz)", ext: ".tar.gz", supportsPassword: false, singleFileOnly: false },
    { value: "tar.xz", label: "TAR.XZ (.tar.xz)", ext: ".tar.xz", supportsPassword: false, singleFileOnly: false },
    { value: "tar.bz2", label: "TAR.BZ2 (.tar.bz2)", ext: ".tar.bz2", supportsPassword: false, singleFileOnly: false },
    { value: "tar", label: "TAR (.tar)", ext: ".tar", supportsPassword: false, singleFileOnly: false },
    { value: "gz", label: "GZIP (.gz)", ext: ".gz", supportsPassword: false, singleFileOnly: true },
    { value: "xz", label: "XZ (.xz)", ext: ".xz", supportsPassword: false, singleFileOnly: true },
    { value: "bz2", label: "BZIP2 (.bz2)", ext: ".bz2", supportsPassword: false, singleFileOnly: true },
  ];

  let workspaceEntries = $state<WorkspaceEntry[]>([]);
  let wsCurrentPath = $state("");
  let wsSelectedIds = $state<Set<string>>(new Set());
  let archiveBaseName = $state("archive");
  let compressPassword = $state("");
  let encryptHeaders = $state(false);
  let compressing = $state(false);
  let compressProgress = $state<CompressProgress | null>(null);
  let compressError = $state("");
  let compressResult = $state<CompressResult | null>(null);
  let isDragOverCompress = $state(false);
  let pasteFlash = $state("");
  let pasteFlashTimer: ReturnType<typeof setTimeout> | null = null;

  // Rename / New folder state in Compress Mode
  let newFolderName = $state("");
  let showNewFolderInput = $state(false);
  let editingEntryId = $state<string | null>(null);
  let editingEntryPath = $state("");

  let wsFileInputEl = $state<HTMLInputElement | null>(null);
  let wsFolderInputEl = $state<HTMLInputElement | null>(null);

  let selectedFormatMeta = $derived(
    FORMAT_OPTIONS.find((f) => f.value === params.state.format) || FORMAT_OPTIONS[0],
  );

  let outputArchiveName = $derived.by(() => {
    const cleanBase = archiveBaseName.trim() || "archive";
    const ext = selectedFormatMeta.ext;
    return cleanBase.toLowerCase().endsWith(ext) ? cleanBase : `${cleanBase}${ext}`;
  });

  let wsStats = $derived.by(() => {
    let files = 0;
    let folders = 0;
    let totalSize = 0;
    for (const e of workspaceEntries) {
      if (e.isDir) folders++;
      else {
        files++;
        totalSize += e.size;
      }
    }
    return { files, folders, totalSize };
  });

  let singleFileWarning = $derived(selectedFormatMeta.singleFileOnly && wsStats.files !== 1);

  let wsBreadcrumbs = $derived.by(() => {
    if (!wsCurrentPath) return [];
    const parts = wsCurrentPath.split("/");
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join("/"),
    }));
  });

  // Compute direct children of wsCurrentPath (folders + files)
  let wsVisibleItems = $derived.by(() => {
    const folderSet = new Map<string, { id: string; name: string; path: string; isDir: true; fileCount: number; size: number }>();
    const files: Array<{ id: string; name: string; path: string; isDir: false; size: number; lastModified: number }> = [];
    const prefix = wsCurrentPath ? `${wsCurrentPath}/` : "";

    for (const entry of workspaceEntries) {
      if (prefix && !entry.path.startsWith(prefix)) continue;
      const rest = prefix ? entry.path.slice(prefix.length) : entry.path;
      if (!rest) continue;

      const slashIdx = rest.indexOf("/");
      if (slashIdx === -1) {
        if (entry.isDir) {
          if (!folderSet.has(entry.path)) {
            folderSet.set(entry.path, {
              id: entry.id,
              name: rest,
              path: entry.path,
              isDir: true,
              fileCount: 0,
              size: 0,
            });
          }
        } else {
          files.push({
            id: entry.id,
            name: rest,
            path: entry.path,
            isDir: false,
            size: entry.size,
            lastModified: entry.lastModified,
          });
        }
      } else {
        const subDirName = rest.slice(0, slashIdx);
        const subDirPath = prefix ? `${prefix}${subDirName}` : subDirName;
        let folder = folderSet.get(subDirPath);
        if (!folder) {
          folder = {
            id: `dir:${subDirPath}`,
            name: subDirName,
            path: subDirPath,
            isDir: true,
            fileCount: 0,
            size: 0,
          };
          folderSet.set(subDirPath, folder);
        }
        if (!entry.isDir) {
          folder.fileCount++;
          folder.size += entry.size;
        }
      }
    }

    const sortedFolders = [...folderSet.values()].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
    const sortedFiles = files.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
    );
    return [...sortedFolders, ...sortedFiles];
  });

  function makeUniquePath(basePath: string, existingPaths: Set<string>): string {
    const clean = basePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!existingPaths.has(clean)) return clean;
    const slashIdx = clean.lastIndexOf("/");
    const dir = slashIdx === -1 ? "" : clean.slice(0, slashIdx + 1);
    const name = slashIdx === -1 ? clean : clean.slice(slashIdx + 1);
    const dotIdx = name.lastIndexOf(".");
    const stem = dotIdx > 0 ? name.slice(0, dotIdx) : name;
    const ext = dotIdx > 0 ? name.slice(dotIdx) : "";
    let n = 1;
    while (existingPaths.has(`${dir}${stem} (${n})${ext}`)) {
      n++;
    }
    return `${dir}${stem} (${n})${ext}`;
  }

  function addItemsToWorkspace(items: CollectedInputItem[], targetDir = wsCurrentPath) {
    if (items.length === 0) return;
    compressError = "";
    compressResult = null;
    const existing = new Set(workspaceEntries.map((e) => e.path));
    const added: WorkspaceEntry[] = [];

    for (const item of items) {
      const cleanRel = item.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (!cleanRel) continue;
      const fullPath = targetDir ? `${targetDir}/${cleanRel}` : cleanRel;
      if (item.isDir) {
        if (!existing.has(fullPath)) {
          existing.add(fullPath);
          added.push({
            id: crypto.randomUUID(),
            path: fullPath,
            isDir: true,
            size: 0,
            lastModified: Date.now(),
          });
        }
      } else if (item.file) {
        const finalPath = makeUniquePath(fullPath, existing);
        existing.add(finalPath);
        added.push({
          id: crypto.randomUUID(),
          path: finalPath,
          isDir: false,
          size: item.file.size,
          lastModified: item.file.lastModified || Date.now(),
          file: item.file,
        });
      }
    }

    if (added.length > 0) {
      workspaceEntries = [...workspaceEntries, ...added];
      // Suggest smart archive name if workspace was empty and still named "archive"
      if (archiveBaseName === "archive" && workspaceEntries.length === added.length) {
        const firstSeg = added[0].path.split("/")[0];
        if (firstSeg) {
          const dotIdx = firstSeg.lastIndexOf(".");
          archiveBaseName = dotIdx > 0 && !added[0].path.includes("/") ? firstSeg.slice(0, dotIdx) : firstSeg;
        }
      }
    }
  }

  function handleWsFilesSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    const items: CollectedInputItem[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      items.push({
        path: f.webkitRelativePath || f.name,
        isDir: false,
        file: f,
      });
    }
    addItemsToWorkspace(items);
  }

  async function handleWsDrop(e: DragEvent) {
    e.preventDefault();
    isDragOverCompress = false;
    if (!e.dataTransfer) return;
    const items = await collectDroppedItems(e.dataTransfer);
    addItemsToWorkspace(items);
  }

  function handleGlobalPaste(e: ClipboardEvent) {
    // Ignore paste when user is typing in an input or textarea
    const active = document.activeElement;
    if (
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        (active as HTMLElement).isContentEditable)
    ) {
      return;
    }

    if (!e.clipboardData) return;

    if (params.state.mode === "extract") {
      const files = e.clipboardData.files;
      if (files && files.length > 0) {
        e.preventDefault();
        openArchiveFile(files[0]);
      }
      return;
    }

    // Compress mode
    const items = collectPastedItems(e.clipboardData);
    if (items.length > 0) {
      e.preventDefault();
      addItemsToWorkspace(items);
      pasteFlash = t("archive.pastedCount", { count: String(items.length) });
      if (pasteFlashTimer) clearTimeout(pasteFlashTimer);
      pasteFlashTimer = setTimeout(() => {
        pasteFlash = "";
      }, 2600);
    }
  }

  function createVirtualFolder() {
    const name = newFolderName.trim().replace(/[/\\]/g, "");
    if (!name) return;
    addItemsToWorkspace([{ path: name, isDir: true }], wsCurrentPath);
    newFolderName = "";
    showNewFolderInput = false;
  }

  function removeWsItem(path: string, isDir: boolean) {
    if (isDir) {
      workspaceEntries = workspaceEntries.filter((e) => e.path !== path && !e.path.startsWith(path + "/"));
    } else {
      workspaceEntries = workspaceEntries.filter((e) => e.path !== path);
    }
    wsSelectedIds = new Set();
    compressResult = null;
  }

  function removeSelectedWsItems() {
    const toRemove = wsVisibleItems.filter((item) => wsSelectedIds.has(item.id));
    for (const item of toRemove) {
      removeWsItem(item.path, item.isDir);
    }
    wsSelectedIds = new Set();
  }

  function startRenameWsItem(id: string, currentItemPath: string) {
    editingEntryId = id;
    editingEntryPath = currentItemPath;
  }

  function commitRenameWsItem(oldPath: string, isDir: boolean) {
    const newPath = editingEntryPath.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    editingEntryId = null;
    if (!newPath || newPath === oldPath) return;

    workspaceEntries = workspaceEntries.map((e) => {
      if (isDir) {
        if (e.path === oldPath) return { ...e, path: newPath };
        if (e.path.startsWith(oldPath + "/")) {
          return { ...e, path: newPath + e.path.slice(oldPath.length) };
        }
        return e;
      }
      return e.path === oldPath ? { ...e, path: newPath } : e;
    });
    compressResult = null;
  }

  function clearWorkspace() {
    workspaceEntries = [];
    wsCurrentPath = "";
    wsSelectedIds = new Set();
    compressResult = null;
    compressError = "";
    archiveBaseName = "archive";
  }

  async function handleCompressAndDownload() {
    if (workspaceEntries.length === 0 || compressing) return;
    if (singleFileWarning) {
      compressError = t("archive.singleFileFormatHint", { format: selectedFormatMeta.label });
      return;
    }

    compressing = true;
    compressError = "";
    compressResult = null;
    compressProgress = { phase: "staging", current: 0, total: workspaceEntries.length, fileName: "" };

    try {
      const result = await engine.compress(
        workspaceEntries,
        {
          archiveName: outputArchiveName,
          format: params.state.format,
          level: params.state.level,
          password: selectedFormatMeta.supportsPassword && compressPassword ? compressPassword : undefined,
          encryptHeaders: params.state.format === "7z" && Boolean(compressPassword) && encryptHeaders,
        },
        (progress) => {
          compressProgress = progress;
        },
      );
      compressResult = result;
      triggerBlobDownload(result.data, result.fileName);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "SINGLE_FILE_FORMAT_REQUIRES_ONE_FILE") {
        compressError = t("archive.singleFileFormatHint", { format: selectedFormatMeta.label });
      } else {
        compressError = t("archive.compressError", { error: msg });
      }
    } finally {
      compressing = false;
      compressProgress = null;
    }
  }

  async function inspectCreatedArchive() {
    if (!compressResult) return;
    const copy = new Uint8Array(compressResult.data.byteLength);
    copy.set(compressResult.data);
    const file = new File([copy], compressResult.fileName);
    params.state.mode = "extract";
    extractPassword = compressPassword;
    await openArchiveFile(file, compressPassword);
  }
</script>

<svelte:window onpaste={handleGlobalPaste} />

<div class="archive-tool">
  <!-- Mode Switcher Bar -->
  <div class="toolbar mode-toolbar">
    <div class="segmented" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "extract"}
        class:active={params.state.mode === "extract"}
        onclick={() => (params.state.mode = "extract")}
      >
        <Icon name="folder-open" size={14} />
        {t("archive.modeExtract")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "compress"}
        class:active={params.state.mode === "compress"}
        onclick={() => (params.state.mode = "compress")}
      >
        <Icon name="archive" size={14} />
        {t("archive.modeCompress")}
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    <span class="badge">
      <Icon name="shield" size={12} />
      7-Zip WASM · {t("archive.localOnly")}
    </span>
  </div>

  <!-- ════════════════════════════════════════════════════════════════════════
       EXTRACT MODE (Bandizip-style Explorer + Tree View)
       ════════════════════════════════════════════════════════════════════════ -->
  {#if params.state.mode === "extract"}
    <input
      bind:this={archiveInputEl}
      type="file"
      class="sr-only"
      accept=".7z,.zip,.rar,.tar,.gz,.tgz,.bz2,.tbz2,.xz,.txz,.zst,.tzst,.cab,.iso,.wim,.dmg,.arj,.lzh,.cpio,.rpm,.deb,.apk,.jar,.epub,.msi,.nsis,.xar,.chm,.001"
      onchange={(e) => {
        const f = e.currentTarget.files?.[0];
        if (f) openArchiveFile(f);
        e.currentTarget.value = "";
      }}
    />

    {#if !archiveFile}
      <!-- Empty Dropzone -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="dropzone panel"
        class:dragover={isDragOverExtract}
        onclick={() => archiveInputEl?.click()}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverExtract = true;
        }}
        ondragleave={() => (isDragOverExtract = false)}
        ondrop={handleArchiveDrop}
      >
        <div class="dropzone-icon">
          <Icon name="archive" size={38} />
        </div>
        <h3 class="dropzone-title">{t("archive.dropTitle")}</h3>
        <p class="dropzone-desc">{t("archive.dropDesc")}</p>
        <div class="format-chips">
          {#each ["7z", "ZIP", "RAR", "TAR.GZ", "TAR.XZ", "BZ2", "ZST", "CAB", "ISO", "WIM", "DMG"] as fmt}
            <span class="badge mono">{fmt}</span>
          {/each}
        </div>
        <button
          type="button"
          class="btn btn-primary"
          onclick={(e) => {
            e.stopPropagation();
            archiveInputEl?.click();
          }}
        >
          <Icon name="upload" size={15} />
          {t("archive.selectArchive")}
        </button>
      </div>
    {:else}
      <!-- Bandizip-style Explorer Shell -->
      <div
        class="explorer-shell panel"
        class:dragover={isDragOverExtract}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverExtract = true;
        }}
        ondragleave={() => (isDragOverExtract = false)}
        ondrop={handleArchiveDrop}
        role="region"
        aria-label={t("archive.modeExtract")}
      >
        <!-- Bandizip Top Action Bar -->
        <div class="bandi-toolbar">
          <button type="button" class="btn btn-sm" onclick={() => archiveInputEl?.click()}>
            <Icon name="folder-open" size={14} />
            {t("archive.openOther")}
          </button>

          {#if archiveMeta}
            {#if hasDirPicker}
              <button
                type="button"
                class="btn btn-primary btn-sm"
                disabled={extractLoading}
                onclick={() => handleExtractToFolder(false)}
                title={t("archive.extractAllDiskHint")}
              >
                <Icon name="hard-drive" size={14} />
                {t("archive.extractAllToFolder")}
              </button>

              {#if selectedPaths.size > 0}
                <button
                  type="button"
                  class="btn btn-sm"
                  disabled={extractLoading}
                  onclick={() => handleExtractToFolder(true)}
                >
                  <Icon name="folder-output" size={14} />
                  {t("archive.extractSelectedToFolder", { count: String(selectedPaths.size) })}
                </button>
              {/if}
            {:else}
              <span class="badge badge-warning" title={t("archive.chromeOnlyHint")}>
                <Icon name="hard-drive" size={12} />
                {t("archive.chromeOnlyShort")}
              </span>
            {/if}

            {#if selectedPaths.size > 0}
              <button
                type="button"
                class="btn btn-sm"
                disabled={Boolean(busyFilePath)}
                onclick={handleDownloadSelectedFiles}
              >
                <Icon name="download" size={14} />
                {t("archive.downloadSelected", { count: String(selectedPaths.size) })}
              </button>
            {/if}
          {/if}

          <div class="toolbar-spacer"></div>

          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onclick={() => (showPasswordBar = !showPasswordBar)}
            title={t("archive.password")}
          >
            <Icon name={extractPassword ? "unlock" : "lock"} size={14} />
            {t("archive.password")}
          </button>

          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onclick={() => (showTree = !showTree)}
            title={t("archive.toggleTree")}
          >
            <Icon name="layers" size={14} />
            {showTree ? t("archive.hideTree") : t("archive.showTree")}
          </button>

          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onclick={closeLoadedArchive}
            title={t("common.clear")}
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        <!-- Optional Password Bar -->
        {#if showPasswordBar || needsPassword}
          <form
            class="password-bar"
            onsubmit={(e) => {
              e.preventDefault();
              retryWithPassword();
            }}
          >
            <Icon name="key" size={15} />
            <input
              type="password"
              class="input input-sm"
              bind:value={extractPassword}
              placeholder={t("archive.passwordPlaceholder")}
              autocomplete="off"
            />
            <button type="submit" class="btn btn-primary btn-sm" disabled={extractLoading}>
              {t("archive.unlock")}
            </button>
          </form>
        {/if}

        <!-- Progress / Status / Error Banners -->
        {#if extractProgress}
          <div class="progress-banner">
            <div class="progress-info">
              <span>{t("archive.extractingProgress")}</span>
              <span class="mono progress-file">{extractProgress.fileName}</span>
              <span class="mono">
                {extractProgress.total > 0
                  ? `${extractProgress.current} / ${extractProgress.total} (${Math.round((extractProgress.current / extractProgress.total) * 100)}%)`
                  : "..."}
              </span>
            </div>
            <div class="progress-track">
              <div
                class="progress-fill"
                style="width: {extractProgress.total > 0 ? Math.round((extractProgress.current / extractProgress.total) * 100) : 15}%"
              ></div>
            </div>
          </div>
        {/if}

        {#if extractStatus}
          <div class="alert alert-success compact-alert">
            <Icon name="check" size={15} />
            <span>{extractStatus}</span>
          </div>
        {/if}

        {#if extractError}
          <div class="alert alert-error compact-alert">{extractError}</div>
        {/if}

        <!-- Archive Metadata Summary Strip -->
        {#if archiveMeta}
          <div class="meta-strip">
            <span class="meta-filename" title={archiveMeta.fileName}>
              <Icon name="archive" size={15} />
              <strong>{archiveMeta.fileName}</strong>
            </span>
            <span class="badge badge-primary mono">{archiveMeta.type}</span>
            {#if archiveMeta.unwrappedTar}
              <span class="badge badge-success">{t("archive.autoUnwrappedTar")}</span>
            {/if}
            {#if archiveMeta.hasEncryptedEntries}
              <span class="badge badge-warning">
                <Icon name="lock" size={11} />
                {t("archive.encrypted")}
              </span>
            {/if}
            <span class="meta-stat mono">
              {t("archive.statsSummary", {
                files: String(archiveMeta.totalFiles),
                folders: String(archiveMeta.totalFolders),
                size: formatBytes(archiveMeta.totalSize),
                packed: formatBytes(archiveMeta.fileSize),
              })}
              {#if compressionRatioPct !== null}
                · {compressionRatioPct}%
              {/if}
            </span>
          </div>

          <!-- Split Pane: Tree View (Left) + File Browser (Right) -->
          <div class="bandi-split" class:tree-hidden={!showTree}>
            {#if showTree && treeRoot}
              <div class="tree-pane" role="tree" aria-label={t("archive.folderTree")}>
                <FolderTreeNode
                  node={treeRoot}
                  {currentPath}
                  {expandedPaths}
                  onSelect={navigateTo}
                  onToggle={toggleTreeNode}
                />
              </div>
            {/if}

            <section class="browser-pane">
              <!-- Address / Breadcrumb + Search Bar -->
              <div class="address-bar">
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  disabled={!currentPath}
                  onclick={navigateUp}
                  title={t("archive.parentFolder")}
                >
                  <Icon name="arrow-up" size={14} />
                </button>

                <div class="breadcrumbs">
                  <button
                    type="button"
                    class="crumb"
                    class:active={!currentPath && !searchQuery}
                    onclick={() => navigateTo("")}
                  >
                    <Icon name="archive" size={13} />
                    {archiveMeta.fileName}
                  </button>
                  {#each breadcrumbs as crumb (crumb.path)}
                    <span class="crumb-sep">/</span>
                    <button
                      type="button"
                      class="crumb"
                      class:active={currentPath === crumb.path && !searchQuery}
                      onclick={() => navigateTo(crumb.path)}
                    >
                      {crumb.name}
                    </button>
                  {/each}
                </div>

                <div class="search-box">
                  <Icon name="search" size={13} />
                  <input
                    type="text"
                    class="search-input"
                    bind:value={searchQuery}
                    placeholder={t("archive.searchFiles")}
                  />
                  {#if searchQuery}
                    <button
                      type="button"
                      class="search-clear"
                      onclick={() => (searchQuery = "")}
                      aria-label={t("nav.clearSearch")}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  {/if}
                </div>
              </div>

              <!-- File Table -->
              <div class="file-table-wrap">
                <table class="file-table">
                  <thead>
                    <tr>
                      <th class="col-check">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onchange={toggleSelectAllVisible}
                          aria-label={t("archive.selectAll")}
                        />
                      </th>
                      <th class="col-name">
                        <button type="button" class="th-sort" onclick={() => toggleSort("name")}>
                          {t("archive.colName")}
                          {#if sortKey === "name"}<span>{sortAsc ? "▲" : "▼"}</span>{/if}
                        </button>
                      </th>
                      <th class="col-size">
                        <button type="button" class="th-sort" onclick={() => toggleSort("size")}>
                          {t("archive.colSize")}
                          {#if sortKey === "size"}<span>{sortAsc ? "▲" : "▼"}</span>{/if}
                        </button>
                      </th>
                      <th class="col-packed">
                        <button type="button" class="th-sort" onclick={() => toggleSort("packedSize")}>
                          {t("archive.colPacked")}
                          {#if sortKey === "packedSize"}<span>{sortAsc ? "▲" : "▼"}</span>{/if}
                        </button>
                      </th>
                      <th class="col-date">
                        <button type="button" class="th-sort" onclick={() => toggleSort("modified")}>
                          {t("archive.colModified")}
                          {#if sortKey === "modified"}<span>{sortAsc ? "▲" : "▼"}</span>{/if}
                        </button>
                      </th>
                      <th class="col-actions">{t("archive.colActions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#if currentPath && !searchQuery}
                      <tr class="file-row dir-row" ondblclick={navigateUp} onclick={navigateUp}>
                        <td class="col-check"></td>
                        <td class="col-name" colspan="5">
                          <span class="name-cell">
                            <span class="item-icon folder-color"><Icon name="folder-open" size={15} /></span>
                            <span class="mono">..</span>
                          </span>
                        </td>
                      </tr>
                    {/if}

                    {#if browserItems.length === 0}
                      <tr>
                        <td colspan="6" class="empty-table-cell">
                          {searchQuery ? t("archive.noSearchMatches") : t("archive.emptyFolder")}
                        </td>
                      </tr>
                    {:else}
                      {#each browserItems as item (item.path)}
                        <tr
                          class="file-row"
                          class:selected={selectedPaths.has(item.path)}
                          class:dir-row={item.isDir}
                          ondblclick={() => {
                            if (item.isDir) navigateTo(item.path);
                            else handlePreviewFile(item);
                          }}
                        >
                          <td class="col-check" onclick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selectedPaths.has(item.path)}
                              onchange={() => toggleSelectPath(item.path)}
                            />
                          </td>
                          <td
                            class="col-name"
                            onclick={() => {
                              if (item.isDir) navigateTo(item.path);
                            }}
                          >
                            <span class="name-cell" title={item.path}>
                              <span class="item-icon" class:folder-color={item.isDir}>
                                <Icon name={getFileIconName(item)} size={15} />
                              </span>
                              <span class="item-name">
                                {item.name}
                                {#if searchQuery && item.path !== item.name}
                                  <span class="search-subpath mono">{item.path}</span>
                                {/if}
                              </span>
                              {#if item.encrypted}
                                <span class="enc-icon" title={t("archive.encrypted")}>
                                  <Icon name="lock" size={12} />
                                </span>
                              {/if}
                            </span>
                          </td>
                          <td class="col-size mono">
                            {#if item.isDir}
                              {item.fileCount !== undefined ? `${item.fileCount} ${t("archive.itemsUnit")}` : "—"}
                            {:else}
                              {formatBytes(item.size)}
                            {/if}
                          </td>
                          <td class="col-packed mono">
                            {item.isDir || item.packedSize <= 0 ? "—" : formatBytes(item.packedSize)}
                          </td>
                          <td class="col-date mono">{item.modified || "—"}</td>
                          <td class="col-actions">
                            {#if !item.isDir}
                              <div class="row-actions">
                                <button
                                  type="button"
                                  class="btn btn-ghost btn-sm icon-btn"
                                  disabled={busyFilePath === item.path}
                                  onclick={() => handlePreviewFile(item)}
                                  title={t("archive.preview")}
                                >
                                  <Icon name="eye" size={14} />
                                </button>
                                <button
                                  type="button"
                                  class="btn btn-ghost btn-sm icon-btn"
                                  disabled={busyFilePath === item.path}
                                  onclick={() => handleDownloadSingle(item)}
                                  title={t("common.download")}
                                >
                                  <Icon name="download" size={14} />
                                </button>
                              </div>
                            {:else}
                              <button
                                type="button"
                                class="btn btn-ghost btn-sm icon-btn"
                                onclick={() => navigateTo(item.path)}
                                title={t("archive.openFolder")}
                              >
                                <Icon name="chevron-right" size={14} />
                              </button>
                            {/if}
                          </td>
                        </tr>
                      {/each}
                    {/if}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        {:else if extractLoading}
          <div class="loading-box">
            <div class="spinner"></div>
            <span>{t("archive.loadingArchive")}</span>
          </div>
        {/if}
      </div>
    {/if}

    <!-- Preview Modal -->
    {#if previewData}
      <PreviewModal
        fileName={previewData.fileName}
        filePath={previewData.filePath}
        data={previewData.data}
        onClose={() => (previewData = null)}
        onDownload={() => {
          if (previewData) triggerBlobDownload(previewData.data, previewData.fileName);
        }}
      />
    {/if}
  {:else}
    <!-- ════════════════════════════════════════════════════════════════════════
         COMPRESS MODE (Workspace + Multi-input + 7z-wasm Packaging)
         ════════════════════════════════════════════════════════════════════════ -->
    <input
      bind:this={wsFileInputEl}
      type="file"
      multiple
      class="sr-only"
      onchange={(e) => {
        handleWsFilesSelected(e.currentTarget.files);
        e.currentTarget.value = "";
      }}
    />
    <input
      bind:this={wsFolderInputEl}
      type="file"
      multiple
      webkitdirectory
      class="sr-only"
      onchange={(e) => {
        handleWsFilesSelected(e.currentTarget.files);
        e.currentTarget.value = "";
      }}
    />

    <div class="compress-layout">
      <!-- Workspace Panel -->
      <div
        class="workspace-panel panel"
        class:dragover={isDragOverCompress}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverCompress = true;
        }}
        ondragleave={() => (isDragOverCompress = false)}
        ondrop={handleWsDrop}
        role="region"
        aria-label={t("archive.workspaceTitle")}
      >
        <div class="bandi-toolbar">
          <button type="button" class="btn btn-primary btn-sm" onclick={() => wsFileInputEl?.click()}>
            <Icon name="file-plus" size={14} />
            {t("archive.addFiles")}
          </button>

          <button type="button" class="btn btn-sm" onclick={() => wsFolderInputEl?.click()}>
            <Icon name="folder-plus" size={14} />
            {t("archive.addFolder")}
          </button>

          <button
            type="button"
            class="btn btn-sm"
            onclick={() => {
              showNewFolderInput = !showNewFolderInput;
              newFolderName = "";
            }}
          >
            <Icon name="folder" size={14} />
            {t("archive.newFolder")}
          </button>

          {#if wsSelectedIds.size > 0}
            <button type="button" class="btn btn-danger btn-sm" onclick={removeSelectedWsItems}>
              <Icon name="trash" size={14} />
              {t("archive.removeSelected", { count: String(wsSelectedIds.size) })}
            </button>
          {/if}

          <div class="toolbar-spacer"></div>

          {#if pasteFlash}
            <span class="badge badge-success">{pasteFlash}</span>
          {/if}

          {#if workspaceEntries.length > 0}
            <span class="badge mono">
              {wsStats.files} {t("archive.filesUnit")} · {formatBytes(wsStats.totalSize)}
            </span>
            <button type="button" class="btn btn-ghost btn-sm" onclick={clearWorkspace}>
              <Icon name="trash" size={14} />
              {t("common.clear")}
            </button>
          {/if}
        </div>

        {#if showNewFolderInput}
          <form
            class="password-bar"
            onsubmit={(e) => {
              e.preventDefault();
              createVirtualFolder();
            }}
          >
            <Icon name="folder-plus" size={15} />
            <input
              type="text"
              class="input input-sm"
              bind:value={newFolderName}
              placeholder={t("archive.newFolderPlaceholder")}
            />
            <button type="submit" class="btn btn-primary btn-sm">{t("archive.create")}</button>
            <button type="button" class="btn btn-ghost btn-sm" onclick={() => (showNewFolderInput = false)}>
              <Icon name="x" size={14} />
            </button>
          </form>
        {/if}

        {#if workspaceEntries.length === 0}
          <!-- Empty Workspace Dropzone -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="ws-empty" onclick={() => wsFileInputEl?.click()}>
            <div class="dropzone-icon">
              <Icon name="upload" size={34} />
            </div>
            <h3 class="dropzone-title">{t("archive.wsEmptyTitle")}</h3>
            <p class="dropzone-desc">{t("archive.wsEmptyDesc")}</p>
            <div class="ws-hints">
              <span class="badge"><Icon name="file-plus" size={12} /> {t("archive.hintPicker")}</span>
              <span class="badge"><Icon name="folder-plus" size={12} /> {t("archive.hintDrag")}</span>
              <span class="badge"><Icon name="copy" size={12} /> {t("archive.hintPaste")}</span>
            </div>
          </div>
        {:else}
          <!-- Workspace Breadcrumbs -->
          <div class="address-bar">
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              disabled={!wsCurrentPath}
              onclick={() => {
                const idx = wsCurrentPath.lastIndexOf("/");
                wsCurrentPath = idx === -1 ? "" : wsCurrentPath.slice(0, idx);
                wsSelectedIds = new Set();
              }}
              title={t("archive.parentFolder")}
            >
              <Icon name="arrow-up" size={14} />
            </button>

            <div class="breadcrumbs">
              <button
                type="button"
                class="crumb"
                class:active={!wsCurrentPath}
                onclick={() => {
                  wsCurrentPath = "";
                  wsSelectedIds = new Set();
                }}
              >
                <Icon name="archive" size={13} />
                {t("archive.workspaceRoot")}
              </button>
              {#each wsBreadcrumbs as crumb (crumb.path)}
                <span class="crumb-sep">/</span>
                <button
                  type="button"
                  class="crumb"
                  class:active={wsCurrentPath === crumb.path}
                  onclick={() => {
                    wsCurrentPath = crumb.path;
                    wsSelectedIds = new Set();
                  }}
                >
                  {crumb.name}
                </button>
              {/each}
            </div>

            <span class="paste-tip">{t("archive.dropOrPasteTip")}</span>
          </div>

          <!-- Workspace Table -->
          <div class="file-table-wrap ws-table-wrap">
            <table class="file-table">
              <thead>
                <tr>
                  <th class="col-check">
                    <input
                      type="checkbox"
                      checked={wsVisibleItems.length > 0 && wsVisibleItems.every((i) => wsSelectedIds.has(i.id))}
                      onchange={() => {
                        if (wsVisibleItems.every((i) => wsSelectedIds.has(i.id))) {
                          wsSelectedIds = new Set();
                        } else {
                          wsSelectedIds = new Set(wsVisibleItems.map((i) => i.id));
                        }
                      }}
                    />
                  </th>
                  <th class="col-name">{t("archive.colName")}</th>
                  <th class="col-size">{t("archive.colSize")}</th>
                  <th class="col-actions">{t("archive.colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {#if wsCurrentPath}
                  <tr
                    class="file-row dir-row"
                    onclick={() => {
                      const idx = wsCurrentPath.lastIndexOf("/");
                      wsCurrentPath = idx === -1 ? "" : wsCurrentPath.slice(0, idx);
                      wsSelectedIds = new Set();
                    }}
                  >
                    <td class="col-check"></td>
                    <td class="col-name" colspan="3">
                      <span class="name-cell">
                        <span class="item-icon folder-color"><Icon name="folder-open" size={15} /></span>
                        <span class="mono">..</span>
                      </span>
                    </td>
                  </tr>
                {/if}

                {#each wsVisibleItems as item (item.id)}
                  <tr
                    class="file-row"
                    class:dir-row={item.isDir}
                    class:selected={wsSelectedIds.has(item.id)}
                  >
                    <td class="col-check">
                      <input
                        type="checkbox"
                        checked={wsSelectedIds.has(item.id)}
                        onchange={() => {
                          const next = new Set(wsSelectedIds);
                          if (next.has(item.id)) next.delete(item.id);
                          else next.add(item.id);
                          wsSelectedIds = next;
                        }}
                      />
                    </td>
                    <td
                      class="col-name"
                      onclick={() => {
                        if (item.isDir && editingEntryId !== item.id) {
                          wsCurrentPath = item.path;
                          wsSelectedIds = new Set();
                        }
                      }}
                    >
                      {#if editingEntryId === item.id}
                        <!-- svelte-ignore a11y_autofocus -->
                        <form
                          class="inline-rename-form"
                          onsubmit={(e) => {
                            e.preventDefault();
                            commitRenameWsItem(item.path, item.isDir);
                          }}
                        >
                          <input
                            type="text"
                            class="input input-sm mono"
                            bind:value={editingEntryPath}
                            autofocus
                            onblur={() => commitRenameWsItem(item.path, item.isDir)}
                            onkeydown={(e) => {
                              if (e.key === "Escape") editingEntryId = null;
                            }}
                          />
                        </form>
                      {:else}
                        <span class="name-cell" title={item.path}>
                          <span class="item-icon" class:folder-color={item.isDir}>
                            <Icon name={item.isDir ? "folder" : "file"} size={15} />
                          </span>
                          <span class="item-name">{item.name}</span>
                        </span>
                      {/if}
                    </td>
                    <td class="col-size mono">
                      {#if item.isDir}
                        {item.fileCount} {t("archive.itemsUnit")} ({formatBytes(item.size)})
                      {:else}
                        {formatBytes(item.size)}
                      {/if}
                    </td>
                    <td class="col-actions">
                      <div class="row-actions">
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm icon-btn"
                          onclick={() => startRenameWsItem(item.id, item.path)}
                          title={t("archive.rename")}
                        >
                          <Icon name="pencil" size={13} />
                        </button>
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm icon-btn danger-hover"
                          onclick={() => removeWsItem(item.path, item.isDir)}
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
        {/if}
      </div>

      <!-- Compression Settings Panel -->
      <aside class="settings-panel panel">
        <h3 class="settings-title">{t("archive.compressSettings")}</h3>

        <div class="field-group">
          <label class="field-label" for="archive-name">{t("archive.outputName")}</label>
          <div class="name-ext-row">
            <input
              id="archive-name"
              type="text"
              class="input mono"
              bind:value={archiveBaseName}
              placeholder="archive"
            />
            <span class="ext-pill mono">{selectedFormatMeta.ext}</span>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="archive-format">{t("archive.format")}</label>
          <select id="archive-format" class="select" bind:value={params.state.format}>
            {#each FORMAT_OPTIONS as opt (opt.value)}
              <option value={opt.value}>{opt.label}</option>
            {/each}
          </select>
        </div>

        {#if params.state.format !== "tar"}
          <div class="field-group">
            <label class="field-label" for="archive-level">{t("archive.level")}</label>
            <select id="archive-level" class="select" bind:value={params.state.level}>
              <option value={0}>0 - {t("archive.levelStore")}</option>
              <option value={1}>1 - {t("archive.levelFastest")}</option>
              <option value={3}>3 - {t("archive.levelFast")}</option>
              <option value={5}>5 - {t("archive.levelNormal")}</option>
              <option value={7}>7 - {t("archive.levelMaximum")}</option>
              <option value={9}>9 - {t("archive.levelUltra")}</option>
            </select>
          </div>
        {/if}

        {#if selectedFormatMeta.supportsPassword}
          <div class="field-group">
            <label class="field-label" for="compress-pwd">{t("archive.optionalPassword")}</label>
            <input
              id="compress-pwd"
              type="password"
              class="input"
              bind:value={compressPassword}
              placeholder={t("archive.optionalPasswordPlaceholder")}
              autocomplete="new-password"
            />
          </div>

          {#if params.state.format === "7z" && compressPassword}
            <label class="checkbox-label">
              <input type="checkbox" bind:checked={encryptHeaders} />
              {t("archive.encryptHeaders")}
            </label>
          {/if}
        {/if}

        {#if singleFileWarning}
          <div class="alert alert-error compact-alert">
            {t("archive.singleFileFormatHint", { format: selectedFormatMeta.label })}
          </div>
        {/if}

        {#if compressProgress}
          <div class="progress-banner">
            <div class="progress-info">
              <span>
                {compressProgress.phase === "staging" ? t("archive.phaseStaging") : t("archive.phaseCompressing")}
              </span>
              <span class="mono">
                {compressProgress.phase === "staging"
                  ? `${compressProgress.current}/${compressProgress.total}`
                  : "..."}
              </span>
            </div>
            <div class="progress-track">
              <div
                class="progress-fill"
                class:indeterminate={compressProgress.phase === "compressing"}
                style="width: {compressProgress.phase === 'staging' && compressProgress.total > 0
                  ? Math.round((compressProgress.current / compressProgress.total) * 70)
                  : 100}%"
              ></div>
            </div>
          </div>
        {/if}

        {#if compressError}
          <div class="alert alert-error compact-alert">{compressError}</div>
        {/if}

        <button
          type="button"
          class="btn btn-primary compress-cta"
          disabled={workspaceEntries.length === 0 || compressing || singleFileWarning}
          onclick={handleCompressAndDownload}
        >
          <Icon name="archive" size={16} />
          {compressing ? t("archive.compressing") : t("archive.compressAndDownload")}
        </button>

        {#if compressResult}
          <div class="result-card">
            <div class="result-title">
              <Icon name="check" size={15} />
              <strong>{compressResult.fileName}</strong>
            </div>
            <div class="result-stats mono">
              <span>{formatBytes(compressResult.originalSize)} → {formatBytes(compressResult.compressedSize)}</span>
              {#if compressResult.originalSize > 0}
                <span class="badge badge-success">
                  {Math.round((compressResult.compressedSize / compressResult.originalSize) * 100)}%
                </span>
              {/if}
            </div>
            <div class="result-actions">
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => {
                  if (compressResult) triggerBlobDownload(compressResult.data, compressResult.fileName);
                }}
              >
                <Icon name="download" size={13} />
                {t("archive.redownload")}
              </button>
              <button type="button" class="btn btn-sm" onclick={inspectCreatedArchive}>
                <Icon name="eye" size={13} />
                {t("archive.inspectArchive")}
              </button>
            </div>
          </div>
        {/if}
      </aside>
    </div>
  {/if}
</div>

<style>
  .archive-tool {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .mode-toolbar {
    margin-bottom: 0;
  }

  .mode-toolbar .segmented button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }

  /* Dropzone */
  .dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 48px 24px;
    border: 2px dashed var(--border-strong);
    cursor: pointer;
    transition:
      border-color 0.15s,
      background 0.15s;
    gap: 12px;
  }

  .dropzone:hover,
  .dropzone.dragover,
  .explorer-shell.dragover,
  .workspace-panel.dragover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .dropzone-icon {
    width: 68px;
    height: 68px;
    border-radius: 50%;
    background: var(--primary-soft);
    color: var(--primary);
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .dropzone-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
  }

  .dropzone-desc {
    margin: 0;
    font-size: 13px;
    color: var(--text-muted);
    max-width: 520px;
  }

  .format-chips,
  .ws-hints {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin: 4px 0;
  }

  /* Bandizip Explorer Shell */
  .explorer-shell {
    padding: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }

  .bandi-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .password-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .password-bar .input {
    max-width: 280px;
    padding: 5px 10px;
  }

  .input-sm {
    padding: 5px 9px;
    font-size: 13px;
  }

  .compact-alert {
    margin: 8px 14px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .progress-banner {
    padding: 10px 14px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .progress-info {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .progress-file {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
  }

  .progress-track {
    height: 6px;
    border-radius: 999px;
    background: var(--border);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--primary);
    border-radius: 999px;
    transition: width 0.15s ease;
  }

  .progress-fill.indeterminate {
    animation: pulse-bar 1.2s ease-in-out infinite;
  }

  @keyframes pulse-bar {
    0%,
    100% {
      opacity: 0.45;
    }
    50% {
      opacity: 1;
    }
  }

  .meta-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
  }

  .meta-filename {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    max-width: 300px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta-stat {
    color: var(--text-muted);
    font-size: 12px;
    margin-left: auto;
  }

  /* Split Tree + File Browser */
  .bandi-split {
    display: grid;
    grid-template-columns: 245px minmax(0, 1fr);
    min-height: 440px;
    max-height: 68vh;
  }

  .bandi-split.tree-hidden {
    grid-template-columns: minmax(0, 1fr);
  }

  .tree-pane {
    border-right: 1px solid var(--border);
    padding: 8px 6px;
    overflow: auto;
    background: var(--bg);
  }

  .browser-pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
  }

  .address-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
    flex-wrap: wrap;
  }

  .breadcrumbs {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: 1;
    min-width: 140px;
    overflow-x: auto;
    font-size: 12.5px;
  }

  .crumb {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: transparent;
    padding: 3px 6px;
    border-radius: 4px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .crumb:hover {
    background: var(--bg-subtle);
    color: var(--text);
  }

  .crumb.active {
    color: var(--text);
    font-weight: 600;
  }

  .crumb-sep {
    color: var(--text-muted);
    font-size: 11px;
  }

  .search-box {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text-muted);
    width: 190px;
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
    padding: 0;
    color: var(--text-muted);
    display: inline-flex;
  }

  .file-table-wrap {
    flex: 1;
    overflow: auto;
  }

  .ws-table-wrap {
    min-height: 320px;
    max-height: 58vh;
  }

  .file-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .file-table thead {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--bg-subtle);
  }

  .file-table th {
    text-align: left;
    padding: 7px 10px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }

  .th-sort {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: transparent;
    padding: 0;
    font-weight: 600;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .th-sort:hover {
    color: var(--text);
  }

  .file-table td {
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }

  .file-row {
    transition: background 0.1s;
  }

  .file-row:hover {
    background: var(--bg-subtle);
  }

  .file-row.selected {
    background: var(--primary-soft);
  }

  .file-row.dir-row {
    cursor: pointer;
  }

  .col-check {
    width: 34px;
    text-align: center;
  }

  .col-check input {
    accent-color: var(--primary);
    cursor: pointer;
  }

  .col-name {
    min-width: 180px;
  }

  .col-size,
  .col-packed {
    width: 105px;
    white-space: nowrap;
    color: var(--text-secondary);
    font-size: 12px;
  }

  .col-date {
    width: 150px;
    white-space: nowrap;
    color: var(--text-muted);
    font-size: 12px;
  }

  .col-actions {
    width: 82px;
    text-align: right;
    white-space: nowrap;
  }

  .name-cell {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .item-icon {
    display: inline-flex;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .item-icon.folder-color {
    color: #d97706;
  }

  .item-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .search-subpath {
    font-size: 11px;
    color: var(--text-muted);
  }

  .enc-icon {
    color: var(--warning);
    display: inline-flex;
    flex-shrink: 0;
  }

  .row-actions {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .icon-btn {
    padding: 4px 6px;
  }

  .danger-hover:hover {
    color: var(--danger);
  }

  .empty-table-cell {
    text-align: center;
    padding: 36px 16px !important;
    color: var(--text-muted);
  }

  .loading-box {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 48px 20px;
    color: var(--text-secondary);
  }

  .spinner {
    width: 18px;
    height: 18px;
    border: 2px solid var(--border-strong);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Compress Mode Layout */
  .compress-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 310px;
    gap: 14px;
    align-items: start;
  }

  .workspace-panel {
    padding: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .ws-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 52px 24px;
    gap: 10px;
    cursor: pointer;
  }

  .paste-tip {
    font-size: 11.5px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .inline-rename-form {
    display: flex;
    width: 100%;
  }

  .settings-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .settings-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .name-ext-row {
    display: flex;
    align-items: stretch;
  }

  .name-ext-row .input {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }

  .ext-pill {
    display: inline-flex;
    align-items: center;
    padding: 0 10px;
    background: var(--bg-subtle);
    border: 1px solid var(--border-strong);
    border-left: none;
    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .compress-cta {
    width: 100%;
    padding: 10px 14px;
    font-size: 14px;
  }

  .result-card {
    padding: 12px;
    border-radius: var(--radius-md);
    background: var(--success-soft);
    border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .result-title {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--success);
    font-size: 13px;
    word-break: break-all;
  }

  .result-stats {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .result-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  @media (max-width: 960px) {
    .compress-layout {
      grid-template-columns: 1fr;
    }

    .bandi-split {
      grid-template-columns: 1fr;
      max-height: none;
    }

    .tree-pane {
      border-right: none;
      border-bottom: 1px solid var(--border);
      max-height: 200px;
    }

    .col-packed,
    .col-date {
      display: none;
    }
  }
</style>

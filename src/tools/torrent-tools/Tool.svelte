<script lang="ts">
  import { onDestroy } from "svelte";
  import CopyButton from "../../lib/components/CopyButton.svelte";
  import Icon from "../../lib/components/Icon.svelte";
  import { createToolParams } from "../../lib/router/router.svelte";
  import { t } from "../../lib/i18n/i18n.svelte";
  import { formatBytes } from "../../lib/utils/clipboard";
  import {
    collectDroppedItems,
    collectPastedItems,
    getExtension,
    triggerBlobDownload,
    type CollectedInputItem,
  } from "../archive-tools/archive-tree";
  import { choosePieceLength, parseTorrent, type InputTorrentFile } from "./torrent-engine";
  import { compareTorrents } from "./torrent-verify";
  import { TorrentWorkerClient } from "./torrent-worker-client";
  import type {
    CompareItemStatus,
    CompareTorrentResult,
    CreateTorrentProgress,
    CreateTorrentResult,
    ParsedTorrent,
    TorrentDhtNode,
    TorrentFileItem,
    TorrentVersion,
    TorrentWorkspaceEntry,
    VerifyFileStatus,
    VerifyMode,
    VerifyTorrentProgress,
    VerifyTorrentResult,
  } from "./torrent-types";

  type ToolMode = "inspect" | "create" | "verify" | "compare";
  type InspectTab = "overview" | "files" | "raw";
  type FileSortKey = "name" | "size" | "offset";
  type VerifyFilter = "all" | "issues" | VerifyFileStatus;
  type CompareFilter = "all" | "diffs" | CompareItemStatus;

  const params = createToolParams<{
    mode: ToolMode;
    version: TorrentVersion;
  }>({
    mode: "inspect",
    version: "hybrid",
  });

  const workerClient = new TorrentWorkerClient();

  onDestroy(() => {
    workerClient.dispose();
  });

  // ── Inspect Mode State ──────────────────────────────────────────────────────
  let torrentData = $state<ParsedTorrent | null>(null);
  let inspectTab = $state<InspectTab>("overview");
  let inspectLoading = $state(false);
  let inspectError = $state("");
  let isDragOverInspect = $state(false);
  let inspectInputEl = $state<HTMLInputElement | null>(null);

  // File browser state in Inspect Mode
  let fileCurrentPath = $state("");
  let fileSearch = $state("");
  let showPaddingFiles = $state(false);
  let fileSortKey = $state<FileSortKey>("name");
  let fileSortAsc = $state(true);

  let rawJsonText = $derived.by(() => {
    if (!torrentData) return "";
    try {
      return JSON.stringify(torrentData.rawStructure, null, 2);
    } catch {
      return "";
    }
  });

  let inspectBreadcrumbs = $derived.by(() => {
    if (!fileCurrentPath) return [];
    const parts = fileCurrentPath.split("/");
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join("/"),
    }));
  });

  interface InspectBrowserRow {
    isDir: boolean;
    name: string;
    path: string;
    size: number;
    fileCount?: number;
    file?: TorrentFileItem;
  }

  let inspectBrowserRows = $derived.by<InspectBrowserRow[]>(() => {
    if (!torrentData) return [];
    const visibleFiles = showPaddingFiles
      ? torrentData.files
      : torrentData.files.filter((f) => !f.isPadding);

    const q = fileSearch.trim().toLowerCase();
    const dirMult = fileSortAsc ? 1 : -1;

    if (q) {
      const matched: InspectBrowserRow[] = visibleFiles
        .filter((f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
        .map((f) => ({
          isDir: false,
          name: f.name,
          path: f.path,
          size: f.length,
          file: f,
        }));
      return sortInspectRows(matched, fileSortKey, dirMult);
    }

    const prefix = fileCurrentPath ? `${fileCurrentPath}/` : "";
    const folderMap = new Map<string, InspectBrowserRow>();
    const directFiles: InspectBrowserRow[] = [];

    for (const f of visibleFiles) {
      if (prefix && !f.path.startsWith(prefix)) continue;
      const rest = prefix ? f.path.slice(prefix.length) : f.path;
      if (!rest) continue;

      const slashIdx = rest.indexOf("/");
      if (slashIdx === -1) {
        directFiles.push({
          isDir: false,
          name: rest,
          path: f.path,
          size: f.length,
          file: f,
        });
      } else {
        const subDir = rest.slice(0, slashIdx);
        const subPath = prefix ? `${prefix}${subDir}` : subDir;
        let folder = folderMap.get(subPath);
        if (!folder) {
          folder = {
            isDir: true,
            name: subDir,
            path: subPath,
            size: 0,
            fileCount: 0,
          };
          folderMap.set(subPath, folder);
        }
        folder.size += f.length;
        folder.fileCount = (folder.fileCount ?? 0) + 1;
      }
    }

    return sortInspectRows([...folderMap.values(), ...directFiles], fileSortKey, dirMult);
  });

  function sortInspectRows(rows: InspectBrowserRow[], key: FileSortKey, dirMult: number): InspectBrowserRow[] {
    return [...rows].sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      if (key === "name") {
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * dirMult;
      }
      if (key === "size") return (a.size - b.size) * dirMult;
      const offA = a.file?.offset ?? -1;
      const offB = b.file?.offset ?? -1;
      return (offA - offB) * dirMult;
    });
  }

  function toggleFileSort(key: FileSortKey) {
    if (fileSortKey === key) {
      fileSortAsc = !fileSortAsc;
    } else {
      fileSortKey = key;
      fileSortAsc = key === "name" || key === "offset";
    }
  }

  async function openTorrentFile(file: File) {
    inspectLoading = true;
    inspectError = "";
    try {
      const ab = await file.arrayBuffer();
      const parsed = await parseTorrent(new Uint8Array(ab), file.name);
      torrentData = parsed;
      inspectTab = "overview";
      fileCurrentPath = "";
      fileSearch = "";
      showPaddingFiles = false;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      inspectError = t("torrent.parseError", { error: msg });
    } finally {
      inspectLoading = false;
    }
  }

  function closeLoadedTorrent() {
    torrentData = null;
    inspectError = "";
    fileCurrentPath = "";
    fileSearch = "";
  }

  function handleInspectDrop(e: DragEvent) {
    e.preventDefault();
    isDragOverInspect = false;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      openTorrentFile(files[0]);
    }
  }

  function formatUnixDate(ts?: number): string {
    if (ts === undefined || !Number.isFinite(ts)) return "—";
    try {
      const d = new Date(ts * 1000);
      return `${d.toLocaleString()} (${d.toISOString()})`;
    } catch {
      return String(ts);
    }
  }

  function formatVersionLabel(v: TorrentVersion): string {
    if (v === "v1") return "v1 (BEP 3)";
    if (v === "v2") return "v2 (BEP 52)";
    return "Hybrid (v1 + v2)";
  }

  function getInspectFileIcon(row: InspectBrowserRow): string {
    if (row.isDir) return "folder";
    const ext = getExtension(row.name);
    if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"].includes(ext)) return "image";
    if (["mp4", "webm", "mov", "mkv", "avi", "mp3", "wav", "ogg", "flac", "m4a"].includes(ext)) return "film";
    if (["7z", "zip", "rar", "tar", "gz", "tgz", "bz2", "xz", "zst", "iso"].includes(ext)) return "archive";
    if (["txt", "md", "nfo", "json", "xml", "yml", "yaml", "srt", "ass", "vtt", "sub"].includes(ext)) return "file-text";
    return "file";
  }

  // ── Create Mode State (Workspace + Settings) ────────────────────────────────
  const PIECE_LENGTH_OPTIONS: { value: number; label: string }[] = [
    { value: 0, label: "auto" },
    { value: 16384, label: "16 KiB" },
    { value: 32768, label: "32 KiB" },
    { value: 65536, label: "64 KiB" },
    { value: 131072, label: "128 KiB" },
    { value: 262144, label: "256 KiB" },
    { value: 524288, label: "512 KiB" },
    { value: 1048576, label: "1 MiB" },
    { value: 2097152, label: "2 MiB" },
    { value: 4194304, label: "4 MiB" },
    { value: 8388608, label: "8 MiB" },
    { value: 16777216, label: "16 MiB" },
  ];

  let workspaceEntries = $state<TorrentWorkspaceEntry[]>([]);
  let wsCurrentPath = $state("");
  let wsSelectedIds = $state<Set<string>>(new Set());
  let torrentBaseName = $state("torrent");
  let pieceLengthOption = $state<number>(0);
  let isPrivate = $state(false);
  let sourceTag = $state("");
  let trackersText = $state("");
  let commentText = $state("");
  let createdByText = $state("PWAUtil Torrent Tools");
  let includeCreationDate = $state(true);
  let webSeedsText = $state("");
  let httpSeedsText = $state("");
  let dhtNodesText = $state("");
  let alignPiecesV1 = $state(false);
  let includePerFileSha1 = $state(false);
  let collectionsText = $state("");
  let showAdvanced = $state(false);

  let creating = $state(false);
  let createProgress = $state<CreateTorrentProgress | null>(null);
  let createError = $state("");
  let createResult = $state<CreateTorrentResult | null>(null);
  let isDragOverCreate = $state(false);
  let pasteFlash = $state("");
  let pasteFlashTimer: ReturnType<typeof setTimeout> | null = null;

  // Rename / New folder state in Create Mode
  let newFolderName = $state("");
  let showNewFolderInput = $state(false);
  let editingEntryId = $state<string | null>(null);
  let editingEntryPath = $state("");

  let wsFileInputEl = $state<HTMLInputElement | null>(null);
  let wsFolderInputEl = $state<HTMLInputElement | null>(null);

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

  let effectivePieceLength = $derived(
    pieceLengthOption > 0 ? pieceLengthOption : choosePieceLength(wsStats.totalSize),
  );

  let estimatedPieceCount = $derived.by(() => {
    if (wsStats.totalSize <= 0) return 0;
    return Math.ceil(wsStats.totalSize / effectivePieceLength);
  });

  let wsBreadcrumbs = $derived.by(() => {
    if (!wsCurrentPath) return [];
    const parts = wsCurrentPath.split("/");
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join("/"),
    }));
  });

  let wsVisibleItems = $derived.by(() => {
    const folderSet = new Map<
      string,
      { id: string; name: string; path: string; isDir: true; fileCount: number; size: number }
    >();
    const files: Array<{
      id: string;
      name: string;
      path: string;
      isDir: false;
      size: number;
      lastModified: number;
    }> = [];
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
    createError = "";
    createResult = null;
    const existing = new Set(workspaceEntries.map((e) => e.path));
    const added: TorrentWorkspaceEntry[] = [];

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
      if (torrentBaseName === "torrent" && workspaceEntries.length === added.length) {
        const firstSeg = added[0].path.split("/")[0];
        if (firstSeg) {
          torrentBaseName = firstSeg;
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
    isDragOverCreate = false;
    if (!e.dataTransfer) return;
    const items = await collectDroppedItems(e.dataTransfer);
    addItemsToWorkspace(items);
  }

  function handleGlobalPaste(e: ClipboardEvent) {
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

    if (params.state.mode === "inspect") {
      const files = e.clipboardData.files;
      if (files && files.length > 0) {
        e.preventDefault();
        openTorrentFile(files[0]);
      }
      return;
    }

    if (params.state.mode !== "create") {
      return;
    }

    const items = collectPastedItems(e.clipboardData);
    if (items.length > 0) {
      e.preventDefault();
      addItemsToWorkspace(items);
      pasteFlash = t("torrent.pastedCount", { count: String(items.length) });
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
    createResult = null;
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
    createResult = null;
  }

  function clearWorkspace() {
    workspaceEntries = [];
    wsCurrentPath = "";
    wsSelectedIds = new Set();
    createResult = null;
    createError = "";
    torrentBaseName = "torrent";
  }

  function parseTrackerTiers(raw: string): string[][] {
    const tiers: string[][] = [];
    let currentTier: string[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (currentTier.length > 0) {
          tiers.push(currentTier);
          currentTier = [];
        }
      } else {
        currentTier.push(trimmed);
      }
    }
    if (currentTier.length > 0) {
      tiers.push(currentTier);
    }
    return tiers;
  }

  function parseLineList(raw: string): string[] {
    return raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function parseDhtNodes(raw: string): TorrentDhtNode[] {
    const nodes: TorrentDhtNode[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const lastColon = trimmed.lastIndexOf(":");
      if (lastColon === -1) continue;
      const host = trimmed.slice(0, lastColon).replace(/^\[|\]$/g, "").trim();
      const port = Number(trimmed.slice(lastColon + 1).trim());
      if (host && Number.isInteger(port) && port > 0 && port <= 65535) {
        nodes.push({ host, port });
      }
    }
    return nodes;
  }

  async function handleCreateTorrent() {
    const actualFiles = workspaceEntries.filter((e) => !e.isDir && e.file);
    if (actualFiles.length === 0 || creating) return;

    creating = true;
    createError = "";
    createResult = null;
    createProgress = {
      phase: "hashing",
      bytesProcessed: 0,
      totalBytes: wsStats.totalSize,
      currentFile: actualFiles[0].path,
      fileIndex: 0,
      totalFiles: actualFiles.length,
      percent: 0,
    };

    try {
      const tiers = parseTrackerTiers(trackersText);
      const result = await workerClient.createTorrent(
        actualFiles.map((e) => ({ path: e.path, file: e.file! })),
        {
          version: params.state.version,
          name: torrentBaseName.trim() || "torrent",
          pieceLength: pieceLengthOption,
          announce: tiers[0]?.[0],
          announceList: tiers,
          isPrivate,
          source: sourceTag.trim() || undefined,
          comment: commentText.trim() || undefined,
          createdBy: createdByText.trim() || undefined,
          includeCreationDate,
          urlList: parseLineList(webSeedsText),
          httpSeeds: parseLineList(httpSeedsText),
          dhtNodes: isPrivate ? [] : parseDhtNodes(dhtNodesText),
          alignPiecesV1,
          includePerFileSha1,
          collections: collectionsText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        },
        (progress) => {
          createProgress = progress;
        },
      );
      createResult = result;
      triggerBlobDownload(result.data, result.fileName, "application/x-bittorrent");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== "CANCELLED") {
        createError = t("torrent.createError", { error: msg });
      }
    } finally {
      creating = false;
      createProgress = null;
    }
  }

  function handleCancelCreate() {
    workerClient.cancel("CANCELLED");
    creating = false;
    createProgress = null;
  }

  async function inspectCreatedTorrent() {
    if (!createResult) return;
    const copy = new Uint8Array(createResult.data.byteLength);
    copy.set(createResult.data);
    const file = new File([copy], createResult.fileName, { type: "application/x-bittorrent" });
    params.state.mode = "inspect";
    await openTorrentFile(file);
  }

  // ── Verify Mode State ───────────────────────────────────────────────────────
  const QUICK_SAMPLE_OPTIONS = [
    { value: 262144, label: "256 KiB" },
    { value: 1048576, label: "1 MiB" },
    { value: 4194304, label: "4 MiB" },
    { value: 16777216, label: "16 MiB" },
  ];

  let verifyTorrentData = $state<ParsedTorrent | null>(null);
  let verifyTorrentError = $state("");
  let verifyLocalFiles = $state<InputTorrentFile[]>([]);
  let verifyMode = $state<VerifyMode>("metadata");
  let quickSampleBytes = $state<number>(1048576);
  let verifying = $state(false);
  let verifyProgress = $state<VerifyTorrentProgress | null>(null);
  let verifyError = $state("");
  let verifyResult = $state<VerifyTorrentResult | null>(null);
  let verifyFilter = $state<VerifyFilter>("all");
  let verifySearch = $state("");
  let isDragOverVerifyTorrent = $state(false);
  let isDragOverVerifyFiles = $state(false);

  let verifyTorrentInputEl = $state<HTMLInputElement | null>(null);
  let verifyFileInputEl = $state<HTMLInputElement | null>(null);
  let verifyFolderInputEl = $state<HTMLInputElement | null>(null);

  let verifyLocalStats = $derived.by(() => {
    let totalSize = 0;
    for (const f of verifyLocalFiles) totalSize += f.file.size;
    return { count: verifyLocalFiles.length, totalSize };
  });

  let effectiveQuickSample = $derived(
    Math.max(quickSampleBytes, verifyTorrentData?.pieceLength || 16384),
  );

  let filteredVerifyFiles = $derived.by(() => {
    if (!verifyResult) return [];
    const q = verifySearch.trim().toLowerCase();
    return verifyResult.files.filter((f) => {
      if (verifyFilter === "issues" && f.status === "matched") return false;
      if (verifyFilter !== "all" && verifyFilter !== "issues" && f.status !== verifyFilter) return false;
      if (q && !f.path.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  async function loadVerifyTorrent(file: File) {
    verifyTorrentError = "";
    verifyError = "";
    verifyResult = null;
    try {
      const ab = await file.arrayBuffer();
      verifyTorrentData = await parseTorrent(new Uint8Array(ab), file.name);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      verifyTorrentError = t("torrent.parseError", { error: msg });
    }
  }

  function handleVerifyLocalSelected(files: FileList | null, append = false) {
    if (!files || files.length === 0) return;
    const collected: InputTorrentFile[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      collected.push({ path: f.webkitRelativePath || f.name, file: f });
    }
    verifyLocalFiles = append ? [...verifyLocalFiles, ...collected] : collected;
    verifyResult = null;
    verifyError = "";
  }

  async function handleVerifyLocalDrop(e: DragEvent) {
    e.preventDefault();
    isDragOverVerifyFiles = false;
    if (!e.dataTransfer) return;
    const items = await collectDroppedItems(e.dataTransfer);
    const files: InputTorrentFile[] = items
      .filter((i) => !i.isDir && i.file)
      .map((i) => ({ path: i.path, file: i.file! }));
    if (files.length > 0) {
      verifyLocalFiles = files;
      verifyResult = null;
      verifyError = "";
    }
  }

  async function handleRunVerify() {
    if (!verifyTorrentData || verifyLocalFiles.length === 0 || verifying) return;
    verifying = true;
    verifyError = "";
    verifyResult = null;
    verifyFilter = "all";
    verifySearch = "";
    verifyProgress = {
      phase: "matching",
      bytesProcessed: 0,
      totalBytes: verifyTorrentData.totalSize,
      currentFile: "",
      percent: 0,
    };

    try {
      const result = await workerClient.verifyTorrent(
        verifyTorrentData,
        verifyLocalFiles,
        {
          mode: verifyMode,
          quickSampleBytes,
        },
        (progress) => {
          verifyProgress = progress;
        },
      );
      verifyResult = result;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== "CANCELLED") {
        verifyError = t("torrent.verifyError", { error: msg });
      }
    } finally {
      verifying = false;
      verifyProgress = null;
    }
  }

  function handleCancelVerify() {
    workerClient.cancel("CANCELLED");
    verifying = false;
    verifyProgress = null;
  }

  function sendInspectedToVerify() {
    if (!torrentData) return;
    verifyTorrentData = torrentData;
    verifyResult = null;
    verifyError = "";
    params.state.mode = "verify";
  }

  // ── Compare Mode State ──────────────────────────────────────────────────────
  let compareTorrentA = $state<ParsedTorrent | null>(null);
  let compareTorrentB = $state<ParsedTorrent | null>(null);
  let compareErrorA = $state("");
  let compareErrorB = $state("");
  let compareFilter = $state<CompareFilter>("all");
  let compareSearch = $state("");
  let isDragOverCompareA = $state(false);
  let isDragOverCompareB = $state(false);

  let compareInputAEl = $state<HTMLInputElement | null>(null);
  let compareInputBEl = $state<HTMLInputElement | null>(null);
  let compareInputBothEl = $state<HTMLInputElement | null>(null);

  let compareResult = $derived<CompareTorrentResult | null>(
    compareTorrentA && compareTorrentB ? compareTorrents(compareTorrentA, compareTorrentB) : null,
  );

  let filteredCompareItems = $derived.by(() => {
    if (!compareResult) return [];
    const q = compareSearch.trim().toLowerCase();
    return compareResult.items.filter((item) => {
      if (compareFilter === "diffs" && item.status === "same") return false;
      if (compareFilter !== "all" && compareFilter !== "diffs" && item.status !== compareFilter) return false;
      if (q && !item.path.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  async function loadCompareTorrent(slot: "a" | "b", file: File) {
    if (slot === "a") compareErrorA = "";
    else compareErrorB = "";
    try {
      const ab = await file.arrayBuffer();
      const parsed = await parseTorrent(new Uint8Array(ab), file.name);
      if (slot === "a") compareTorrentA = parsed;
      else compareTorrentB = parsed;
      compareFilter = "all";
      compareSearch = "";
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const formatted = t("torrent.parseError", { error: msg });
      if (slot === "a") compareErrorA = formatted;
      else compareErrorB = formatted;
    }
  }

  async function loadCompareFiles(files: FileList | null | undefined, preferredSlot: "a" | "b" | "both") {
    if (!files || files.length === 0) return;
    if (files.length >= 2) {
      await Promise.all([loadCompareTorrent("a", files[0]), loadCompareTorrent("b", files[1])]);
      return;
    }
    const target: "a" | "b" =
      preferredSlot === "both" ? (!compareTorrentA ? "a" : "b") : preferredSlot;
    await loadCompareTorrent(target, files[0]);
  }

  function swapCompareTorrents() {
    const tmp = compareTorrentA;
    compareTorrentA = compareTorrentB;
    compareTorrentB = tmp;
  }

  function sendInspectedToCompare() {
    if (!torrentData) return;
    if (!compareTorrentA) compareTorrentA = torrentData;
    else compareTorrentB = torrentData;
    params.state.mode = "compare";
  }

  function formatSignedBytes(diff: number): string {
    if (diff === 0) return "0 B";
    return diff > 0 ? `+${formatBytes(diff)}` : `-${formatBytes(Math.abs(diff))}`;
  }
</script>

<svelte:window onpaste={handleGlobalPaste} />

<div class="torrent-tool">
  <!-- Mode Switcher Bar -->
  <div class="toolbar mode-toolbar">
    <div class="segmented" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "inspect"}
        class:active={params.state.mode === "inspect"}
        onclick={() => (params.state.mode = "inspect")}
      >
        <Icon name="search" size={14} />
        {t("torrent.modeInspect")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "create"}
        class:active={params.state.mode === "create"}
        onclick={() => (params.state.mode = "create")}
      >
        <Icon name="magnet" size={14} />
        {t("torrent.modeCreate")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "verify"}
        class:active={params.state.mode === "verify"}
        onclick={() => (params.state.mode = "verify")}
      >
        <Icon name="list-checks" size={14} />
        {t("torrent.modeVerify")}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={params.state.mode === "compare"}
        class:active={params.state.mode === "compare"}
        onclick={() => (params.state.mode = "compare")}
      >
        <Icon name="diff" size={14} />
        {t("torrent.modeCompare")}
      </button>
    </div>

    <div class="toolbar-spacer"></div>

    <span class="badge">
      <Icon name="shield" size={12} />
      BitTorrent v1 / v2 · {t("torrent.localOnly")}
    </span>
  </div>

  <!-- ════════════════════════════════════════════════════════════════════════
       INSPECT MODE (Parse .torrent metadata, files, trackers, BEPs, raw bencode)
       ════════════════════════════════════════════════════════════════════════ -->
  {#if params.state.mode === "inspect"}
    <input
      bind:this={inspectInputEl}
      type="file"
      class="sr-only"
      accept=".torrent,application/x-bittorrent"
      onchange={(e) => {
        const f = e.currentTarget.files?.[0];
        if (f) openTorrentFile(f);
        e.currentTarget.value = "";
      }}
    />

    {#if !torrentData}
      <!-- Empty Dropzone -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="dropzone panel"
        class:dragover={isDragOverInspect}
        onclick={() => inspectInputEl?.click()}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverInspect = true;
        }}
        ondragleave={() => (isDragOverInspect = false)}
        ondrop={handleInspectDrop}
      >
        <div class="dropzone-icon">
          <Icon name="magnet" size={38} />
        </div>
        <h3 class="dropzone-title">{t("torrent.dropTitle")}</h3>
        <p class="dropzone-desc">{t("torrent.dropDesc")}</p>
        <div class="format-chips">
          {#each ["BEP 3 (v1)", "BEP 52 (v2)", "Hybrid", "BEP 12", "BEP 19", "BEP 27", "BEP 47"] as chip}
            <span class="badge mono">{chip}</span>
          {/each}
        </div>
        {#if inspectError}
          <div class="alert alert-error">{inspectError}</div>
        {/if}
        {#if inspectLoading}
          <div class="loading-inline">
            <div class="spinner"></div>
            <span>{t("torrent.parsing")}</span>
          </div>
        {:else}
          <button
            type="button"
            class="btn btn-primary"
            onclick={(e) => {
              e.stopPropagation();
              inspectInputEl?.click();
            }}
          >
            <Icon name="upload" size={15} />
            {t("torrent.selectTorrent")}
          </button>
        {/if}
      </div>
    {:else}
      <!-- Loaded Torrent Inspector Shell -->
      <div
        class="explorer-shell panel"
        class:dragover={isDragOverInspect}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverInspect = true;
        }}
        ondragleave={() => (isDragOverInspect = false)}
        ondrop={handleInspectDrop}
        role="region"
        aria-label={t("torrent.modeInspect")}
      >
        <!-- Top Action Bar -->
        <div class="bandi-toolbar">
          <button type="button" class="btn btn-sm" onclick={() => inspectInputEl?.click()}>
            <Icon name="folder-open" size={14} />
            {t("torrent.openOther")}
          </button>

          <CopyButton text={torrentData.magnetUri} label={t("torrent.copyMagnet")} variant="primary" />
          <CopyButton text={torrentData.magnetUriShort} label={t("torrent.copyShortMagnet")} />

          <button type="button" class="btn btn-sm" onclick={sendInspectedToVerify}>
            <Icon name="list-checks" size={14} />
            {t("torrent.verifyThis")}
          </button>
          <button type="button" class="btn btn-sm" onclick={sendInspectedToCompare}>
            <Icon name="diff" size={14} />
            {t("torrent.compareThis")}
          </button>

          <div class="toolbar-spacer"></div>

          <button type="button" class="btn btn-ghost btn-sm" onclick={closeLoadedTorrent}>
            <Icon name="x" size={14} />
            {t("torrent.close")}
          </button>
        </div>

        {#if inspectError}
          <div class="alert alert-error compact-alert">{inspectError}</div>
        {/if}

        <!-- Summary Metadata Strip -->
        <div class="meta-strip">
          <strong class="meta-filename" title={torrentData.name}>
            <Icon name="magnet" size={15} />
            {torrentData.name}
          </strong>
          <span class="badge badge-primary mono">{formatVersionLabel(torrentData.version)}</span>
          <span class="badge" class:badge-warning={torrentData.isPrivate}>
            <Icon name={torrentData.isPrivate ? "lock" : "globe"} size={11} />
            {torrentData.isPrivate ? t("torrent.privateBadge") : t("torrent.publicBadge")}
          </span>
          <span class="badge">
            {torrentData.isMultiFile ? t("torrent.multiFile") : t("torrent.singleFile")}
          </span>
          <span class="meta-stat mono">
            {torrentData.fileCount} {t("torrent.filesUnit")} · {formatBytes(torrentData.totalSize)} · .torrent {formatBytes(torrentData.torrentFileSize)}
          </span>
        </div>

        <!-- Detected BEPs + Sub-tabs -->
        <div class="inspector-subbar">
          <div class="segmented" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={inspectTab === "overview"}
              class:active={inspectTab === "overview"}
              onclick={() => (inspectTab = "overview")}
            >
              {t("torrent.tabOverview")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inspectTab === "files"}
              class:active={inspectTab === "files"}
              onclick={() => (inspectTab = "files")}
            >
              {t("torrent.tabFiles")} ({torrentData.fileCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inspectTab === "raw"}
              class:active={inspectTab === "raw"}
              onclick={() => (inspectTab = "raw")}
            >
              {t("torrent.tabRaw")}
            </button>
          </div>

          <div class="bep-chips">
            {#each torrentData.detectedBeps as bep (bep.id)}
              <span class="badge mono" title={bep.detail ? `${bep.name}: ${bep.detail}` : bep.name}>
                {bep.code}
              </span>
            {/each}
          </div>
        </div>

        <!-- Tab Content -->
        {#if inspectTab === "overview"}
          <div class="overview-body">
            <!-- Hashes & Magnet Card -->
            <section class="info-section">
              <h4 class="section-heading">{t("torrent.hashesAndMagnet")}</h4>
              <div class="kv-list">
                {#if torrentData.infoHashV1}
                  <div class="kv-row">
                    <span class="kv-key">InfoHash v1 (SHA-1)</span>
                    <code class="kv-val mono">{torrentData.infoHashV1}</code>
                    <CopyButton text={torrentData.infoHashV1} />
                  </div>
                  {#if torrentData.infoHashV1Base32}
                    <div class="kv-row">
                      <span class="kv-key">InfoHash v1 (Base32)</span>
                      <code class="kv-val mono">{torrentData.infoHashV1Base32}</code>
                      <CopyButton text={torrentData.infoHashV1Base32} />
                    </div>
                  {/if}
                {/if}
                {#if torrentData.infoHashV2}
                  <div class="kv-row">
                    <span class="kv-key">InfoHash v2 (SHA-256)</span>
                    <code class="kv-val mono">{torrentData.infoHashV2}</code>
                    <CopyButton text={torrentData.infoHashV2} />
                  </div>
                  {#if torrentData.infoHashV2Truncated}
                    <div class="kv-row">
                      <span class="kv-key">{t("torrent.infoHashV2Truncated")}</span>
                      <code class="kv-val mono">{torrentData.infoHashV2Truncated}</code>
                      <CopyButton text={torrentData.infoHashV2Truncated} />
                    </div>
                  {/if}
                {/if}
                <div class="kv-row">
                  <span class="kv-key">Magnet URI</span>
                  <code class="kv-val mono magnet-val">{torrentData.magnetUri}</code>
                  <CopyButton text={torrentData.magnetUri} />
                </div>
              </div>
            </section>

            <!-- Basic Metadata Grid -->
            <section class="info-section">
              <h4 class="section-heading">{t("torrent.basicInfo")}</h4>
              <div class="meta-grid">
                <div class="meta-card">
                  <span class="meta-label">{t("torrent.fieldTotalSize")}</span>
                  <span class="meta-value mono">
                    {formatBytes(torrentData.totalSize)}
                    {#if torrentData.paddingSize > 0}
                      <span class="meta-sub">(+{formatBytes(torrentData.paddingSize)} {t("torrent.padding")})</span>
                    {/if}
                  </span>
                </div>
                <div class="meta-card">
                  <span class="meta-label">{t("torrent.fieldFiles")}</span>
                  <span class="meta-value mono">
                    {torrentData.fileCount}
                    {#if torrentData.paddingFileCount > 0}
                      <span class="meta-sub">(+{torrentData.paddingFileCount} {t("torrent.padding")})</span>
                    {/if}
                  </span>
                </div>
                <div class="meta-card">
                  <span class="meta-label">{t("torrent.fieldPieceLength")}</span>
                  <span class="meta-value mono">{formatBytes(torrentData.pieceLength)}</span>
                </div>
                <div class="meta-card">
                  <span class="meta-label">{t("torrent.fieldPieces")}</span>
                  <span class="meta-value mono">
                    {#if torrentData.v1PieceCount > 0}
                      v1: {torrentData.v1PieceCount}
                    {/if}
                    {#if torrentData.v1PieceCount > 0 && torrentData.v2PieceLayerFiles > 0}
                      {" · "}
                    {/if}
                    {#if torrentData.v2PieceLayerFiles > 0}
                      v2: {torrentData.v2PieceLayerHashCount} ({torrentData.v2PieceLayerFiles} {t("torrent.filesUnit")})
                    {/if}
                    {#if torrentData.v1PieceCount === 0 && torrentData.v2PieceLayerFiles === 0}
                      —
                    {/if}
                  </span>
                </div>
                <div class="meta-card">
                  <span class="meta-label">{t("torrent.fieldCreationDate")}</span>
                  <span class="meta-value mono">{formatUnixDate(torrentData.creationDate)}</span>
                </div>
                <div class="meta-card">
                  <span class="meta-label">{t("torrent.fieldCreatedBy")}</span>
                  <span class="meta-value">{torrentData.createdBy || "—"}</span>
                </div>
                {#if torrentData.source}
                  <div class="meta-card">
                    <span class="meta-label">{t("torrent.fieldSource")}</span>
                    <span class="meta-value mono">{torrentData.source}</span>
                  </div>
                {/if}
                {#if torrentData.encoding}
                  <div class="meta-card">
                    <span class="meta-label">{t("torrent.fieldEncoding")}</span>
                    <span class="meta-value mono">{torrentData.encoding}</span>
                  </div>
                {/if}
                {#if torrentData.comment}
                  <div class="meta-card meta-card-wide">
                    <span class="meta-label">{t("torrent.fieldComment")}</span>
                    <span class="meta-value comment-text">{torrentData.comment}</span>
                  </div>
                {/if}
              </div>
            </section>

            <!-- Trackers (BEP 3 / BEP 12) -->
            {#if torrentData.allTrackers.length > 0}
              <section class="info-section">
                <div class="section-header-row">
                  <h4 class="section-heading">
                    {t("torrent.trackers")} ({torrentData.allTrackers.length})
                  </h4>
                  <CopyButton text={torrentData.allTrackers.join("\n")} label={t("torrent.copyAllTrackers")} />
                </div>
                {#if torrentData.announceList.length > 0}
                  <div class="tier-list">
                    {#each torrentData.announceList as tier, idx (idx)}
                      <div class="tier-box">
                        <span class="tier-label mono">Tier {idx + 1}</span>
                        <div class="tier-urls">
                          {#each tier as url}
                            <div class="url-line-row">
                              <span class="url-line mono">{url}</span>
                              <CopyButton text={url} label="" size="sm" variant="ghost" />
                            </div>
                          {/each}
                        </div>
                      </div>
                    {/each}
                  </div>
                {:else if torrentData.announce}
                  <div class="tier-box">
                    <span class="tier-label mono">Announce</span>
                    <div class="tier-urls">
                      <div class="url-line-row">
                        <span class="url-line mono">{torrentData.announce}</span>
                        <CopyButton text={torrentData.announce} label="" size="sm" variant="ghost" />
                      </div>
                    </div>
                  </div>
                {/if}
              </section>
            {/if}

            <!-- WebSeeds (BEP 19) / HTTP Seeds (BEP 17) / DHT Nodes (BEP 5) / BEP 38 -->
            {#if torrentData.urlList.length > 0}
              <section class="info-section">
                <h4 class="section-heading">WebSeeds (BEP 19 · url-list)</h4>
                <div class="simple-url-list">
                  {#each torrentData.urlList as url}
                    <div class="url-line mono">{url}</div>
                  {/each}
                </div>
              </section>
            {/if}

            {#if torrentData.httpSeeds.length > 0}
              <section class="info-section">
                <h4 class="section-heading">HTTP Seeds (BEP 17 · httpseeds)</h4>
                <div class="simple-url-list">
                  {#each torrentData.httpSeeds as url}
                    <div class="url-line mono">{url}</div>
                  {/each}
                </div>
              </section>
            {/if}

            {#if torrentData.dhtNodes.length > 0}
              <section class="info-section">
                <h4 class="section-heading">DHT Nodes (BEP 5 · nodes)</h4>
                <div class="chip-wrap">
                  {#each torrentData.dhtNodes as node}
                    <span class="badge mono">{node.host}:{node.port}</span>
                  {/each}
                </div>
              </section>
            {/if}

            {#if torrentData.collections.length > 0 || torrentData.similar.length > 0}
              <section class="info-section">
                <h4 class="section-heading">Collections & Similar (BEP 38)</h4>
                {#if torrentData.collections.length > 0}
                  <div class="chip-wrap">
                    {#each torrentData.collections as col}
                      <span class="badge">{col}</span>
                    {/each}
                  </div>
                {/if}
                {#if torrentData.similar.length > 0}
                  <div class="simple-url-list">
                    {#each torrentData.similar as hash}
                      <div class="url-line mono">{hash}</div>
                    {/each}
                  </div>
                {/if}
              </section>
            {/if}
          </div>
        {:else if inspectTab === "files"}
          <!-- File List Explorer -->
          <div class="files-tab">
            <div class="address-bar">
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                disabled={!fileCurrentPath}
                onclick={() => {
                  const idx = fileCurrentPath.lastIndexOf("/");
                  fileCurrentPath = idx === -1 ? "" : fileCurrentPath.slice(0, idx);
                }}
                title={t("torrent.parentFolder")}
              >
                <Icon name="arrow-up" size={14} />
              </button>

              <div class="breadcrumbs">
                <button
                  type="button"
                  class="crumb"
                  class:active={!fileCurrentPath}
                  onclick={() => (fileCurrentPath = "")}
                >
                  <Icon name="folder-open" size={13} />
                  {torrentData.name}
                </button>
                {#each inspectBreadcrumbs as crumb (crumb.path)}
                  <span class="crumb-sep">/</span>
                  <button
                    type="button"
                    class="crumb"
                    class:active={fileCurrentPath === crumb.path}
                    onclick={() => (fileCurrentPath = crumb.path)}
                  >
                    {crumb.name}
                  </button>
                {/each}
              </div>

              {#if torrentData.paddingFileCount > 0}
                <label class="checkbox-inline">
                  <input type="checkbox" bind:checked={showPaddingFiles} />
                  {t("torrent.showPadding")} ({torrentData.paddingFileCount})
                </label>
              {/if}

              <div class="search-box">
                <Icon name="search" size={13} />
                <input
                  type="text"
                  class="search-input"
                  bind:value={fileSearch}
                  placeholder={t("torrent.searchFiles")}
                />
                {#if fileSearch}
                  <button type="button" class="clear-search" onclick={() => (fileSearch = "")}>
                    <Icon name="x" size={12} />
                  </button>
                {/if}
              </div>
            </div>

            <div class="file-table-wrap">
              <table class="file-table">
                <thead>
                  <tr>
                    <th class="col-name">
                      <button type="button" class="sort-btn" onclick={() => toggleFileSort("name")}>
                        {t("torrent.colName")}
                        {#if fileSortKey === "name"}<span>{fileSortAsc ? "↑" : "↓"}</span>{/if}
                      </button>
                    </th>
                    <th class="col-size">
                      <button type="button" class="sort-btn" onclick={() => toggleFileSort("size")}>
                        {t("torrent.colSize")}
                        {#if fileSortKey === "size"}<span>{fileSortAsc ? "↑" : "↓"}</span>{/if}
                      </button>
                    </th>
                    {#if torrentData.version !== "v2"}
                      <th class="col-offset">
                        <button type="button" class="sort-btn" onclick={() => toggleFileSort("offset")}>
                          {t("torrent.colOffset")}
                          {#if fileSortKey === "offset"}<span>{fileSortAsc ? "↑" : "↓"}</span>{/if}
                        </button>
                      </th>
                    {/if}
                    {#if torrentData.version !== "v1"}
                      <th class="col-root">Pieces Root (v2)</th>
                    {/if}
                  </tr>
                </thead>
                <tbody>
                  {#if fileCurrentPath && !fileSearch}
                    <tr
                      class="file-row dir-row"
                      onclick={() => {
                        const idx = fileCurrentPath.lastIndexOf("/");
                        fileCurrentPath = idx === -1 ? "" : fileCurrentPath.slice(0, idx);
                      }}
                    >
                      <td class="col-name" colspan={torrentData.version === "hybrid" ? 4 : 3}>
                        <span class="name-cell">
                          <span class="item-icon folder-color"><Icon name="folder-open" size={15} /></span>
                          <span class="mono">..</span>
                        </span>
                      </td>
                    </tr>
                  {/if}

                  {#if inspectBrowserRows.length === 0}
                    <tr>
                      <td colspan={torrentData.version === "hybrid" ? 4 : 3} class="empty-table-cell">
                        {t("torrent.noFilesMatch")}
                      </td>
                    </tr>
                  {:else}
                    {#each inspectBrowserRows as row (row.path)}
                      <tr
                        class="file-row"
                        class:dir-row={row.isDir}
                        class:padding-row={row.file?.isPadding}
                        onclick={() => {
                          if (row.isDir) {
                            fileCurrentPath = row.path;
                            fileSearch = "";
                          }
                        }}
                      >
                        <td class="col-name">
                          <span class="name-cell" title={row.path}>
                            <span class="item-icon" class:folder-color={row.isDir}>
                              <Icon name={getInspectFileIcon(row)} size={15} />
                            </span>
                            <span class="item-name">
                              {row.name}
                              {#if fileSearch && row.path !== row.name}
                                <span class="search-subpath mono">{row.path}</span>
                              {/if}
                            </span>
                            {#if row.file?.isPadding}
                              <span class="badge mono mini-badge">BEP 47 pad</span>
                            {/if}
                            {#if row.file?.attr && !row.file.isPadding}
                              <span class="badge mono mini-badge">attr:{row.file.attr}</span>
                            {/if}
                          </span>
                        </td>
                        <td class="col-size mono">
                          {#if row.isDir}
                            {row.fileCount} {t("torrent.itemsUnit")} ({formatBytes(row.size)})
                          {:else}
                            {formatBytes(row.size)}
                          {/if}
                        </td>
                        {#if torrentData.version !== "v2"}
                          <td class="col-offset mono">
                            {row.file?.offset !== undefined ? formatBytes(row.file.offset) : "—"}
                          </td>
                        {/if}
                        {#if torrentData.version !== "v1"}
                          <td class="col-root mono">
                            {#if row.file?.piecesRoot}
                              <span class="hash-cell" title={row.file.piecesRoot}>
                                <code>{row.file.piecesRoot.slice(0, 14)}…</code>
                                <CopyButton text={row.file.piecesRoot} label="" size="sm" variant="ghost" />
                              </span>
                            {:else}
                              —
                            {/if}
                          </td>
                        {/if}
                      </tr>
                    {/each}
                  {/if}
                </tbody>
              </table>
            </div>
          </div>
        {:else}
          <!-- Raw Bencode Structure Tab -->
          <div class="raw-tab">
            <div class="raw-toolbar">
              <span class="raw-hint">{t("torrent.rawHint")}</span>
              <CopyButton text={rawJsonText} label={t("common.copy")} />
            </div>
            <pre class="raw-pre mono">{rawJsonText}</pre>
          </div>
        {/if}
      </div>
    {/if}
  {:else if params.state.mode === "create"}
    <!-- ════════════════════════════════════════════════════════════════════════
         CREATE MODE (Workspace matching Archive Tools + BitTorrent Settings)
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
      <!-- Workspace Panel (identical UX to archive-tools Compress tab) -->
      <div
        class="workspace-panel panel"
        class:dragover={isDragOverCreate}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverCreate = true;
        }}
        ondragleave={() => (isDragOverCreate = false)}
        ondrop={handleWsDrop}
        role="region"
        aria-label={t("torrent.workspaceTitle")}
      >
        <div class="bandi-toolbar">
          <button type="button" class="btn btn-primary btn-sm" onclick={() => wsFileInputEl?.click()}>
            <Icon name="file-plus" size={14} />
            {t("torrent.addFiles")}
          </button>

          <button type="button" class="btn btn-sm" onclick={() => wsFolderInputEl?.click()}>
            <Icon name="folder-plus" size={14} />
            {t("torrent.addFolder")}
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
            {t("torrent.newFolder")}
          </button>

          {#if wsSelectedIds.size > 0}
            <button type="button" class="btn btn-danger btn-sm" onclick={removeSelectedWsItems}>
              <Icon name="trash" size={14} />
              {t("torrent.removeSelected", { count: String(wsSelectedIds.size) })}
            </button>
          {/if}

          <div class="toolbar-spacer"></div>

          {#if pasteFlash}
            <span class="badge badge-success">{pasteFlash}</span>
          {/if}

          {#if workspaceEntries.length > 0}
            <span class="badge mono">
              {wsStats.files} {t("torrent.filesUnit")} · {formatBytes(wsStats.totalSize)}
            </span>
            <button type="button" class="btn btn-ghost btn-sm" onclick={clearWorkspace}>
              <Icon name="trash" size={14} />
              {t("common.clear")}
            </button>
          {/if}
        </div>

        {#if showNewFolderInput}
          <form
            class="inline-bar"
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
              placeholder={t("torrent.newFolderPlaceholder")}
            />
            <button type="submit" class="btn btn-primary btn-sm">{t("torrent.create")}</button>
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
            <h3 class="dropzone-title">{t("torrent.wsEmptyTitle")}</h3>
            <p class="dropzone-desc">{t("torrent.wsEmptyDesc")}</p>
            <div class="ws-hints">
              <span class="badge"><Icon name="file-plus" size={12} /> {t("torrent.hintPicker")}</span>
              <span class="badge"><Icon name="folder-plus" size={12} /> {t("torrent.hintDrag")}</span>
              <span class="badge"><Icon name="copy" size={12} /> {t("torrent.hintPaste")}</span>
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
              title={t("torrent.parentFolder")}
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
                <Icon name="magnet" size={13} />
                {t("torrent.workspaceRoot")}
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

            <span class="paste-tip">{t("torrent.dropOrPasteTip")}</span>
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
                  <th class="col-name">{t("torrent.colName")}</th>
                  <th class="col-size">{t("torrent.colSize")}</th>
                  <th class="col-actions">{t("torrent.colActions")}</th>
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
                        {item.fileCount} {t("torrent.itemsUnit")} ({formatBytes(item.size)})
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
                          title={t("torrent.rename")}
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

      <!-- Torrent Creation Settings Panel -->
      <aside class="settings-panel panel">
        <h3 class="settings-title">{t("torrent.createSettings")}</h3>

        <div class="field-group">
          <label class="field-label" for="torrent-name">{t("torrent.outputName")}</label>
          <div class="name-ext-row">
            <input
              id="torrent-name"
              type="text"
              class="input mono"
              bind:value={torrentBaseName}
              placeholder="torrent"
            />
            <span class="ext-pill mono">.torrent</span>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="torrent-version">{t("torrent.formatVersion")}</label>
          <select id="torrent-version" class="select" bind:value={params.state.version}>
            <option value="hybrid">{t("torrent.versionHybrid")}</option>
            <option value="v1">{t("torrent.versionV1")}</option>
            <option value="v2">{t("torrent.versionV2")}</option>
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="torrent-piece-len">
            {t("torrent.pieceLength")}
            {#if wsStats.totalSize > 0}
              <span class="field-hint mono">
                ({formatBytes(effectivePieceLength)} · ~{estimatedPieceCount})
              </span>
            {/if}
          </label>
          <select id="torrent-piece-len" class="select" bind:value={pieceLengthOption}>
            {#each PIECE_LENGTH_OPTIONS as opt (opt.value)}
              <option value={opt.value}>
                {opt.value === 0 ? t("torrent.pieceLengthAuto") : opt.label}
              </option>
            {/each}
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="torrent-trackers">
            {t("torrent.trackersLabel")}
          </label>
          <textarea
            id="torrent-trackers"
            class="textarea mono"
            rows="3"
            bind:value={trackersText}
            placeholder={t("torrent.trackersPlaceholder")}
          ></textarea>
        </div>

        <div class="field-group">
          <label class="checkbox-label">
            <input type="checkbox" bind:checked={isPrivate} />
            <span>{t("torrent.privateFlag")}</span>
          </label>
        </div>

        {#if isPrivate}
          <div class="field-group">
            <label class="field-label" for="torrent-source">{t("torrent.sourceLabel")}</label>
            <input
              id="torrent-source"
              type="text"
              class="input mono"
              bind:value={sourceTag}
              placeholder={t("torrent.sourcePlaceholder")}
            />
          </div>
        {/if}

        <div class="field-group">
          <label class="field-label" for="torrent-comment">{t("torrent.commentLabel")}</label>
          <input
            id="torrent-comment"
            type="text"
            class="input"
            bind:value={commentText}
            placeholder={t("torrent.commentPlaceholder")}
          />
        </div>

        <!-- Collapsible Advanced BEP Options -->
        <button
          type="button"
          class="advanced-toggle"
          onclick={() => (showAdvanced = !showAdvanced)}
        >
          <Icon name={showAdvanced ? "chevron-down" : "chevron-right"} size={14} />
          <span>{t("torrent.advancedBepOptions")}</span>
        </button>

        {#if showAdvanced}
          <div class="advanced-box">
            <div class="field-group">
              <label class="field-label" for="torrent-created-by">{t("torrent.fieldCreatedBy")}</label>
              <input id="torrent-created-by" type="text" class="input" bind:value={createdByText} />
            </div>

            <label class="checkbox-label">
              <input type="checkbox" bind:checked={includeCreationDate} />
              <span>{t("torrent.includeCreationDate")}</span>
            </label>

            <div class="field-group">
              <label class="field-label" for="torrent-webseeds">WebSeeds (BEP 19 · url-list)</label>
              <textarea
                id="torrent-webseeds"
                class="textarea mono"
                rows="2"
                bind:value={webSeedsText}
                placeholder="https://example.com/files/"
              ></textarea>
            </div>

            <div class="field-group">
              <label class="field-label" for="torrent-httpseeds">HTTP Seeds (BEP 17 · httpseeds)</label>
              <textarea
                id="torrent-httpseeds"
                class="textarea mono"
                rows="2"
                bind:value={httpSeedsText}
                placeholder="https://example.com/seed.php"
              ></textarea>
            </div>

            <div class="field-group">
              <label class="field-label" for="torrent-dht-nodes">DHT Nodes (BEP 5 · host:port)</label>
              <textarea
                id="torrent-dht-nodes"
                class="textarea mono"
                rows="2"
                disabled={isPrivate}
                bind:value={dhtNodesText}
                placeholder="router.bittorrent.com:6881"
              ></textarea>
            </div>

            {#if params.state.version === "v1"}
              <label class="checkbox-label">
                <input type="checkbox" bind:checked={alignPiecesV1} />
                <span>{t("torrent.alignPiecesBep47")}</span>
              </label>
            {/if}

            {#if params.state.version !== "v2"}
              <label class="checkbox-label">
                <input type="checkbox" bind:checked={includePerFileSha1} />
                <span>{t("torrent.perFileSha1Bep47")}</span>
              </label>
            {/if}

            <div class="field-group">
              <label class="field-label" for="torrent-collections">Collections (BEP 38)</label>
              <input
                id="torrent-collections"
                type="text"
                class="input"
                bind:value={collectionsText}
                placeholder={t("torrent.collectionsPlaceholder")}
              />
            </div>
          </div>
        {/if}

        {#if createProgress}
          <div class="progress-banner">
            <div class="progress-info">
              <span>
                {createProgress.phase === "hashing" ? t("torrent.phaseHashing") : t("torrent.phaseEncoding")}
              </span>
              <span class="mono">{createProgress.percent}%</span>
            </div>
            {#if createProgress.currentFile}
              <div class="progress-file mono" title={createProgress.currentFile}>
                {createProgress.currentFile}
              </div>
            {/if}
            <div class="progress-track">
              <div class="progress-fill" style="width: {createProgress.percent}%"></div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" onclick={handleCancelCreate}>
              <Icon name="x" size={13} />
              {t("common.cancel")}
            </button>
          </div>
        {/if}

        {#if createError}
          <div class="alert alert-error compact-alert">{createError}</div>
        {/if}

        <button
          type="button"
          class="btn btn-primary compress-cta"
          disabled={wsStats.files === 0 || creating}
          onclick={handleCreateTorrent}
        >
          <Icon name="magnet" size={16} />
          {creating ? t("torrent.creating") : t("torrent.createAndDownload")}
        </button>

        {#if createResult}
          <div class="result-card">
            <div class="result-title">
              <Icon name="check" size={15} />
              <strong>{createResult.fileName}</strong>
            </div>
            <div class="result-stats mono">
              <span>{formatVersionLabel(createResult.version)}</span>
              <span>{formatBytes(createResult.data.byteLength)}</span>
            </div>
            {#if createResult.infoHashV1}
              <div class="result-hash mono" title={createResult.infoHashV1}>
                <span>v1: {createResult.infoHashV1.slice(0, 16)}…</span>
                <CopyButton text={createResult.infoHashV1} label="" variant="ghost" />
              </div>
            {/if}
            {#if createResult.infoHashV2}
              <div class="result-hash mono" title={createResult.infoHashV2}>
                <span>v2: {createResult.infoHashV2.slice(0, 16)}…</span>
                <CopyButton text={createResult.infoHashV2} label="" variant="ghost" />
              </div>
            {/if}
            <div class="result-actions">
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => {
                  if (createResult) {
                    triggerBlobDownload(createResult.data, createResult.fileName, "application/x-bittorrent");
                  }
                }}
              >
                <Icon name="download" size={13} />
                {t("torrent.redownload")}
              </button>
              <CopyButton text={createResult.magnetUri} label="Magnet" />
              <button type="button" class="btn btn-sm" onclick={inspectCreatedTorrent}>
                <Icon name="eye" size={13} />
                {t("torrent.inspectCreated")}
              </button>
            </div>
          </div>
        {/if}
      </aside>
    </div>
  {:else if params.state.mode === "verify"}
    <!-- ════════════════════════════════════════════════════════════════════════
         VERIFY MODE (Verify .torrent against local disk files or folder)
         ════════════════════════════════════════════════════════════════════════ -->
    <input
      bind:this={verifyTorrentInputEl}
      type="file"
      class="sr-only"
      accept=".torrent,application/x-bittorrent"
      onchange={(e) => {
        const f = e.currentTarget.files?.[0];
        if (f) loadVerifyTorrent(f);
        e.currentTarget.value = "";
      }}
    />
    <input
      bind:this={verifyFileInputEl}
      type="file"
      multiple
      class="sr-only"
      onchange={(e) => {
        handleVerifyLocalSelected(e.currentTarget.files, false);
        e.currentTarget.value = "";
      }}
    />
    <input
      bind:this={verifyFolderInputEl}
      type="file"
      multiple
      webkitdirectory
      class="sr-only"
      onchange={(e) => {
        handleVerifyLocalSelected(e.currentTarget.files, false);
        e.currentTarget.value = "";
      }}
    />

    <div class="dual-setup-grid">
      <!-- Card 1: Torrent File -->
      <div
        class="setup-card panel"
        class:dragover={isDragOverVerifyTorrent}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverVerifyTorrent = true;
        }}
        ondragleave={() => (isDragOverVerifyTorrent = false)}
        ondrop={(e) => {
          e.preventDefault();
          isDragOverVerifyTorrent = false;
          const f = e.dataTransfer?.files?.[0];
          if (f) loadVerifyTorrent(f);
        }}
        role="region"
        aria-label={t("torrent.verifyStepTorrent")}
      >
        <div class="setup-card-header">
          <span class="setup-step-badge mono">1</span>
          <h3 class="setup-card-title">{t("torrent.verifyStepTorrent")}</h3>
          <div class="toolbar-spacer"></div>
          {#if torrentData && verifyTorrentData !== torrentData}
            <button type="button" class="btn btn-ghost btn-sm" onclick={sendInspectedToVerify}>
              {t("torrent.useInspected")}
            </button>
          {/if}
        </div>

        {#if verifyTorrentData}
          <div class="loaded-mini-card">
            <div class="loaded-mini-top">
              <strong class="loaded-mini-name" title={verifyTorrentData.name}>
                <Icon name="magnet" size={14} />
                {verifyTorrentData.name}
              </strong>
              <span class="badge badge-primary mono">{formatVersionLabel(verifyTorrentData.version)}</span>
            </div>
            <div class="loaded-mini-meta mono">
              <span>{verifyTorrentData.fileCount} {t("torrent.filesUnit")}</span>
              <span>·</span>
              <span>{formatBytes(verifyTorrentData.totalSize)}</span>
              <span>·</span>
              <span>Piece {formatBytes(verifyTorrentData.pieceLength)}</span>
            </div>
            <div class="loaded-mini-actions">
              <button type="button" class="btn btn-sm" onclick={() => verifyTorrentInputEl?.click()}>
                <Icon name="folder-open" size={13} />
                {t("torrent.changeFile")}
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onclick={() => {
                  verifyTorrentData = null;
                  verifyResult = null;
                }}
              >
                <Icon name="x" size={13} />
                {t("common.clear")}
              </button>
            </div>
          </div>
        {:else}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="mini-dropzone" onclick={() => verifyTorrentInputEl?.click()}>
            <Icon name="magnet" size={24} />
            <span>{t("torrent.verifyDropTorrent")}</span>
          </div>
        {/if}

        {#if verifyTorrentError}
          <div class="alert alert-error compact-alert">{verifyTorrentError}</div>
        {/if}
      </div>

      <!-- Card 2: Local Files / Folder -->
      <div
        class="setup-card panel"
        class:dragover={isDragOverVerifyFiles}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverVerifyFiles = true;
        }}
        ondragleave={() => (isDragOverVerifyFiles = false)}
        ondrop={handleVerifyLocalDrop}
        role="region"
        aria-label={t("torrent.verifyStepLocal")}
      >
        <div class="setup-card-header">
          <span class="setup-step-badge mono">2</span>
          <h3 class="setup-card-title">{t("torrent.verifyStepLocal")}</h3>
        </div>

        {#if verifyLocalFiles.length > 0}
          <div class="loaded-mini-card">
            <div class="loaded-mini-top">
              <strong class="loaded-mini-name">
                <Icon name="folder-open" size={14} />
                {t("torrent.localSelectedSummary", { count: String(verifyLocalStats.count) })}
              </strong>
              <span class="badge mono">{formatBytes(verifyLocalStats.totalSize)}</span>
            </div>
            <div class="loaded-mini-meta mono">
              {verifyLocalFiles
                .slice(0, 3)
                .map((f) => f.path)
                .join(", ")}
              {#if verifyLocalFiles.length > 3}
                {" …"}
              {/if}
            </div>
            <div class="loaded-mini-actions">
              <button type="button" class="btn btn-sm" onclick={() => verifyFileInputEl?.click()}>
                <Icon name="file-plus" size={13} />
                {t("torrent.selectFiles")}
              </button>
              <button type="button" class="btn btn-sm" onclick={() => verifyFolderInputEl?.click()}>
                <Icon name="folder-plus" size={13} />
                {t("torrent.selectFolder")}
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onclick={() => {
                  verifyLocalFiles = [];
                  verifyResult = null;
                }}
              >
                <Icon name="x" size={13} />
                {t("common.clear")}
              </button>
            </div>
          </div>
        {:else}
          <div class="mini-dropzone">
            <Icon name="upload" size={24} />
            <span>{t("torrent.verifyDropLocal")}</span>
            <div class="mini-dropzone-btns">
              <button type="button" class="btn btn-sm" onclick={() => verifyFileInputEl?.click()}>
                <Icon name="file-plus" size={13} />
                {t("torrent.selectFiles")}
              </button>
              <button type="button" class="btn btn-primary btn-sm" onclick={() => verifyFolderInputEl?.click()}>
                <Icon name="folder-plus" size={13} />
                {t("torrent.selectFolder")}
              </button>
            </div>
          </div>
        {/if}
      </div>
    </div>

    <!-- Verification Options & Action Bar -->
    <div class="panel verify-controls-panel">
      <div class="verify-mode-row">
        <span class="field-label">{t("torrent.verifyModeLabel")}</span>
        <div class="segmented" role="radiogroup">
          <button
            type="button"
            class:active={verifyMode === "metadata"}
            onclick={() => (verifyMode = "metadata")}
          >
            {t("torrent.verifyModeMetadata")}
          </button>
          <button
            type="button"
            class:active={verifyMode === "quick"}
            onclick={() => (verifyMode = "quick")}
          >
            {t("torrent.verifyModeQuick")}
          </button>
          <button
            type="button"
            class:active={verifyMode === "full"}
            onclick={() => (verifyMode = "full")}
          >
            {t("torrent.verifyModeFull")}
          </button>
        </div>

        {#if verifyMode === "quick"}
          <div class="quick-sample-control">
            <label class="field-label" for="quick-sample-size">{t("torrent.quickSampleLabel")}</label>
            <select id="quick-sample-size" class="select select-sm" bind:value={quickSampleBytes}>
              {#each QUICK_SAMPLE_OPTIONS as opt (opt.value)}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
            <span class="field-hint mono">
              (≥ 1 Piece: {formatBytes(effectiveQuickSample)})
            </span>
          </div>
        {/if}

        <div class="toolbar-spacer"></div>

        {#if verifying}
          <button type="button" class="btn btn-danger btn-sm" onclick={handleCancelVerify}>
            <Icon name="x" size={14} />
            {t("common.cancel")}
          </button>
        {:else}
          <button
            type="button"
            class="btn btn-primary"
            disabled={!verifyTorrentData || verifyLocalFiles.length === 0}
            onclick={handleRunVerify}
          >
            <Icon name="list-checks" size={15} />
            {t("torrent.startVerify")}
          </button>
        {/if}
      </div>

      <p class="verify-mode-desc">
        {#if verifyMode === "metadata"}
          {t("torrent.verifyModeMetadataDesc")}
        {:else if verifyMode === "quick"}
          {t("torrent.verifyModeQuickDesc")}
        {:else}
          {t("torrent.verifyModeFullDesc")}
        {/if}
      </p>

      {#if verifyProgress}
        <div class="progress-banner">
          <div class="progress-info">
            <span>
              {verifyProgress.phase === "matching" ? t("torrent.verifyPhaseMatching") : t("torrent.verifyPhaseHashing")}
            </span>
            <span class="mono">{verifyProgress.percent}%</span>
          </div>
          {#if verifyProgress.currentFile}
            <div class="progress-file mono">{verifyProgress.currentFile}</div>
          {/if}
          <div class="progress-track">
            <div class="progress-fill" style="width: {verifyProgress.percent}%"></div>
          </div>
        </div>
      {/if}

      {#if verifyError}
        <div class="alert alert-error compact-alert">{verifyError}</div>
      {/if}
    </div>

    <!-- Verification Results -->
    {#if verifyResult}
      <div class="explorer-shell panel">
        <div class="verdict-banner" class:verdict-pass={verifyResult.passed} class:verdict-fail={!verifyResult.passed}>
          <div class="verdict-main">
            <Icon name={verifyResult.passed ? "check" : "x"} size={18} />
            <div>
              <strong>
                {verifyResult.passed ? t("torrent.verifyPassedTitle") : t("torrent.verifyFailedTitle")}
              </strong>
              <div class="verdict-sub mono">
                {t("torrent.verifySummaryStats", {
                  matched: String(verifyResult.matchedCount),
                  total: String(verifyResult.totalTorrentFiles),
                  sizeMismatch: String(verifyResult.sizeMismatchCount),
                  hashMismatch: String(verifyResult.hashMismatchCount),
                  missing: String(verifyResult.missingCount),
                })}
                {#if verifyResult.hashAlgorithm}
                  {" · "}{verifyResult.hashAlgorithm}
                {/if}
              </div>
            </div>
          </div>
          {#if verifyResult.strippedPrefix}
            <span class="badge mono" title={t("torrent.strippedPrefixHint")}>
              Root: {verifyResult.strippedPrefix}/
            </span>
          {/if}
        </div>

        {#if verifyResult.extraFiles.length > 0}
          <div class="extra-files-notice">
            <div class="extra-notice-header">
              <strong>
                {t("torrent.extraFilesWarningTitle", { count: String(verifyResult.extraFiles.length) })}
              </strong>
              <span class="extra-notice-hint">{t("torrent.extraFilesWarningDesc")}</span>
            </div>
            <div class="extra-files-list mono">
              {#each verifyResult.extraFiles as ef (ef.path)}
                <div class="extra-file-row">
                  <span class="extra-file-path" title={ef.path}>{ef.path}</span>
                  <span class="extra-file-size">{formatBytes(ef.size)}</span>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <div class="filter-bar">
          <div class="filter-pills">
            <button type="button" class="pill-btn" class:active={verifyFilter === "all"} onclick={() => (verifyFilter = "all")}>
              {t("torrent.filterAll")} ({verifyResult.files.length})
            </button>
            <button
              type="button"
              class="pill-btn"
              class:active={verifyFilter === "issues"}
              onclick={() => (verifyFilter = "issues")}
            >
              {t("torrent.filterIssues")} ({verifyResult.files.length - verifyResult.matchedCount})
            </button>
            <button type="button" class="pill-btn" class:active={verifyFilter === "matched"} onclick={() => (verifyFilter = "matched")}>
              {t("torrent.statusMatched")} ({verifyResult.matchedCount})
            </button>
            {#if verifyResult.hashMismatchCount > 0}
              <button type="button" class="pill-btn" class:active={verifyFilter === "hash_mismatch"} onclick={() => (verifyFilter = "hash_mismatch")}>
                {t("torrent.statusHashMismatch")} ({verifyResult.hashMismatchCount})
              </button>
            {/if}
            {#if verifyResult.sizeMismatchCount > 0}
              <button type="button" class="pill-btn" class:active={verifyFilter === "size_mismatch"} onclick={() => (verifyFilter = "size_mismatch")}>
                {t("torrent.statusSizeMismatch")} ({verifyResult.sizeMismatchCount})
              </button>
            {/if}
            {#if verifyResult.missingCount > 0}
              <button type="button" class="pill-btn" class:active={verifyFilter === "missing"} onclick={() => (verifyFilter = "missing")}>
                {t("torrent.statusMissing")} ({verifyResult.missingCount})
              </button>
            {/if}
          </div>

          <div class="search-box">
            <Icon name="search" size={13} />
            <input type="text" class="search-input" bind:value={verifySearch} placeholder={t("torrent.searchFiles")} />
            {#if verifySearch}
              <button type="button" class="clear-search" onclick={() => (verifySearch = "")}>
                <Icon name="x" size={12} />
              </button>
            {/if}
          </div>
        </div>

        <div class="file-table-wrap">
          <table class="file-table">
            <thead>
              <tr>
                <th class="col-status">{t("torrent.colStatus")}</th>
                <th class="col-name">{t("torrent.colPath")}</th>
                <th class="col-size">{t("torrent.colExpectedSize")}</th>
                <th class="col-size">{t("torrent.colActualSize")}</th>
                {#if verifyResult.mode !== "metadata"}
                  <th class="col-hash-info">{t("torrent.colHashCheck")}</th>
                {/if}
              </tr>
            </thead>
            <tbody>
              {#if filteredVerifyFiles.length === 0}
                <tr>
                  <td colspan={verifyResult.mode !== "metadata" ? 5 : 4} class="empty-table-cell">
                    {t("torrent.noFilesMatch")}
                  </td>
                </tr>
              {:else}
                {#each filteredVerifyFiles as item (item.path)}
                  <tr class="file-row">
                    <td class="col-status">
                      {#if item.status === "matched"}
                        <span class="status-pill status-ok">{t("torrent.statusMatched")}</span>
                      {:else if item.status === "missing"}
                        <span class="status-pill status-err">{t("torrent.statusMissing")}</span>
                      {:else if item.status === "size_mismatch"}
                        <span class="status-pill status-err">{t("torrent.statusSizeMismatch")}</span>
                      {:else if item.status === "hash_mismatch"}
                        <span class="status-pill status-err">{t("torrent.statusHashMismatch")}</span>
                      {:else}
                        <span class="status-pill status-warn" title={item.note}>{t("torrent.statusPartial")}</span>
                      {/if}
                    </td>
                    <td class="col-name mono" title={item.path}>{item.path}</td>
                    <td class="col-size mono">{formatBytes(item.expectedSize)}</td>
                    <td class="col-size mono">
                      {item.actualSize !== undefined ? formatBytes(item.actualSize) : "—"}
                    </td>
                    {#if verifyResult.mode !== "metadata"}
                      <td class="col-hash-info mono">
                        {#if item.status === "missing" || item.status === "size_mismatch"}
                          —
                        {:else if item.expectedSize === 0}
                          0 B
                        {:else if item.failedPieces > 0}
                          <span class="text-danger">{item.failedPieces} / {item.checkedPieces} {t("torrent.piecesFailed")}</span>
                        {:else}
                          {item.checkedPieces} / {item.totalPieces} pcs
                        {/if}
                      </td>
                    {/if}
                  </tr>
                {/each}
              {/if}
            </tbody>
          </table>
        </div>
      </div>
    {/if}
  {:else}
    <!-- ════════════════════════════════════════════════════════════════════════
         COMPARE MODE (Compare file lists of two .torrent files)
         ════════════════════════════════════════════════════════════════════════ -->
    <input
      bind:this={compareInputBothEl}
      type="file"
      multiple
      class="sr-only"
      accept=".torrent,application/x-bittorrent"
      onchange={(e) => {
        loadCompareFiles(e.currentTarget.files, "both");
        e.currentTarget.value = "";
      }}
    />
    <input
      bind:this={compareInputAEl}
      type="file"
      multiple
      class="sr-only"
      accept=".torrent,application/x-bittorrent"
      onchange={(e) => {
        loadCompareFiles(e.currentTarget.files, "a");
        e.currentTarget.value = "";
      }}
    />
    <input
      bind:this={compareInputBEl}
      type="file"
      multiple
      class="sr-only"
      accept=".torrent,application/x-bittorrent"
      onchange={(e) => {
        loadCompareFiles(e.currentTarget.files, "b");
        e.currentTarget.value = "";
      }}
    />

    <div class="panel compare-quickbar">
      <button type="button" class="btn btn-primary btn-sm" onclick={() => compareInputBothEl?.click()}>
        <Icon name="upload" size={14} />
        {t("torrent.compareSelectTwo")}
      </button>
      <span class="compare-quickbar-hint">{t("torrent.compareSelectTwoHint")}</span>
      <div class="toolbar-spacer"></div>
      {#if compareTorrentA && compareTorrentB}
        <button type="button" class="btn btn-sm" onclick={swapCompareTorrents}>
          A ↔ B
        </button>
      {/if}
      {#if compareTorrentA || compareTorrentB}
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          onclick={() => {
            compareTorrentA = null;
            compareTorrentB = null;
            compareErrorA = "";
            compareErrorB = "";
          }}
        >
          <Icon name="trash" size={14} />
          {t("common.clear")}
        </button>
      {/if}
    </div>

    <div class="dual-setup-grid">
      <!-- Torrent A -->
      <div
        class="setup-card panel"
        class:dragover={isDragOverCompareA}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverCompareA = true;
        }}
        ondragleave={() => (isDragOverCompareA = false)}
        ondrop={(e) => {
          e.preventDefault();
          isDragOverCompareA = false;
          loadCompareFiles(e.dataTransfer?.files, "a");
        }}
        role="region"
        aria-label={t("torrent.compareTorrentA")}
      >
        <div class="setup-card-header">
          <span class="setup-step-badge mono">A</span>
          <h3 class="setup-card-title">{t("torrent.compareTorrentA")}</h3>
          <div class="toolbar-spacer"></div>
          {#if torrentData && compareTorrentA !== torrentData}
            <button type="button" class="btn btn-ghost btn-sm" onclick={() => (compareTorrentA = torrentData)}>
              {t("torrent.useInspected")}
            </button>
          {/if}
        </div>

        {#if compareTorrentA}
          <div class="loaded-mini-card">
            <div class="loaded-mini-top">
              <strong class="loaded-mini-name" title={compareTorrentA.name}>
                <Icon name="magnet" size={14} />
                {compareTorrentA.name}
              </strong>
              <span class="badge badge-primary mono">{formatVersionLabel(compareTorrentA.version)}</span>
            </div>
            <div class="loaded-mini-meta mono">
              <span>{compareTorrentA.fileCount} {t("torrent.filesUnit")}</span>
              <span>·</span>
              <span>{formatBytes(compareTorrentA.totalSize)}</span>
              <span>·</span>
              <span>Piece {formatBytes(compareTorrentA.pieceLength)}</span>
            </div>
            <div class="loaded-mini-actions">
              <button type="button" class="btn btn-sm" onclick={() => compareInputAEl?.click()}>
                <Icon name="folder-open" size={13} />
                {t("torrent.changeFile")}
              </button>
              <button type="button" class="btn btn-ghost btn-sm" onclick={() => (compareTorrentA = null)}>
                <Icon name="x" size={13} />
                {t("common.clear")}
              </button>
            </div>
          </div>
        {:else}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="mini-dropzone" onclick={() => compareInputAEl?.click()}>
            <Icon name="magnet" size={24} />
            <span>{t("torrent.compareDropA")}</span>
          </div>
        {/if}

        {#if compareErrorA}
          <div class="alert alert-error compact-alert">{compareErrorA}</div>
        {/if}
      </div>

      <!-- Torrent B -->
      <div
        class="setup-card panel"
        class:dragover={isDragOverCompareB}
        ondragover={(e) => {
          e.preventDefault();
          isDragOverCompareB = true;
        }}
        ondragleave={() => (isDragOverCompareB = false)}
        ondrop={(e) => {
          e.preventDefault();
          isDragOverCompareB = false;
          loadCompareFiles(e.dataTransfer?.files, "b");
        }}
        role="region"
        aria-label={t("torrent.compareTorrentB")}
      >
        <div class="setup-card-header">
          <span class="setup-step-badge mono">B</span>
          <h3 class="setup-card-title">{t("torrent.compareTorrentB")}</h3>
          <div class="toolbar-spacer"></div>
          {#if compareTorrentA && compareTorrentB}
            <button type="button" class="btn btn-ghost btn-sm" onclick={swapCompareTorrents}>
              A ↔ B
            </button>
          {/if}
          {#if torrentData && compareTorrentB !== torrentData}
            <button type="button" class="btn btn-ghost btn-sm" onclick={() => (compareTorrentB = torrentData)}>
              {t("torrent.useInspected")}
            </button>
          {/if}
        </div>

        {#if compareTorrentB}
          <div class="loaded-mini-card">
            <div class="loaded-mini-top">
              <strong class="loaded-mini-name" title={compareTorrentB.name}>
                <Icon name="magnet" size={14} />
                {compareTorrentB.name}
              </strong>
              <span class="badge badge-primary mono">{formatVersionLabel(compareTorrentB.version)}</span>
            </div>
            <div class="loaded-mini-meta mono">
              <span>{compareTorrentB.fileCount} {t("torrent.filesUnit")}</span>
              <span>·</span>
              <span>{formatBytes(compareTorrentB.totalSize)}</span>
              <span>·</span>
              <span>Piece {formatBytes(compareTorrentB.pieceLength)}</span>
            </div>
            <div class="loaded-mini-actions">
              <button type="button" class="btn btn-sm" onclick={() => compareInputBEl?.click()}>
                <Icon name="folder-open" size={13} />
                {t("torrent.changeFile")}
              </button>
              <button type="button" class="btn btn-ghost btn-sm" onclick={() => (compareTorrentB = null)}>
                <Icon name="x" size={13} />
                {t("common.clear")}
              </button>
            </div>
          </div>
        {:else}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="mini-dropzone" onclick={() => compareInputBEl?.click()}>
            <Icon name="magnet" size={24} />
            <span>{t("torrent.compareDropB")}</span>
          </div>
        {/if}

        {#if compareErrorB}
          <div class="alert alert-error compact-alert">{compareErrorB}</div>
        {/if}
      </div>
    </div>

    {#if compareResult && compareTorrentA && compareTorrentB}
      <div class="explorer-shell panel">
        <div
          class="verdict-banner"
          class:verdict-pass={compareResult.identicalContent}
          class:verdict-fail={!compareResult.identicalContent}
        >
          <div class="verdict-main">
            <Icon name={compareResult.identicalContent ? "check" : "diff"} size={18} />
            <div>
              <strong>
                {compareResult.identicalContent ? t("torrent.compareIdenticalTitle") : t("torrent.compareDiffTitle")}
              </strong>
              <div class="verdict-sub">
                {t("torrent.compareIgnoreNote")}
              </div>
            </div>
          </div>
          <div class="verdict-badges mono">
            <span class="badge">{t("torrent.compareSame")}: {compareResult.sameCount}</span>
            {#if compareResult.sizeDiffCount > 0}
              <span class="badge badge-warning">{t("torrent.compareSizeDiff")}: {compareResult.sizeDiffCount}</span>
            {/if}
            {#if compareResult.onlyACount > 0}
              <span class="badge">{t("torrent.compareOnlyA")}: {compareResult.onlyACount}</span>
            {/if}
            {#if compareResult.onlyBCount > 0}
              <span class="badge">{t("torrent.compareOnlyB")}: {compareResult.onlyBCount}</span>
            {/if}
          </div>
        </div>

        <!-- Side-by-side Metadata Summary -->
        <div class="compare-meta-table-wrap">
          <table class="compare-meta-table">
            <thead>
              <tr>
                <th>{t("torrent.compareMetaField")}</th>
                <th>{t("torrent.compareTorrentA")}</th>
                <th>{t("torrent.compareTorrentB")}</th>
              </tr>
            </thead>
            <tbody class="mono">
              <tr>
                <td class="meta-col-key">{t("torrent.colName")}</td>
                <td>{compareTorrentA.name}</td>
                <td>{compareTorrentB.name}</td>
              </tr>
              <tr>
                <td class="meta-col-key">{t("torrent.formatVersion")}</td>
                <td>{formatVersionLabel(compareTorrentA.version)}</td>
                <td>{formatVersionLabel(compareTorrentB.version)}</td>
              </tr>
              <tr>
                <td class="meta-col-key">{t("torrent.fieldPieceLength")}</td>
                <td>{formatBytes(compareTorrentA.pieceLength)}</td>
                <td>{formatBytes(compareTorrentB.pieceLength)}</td>
              </tr>
              <tr>
                <td class="meta-col-key">{t("torrent.fieldTotalSize")}</td>
                <td>{formatBytes(compareResult.totalSizeA)} ({compareTorrentA.fileCount} {t("torrent.filesUnit")})</td>
                <td>{formatBytes(compareResult.totalSizeB)} ({compareTorrentB.fileCount} {t("torrent.filesUnit")})</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Filter & Search -->
        <div class="filter-bar">
          <div class="filter-pills">
            <button type="button" class="pill-btn" class:active={compareFilter === "all"} onclick={() => (compareFilter = "all")}>
              {t("torrent.filterAll")} ({compareResult.items.length})
            </button>
            <button type="button" class="pill-btn" class:active={compareFilter === "diffs"} onclick={() => (compareFilter = "diffs")}>
              {t("torrent.filterDiffsOnly")} ({compareResult.items.length - compareResult.sameCount})
            </button>
            <button type="button" class="pill-btn" class:active={compareFilter === "same"} onclick={() => (compareFilter = "same")}>
              {t("torrent.compareSame")} ({compareResult.sameCount})
            </button>
            {#if compareResult.sizeDiffCount > 0}
              <button type="button" class="pill-btn" class:active={compareFilter === "size_diff"} onclick={() => (compareFilter = "size_diff")}>
                {t("torrent.compareSizeDiff")} ({compareResult.sizeDiffCount})
              </button>
            {/if}
            {#if compareResult.onlyACount > 0}
              <button type="button" class="pill-btn" class:active={compareFilter === "only_a"} onclick={() => (compareFilter = "only_a")}>
                {t("torrent.compareOnlyA")} ({compareResult.onlyACount})
              </button>
            {/if}
            {#if compareResult.onlyBCount > 0}
              <button type="button" class="pill-btn" class:active={compareFilter === "only_b"} onclick={() => (compareFilter = "only_b")}>
                {t("torrent.compareOnlyB")} ({compareResult.onlyBCount})
              </button>
            {/if}
          </div>

          <div class="search-box">
            <Icon name="search" size={13} />
            <input type="text" class="search-input" bind:value={compareSearch} placeholder={t("torrent.searchFiles")} />
            {#if compareSearch}
              <button type="button" class="clear-search" onclick={() => (compareSearch = "")}>
                <Icon name="x" size={12} />
              </button>
            {/if}
          </div>
        </div>

        <div class="file-table-wrap">
          <table class="file-table">
            <thead>
              <tr>
                <th class="col-status">{t("torrent.colStatus")}</th>
                <th class="col-name">{t("torrent.colPath")}</th>
                <th class="col-size">{t("torrent.compareSizeA")}</th>
                <th class="col-size">{t("torrent.compareSizeB")}</th>
                <th class="col-size">{t("torrent.compareSizeDelta")}</th>
              </tr>
            </thead>
            <tbody>
              {#if filteredCompareItems.length === 0}
                <tr>
                  <td colspan="5" class="empty-table-cell">{t("torrent.noFilesMatch")}</td>
                </tr>
              {:else}
                {#each filteredCompareItems as item (item.path)}
                  <tr class="file-row">
                    <td class="col-status">
                      {#if item.status === "same"}
                        <span class="status-pill status-ok">{t("torrent.compareSame")}</span>
                      {:else if item.status === "size_diff"}
                        <span class="status-pill status-warn">{t("torrent.compareSizeDiff")}</span>
                      {:else if item.status === "only_a"}
                        <span class="status-pill status-only-a">{t("torrent.compareOnlyA")}</span>
                      {:else}
                        <span class="status-pill status-only-b">{t("torrent.compareOnlyB")}</span>
                      {/if}
                    </td>
                    <td class="col-name mono" title={item.path}>{item.path}</td>
                    <td class="col-size mono">{item.sizeA !== undefined ? formatBytes(item.sizeA) : "—"}</td>
                    <td class="col-size mono">{item.sizeB !== undefined ? formatBytes(item.sizeB) : "—"}</td>
                    <td class="col-size mono">
                      {#if item.sizeDiff !== undefined && item.sizeDiff !== 0}
                        <span class:text-danger={item.sizeDiff < 0} class:text-success={item.sizeDiff > 0}>
                          {formatSignedBytes(item.sizeDiff)}
                        </span>
                      {:else}
                        —
                      {/if}
                    </td>
                  </tr>
                {/each}
              {/if}
            </tbody>
          </table>
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .torrent-tool {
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
    max-width: 540px;
  }

  .format-chips,
  .ws-hints {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin: 4px 0;
  }

  .loading-inline {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--text-secondary);
    font-size: 13px;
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

  /* Explorer Shell */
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

  .inline-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    color: var(--text-secondary);
  }

  .inline-bar .input {
    max-width: 280px;
    padding: 5px 10px;
  }

  .input-sm {
    padding: 5px 9px;
    font-size: 13px;
  }

  .compact-alert {
    margin: 4px 0;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .meta-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    font-size: 12.5px;
  }

  .meta-filename {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    max-width: 360px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta-stat {
    color: var(--text-muted);
    font-size: 12px;
    margin-left: auto;
  }

  .badge-primary {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: color-mix(in srgb, var(--primary) 30%, transparent);
  }

  .badge-warning {
    background: color-mix(in srgb, var(--warning) 14%, transparent);
    color: var(--warning);
    border-color: color-mix(in srgb, var(--warning) 35%, transparent);
  }

  .inspector-subbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .bep-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  /* Overview Tab */
  .overview-body {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .info-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .section-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .section-heading {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .kv-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .kv-row {
    display: grid;
    grid-template-columns: 170px minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .kv-key {
    font-size: 12px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .kv-val {
    font-size: 12.5px;
    color: var(--text);
    word-break: break-all;
  }

  .magnet-val {
    max-height: 54px;
    overflow-y: auto;
    font-size: 11.5px;
  }

  .meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 10px;
  }

  .meta-card {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .meta-card-wide {
    grid-column: 1 / -1;
  }

  .meta-label {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .meta-value {
    font-size: 13px;
    color: var(--text);
    word-break: break-word;
  }

  .meta-sub {
    font-size: 11.5px;
    color: var(--text-muted);
    margin-left: 4px;
  }

  .comment-text {
    white-space: pre-wrap;
  }

  .tier-list,
  .simple-url-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .tier-box {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .tier-label {
    font-size: 11px;
    color: var(--primary);
    background: var(--primary-soft);
    padding: 2px 7px;
    border-radius: 999px;
    flex-shrink: 0;
  }

  .tier-urls {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }

  .url-line-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .url-line {
    font-size: 12px;
    color: var(--text);
    word-break: break-all;
  }

  .compare-quickbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
  }

  .compare-quickbar-hint {
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .chip-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  /* File List & Workspace Shared Styles */
  .address-bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .breadcrumbs {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }

  .crumb {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 7px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    cursor: pointer;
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
    font-size: 12px;
  }

  .checkbox-inline {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
    white-space: nowrap;
  }

  .search-box {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text-muted);
    width: 190px;
  }

  .search-input {
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 12.5px;
    outline: none;
    width: 100%;
    min-width: 0;
  }

  .clear-search {
    border: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0;
    display: inline-flex;
  }

  .file-table-wrap {
    overflow: auto;
    max-height: 520px;
  }

  .file-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .file-table th {
    position: sticky;
    top: 0;
    z-index: 1;
    text-align: left;
    padding: 8px 10px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-muted);
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }

  .file-table td {
    padding: 7px 10px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }

  .sort-btn {
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: 0;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .file-row:hover {
    background: var(--bg-subtle);
  }

  .file-row.dir-row {
    cursor: pointer;
  }

  .file-row.selected {
    background: var(--primary-soft);
  }

  .file-row.padding-row {
    opacity: 0.6;
  }

  .col-check {
    width: 34px;
    text-align: center;
  }

  .col-size,
  .col-offset {
    width: 120px;
    white-space: nowrap;
    color: var(--text-secondary);
    font-size: 12px;
  }

  .col-root {
    width: 170px;
    white-space: nowrap;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .col-actions {
    width: 82px;
    text-align: right;
    white-space: nowrap;
  }

  .hash-cell {
    display: inline-flex;
    align-items: center;
    gap: 4px;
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

  .mini-badge {
    font-size: 10.5px;
    padding: 1px 5px;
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

  /* Raw Tab */
  .raw-tab {
    display: flex;
    flex-direction: column;
  }

  .raw-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-subtle);
  }

  .raw-hint {
    font-size: 12px;
    color: var(--text-muted);
  }

  .raw-pre {
    margin: 0;
    padding: 14px;
    font-size: 12px;
    line-height: 1.5;
    max-height: 520px;
    overflow: auto;
    background: var(--bg);
    color: var(--text);
  }

  /* Create Mode Layout (matches Archive Tools Compress tab) */
  .compress-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 330px;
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

  .field-hint {
    font-size: 11px;
    color: var(--text-muted);
    font-weight: 400;
    margin-left: 4px;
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

  .textarea {
    width: 100%;
    padding: 7px 10px;
    font-size: 12.5px;
    line-height: 1.45;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--bg);
    color: var(--text);
    resize: vertical;
  }

  .textarea:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .checkbox-label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 13px;
    color: var(--text);
    cursor: pointer;
  }

  .advanced-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 2px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }

  .advanced-toggle:hover {
    color: var(--text);
  }

  .advanced-box {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .progress-banner {
    padding: 10px 12px;
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .progress-info {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .progress-file {
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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

  .result-hash {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--text-secondary);
    background: color-mix(in srgb, var(--bg) 60%, transparent);
    padding: 3px 6px;
    border-radius: var(--radius-sm);
  }

  .result-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  /* Verify & Compare Modes */
  .dual-setup-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }

  .setup-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition:
      border-color 0.15s,
      background 0.15s;
  }

  .setup-card.dragover {
    border-color: var(--primary);
    background: var(--primary-soft);
  }

  .setup-card-header {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .setup-step-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--primary-soft);
    color: var(--primary);
    font-size: 12px;
    font-weight: 700;
    flex-shrink: 0;
  }

  .setup-card-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .mini-dropzone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 24px 16px;
    border: 1.5px dashed var(--border-strong);
    border-radius: var(--radius-md);
    color: var(--text-muted);
    font-size: 13px;
    text-align: center;
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s;
  }

  .mini-dropzone:hover {
    border-color: var(--primary);
    color: var(--text);
  }

  .mini-dropzone-btns {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 4px;
  }

  .loaded-mini-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-subtle);
    border: 1px solid var(--border);
  }

  .loaded-mini-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .loaded-mini-name {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .loaded-mini-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .loaded-mini-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .verify-controls-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .verify-mode-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .quick-sample-control {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .select-sm {
    padding: 4px 8px;
    font-size: 12.5px;
    width: auto;
  }

  .verify-mode-desc {
    margin: 0;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .verdict-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }

  .verdict-pass {
    background: var(--success-soft);
    color: var(--success);
  }

  .verdict-fail {
    background: color-mix(in srgb, var(--danger) 10%, transparent);
    color: var(--danger);
  }

  .verdict-main {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .verdict-sub {
    font-size: 12px;
    color: var(--text-secondary);
    margin-top: 2px;
  }

  .verdict-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .extra-files-notice {
    padding: 12px 16px;
    background: color-mix(in srgb, var(--warning) 10%, transparent);
    border-bottom: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .extra-notice-header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px;
    font-size: 13px;
    color: var(--warning);
  }

  .extra-notice-hint {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .extra-files-list {
    max-height: 150px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, var(--bg) 70%, transparent);
    border: 1px solid var(--border);
    font-size: 12px;
  }

  .extra-file-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .extra-file-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
  }

  .extra-file-size {
    color: var(--text-muted);
    white-space: nowrap;
  }

  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }

  .filter-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pill-btn {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg);
    color: var(--text-secondary);
    font-size: 12px;
    cursor: pointer;
    transition: all 0.12s;
  }

  .pill-btn:hover {
    color: var(--text);
    border-color: var(--primary);
  }

  .pill-btn.active {
    background: var(--primary-soft);
    color: var(--primary);
    border-color: var(--primary);
    font-weight: 600;
  }

  .col-status {
    width: 110px;
    white-space: nowrap;
  }

  .col-hash-info {
    width: 140px;
    white-space: nowrap;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
  }

  .status-ok {
    background: var(--success-soft);
    color: var(--success);
  }

  .status-err {
    background: color-mix(in srgb, var(--danger) 14%, transparent);
    color: var(--danger);
  }

  .status-warn {
    background: color-mix(in srgb, var(--warning) 16%, transparent);
    color: var(--warning);
  }

  .status-only-a {
    background: var(--primary-soft);
    color: var(--primary);
  }

  .status-only-b {
    background: color-mix(in srgb, #8b5cf6 16%, transparent);
    color: #8b5cf6;
  }

  .text-danger {
    color: var(--danger);
  }

  .text-success {
    color: var(--success);
  }

  .compare-meta-table-wrap {
    overflow-x: auto;
    border-bottom: 1px solid var(--border);
  }

  .compare-meta-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }

  .compare-meta-table th,
  .compare-meta-table td {
    padding: 7px 14px;
    text-align: left;
    border-bottom: 1px solid var(--border);
  }

  .compare-meta-table th {
    background: var(--bg-subtle);
    color: var(--text-muted);
    font-size: 12px;
    font-weight: 600;
  }

  .meta-col-key {
    width: 150px;
    color: var(--text-muted);
    font-family: inherit;
  }

  @media (max-width: 960px) {
    .compress-layout,
    .dual-setup-grid {
      grid-template-columns: 1fr;
    }

    .kv-row {
      grid-template-columns: 1fr;
      gap: 4px;
    }

    .col-offset,
    .col-root {
      display: none;
    }
  }
</style>

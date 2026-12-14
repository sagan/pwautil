import type { ArchiveEntry, PreviewKind } from "./archive-types";

export interface FolderTreeNode {
  name: string;
  path: string; // "" for root
  children: FolderTreeNode[];
  fileCount: number;
  directFileCount: number;
  totalSize: number;
}

export interface BrowserItem {
  path: string;
  rawPath: string;
  name: string;
  isDir: boolean;
  size: number;
  packedSize: number;
  modified: string;
  encrypted: boolean;
  method: string;
  crc: string;
  fileCount?: number;
}

export function buildFolderTree(entries: ArchiveEntry[], rootLabel: string): FolderTreeNode {
  const root: FolderTreeNode = {
    name: rootLabel,
    path: "",
    children: [],
    fileCount: 0,
    directFileCount: 0,
    totalSize: 0,
  };

  const nodeMap = new Map<string, FolderTreeNode>();
  nodeMap.set("", root);

  const ensureFolder = (folderPath: string): FolderTreeNode => {
    if (!folderPath) return root;
    const existing = nodeMap.get(folderPath);
    if (existing) return existing;

    const parts = folderPath.split("/");
    let curPath = "";
    let parent = root;
    for (const part of parts) {
      curPath = curPath ? `${curPath}/${part}` : part;
      let node = nodeMap.get(curPath);
      if (!node) {
        node = {
          name: part,
          path: curPath,
          children: [],
          fileCount: 0,
          directFileCount: 0,
          totalSize: 0,
        };
        nodeMap.set(curPath, node);
        parent.children.push(node);
      }
      parent = node;
    }
    return parent;
  };

  for (const entry of entries) {
    if (entry.isDir) {
      ensureFolder(entry.path);
    } else {
      const parent = ensureFolder(entry.parentPath);
      parent.directFileCount++;

      // Bubble up counts & sizes to ancestors
      let pPath = entry.parentPath;
      while (true) {
        const node = nodeMap.get(pPath);
        if (node) {
          node.fileCount++;
          node.totalSize += entry.size;
        }
        if (!pPath) break;
        const slash = pPath.lastIndexOf("/");
        pPath = slash === -1 ? "" : pPath.slice(0, slash);
      }
    }
  }

  const sortTree = (node: FolderTreeNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    for (const child of node.children) sortTree(child);
  };
  sortTree(root);

  return root;
}

export function getDirectoryItems(
  entries: ArchiveEntry[],
  currentPath: string,
  treeRoot: FolderTreeNode | null,
): BrowserItem[] {
  const folderMap = new Map<string, BrowserItem>();
  const files: BrowserItem[] = [];

  // Index explicit folder entries at currentPath
  for (const e of entries) {
    if (e.parentPath === currentPath) {
      if (e.isDir) {
        folderMap.set(e.path, {
          path: e.path,
          rawPath: e.rawPath,
          name: e.name,
          isDir: true,
          size: 0,
          packedSize: 0,
          modified: e.modified,
          encrypted: e.encrypted,
          method: e.method,
          crc: e.crc,
        });
      } else {
        files.push({
          path: e.path,
          rawPath: e.rawPath,
          name: e.name,
          isDir: false,
          size: e.size,
          packedSize: e.packedSize,
          modified: e.modified,
          encrypted: e.encrypted,
          method: e.method,
          crc: e.crc,
        });
      }
    }
  }

  // Merge synthesized folders from treeRoot so implicit directories always appear
  if (treeRoot) {
    const findNode = (node: FolderTreeNode, target: string): FolderTreeNode | null => {
      if (node.path === target) return node;
      for (const child of node.children) {
        if (target === child.path || target.startsWith(child.path + "/")) {
          const found = findNode(child, target);
          if (found) return found;
        }
      }
      return null;
    };
    const curNode = findNode(treeRoot, currentPath);
    if (curNode) {
      for (const child of curNode.children) {
        const existing = folderMap.get(child.path);
        if (existing) {
          existing.size = child.totalSize;
          existing.fileCount = child.fileCount;
        } else {
          folderMap.set(child.path, {
            path: child.path,
            rawPath: child.path,
            name: child.name,
            isDir: true,
            size: child.totalSize,
            packedSize: 0,
            modified: "",
            encrypted: false,
            method: "",
            crc: "",
            fileCount: child.fileCount,
          });
        }
      }
    }
  }

  return [...folderMap.values(), ...files];
}

export function getExtension(fileName: string): string {
  const base = fileName.split("/").pop() || fileName;
  const idx = base.lastIndexOf(".");
  if (idx <= 0) return "";
  return base.slice(idx + 1).toLowerCase();
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "ogv", "mov"]);
const PDF_EXTS = new Set(["pdf"]);
const TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "jsonc",
  "json5",
  "yaml",
  "yml",
  "toml",
  "xml",
  "html",
  "htm",
  "xhtml",
  "css",
  "scss",
  "sass",
  "less",
  "js",
  "mjs",
  "cjs",
  "ts",
  "mts",
  "cts",
  "jsx",
  "tsx",
  "svelte",
  "vue",
  "astro",
  "py",
  "pyw",
  "rb",
  "php",
  "go",
  "rs",
  "c",
  "h",
  "cpp",
  "cc",
  "cxx",
  "hpp",
  "cs",
  "java",
  "kt",
  "kts",
  "swift",
  "m",
  "mm",
  "scala",
  "dart",
  "lua",
  "r",
  "pl",
  "sh",
  "bash",
  "zsh",
  "fish",
  "bat",
  "cmd",
  "ps1",
  "sql",
  "graphql",
  "gql",
  "csv",
  "tsv",
  "log",
  "ini",
  "cfg",
  "conf",
  "env",
  "properties",
  "gitignore",
  "gitattributes",
  "editorconfig",
  "dockerfile",
  "makefile",
  "cmake",
  "gradle",
  "lock",
  "diff",
  "patch",
  "tex",
  "rst",
  "adoc",
  "srt",
  "vtt",
  "ass",
]);

const TEXT_BASENAMES = new Set([
  "readme",
  "license",
  "licence",
  "makefile",
  "dockerfile",
  "changelog",
  "authors",
  "contributors",
  "notice",
  "gemfile",
  "rakefile",
  "procfile",
  "vagrantfile",
  ".gitignore",
  ".env",
  ".npmrc",
  ".eslintrc",
  ".prettierrc",
]);

export function isProbablyText(data: Uint8Array): boolean {
  const sampleLen = Math.min(data.byteLength, 4096);
  if (sampleLen === 0) return true;
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = data[i];
    if (b === 0) return false; // NUL byte -> binary
    if (b < 7 || (b > 14 && b < 32 && b !== 27)) {
      controlCount++;
    }
  }
  return controlCount / sampleLen < 0.05;
}

export function detectPreviewKind(fileName: string, data?: Uint8Array): PreviewKind {
  const ext = getExtension(fileName);
  if (IMAGE_EXTS.has(ext)) return "image";
  if (PDF_EXTS.has(ext)) return "pdf";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (TEXT_EXTS.has(ext)) return "text";

  const base = (fileName.split("/").pop() || fileName).toLowerCase();
  if (TEXT_BASENAMES.has(base)) return "text";

  if (data && data.byteLength <= 2 * 1024 * 1024 && isProbablyText(data)) {
    return "text";
  }
  return "binary";
}

export function isQuickPreviewableByName(fileName: string): boolean {
  const ext = getExtension(fileName);
  if (IMAGE_EXTS.has(ext) || TEXT_EXTS.has(ext) || PDF_EXTS.has(ext) || AUDIO_EXTS.has(ext) || VIDEO_EXTS.has(ext)) {
    return true;
  }
  const base = (fileName.split("/").pop() || fileName).toLowerCase();
  return TEXT_BASENAMES.has(base) || ext === "";
}

export function getMimeType(fileName: string): string {
  const ext = getExtension(fileName);
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    bmp: "image/bmp",
    ico: "image/x-icon",
    avif: "image/avif",
    pdf: "application/pdf",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    flac: "audio/flac",
    m4a: "audio/mp4",
    aac: "audio/aac",
    opus: "audio/opus",
    mp4: "video/mp4",
    webm: "video/webm",
    ogv: "video/ogg",
    mov: "video/quicktime",
    json: "application/json",
    html: "text/html",
    htm: "text/html",
    css: "text/css",
    js: "text/javascript",
    xml: "application/xml",
    txt: "text/plain",
    md: "text/markdown",
    csv: "text/csv",
    zip: "application/zip",
    "7z": "application/x-7z-compressed",
    gz: "application/gzip",
    bz2: "application/x-bzip2",
    xz: "application/x-xz",
    tar: "application/x-tar",
  };
  return map[ext] || "application/octet-stream";
}

export function formatHexPreview(data: Uint8Array, maxBytes = 512): string {
  const len = Math.min(data.byteLength, maxBytes);
  const lines: string[] = [];
  for (let offset = 0; offset < len; offset += 16) {
    const addr = offset.toString(16).padStart(8, "0");
    let hex = "";
    let ascii = "";
    for (let i = 0; i < 16; i++) {
      if (offset + i < len) {
        const b = data[offset + i];
        hex += b.toString(16).padStart(2, "0") + " ";
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : ".";
      } else {
        hex += "   ";
      }
      if (i === 7) hex += " ";
    }
    lines.push(`${addr}  ${hex} |${ascii}|`);
  }
  return lines.join("\n");
}

export function triggerBlobDownload(data: Uint8Array, fileName: string, mimeType?: string): void {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const blob = new Blob([copy], { type: mimeType || getMimeType(fileName) });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Chrome File System Access API (window.showDirectoryPicker)
export function supportsDirectoryPicker(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";
}

export async function pickTargetDirectory(): Promise<FileSystemDirectoryHandle> {
  const picker = (window as unknown as {
    showDirectoryPicker: (opts?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  return picker({ mode: "readwrite" });
}

function sanitizePathSegments(relPath: string): string[] {
  return relPath
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== "." && s !== "..");
}

export async function writeExtractedItemToDirectory(
  rootHandle: FileSystemDirectoryHandle,
  relPath: string,
  isDir: boolean,
  data?: Uint8Array,
): Promise<void> {
  const segments = sanitizePathSegments(relPath);
  if (segments.length === 0) return;

  let dirHandle = rootHandle;
  const dirSegments = isDir ? segments : segments.slice(0, -1);
  for (const seg of dirSegments) {
    dirHandle = await dirHandle.getDirectoryHandle(seg, { create: true });
  }

  if (!isDir && data) {
    const fileName = segments[segments.length - 1];
    const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    await writable.write(copy);
    await writable.close();
  }
}

// Drag & Drop directory/file collector for Compress Mode
export interface CollectedInputItem {
  path: string;
  isDir: boolean;
  file?: File;
}

function readEntryAsFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    const readBatch = () => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(all);
          } else {
            all.push(...batch);
            readBatch();
          }
        },
        reject,
      );
    };
    readBatch();
  });
}

async function traverseWebkitEntry(entry: FileSystemEntry, prefix = ""): Promise<CollectedInputItem[]> {
  const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await readEntryAsFile(entry as FileSystemFileEntry);
    return [{ path: relPath, isDir: false, file }];
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const children = await readAllDirectoryEntries(dirEntry.createReader());
    if (children.length === 0) {
      return [{ path: relPath, isDir: true }];
    }
    const items: CollectedInputItem[] = [];
    for (const child of children) {
      items.push(...(await traverseWebkitEntry(child, relPath)));
    }
    return items;
  }
  return [];
}

export async function collectDroppedItems(dataTransfer: DataTransfer): Promise<CollectedInputItem[]> {
  const results: CollectedInputItem[] = [];
  const dtItems = dataTransfer.items;

  if (dtItems && dtItems.length > 0) {
    const entries: FileSystemEntry[] = [];
    const fallbackFiles: File[] = [];
    for (let i = 0; i < dtItems.length; i++) {
      const item = dtItems[i];
      if (item.kind !== "file") continue;
      const webkitEntry = typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
      if (webkitEntry) {
        entries.push(webkitEntry);
      } else {
        const f = item.getAsFile();
        if (f) fallbackFiles.push(f);
      }
    }

    for (const entry of entries) {
      results.push(...(await traverseWebkitEntry(entry)));
    }
    for (const f of fallbackFiles) {
      results.push({ path: f.webkitRelativePath || f.name, isDir: false, file: f });
    }
    return results;
  }

  for (let i = 0; i < dataTransfer.files.length; i++) {
    const f = dataTransfer.files[i];
    results.push({ path: f.webkitRelativePath || f.name, isDir: false, file: f });
  }
  return results;
}

function makeTimestampSuffix(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function collectPastedItems(clipboardData: DataTransfer): CollectedInputItem[] {
  const results: CollectedInputItem[] = [];
  const files = clipboardData.files;

  if (files && files.length > 0) {
    const stamp = makeTimestampSuffix();
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      let name = f.name;
      if (!name || name === "image.png") {
        const ext = f.type.startsWith("image/") ? f.type.split("/")[1].replace("jpeg", "jpg") : "bin";
        name = `pasted-${stamp}${files.length > 1 ? `-${i + 1}` : ""}.${ext}`;
      }
      const renamed = name === f.name ? f : new File([f], name, { type: f.type, lastModified: f.lastModified });
      results.push({ path: name, isDir: false, file: renamed });
    }
    return results;
  }

  // Fallback: if user pastes text into the compress workspace, save it as a .txt file
  const text = clipboardData.getData("text/plain");
  if (text) {
    const name = `pasted-text-${makeTimestampSuffix()}.txt`;
    const file = new File([text], name, { type: "text/plain;charset=utf-8" });
    results.push({ path: name, isDir: false, file });
  }
  return results;
}

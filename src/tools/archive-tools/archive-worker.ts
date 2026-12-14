import SevenZip, { type SevenZipModule } from "7z-wasm";
import wasmUrl from "7z-wasm/7zz.wasm?url";
import type {
  ArchiveEntry,
  ArchiveMetadata,
  CompressOptions,
  OpenArchiveResult,
} from "./archive-types";

interface WorkerRequest {
  id: number;
  action: "open" | "extractSingle" | "extractBatch" | "compress" | "close";
  payload?: any;
}

let cachedWasmBinary: ArrayBuffer | null = null;
let wasmLoadingPromise: Promise<ArrayBuffer> | null = null;

// Active archive state kept in worker to avoid re-transferring large files
let activeSourceFile: File | null = null;
let activeArchiveFile: File | null = null; // May be unwrapped .tar File
let activeOriginalName = "";
let activeOriginalSize = 0;

async function getWasmBinary(): Promise<ArrayBuffer> {
  if (cachedWasmBinary) return cachedWasmBinary;
  if (!wasmLoadingPromise) {
    wasmLoadingPromise = fetch(wasmUrl).then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load 7zz.wasm (${res.status})`);
      }
      const buf = await res.arrayBuffer();
      cachedWasmBinary = buf;
      return buf;
    });
  }
  return wasmLoadingPromise;
}

async function createSevenZipInstance(): Promise<{
  sz: SevenZipModule;
  stdout: string[];
  stderr: string[];
}> {
  const wasmBinary = await getWasmBinary();
  const stdout: string[] = [];
  const stderr: string[] = [];

  const sz = await SevenZip({
    wasmBinary: wasmBinary.slice(0),
    print: (line: string) => stdout.push(line),
    printErr: (line: string) => stderr.push(line),
    stdin: () => 0,
  });

  return { sz, stdout, stderr };
}

function runCallMain(
  sz: SevenZipModule,
  args: string[],
): { code: number; thrown?: string } {
  try {
    const ret = sz.callMain(args) as unknown as number | undefined;
    return { code: typeof ret === "number" ? ret : 0 };
  } catch (e: unknown) {
    if (e && typeof e === "object" && "status" in e) {
      const status = Number((e as { status: number }).status);
      return { code: Number.isFinite(status) ? status : 2, thrown: String(e) };
    }
    return { code: 2, thrown: String(e) };
  }
}

function sanitizeMountName(name: string): string {
  const base = name.replace(/[/\\]/g, "_").trim();
  return base || "archive.bin";
}

function normalizeEntryPath(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function parseSltOutput(
  lines: string[],
  fileName: string,
  fileSize: number,
  unwrappedTar: boolean,
  outerType?: string,
): OpenArchiveResult {
  let section: "preamble" | "header" | "entries" = "preamble";
  const headerMap: Record<string, string> = {};
  const rawBlocks: Record<string, string>[] = [];
  let currentBlock: Record<string, string> | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (section === "preamble") {
      if (line === "--") {
        section = "header";
      } else if (line === "----------") {
        section = "entries";
      }
      continue;
    }

    if (section === "header") {
      if (line === "----------") {
        section = "entries";
        continue;
      }
      const sepIdx = line.indexOf(" = ");
      if (sepIdx !== -1) {
        headerMap[line.slice(0, sepIdx).trim()] = line.slice(sepIdx + 3).trim();
      }
      continue;
    }

    // section === "entries"
    if (line.trim() === "") {
      if (currentBlock && Object.keys(currentBlock).length > 0) {
        rawBlocks.push(currentBlock);
        currentBlock = null;
      }
      continue;
    }

    const sepIdx = line.indexOf(" = ");
    if (sepIdx !== -1) {
      if (!currentBlock) currentBlock = {};
      const key = line.slice(0, sepIdx).trim();
      const val = line.slice(sepIdx + 3).trim();
      currentBlock[key] = val;
    }
  }
  if (currentBlock && Object.keys(currentBlock).length > 0) {
    rawBlocks.push(currentBlock);
  }

  const entries: ArchiveEntry[] = [];
  let totalFiles = 0;
  let totalFolders = 0;
  let totalSize = 0;
  let totalPackedSize = 0;
  let hasEncryptedEntries = false;

  for (const block of rawBlocks) {
    const rawPath = block["Path"] ?? "";
    const normPath = normalizeEntryPath(rawPath);
    if (!normPath || normPath === ".") continue;

    const attrs = block["Attributes"] ?? "";
    const mode = block["Mode"] ?? "";
    const folderFlag = block["Folder"] ?? "";
    const isDir =
      folderFlag === "+" ||
      attrs.startsWith("D") ||
      mode.startsWith("d") ||
      rawPath.endsWith("/") ||
      rawPath.endsWith("\\");

    const size = parseInt(block["Size"] || "0", 10) || 0;
    const packedSize = parseInt(block["Packed Size"] || "0", 10) || 0;
    const encrypted = block["Encrypted"] === "+";
    if (encrypted) hasEncryptedEntries = true;

    const slashIdx = normPath.lastIndexOf("/");
    const name = slashIdx === -1 ? normPath : normPath.slice(slashIdx + 1);
    const parentPath = slashIdx === -1 ? "" : normPath.slice(0, slashIdx);

    if (isDir) {
      totalFolders++;
    } else {
      totalFiles++;
      totalSize += size;
      totalPackedSize += packedSize;
    }

    entries.push({
      path: normPath,
      rawPath,
      name,
      parentPath,
      isDir,
      size,
      packedSize,
      modified: (block["Modified"] ?? "").replace(/\.\d+$/, ""),
      attributes: attrs || mode,
      crc: block["CRC"] ?? "",
      encrypted,
      method: block["Method"] ?? "",
    });
  }

  const archiveType = headerMap["Type"] || "";
  const metadata: ArchiveMetadata = {
    fileName,
    fileSize,
    type: unwrappedTar && outerType ? `${outerType} → ${archiveType || "tar"}` : archiveType || "Unknown",
    physicalSize: parseInt(headerMap["Physical Size"] || "0", 10) || fileSize,
    method: headerMap["Method"] || "",
    solid: headerMap["Solid"] === "+",
    blocks: parseInt(headerMap["Blocks"] || "0", 10) || 0,
    unwrappedTar,
    outerType,
    totalFiles,
    totalFolders,
    totalSize,
    totalPackedSize: totalPackedSize || parseInt(headerMap["Physical Size"] || "0", 10) || fileSize,
    hasEncryptedEntries,
  };

  return { metadata, entries };
}

function detectPasswordError(stdout: string[], stderr: string[], thrown?: string): boolean {
  const combined = [...stdout, ...stderr, thrown || ""].join("\n").toLowerCase();
  if (
    combined.includes("wrong password") ||
    combined.includes("encrypted archive") ||
    combined.includes("enter password") ||
    combined.includes("data error in encrypted file")
  ) {
    return true;
  }
  // 7zz compiled with WASM throws a numeric C++ exception right after "Listing archive:" on -mhe=on archives
  const lastNonEmpty = [...stdout].reverse().find((l) => l.trim().length > 0) || "";
  if (thrown && lastNonEmpty.startsWith("Listing archive:")) {
    return true;
  }
  return false;
}

function shouldUnwrapInnerTar(fileName: string, parsed: OpenArchiveResult): boolean {
  const outerType = parsed.metadata.type.toLowerCase();
  if (!["gzip", "bzip2", "xz", "zstd", "lzma", "z"].includes(outerType)) {
    return false;
  }
  const files = parsed.entries.filter((e) => !e.isDir);
  if (files.length !== 1) return false;
  const innerName = files[0].name.toLowerCase();
  const lowerOrig = fileName.toLowerCase();
  return (
    innerName.endsWith(".tar") ||
    lowerOrig.endsWith(".tar.gz") ||
    lowerOrig.endsWith(".tgz") ||
    lowerOrig.endsWith(".tar.bz2") ||
    lowerOrig.endsWith(".tbz2") ||
    lowerOrig.endsWith(".tbz") ||
    lowerOrig.endsWith(".tar.xz") ||
    lowerOrig.endsWith(".txz") ||
    lowerOrig.endsWith(".tar.zst") ||
    lowerOrig.endsWith(".tzst")
  );
}

function mountInputFile(sz: SevenZipModule, file: File): string {
  const safeName = sanitizeMountName(file.name);
  const mountedFile = safeName === file.name ? file : new File([file], safeName, { lastModified: file.lastModified });
  try {
    sz.FS.mkdir("/in");
  } catch {
    // already exists
  }
  sz.FS.mount(sz.WORKERFS, { files: [mountedFile] }, "/in");
  return `/in/${safeName}`;
}

function mkdirp(sz: SevenZipModule, dirPath: string): void {
  const parts = dirPath.split("/").filter(Boolean);
  let cur = "";
  for (const part of parts) {
    cur += "/" + part;
    try {
      sz.FS.mkdir(cur);
    } catch {
      // already exists
    }
  }
}

interface WalkedItem {
  relPath: string;
  fullPath: string;
  isDir: boolean;
}

function walkMemfs(sz: SevenZipModule, rootDir: string, baseRel = ""): WalkedItem[] {
  const results: WalkedItem[] = [];
  let names: string[];
  try {
    names = sz.FS.readdir(rootDir);
  } catch {
    return results;
  }
  for (const name of names) {
    if (name === "." || name === "..") continue;
    const fullPath = `${rootDir}/${name}`;
    const relPath = baseRel ? `${baseRel}/${name}` : name;
    try {
      const stat = sz.FS.stat(fullPath);
      if (sz.FS.isDir(stat.mode)) {
        results.push({ relPath, fullPath, isDir: true });
        results.push(...walkMemfs(sz, fullPath, relPath));
      } else if (sz.FS.isFile(stat.mode)) {
        results.push({ relPath, fullPath, isDir: false });
      }
    } catch {
      // skip unreadable entries (e.g. broken symlinks)
    }
  }
  return results;
}

async function handleOpenArchive(payload: {
  file?: File;
  password?: string;
  unwrapTar?: boolean;
}): Promise<OpenArchiveResult> {
  if (payload.file) {
    activeSourceFile = payload.file;
    activeArchiveFile = payload.file;
    activeOriginalName = payload.file.name;
    activeOriginalSize = payload.file.size;
  }
  if (!activeSourceFile) {
    throw new Error("NO_ARCHIVE_LOADED");
  }

  const password = payload.password ?? "";
  const unwrapTar = payload.unwrapTar ?? true;

  const { sz, stdout, stderr } = await createSevenZipInstance();
  const mountPath = mountInputFile(sz, activeSourceFile);
  const args = ["l", "-slt", "-bsp0", "-sccUTF-8"];
  if (password) args.push(`-p${password}`);
  args.push(mountPath);

  const res = runCallMain(sz, args);
  if (res.code !== 0) {
    if (detectPasswordError(stdout, stderr, res.thrown)) {
      throw new Error("PASSWORD_REQUIRED");
    }
    const detail = stderr.filter(Boolean).join("\n") || stdout.slice(-5).join("\n") || res.thrown || "Failed to open archive";
    throw new Error(detail);
  }

  const parsed = parseSltOutput(stdout, activeOriginalName, activeOriginalSize, false);

  // Transparently unwrap .tar.gz / .tgz / .tar.bz2 / .tar.xz / .tar.zst just like Bandizip
  if (unwrapTar && shouldUnwrapInnerTar(activeOriginalName, parsed)) {
    const outerType = parsed.metadata.type;
    const { sz: szExtract, stdout: outE, stderr: errE } = await createSevenZipInstance();
    const mPath = mountInputFile(szExtract, activeSourceFile);
    szExtract.FS.mkdir("/out");
    const exArgs = ["x", "-y", "-bsp0", "-o/out"];
    if (password) exArgs.push(`-p${password}`);
    exArgs.push(mPath);
    const exRes = runCallMain(szExtract, exArgs);

    if (exRes.code === 0) {
      const walked = walkMemfs(szExtract, "/out").filter((w) => !w.isDir);
      if (walked.length === 1) {
        const tarBytes = szExtract.FS.readFile(walked[0].fullPath);
        const tarCopy = new Uint8Array(tarBytes.byteLength);
        tarCopy.set(tarBytes);
        const tarName = walked[0].relPath.endsWith(".tar") ? walked[0].relPath : `${walked[0].relPath}.tar`;
        const innerTarFile = new File([tarCopy], tarName, { type: "application/x-tar" });

        // List inner tar
        const { sz: szTar, stdout: outTar } = await createSevenZipInstance();
        const tarMount = mountInputFile(szTar, innerTarFile);
        const tarRes = runCallMain(szTar, ["l", "-slt", "-bsp0", "-sccUTF-8", tarMount]);
        if (tarRes.code === 0) {
          activeArchiveFile = innerTarFile;
          return parseSltOutput(outTar, activeOriginalName, activeOriginalSize, true, outerType);
        }
      }
    } else {
      // Ignore unwrap failure and fall back to outer listing
      void outE;
      void errE;
    }
  }

  activeArchiveFile = activeSourceFile;
  return parsed;
}

async function handleExtractSingle(payload: {
  rawPath: string;
  normalizedPath: string;
  password?: string;
}): Promise<{ data: Uint8Array; name: string }> {
  if (!activeArchiveFile) {
    throw new Error("NO_ARCHIVE_LOADED");
  }
  const { sz, stdout, stderr } = await createSevenZipInstance();
  const mountPath = mountInputFile(sz, activeArchiveFile);
  sz.FS.mkdir("/out");

  const args = ["x", "-y", "-bsp0", "-o/out"];
  if (payload.password) args.push(`-p${payload.password}`);
  args.push(mountPath, "--", payload.rawPath);

  const res = runCallMain(sz, args);
  if (res.code !== 0) {
    if (detectPasswordError(stdout, stderr, res.thrown)) {
      throw new Error("PASSWORD_REQUIRED");
    }
    const detail = stderr.filter(Boolean).join("\n") || stdout.slice(-5).join("\n") || res.thrown || "Extraction failed";
    throw new Error(detail);
  }

  const walked = walkMemfs(sz, "/out").filter((w) => !w.isDir);
  if (walked.length === 0) {
    throw new Error("FILE_NOT_FOUND_IN_ARCHIVE");
  }
  const target =
    walked.find((w) => normalizeEntryPath(w.relPath) === payload.normalizedPath) || walked[0];
  const raw = sz.FS.readFile(target.fullPath);
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const name = target.relPath.split("/").pop() || "file";
  return { data: copy, name };
}

async function handleExtractBatch(
  reqId: number,
  payload: {
    rawPaths?: string[];
    password?: string;
  },
): Promise<{ totalFiles: number; totalDirs: number }> {
  if (!activeArchiveFile) {
    throw new Error("NO_ARCHIVE_LOADED");
  }
  const { sz, stdout, stderr } = await createSevenZipInstance();
  const mountPath = mountInputFile(sz, activeArchiveFile);
  sz.FS.mkdir("/out");

  const args = ["x", "-y", "-bsp0", "-o/out"];
  if (payload.password) args.push(`-p${payload.password}`);
  args.push(mountPath);
  if (payload.rawPaths && payload.rawPaths.length > 0) {
    args.push("--", ...payload.rawPaths);
  }

  const res = runCallMain(sz, args);
  if (res.code !== 0) {
    if (detectPasswordError(stdout, stderr, res.thrown)) {
      throw new Error("PASSWORD_REQUIRED");
    }
    const detail = stderr.filter(Boolean).join("\n") || stdout.slice(-5).join("\n") || res.thrown || "Extraction failed";
    throw new Error(detail);
  }

  const walked = walkMemfs(sz, "/out");
  const total = walked.length;
  let totalFiles = 0;
  let totalDirs = 0;

  for (let i = 0; i < walked.length; i++) {
    const item = walked[i];
    if (item.isDir) {
      totalDirs++;
      self.postMessage({
        id: reqId,
        type: "chunk",
        chunk: {
          path: item.relPath,
          isDir: true,
          index: i + 1,
          total,
        },
      });
    } else {
      totalFiles++;
      const raw = sz.FS.readFile(item.fullPath);
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      self.postMessage(
        {
          id: reqId,
          type: "chunk",
          chunk: {
            path: item.relPath,
            isDir: false,
            data: copy,
            index: i + 1,
            total,
          },
        },
        { transfer: [copy.buffer] },
      );
    }
  }

  return { totalFiles, totalDirs };
}

async function handleCompress(
  reqId: number,
  payload: {
    entries: Array<{ path: string; isDir: boolean; file?: File }>;
    options: CompressOptions;
  },
): Promise<{
  fileName: string;
  data: Uint8Array;
  originalSize: number;
  compressedSize: number;
  fileCount: number;
}> {
  const { entries, options } = payload;
  const { sz, stdout, stderr } = await createSevenZipInstance();

  sz.FS.mkdir("/stage");
  sz.FS.mkdir("/out");

  let originalSize = 0;
  let fileCount = 0;
  const stagedFilePaths: string[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const cleanPath = normalizeEntryPath(entry.path);
    if (!cleanPath) continue;

    self.postMessage({
      id: reqId,
      type: "progress",
      progress: {
        phase: "staging",
        current: i + 1,
        total: entries.length,
        fileName: cleanPath,
      },
    });

    if (entry.isDir) {
      mkdirp(sz, `/stage/${cleanPath}`);
    } else if (entry.file) {
      const slashIdx = cleanPath.lastIndexOf("/");
      if (slashIdx !== -1) {
        mkdirp(sz, `/stage/${cleanPath.slice(0, slashIdx)}`);
      }
      const buf = new Uint8Array(await entry.file.arrayBuffer());
      sz.FS.writeFile(`/stage/${cleanPath}`, buf);
      originalSize += buf.byteLength;
      fileCount++;
      stagedFilePaths.push(`/stage/${cleanPath}`);
    }
  }

  self.postMessage({
    id: reqId,
    type: "progress",
    progress: {
      phase: "compressing",
      current: entries.length,
      total: entries.length,
      fileName: options.archiveName,
    },
  });

  const outFileName = sanitizeMountName(options.archiveName);
  const outPath = `/out/${outFileName}`;

  if (options.format === "tar.gz" || options.format === "tar.bz2" || options.format === "tar.xz") {
    const tarName = outFileName.replace(/\.(gz|bz2|xz|tgz|tbz2|txz)$/i, "") + (outFileName.endsWith(".tar") ? "" : ".tar");
    const tmpTarPath = `/tmp/${tarName}`;
    mkdirp(sz, "/tmp");
    sz.FS.chdir("/stage");
    const r1 = runCallMain(sz, ["a", "-ttar", "-bsp0", tmpTarPath, "."]);
    if (r1.code !== 0) {
      throw new Error(stderr.join("\n") || stdout.slice(-5).join("\n") || "Failed to create TAR archive");
    }

    const outerFormat =
      options.format === "tar.gz" ? "gzip" : options.format === "tar.bz2" ? "bzip2" : "xz";
    const { sz: sz2, stdout: out2, stderr: err2 } = await createSevenZipInstance();
    const tarBytes = sz.FS.readFile(tmpTarPath);
    sz2.FS.mkdir("/tmp");
    sz2.FS.mkdir("/out");
    sz2.FS.writeFile(tmpTarPath, tarBytes);
    const r2 = runCallMain(sz2, ["a", `-t${outerFormat}`, `-mx=${options.level}`, "-bsp0", outPath, tmpTarPath]);
    if (r2.code !== 0) {
      throw new Error(err2.join("\n") || out2.slice(-5).join("\n") || `Failed to compress with ${outerFormat}`);
    }
    const finalBytes = sz2.FS.readFile(outPath);
    const copy = new Uint8Array(finalBytes.byteLength);
    copy.set(finalBytes);
    return {
      fileName: outFileName,
      data: copy,
      originalSize,
      compressedSize: copy.byteLength,
      fileCount,
    };
  }

  if (options.format === "gz" || options.format === "bz2" || options.format === "xz") {
    if (stagedFilePaths.length !== 1) {
      throw new Error("SINGLE_FILE_FORMAT_REQUIRES_ONE_FILE");
    }
    const fmt = options.format === "gz" ? "gzip" : options.format === "bz2" ? "bzip2" : "xz";
    const r = runCallMain(sz, ["a", `-t${fmt}`, `-mx=${options.level}`, "-bsp0", outPath, stagedFilePaths[0]]);
    if (r.code !== 0) {
      throw new Error(stderr.join("\n") || stdout.slice(-5).join("\n") || "Compression failed");
    }
    const finalBytes = sz.FS.readFile(outPath);
    const copy = new Uint8Array(finalBytes.byteLength);
    copy.set(finalBytes);
    return {
      fileName: outFileName,
      data: copy,
      originalSize,
      compressedSize: copy.byteLength,
      fileCount,
    };
  }

  // zip, 7z, tar
  sz.FS.chdir("/stage");
  const args = ["a", `-t${options.format}`, "-bsp0"];
  if (options.format !== "tar") {
    args.push(`-mx=${options.level}`);
  }
  if (options.password && (options.format === "zip" || options.format === "7z")) {
    args.push(`-p${options.password}`);
    if (options.format === "7z" && options.encryptHeaders) {
      args.push("-mhe=on");
    }
  }
  args.push(outPath, ".");

  const res = runCallMain(sz, args);
  if (res.code !== 0) {
    throw new Error(stderr.join("\n") || stdout.slice(-5).join("\n") || res.thrown || "Compression failed");
  }

  const finalBytes = sz.FS.readFile(outPath);
  const copy = new Uint8Array(finalBytes.byteLength);
  copy.set(finalBytes);
  return {
    fileName: outFileName,
    data: copy,
    originalSize,
    compressedSize: copy.byteLength,
    fileCount,
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, action, payload } = event.data;
  try {
    if (action === "open") {
      const result = await handleOpenArchive(payload);
      self.postMessage({ id, type: "result", result });
    } else if (action === "extractSingle") {
      const result = await handleExtractSingle(payload);
      self.postMessage(
        { id, type: "result", result },
        { transfer: [result.data.buffer] },
      );
    } else if (action === "extractBatch") {
      const result = await handleExtractBatch(id, payload);
      self.postMessage({ id, type: "result", result });
    } else if (action === "compress") {
      const result = await handleCompress(id, payload);
      self.postMessage(
        { id, type: "result", result },
        { transfer: [result.data.buffer] },
      );
    } else if (action === "close") {
      activeSourceFile = null;
      activeArchiveFile = null;
      activeOriginalName = "";
      activeOriginalSize = 0;
      self.postMessage({ id, type: "result", result: true });
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id, type: "error", error: message });
  }
};

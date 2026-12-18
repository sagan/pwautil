import { createSHA1, createSHA256, sha1, sha256 } from "hash-wasm";
import {
  BencodeRawDict,
  bytesToBase32,
  bytesToHex,
  compareBytes,
  decodeBencode,
  decodeUtf8,
  encodeBencode,
  encodeUtf8,
  type BencodeValue,
} from "./bencode";
import type {
  CreateTorrentOptions,
  CreateTorrentProgress,
  CreateTorrentResult,
  DetectedBep,
  ParsedTorrent,
  TorrentDhtNode,
  TorrentFileItem,
  TorrentVersion,
} from "./torrent-types";

const BLOCK_SIZE = 16384; // 16 KiB (BEP 52 leaf block size)
const ZERO_HASH = new Uint8Array(32);

function asDict(val: BencodeValue | undefined): BencodeRawDict | undefined {
  return val instanceof BencodeRawDict ? val : undefined;
}

function asBytes(val: BencodeValue | undefined): Uint8Array | undefined {
  return val instanceof Uint8Array ? val : undefined;
}

function asString(val: BencodeValue | undefined): string | undefined {
  const bytes = asBytes(val);
  return bytes ? decodeUtf8(bytes) : undefined;
}

function asNumber(val: BencodeValue | undefined): number | undefined {
  if (typeof val === "number") return val;
  if (typeof val === "bigint") return Number(val);
  return undefined;
}

function asList(val: BencodeValue | undefined): BencodeValue[] | undefined {
  return Array.isArray(val) ? val : undefined;
}

function getUtf8Field(dict: BencodeRawDict, key: string): string | undefined {
  return asString(dict.get(`${key}.utf-8`)) ?? asString(dict.get(key));
}

function splitParentAndName(posixPath: string): { parentPath: string; name: string } {
  const idx = posixPath.lastIndexOf("/");
  if (idx === -1) return { parentPath: "", name: posixPath };
  return { parentPath: posixPath.slice(0, idx), name: posixPath.slice(idx + 1) };
}

function isPaddingPath(posixPath: string): boolean {
  const parts = posixPath.split("/");
  return parts.some(
    (p) => p === ".pad" || p.startsWith("_____padding_file_") || p.startsWith("____padding_file_"),
  );
}

export function buildMagnetUri(params: {
  name?: string;
  infoHashV1?: string;
  infoHashV2?: string;
  trackers?: string[];
  webSeeds?: string[];
  totalSize?: number;
  includeExtras?: boolean;
}): string {
  const parts: string[] = [];
  if (params.infoHashV1) {
    parts.push(`xt=urn:btih:${params.infoHashV1}`);
  }
  if (params.infoHashV2) {
    parts.push(`xt=urn:btmh:1220${params.infoHashV2}`);
  }
  if (params.name) {
    parts.push(`dn=${encodeURIComponent(params.name)}`);
  }
  if (params.includeExtras !== false) {
    if (params.totalSize && params.totalSize > 0) {
      parts.push(`xl=${params.totalSize}`);
    }
    if (params.trackers) {
      const seen = new Set<string>();
      for (const tr of params.trackers) {
        const clean = tr.trim();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          parts.push(`tr=${encodeURIComponent(clean)}`);
        }
      }
    }
    if (params.webSeeds) {
      const seen = new Set<string>();
      for (const ws of params.webSeeds) {
        const clean = ws.trim();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          parts.push(`ws=${encodeURIComponent(clean)}`);
        }
      }
    }
  }
  return `magnet:?${parts.join("&")}`;
}

/**
 * Convert raw BencodeValue into a JSON-friendly structure for the Bencode Inspector,
 * summarizing large binary fields (like `pieces` or `piece layers`) so the UI stays snappy.
 */
function summarizeBencodeForInspector(val: BencodeValue, keyHint = ""): unknown {
  if (typeof val === "number") return val;
  if (typeof val === "bigint") return `${val.toString()}n`;
  if (val instanceof Uint8Array) {
    const isBinaryKey =
      keyHint === "pieces" ||
      keyHint === "pieces root" ||
      keyHint === "sha1" ||
      keyHint === "ed25519" ||
      keyHint === "root hash" ||
      keyHint === "ssl-cert";
    if (isBinaryKey || val.length > 256 || hasNonPrintableBytes(val)) {
      const previewLen = Math.min(val.length, 32);
      const hexPreview = bytesToHex(val.subarray(0, previewLen));
      const suffix = val.length > previewLen ? "…" : "";
      return `<binary ${val.length} bytes: 0x${hexPreview}${suffix}>`;
    }
    return decodeUtf8(val);
  }
  if (Array.isArray(val)) {
    return val.map((item) => summarizeBencodeForInspector(item));
  }
  if (val instanceof BencodeRawDict) {
    const obj: Record<string, unknown> = {};
    for (const entry of val.entries) {
      let keyLabel: string;
      if (keyHint === "piece layers" && entry.key.length === 32) {
        keyLabel = `0x${bytesToHex(entry.key)}`;
        if (entry.value instanceof Uint8Array) {
          obj[keyLabel] = `<piece layer: ${Math.floor(entry.value.length / 32)} SHA-256 hashes (${entry.value.length} bytes)>`;
          continue;
        }
      } else if (hasNonPrintableBytes(entry.key)) {
        keyLabel = `0x${bytesToHex(entry.key)}`;
      } else {
        keyLabel = decodeUtf8(entry.key);
      }
      obj[keyLabel] = summarizeBencodeForInspector(entry.value, keyLabel);
    }
    return obj;
  }
  return val;
}

function hasNonPrintableBytes(bytes: Uint8Array): boolean {
  for (let i = 0; i < Math.min(bytes.length, 128); i++) {
    const b = bytes[i];
    if (b === 0 || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d)) {
      return true;
    }
  }
  return false;
}

/**
 * Parse a .torrent file (v1, v2, or hybrid) and extract metadata, files, hashes, and BEPs.
 */
export async function parseTorrent(
  data: Uint8Array,
  sourceFileName = "untitled.torrent",
): Promise<ParsedTorrent> {
  const decoded = decodeBencode(data);
  const root = asDict(decoded.value);
  if (!root) {
    throw new Error("Invalid torrent file: root value is not a dictionary");
  }

  const info = asDict(root.get("info"));
  if (!info) {
    throw new Error("Invalid torrent file: missing 'info' dictionary");
  }

  const infoBytes = decoded.infoRawBytes ?? encodeBencode(info);

  const metaVersion = asNumber(info.get("meta version"));
  const piecesBytes = asBytes(info.get("pieces"));
  const fileTreeDict = asDict(info.get("file tree"));
  const hasV1 = Boolean(piecesBytes && piecesBytes.length > 0) || info.has("files") || info.has("length");
  const hasV2 = metaVersion === 2 || Boolean(fileTreeDict);

  let version: TorrentVersion;
  if (hasV1 && hasV2) version = "hybrid";
  else if (hasV2) version = "v2";
  else version = "v1";

  let infoHashV1: string | undefined;
  let infoHashV1Base32: string | undefined;
  let infoHashV2: string | undefined;
  let infoHashV2Truncated: string | undefined;

  if (version === "v1" || version === "hybrid") {
    const sha1Hex = await sha1(infoBytes);
    infoHashV1 = sha1Hex.toLowerCase();
    const rawSha1 = new Uint8Array(20);
    for (let i = 0; i < 20; i++) {
      rawSha1[i] = parseInt(infoHashV1.slice(i * 2, i * 2 + 2), 16);
    }
    infoHashV1Base32 = bytesToBase32(rawSha1);
  }

  if (version === "v2" || version === "hybrid") {
    const sha256Hex = await sha256(infoBytes);
    infoHashV2 = sha256Hex.toLowerCase();
    infoHashV2Truncated = infoHashV2.slice(0, 40);
  }

  const name = getUtf8Field(info, "name") || "(unnamed)";
  const pieceLength = asNumber(info.get("piece length")) ?? 0;
  const v1PieceCount = piecesBytes ? Math.floor(piecesBytes.length / 20) : 0;

  // Top-level piece layers (BEP 52)
  const pieceLayersDict = asDict(root.get("piece layers"));
  const pieceLayerMap = new Map<string, number>();
  const v2PieceLayers: Record<string, Uint8Array> = {};
  let v2PieceLayerHashCount = 0;
  if (pieceLayersDict) {
    for (const entry of pieceLayersDict.entries) {
      const rootHex = bytesToHex(entry.key).toLowerCase();
      const layerBytes = asBytes(entry.value);
      const count = layerBytes ? Math.floor(layerBytes.length / 32) : 0;
      pieceLayerMap.set(rootHex, count);
      if (layerBytes) {
        v2PieceLayers[rootHex] = layerBytes.slice();
      }
      v2PieceLayerHashCount += count;
    }
  }

  // Parse files
  const files: TorrentFileItem[] = [];
  let isMultiFile = false;

  if (hasV2 && fileTreeDict) {
    // Walk BEP 52 file tree
    const v2Files: TorrentFileItem[] = [];
    const walkTree = (node: BencodeRawDict, prefix: string) => {
      for (const entry of node.entries) {
        const seg = decodeUtf8(entry.key);
        const childDict = asDict(entry.value);
        if (!childDict) continue;

        if (seg === "") {
          // Leaf metadata dictionary
          const length = asNumber(childDict.get("length")) ?? 0;
          const attr = asString(childDict.get("attr"));
          const piecesRootBytes = asBytes(childDict.get("pieces root"));
          const piecesRoot = piecesRootBytes ? bytesToHex(piecesRootBytes).toLowerCase() : undefined;
          const symlinkList = asList(childDict.get("symlink path"));
          const symlinkPath = symlinkList
            ? symlinkList.map((s) => asString(s) ?? "").filter(Boolean).join("/")
            : undefined;
          const isPadding = Boolean(attr?.includes("p")) || isPaddingPath(prefix);
          const isSymlink = Boolean(attr?.includes("l"));
          const { parentPath, name: fileName } = splitParentAndName(prefix || name);

          v2Files.push({
            path: prefix || name,
            name: fileName,
            parentPath,
            length,
            attr,
            isPadding,
            isSymlink,
            symlinkPath,
            piecesRoot,
            pieceLayerCount: piecesRoot ? pieceLayerMap.get(piecesRoot) : undefined,
          });
        } else {
          const nextPath = prefix ? `${prefix}/${seg}` : seg;
          walkTree(childDict, nextPath);
        }
      }
    };
    walkTree(fileTreeDict, "");

    // If hybrid, enrich v2 files with v1 offsets/padding files/md5/sha1
    if (version === "hybrid") {
      const v1FilesList = asList(info.get("files"));
      if (v1FilesList) {
        isMultiFile = true;
        const v2Map = new Map<string, TorrentFileItem>();
        for (const f of v2Files) v2Map.set(f.path, f);

        let offset = 0;
        for (const item of v1FilesList) {
          const fDict = asDict(item);
          if (!fDict) continue;
          const length = asNumber(fDict.get("length")) ?? 0;
          const pathList = asList(fDict.get("path.utf-8")) ?? asList(fDict.get("path")) ?? [];
          const relPath = pathList.map((p) => asString(p) ?? "").filter(Boolean).join("/");
          const attr = asString(fDict.get("attr"));
          const isPadding = Boolean(attr?.includes("p")) || isPaddingPath(relPath);
          const sha1Bytes = asBytes(fDict.get("sha1"));
          const md5sum = asString(fDict.get("md5sum"));
          const v2Match = v2Map.get(relPath);

          if (v2Match) {
            v2Match.offset = offset;
            if (!v2Match.attr && attr) v2Match.attr = attr;
            if (sha1Bytes) v2Match.sha1 = bytesToHex(sha1Bytes).toLowerCase();
            if (md5sum) v2Match.md5sum = md5sum;
            files.push(v2Match);
            v2Map.delete(relPath);
          } else {
            const { parentPath, name: fileName } = splitParentAndName(relPath);
            files.push({
              path: relPath,
              name: fileName,
              parentPath,
              length,
              offset,
              attr,
              isPadding,
              isSymlink: Boolean(attr?.includes("l")),
              sha1: sha1Bytes ? bytesToHex(sha1Bytes).toLowerCase() : undefined,
              md5sum,
            });
          }
          offset += length;
        }
        // Append any v2-only files (e.g. empty files omitted in v1)
        for (const remaining of v2Map.values()) {
          files.push(remaining);
        }
      } else {
        // Single-file hybrid
        isMultiFile = false;
        for (const f of v2Files) {
          f.offset = 0;
          files.push(f);
        }
      }
    } else {
      isMultiFile = v2Files.length > 1 || (v2Files.length === 1 && v2Files[0].path.includes("/"));
      files.push(...v2Files);
    }
  } else {
    // Pure v1 (BEP 3)
    const v1FilesList = asList(info.get("files"));
    if (v1FilesList) {
      isMultiFile = true;
      let offset = 0;
      for (const item of v1FilesList) {
        const fDict = asDict(item);
        if (!fDict) continue;
        const length = asNumber(fDict.get("length")) ?? 0;
        const pathList = asList(fDict.get("path.utf-8")) ?? asList(fDict.get("path")) ?? [];
        const relPath = pathList.map((p) => asString(p) ?? "").filter(Boolean).join("/");
        const attr = asString(fDict.get("attr"));
        const isPadding = Boolean(attr?.includes("p")) || isPaddingPath(relPath);
        const isSymlink = Boolean(attr?.includes("l"));
        const symlinkList = asList(fDict.get("symlink path"));
        const symlinkPath = symlinkList
          ? symlinkList.map((s) => asString(s) ?? "").filter(Boolean).join("/")
          : undefined;
        const sha1Bytes = asBytes(fDict.get("sha1"));
        const md5sum = asString(fDict.get("md5sum"));
        const { parentPath, name: fileName } = splitParentAndName(relPath);

        files.push({
          path: relPath,
          name: fileName,
          parentPath,
          length,
          offset,
          attr,
          isPadding,
          isSymlink,
          symlinkPath,
          sha1: sha1Bytes ? bytesToHex(sha1Bytes).toLowerCase() : undefined,
          md5sum,
        });
        offset += length;
      }
    } else {
      isMultiFile = false;
      const length = asNumber(info.get("length")) ?? 0;
      const attr = asString(info.get("attr"));
      const sha1Bytes = asBytes(info.get("sha1"));
      const md5sum = asString(info.get("md5sum"));
      files.push({
        path: name,
        name,
        parentPath: "",
        length,
        offset: 0,
        attr,
        isPadding: false,
        isSymlink: Boolean(attr?.includes("l")),
        sha1: sha1Bytes ? bytesToHex(sha1Bytes).toLowerCase() : undefined,
        md5sum,
      });
    }
  }

  let totalSize = 0;
  let paddingSize = 0;
  let fileCount = 0;
  let paddingFileCount = 0;
  let hasBep47Attrs = false;

  for (const f of files) {
    if (f.attr || f.sha1 || f.symlinkPath) hasBep47Attrs = true;
    if (f.isPadding) {
      paddingFileCount++;
      paddingSize += f.length;
    } else {
      fileCount++;
      totalSize += f.length;
    }
  }

  // Trackers (BEP 3 + BEP 12)
  const announce = asString(root.get("announce"));
  const announceList: string[][] = [];
  const rawAnnounceList = asList(root.get("announce-list"));
  if (rawAnnounceList) {
    for (const tierVal of rawAnnounceList) {
      const tierList = asList(tierVal);
      if (!tierList) continue;
      const tier = tierList.map((u) => asString(u)?.trim() ?? "").filter(Boolean);
      if (tier.length > 0) announceList.push(tier);
    }
  }

  const allTrackersSet = new Set<string>();
  if (announce?.trim()) allTrackersSet.add(announce.trim());
  for (const tier of announceList) {
    for (const tr of tier) allTrackersSet.add(tr);
  }
  const allTrackers = [...allTrackersSet];

  // Metadata
  const creationDate = asNumber(root.get("creation date"));
  const createdBy = getUtf8Field(root, "created by");
  const comment = getUtf8Field(root, "comment");
  const encoding = asString(root.get("encoding"));

  // BEP 27 Private & source
  const isPrivate = asNumber(info.get("private")) === 1;
  const source = asString(info.get("source"));

  // BEP 19 WebSeeds (`url-list`)
  const urlList: string[] = [];
  const rawUrlList = root.get("url-list");
  if (rawUrlList instanceof Uint8Array) {
    const s = decodeUtf8(rawUrlList).trim();
    if (s) urlList.push(s);
  } else if (Array.isArray(rawUrlList)) {
    for (const item of rawUrlList) {
      const s = asString(item)?.trim();
      if (s) urlList.push(s);
    }
  }

  // BEP 17 HTTP Seeds (`httpseeds`)
  const httpSeeds: string[] = [];
  const rawHttpSeeds = asList(root.get("httpseeds"));
  if (rawHttpSeeds) {
    for (const item of rawHttpSeeds) {
      const s = asString(item)?.trim();
      if (s) httpSeeds.push(s);
    }
  }

  // BEP 5 DHT Nodes (`nodes`)
  const dhtNodes: TorrentDhtNode[] = [];
  const rawNodes = asList(root.get("nodes"));
  if (rawNodes) {
    for (const item of rawNodes) {
      const pair = asList(item);
      if (pair && pair.length >= 2) {
        const host = asString(pair[0]);
        const port = asNumber(pair[1]);
        if (host && port !== undefined) {
          dhtNodes.push({ host, port });
        }
      }
    }
  }

  // BEP 38 Similar & Collections
  const similar: string[] = [];
  const rawSimilar = asList(info.get("similar"));
  if (rawSimilar) {
    for (const item of rawSimilar) {
      const b = asBytes(item);
      if (b) similar.push(bytesToHex(b).toLowerCase());
    }
  }
  const collections: string[] = [];
  const rawCollections = asList(info.get("collections"));
  if (rawCollections) {
    for (const item of rawCollections) {
      const s = asString(item);
      if (s) collections.push(s);
    }
  }

  // BEP 30 Legacy Merkle root hash
  const rootHashBytes = asBytes(info.get("root hash"));
  const legacyRootHash = rootHashBytes ? bytesToHex(rootHashBytes).toLowerCase() : undefined;

  // SSL cert
  const hasSslCert = info.has("ssl-cert");

  // Detected BEPs
  const detectedBeps: DetectedBep[] = [];
  if (version === "v1" || version === "hybrid") {
    detectedBeps.push({ id: "bep-3", code: "BEP 3", name: "BitTorrent v1" });
  }
  if (version === "v2" || version === "hybrid") {
    detectedBeps.push({
      id: "bep-52",
      code: "BEP 52",
      name: version === "hybrid" ? "BitTorrent v2 (Hybrid)" : "BitTorrent v2",
    });
  }
  if (announceList.length > 0) {
    detectedBeps.push({
      id: "bep-12",
      code: "BEP 12",
      name: "Multitracker",
      detail: `${announceList.length} tier(s)`,
    });
  }
  if (isPrivate) {
    detectedBeps.push({ id: "bep-27", code: "BEP 27", name: "Private Torrent" });
  }
  if (urlList.length > 0) {
    detectedBeps.push({
      id: "bep-19",
      code: "BEP 19",
      name: "WebSeed",
      detail: `${urlList.length} URL(s)`,
    });
  }
  if (httpSeeds.length > 0) {
    detectedBeps.push({
      id: "bep-17",
      code: "BEP 17",
      name: "HTTP Seeding",
      detail: `${httpSeeds.length} URL(s)`,
    });
  }
  if (dhtNodes.length > 0) {
    detectedBeps.push({
      id: "bep-5",
      code: "BEP 5",
      name: "DHT Nodes",
      detail: `${dhtNodes.length} node(s)`,
    });
  }
  if (paddingFileCount > 0 || hasBep47Attrs) {
    detectedBeps.push({
      id: "bep-47",
      code: "BEP 47",
      name: "Padding & Attributes",
      detail: paddingFileCount > 0 ? `${paddingFileCount} pad file(s)` : undefined,
    });
  }
  if (similar.length > 0 || collections.length > 0) {
    detectedBeps.push({ id: "bep-38", code: "BEP 38", name: "Similar / Collections" });
  }
  if (legacyRootHash) {
    detectedBeps.push({ id: "bep-30", code: "BEP 30", name: "Merkle Hash (Legacy)" });
  }
  if (hasSslCert) {
    detectedBeps.push({ id: "ssl", code: "SSL", name: "SSL Torrent" });
  }

  const magnetUri = buildMagnetUri({
    name,
    infoHashV1,
    infoHashV2,
    trackers: allTrackers,
    webSeeds: urlList,
    totalSize,
    includeExtras: true,
  });

  const magnetUriShort = buildMagnetUri({
    name,
    infoHashV1,
    infoHashV2,
    includeExtras: false,
  });

  return {
    sourceFileName,
    torrentFileSize: data.byteLength,
    version,
    metaVersion,
    name,
    isMultiFile,
    infoHashV1,
    infoHashV1Base32,
    infoHashV2,
    infoHashV2Truncated,
    magnetUri,
    magnetUriShort,
    pieceLength,
    v1PieceCount,
    v2PieceLayerFiles: pieceLayerMap.size,
    v2PieceLayerHashCount,
    totalSize,
    paddingSize,
    fileCount,
    paddingFileCount,
    files,
    announce,
    announceList,
    allTrackers,
    creationDate,
    createdBy,
    comment,
    encoding,
    isPrivate,
    source,
    urlList,
    httpSeeds,
    dhtNodes,
    similar,
    collections,
    legacyRootHash,
    hasSslCert,
    detectedBeps,
    v1PiecesBytes: piecesBytes ? piecesBytes.slice() : undefined,
    v2PieceLayers: Object.keys(v2PieceLayers).length > 0 ? v2PieceLayers : undefined,
    rawStructure: summarizeBencodeForInspector(root),
  };
}

// ── Torrent Creation (v1 / v2 / hybrid) ──────────────────────────────────────

export function choosePieceLength(totalSize: number): number {
  // Power of 2, minimum 16 KiB (required by BEP 52), aiming for ~500-2000 pieces
  const MIN = 16384; // 16 KiB
  const MAX = 16 * 1024 * 1024; // 16 MiB
  if (totalSize <= 0) return MIN;

  let pieceLength = MIN;
  while (pieceLength < MAX && totalSize / pieceLength > 1500) {
    pieceLength *= 2;
  }
  return pieceLength;
}

function nextPowerOf2(n: number): number {
  if (n <= 1) return 1;
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/**
 * Compute SHA-256 of two 32-byte hashes concatenated.
 */
async function hashPair(
  sha256Hasher: Awaited<ReturnType<typeof createSHA256>>,
  left: Uint8Array,
  right: Uint8Array,
): Promise<Uint8Array> {
  sha256Hasher.init();
  sha256Hasher.update(left);
  sha256Hasher.update(right);
  return sha256Hasher.digest("binary");
}

/**
 * Precompute BEP 52 zero-subtree padding hashes:
 * pad[0] = 0x00 * 32
 * pad[h] = SHA256(pad[h-1] || pad[h-1])
 */
async function buildZeroPadHashes(
  sha256Hasher: Awaited<ReturnType<typeof createSHA256>>,
  maxDepth: number,
): Promise<Uint8Array[]> {
  const pads: Uint8Array[] = [ZERO_HASH];
  for (let i = 1; i <= maxDepth; i++) {
    pads.push(await hashPair(sha256Hasher, pads[i - 1], pads[i - 1]));
  }
  return pads;
}

/**
 * Compute Merkle root of a list of 32-byte hashes, padding with `padHash` up to `targetCount` (a power of 2).
 */
async function computeMerkleRoot(
  sha256Hasher: Awaited<ReturnType<typeof createSHA256>>,
  hashes: Uint8Array[],
  targetCount: number,
  padHash: Uint8Array,
): Promise<Uint8Array> {
  if (hashes.length === 0) return ZERO_HASH;
  if (targetCount === 1) return hashes[0];

  let level = hashes.slice();
  let curPad = padHash;
  let width = targetCount;

  while (width > 1) {
    const nextLevel: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : curPad;
      nextLevel.push(await hashPair(sha256Hasher, left, right));
    }
    level = nextLevel;
    width >>= 1;
    if (width > 1) {
      curPad = await hashPair(sha256Hasher, curPad, curPad);
    }
  }
  return level[0];
}

export interface InputTorrentFile {
  /** Relative POSIX path inside torrent, e.g. "sub/file.txt" */
  path: string;
  file: File;
}

function comparePathSegmentsUtf8(pathA: string, pathB: string): number {
  const segsA = pathA.split("/");
  const segsB = pathB.split("/");
  const len = Math.min(segsA.length, segsB.length);
  for (let i = 0; i < len; i++) {
    const cmp = compareBytes(encodeUtf8(segsA[i]), encodeUtf8(segsB[i]));
    if (cmp !== 0) return cmp;
  }
  return segsA.length - segsB.length;
}

function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const a of arrays) total += a.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

/**
 * Create a BitTorrent v1 (BEP 3), v2 (BEP 52), or Hybrid (v1 + v2) .torrent file.
 */
export async function createTorrent(
  inputFiles: InputTorrentFile[],
  options: CreateTorrentOptions,
  onProgress?: (progress: CreateTorrentProgress) => void,
): Promise<CreateTorrentResult> {
  if (inputFiles.length === 0) {
    throw new Error("At least one file is required to create a torrent");
  }

  const version = options.version;
  const needV1 = version === "v1" || version === "hybrid";
  const needV2 = version === "v2" || version === "hybrid";

  // Normalize & sort files in deterministic UTF-8 byte order (required for BEP 52 hybrid alignment)
  const sortedFiles = inputFiles
    .map((item) => ({
      path: item.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
      file: item.file,
    }))
    .filter((item) => item.path.length > 0)
    .sort((a, b) => comparePathSegmentsUtf8(a.path, b.path));

  if (sortedFiles.length === 0) {
    throw new Error("No valid files to include in torrent");
  }

  // Determine single-file vs multi-file mode
  const isSingleFile = sortedFiles.length === 1 && !sortedFiles[0].path.includes("/");
  const torrentName = (options.name.trim() || (isSingleFile ? sortedFiles[0].path : "torrent")).replace(/[/\\]/g, "_");

  const totalBytes = sortedFiles.reduce((acc, f) => acc + f.file.size, 0);
  let pieceLength = options.pieceLength > 0 ? options.pieceLength : choosePieceLength(totalBytes);

  // Enforce power-of-2 and >= 16 KiB for v2/hybrid
  if (needV2) {
    if (pieceLength < BLOCK_SIZE) pieceLength = BLOCK_SIZE;
    pieceLength = nextPowerOf2(pieceLength);
  } else if (pieceLength < 16384) {
    pieceLength = 16384;
  }

  const blocksPerPiece = pieceLength / BLOCK_SIZE;
  const pieceDepth = Math.round(Math.log2(blocksPerPiece));

  const sha1Hasher = needV1 ? await createSHA1() : null;
  const perFileSha1Hasher = options.includePerFileSha1 ? await createSHA1() : null;
  const sha256Hasher = needV2 ? await createSHA256() : null;
  const zeroPads = sha256Hasher ? await buildZeroPadHashes(sha256Hasher, Math.max(pieceDepth + 1, 2)) : [];

  // Whether we must align each file to a piece boundary in v1 (always required for multi-file hybrid; optional for multi-file v1)
  const usePaddingAlign = needV1 && !isSingleFile && (version === "hybrid" || Boolean(options.alignPiecesV1));

  // Find index of last non-empty file so we don't emit an unnecessary trailing pad file
  let lastNonEmptyIdx = -1;
  for (let i = sortedFiles.length - 1; i >= 0; i--) {
    if (sortedFiles[i].file.size > 0) {
      lastNonEmptyIdx = i;
      break;
    }
  }

  // v1 piece stream state
  const v1PieceHashes: Uint8Array[] = [];
  let v1CurrentPieceRemaining = pieceLength;
  if (sha1Hasher) sha1Hasher.init();

  function feedV1Bytes(chunk: Uint8Array) {
    if (!sha1Hasher) return;
    let offset = 0;
    while (offset < chunk.length) {
      const take = Math.min(chunk.length - offset, v1CurrentPieceRemaining);
      sha1Hasher.update(chunk.subarray(offset, offset + take));
      offset += take;
      v1CurrentPieceRemaining -= take;
      if (v1CurrentPieceRemaining === 0) {
        v1PieceHashes.push(sha1Hasher.digest("binary"));
        sha1Hasher.init();
        v1CurrentPieceRemaining = pieceLength;
      }
    }
  }

  function feedV1Zeros(count: number) {
    if (!sha1Hasher || count <= 0) return;
    const zeroBuf = new Uint8Array(Math.min(count, 65536));
    let remaining = count;
    while (remaining > 0) {
      const step = Math.min(remaining, zeroBuf.length);
      feedV1Bytes(step === zeroBuf.length ? zeroBuf : zeroBuf.subarray(0, step));
      remaining -= step;
    }
  }

  // Output structures
  const v1FilesEntries: BencodeRawDict[] = [];
  let singleFileSha1Bytes: Uint8Array | undefined;
  const fileTreeRoot = new BencodeRawDict();
  const pieceLayersDict = new BencodeRawDict();

  function insertIntoFileTree(pathSegments: string[], leafDict: BencodeRawDict) {
    let cur = fileTreeRoot;
    for (const seg of pathSegments) {
      let next = asDict(cur.get(seg));
      if (!next) {
        next = new BencodeRawDict();
        cur.set(seg, next);
      }
      cur = next;
    }
    cur.set("", leafDict);
  }

  let bytesProcessed = 0;
  let lastProgressEmit = 0;
  const READ_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MiB streaming chunks (multiple of 16 KiB)

  const emitProgress = (fileName: string, fileIndex: number, force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressEmit < 60) return;
    lastProgressEmit = now;
    const percent = totalBytes > 0 ? Math.min(99, Math.round((bytesProcessed / totalBytes) * 100)) : 99;
    onProgress({
      phase: "hashing",
      bytesProcessed,
      totalBytes,
      currentFile: fileName,
      fileIndex,
      totalFiles: sortedFiles.length,
      percent,
    });
  };

  for (let i = 0; i < sortedFiles.length; i++) {
    const item = sortedFiles[i];
    const file = item.file;
    const fileSize = file.size;

    emitProgress(item.path, i, true);

    if (perFileSha1Hasher) perFileSha1Hasher.init();

    // v2 per-file Merkle state
    const pieceLayerHashes: Uint8Array[] = [];
    const currentPieceBlockHashes: Uint8Array[] = [];
    let blockCarry: Uint8Array = new Uint8Array(0);

    let fileOffset = 0;
    while (fileOffset < fileSize) {
      const end = Math.min(fileOffset + READ_CHUNK_SIZE, fileSize);
      const ab = await file.slice(fileOffset, end).arrayBuffer();
      const chunk = new Uint8Array(ab);
      fileOffset = end;

      if (needV1) {
        feedV1Bytes(chunk);
      }
      if (perFileSha1Hasher) {
        perFileSha1Hasher.update(chunk);
      }

      if (needV2 && sha256Hasher) {
        let dataToProcess: Uint8Array = chunk;
        if (blockCarry.length > 0) {
          dataToProcess = concatUint8Arrays([blockCarry, chunk]);
          blockCarry = new Uint8Array(0);
        }

        let pos = 0;
        while (pos + BLOCK_SIZE <= dataToProcess.length) {
          sha256Hasher.init();
          sha256Hasher.update(dataToProcess.subarray(pos, pos + BLOCK_SIZE));
          currentPieceBlockHashes.push(sha256Hasher.digest("binary"));
          pos += BLOCK_SIZE;

          if (currentPieceBlockHashes.length === blocksPerPiece) {
            const pieceRoot = await computeMerkleRoot(
              sha256Hasher,
              currentPieceBlockHashes,
              blocksPerPiece,
              ZERO_HASH,
            );
            pieceLayerHashes.push(pieceRoot);
            currentPieceBlockHashes.length = 0;
          }
        }

        if (pos < dataToProcess.length) {
          blockCarry = dataToProcess.slice(pos);
        }
      }

      bytesProcessed += chunk.length;
      emitProgress(item.path, i);
    }

    // Finalize per-file SHA-1
    const fileSha1Bytes = perFileSha1Hasher ? perFileSha1Hasher.digest("binary") : undefined;
    if (isSingleFile && fileSha1Bytes) {
      singleFileSha1Bytes = fileSha1Bytes;
    }

    // Finalize v2 Merkle tree for this file
    let piecesRoot: Uint8Array | undefined;
    if (needV2 && sha256Hasher && fileSize > 0) {
      if (blockCarry.length > 0) {
        sha256Hasher.init();
        sha256Hasher.update(blockCarry);
        currentPieceBlockHashes.push(sha256Hasher.digest("binary"));
        blockCarry = new Uint8Array(0);
      }

      if (fileSize <= pieceLength) {
        // BEP 52: files <= piece_length are padded only to next power of 2 of 16 KiB blocks,
        // and do NOT have an entry in top-level `piece layers`.
        const targetLeaves = nextPowerOf2(currentPieceBlockHashes.length);
        piecesRoot = await computeMerkleRoot(
          sha256Hasher,
          currentPieceBlockHashes,
          targetLeaves,
          ZERO_HASH,
        );
      } else {
        // File > pieceLength: flush remaining blocks into final piece subtree (padded to blocksPerPiece)
        if (currentPieceBlockHashes.length > 0) {
          const finalPieceRoot = await computeMerkleRoot(
            sha256Hasher,
            currentPieceBlockHashes,
            blocksPerPiece,
            ZERO_HASH,
          );
          pieceLayerHashes.push(finalPieceRoot);
          currentPieceBlockHashes.length = 0;
        }
        // Compute pieces root from piece layer hashes, padded to next power of 2 with zeroPads[pieceDepth]
        const targetPieces = nextPowerOf2(pieceLayerHashes.length);
        piecesRoot = await computeMerkleRoot(
          sha256Hasher,
          pieceLayerHashes,
          targetPieces,
          zeroPads[pieceDepth],
        );
        // Add to top-level `piece layers`
        pieceLayersDict.set(piecesRoot, concatUint8Arrays(pieceLayerHashes));
      }
    }

    // Populate v2 `file tree`
    if (needV2) {
      const leafDict = new BencodeRawDict();
      leafDict.set("length", fileSize);
      if (piecesRoot) {
        leafDict.set("pieces root", piecesRoot);
      }
      const treePath = isSingleFile ? [torrentName] : item.path.split("/");
      insertIntoFileTree(treePath, leafDict);
    }

    // Populate v1 `files` entry (if multi-file)
    if (needV1 && !isSingleFile) {
      const fDict = new BencodeRawDict();
      fDict.set("length", fileSize);
      fDict.set(
        "path",
        item.path.split("/").map((seg) => encodeUtf8(seg)),
      );
      if (fileSha1Bytes) {
        fDict.set("sha1", fileSha1Bytes);
      }
      v1FilesEntries.push(fDict);

      // Insert BEP 47 padding file if needed for alignment
      if (usePaddingAlign && fileSize > 0 && i < lastNonEmptyIdx) {
        const rem = fileSize % pieceLength;
        if (rem !== 0) {
          const padLen = pieceLength - rem;
          feedV1Zeros(padLen);
          const padDict = new BencodeRawDict();
          padDict.set("attr", encodeUtf8("p"));
          padDict.set("length", padLen);
          padDict.set("path", [encodeUtf8(".pad"), encodeUtf8(String(padLen))]);
          v1FilesEntries.push(padDict);
        }
      }
    }
  }

  // Flush final partial v1 piece
  if (needV1 && sha1Hasher && v1CurrentPieceRemaining < pieceLength) {
    v1PieceHashes.push(sha1Hasher.digest("binary"));
  }

  if (onProgress) {
    onProgress({
      phase: "encoding",
      bytesProcessed: totalBytes,
      totalBytes,
      currentFile: "",
      fileIndex: sortedFiles.length,
      totalFiles: sortedFiles.length,
      percent: 99,
    });
  }

  // Assemble `info` dictionary
  const infoDict = new BencodeRawDict();
  infoDict.set("name", encodeUtf8(torrentName));
  infoDict.set("piece length", pieceLength);

  if (needV1) {
    infoDict.set("pieces", concatUint8Arrays(v1PieceHashes));
    if (isSingleFile) {
      infoDict.set("length", sortedFiles[0].file.size);
      if (singleFileSha1Bytes) {
        infoDict.set("sha1", singleFileSha1Bytes);
      }
    } else {
      infoDict.set("files", v1FilesEntries);
    }
  }

  if (needV2) {
    infoDict.set("meta version", 2);
    infoDict.set("file tree", fileTreeRoot);
  }

  if (options.isPrivate) {
    infoDict.set("private", 1);
  }

  if (options.source?.trim()) {
    infoDict.set("source", encodeUtf8(options.source.trim()));
  }

  if (options.collections && options.collections.length > 0) {
    const cleanCols = options.collections.map((c) => c.trim()).filter(Boolean);
    if (cleanCols.length > 0) {
      infoDict.set(
        "collections",
        cleanCols.map((c) => encodeUtf8(c)),
      );
    }
  }

  // Compute info hashes on canonical bencoded `info`
  const infoBytes = encodeBencode(infoDict);
  const infoHashV1 = needV1 ? (await sha1(infoBytes)).toLowerCase() : undefined;
  const infoHashV2 = needV2 ? (await sha256(infoBytes)).toLowerCase() : undefined;

  // Assemble root dictionary
  const rootDict = new BencodeRawDict();

  // Trackers (BEP 3 + BEP 12)
  const cleanTiers = options.announceList
    .map((tier) => tier.map((u) => u.trim()).filter(Boolean))
    .filter((tier) => tier.length > 0);

  const primaryAnnounce = options.announce?.trim() || cleanTiers[0]?.[0] || "";
  if (primaryAnnounce) {
    rootDict.set("announce", encodeUtf8(primaryAnnounce));
  }
  if (cleanTiers.length > 1 || (cleanTiers.length === 1 && cleanTiers[0].length > 1)) {
    rootDict.set(
      "announce-list",
      cleanTiers.map((tier) => tier.map((u) => encodeUtf8(u))),
    );
  } else if (cleanTiers.length === 1 && cleanTiers[0].length === 1 && cleanTiers[0][0] !== primaryAnnounce) {
    rootDict.set(
      "announce-list",
      [[encodeUtf8(primaryAnnounce)], [encodeUtf8(cleanTiers[0][0])]],
    );
  }

  if (options.comment?.trim()) {
    rootDict.set("comment", encodeUtf8(options.comment.trim()));
  }
  if (options.createdBy?.trim()) {
    rootDict.set("created by", encodeUtf8(options.createdBy.trim()));
  }
  if (options.includeCreationDate) {
    rootDict.set("creation date", Math.floor(Date.now() / 1000));
  }

  // BEP 19 WebSeeds (`url-list`)
  const cleanWebSeeds = options.urlList.map((u) => u.trim()).filter(Boolean);
  if (cleanWebSeeds.length === 1) {
    rootDict.set("url-list", encodeUtf8(cleanWebSeeds[0]));
  } else if (cleanWebSeeds.length > 1) {
    rootDict.set(
      "url-list",
      cleanWebSeeds.map((u) => encodeUtf8(u)),
    );
  }

  // BEP 17 HTTP Seeds (`httpseeds`)
  const cleanHttpSeeds = options.httpSeeds.map((u) => u.trim()).filter(Boolean);
  if (cleanHttpSeeds.length > 0) {
    rootDict.set(
      "httpseeds",
      cleanHttpSeeds.map((u) => encodeUtf8(u)),
    );
  }

  // BEP 5 DHT Nodes (only when not private)
  if (!options.isPrivate && options.dhtNodes.length > 0) {
    const validNodes = options.dhtNodes.filter((n) => n.host.trim() && n.port > 0 && n.port <= 65535);
    if (validNodes.length > 0) {
      rootDict.set(
        "nodes",
        validNodes.map((n) => [encodeUtf8(n.host.trim()), Math.trunc(n.port)]),
      );
    }
  }

  rootDict.set("info", infoDict);

  if (needV2) {
    // BEP 52 requires `piece layers` dictionary at root (even if empty when all files <= piece_length)
    rootDict.set("piece layers", pieceLayersDict);
  }

  const encodedTorrent = encodeBencode(rootDict);
  const fileName = torrentName.toLowerCase().endsWith(".torrent") ? torrentName : `${torrentName}.torrent`;

  const allTrackers = [
    ...(primaryAnnounce ? [primaryAnnounce] : []),
    ...cleanTiers.flat(),
  ];

  const magnetUri = buildMagnetUri({
    name: torrentName,
    infoHashV1,
    infoHashV2,
    trackers: allTrackers,
    webSeeds: cleanWebSeeds,
    totalSize: totalBytes,
    includeExtras: true,
  });

  if (onProgress) {
    onProgress({
      phase: "encoding",
      bytesProcessed: totalBytes,
      totalBytes,
      currentFile: "",
      fileIndex: sortedFiles.length,
      totalFiles: sortedFiles.length,
      percent: 100,
    });
  }

  return {
    fileName,
    data: encodedTorrent,
    version,
    pieceLength,
    totalSize: totalBytes,
    fileCount: sortedFiles.length,
    infoHashV1,
    infoHashV2,
    magnetUri,
  };
}

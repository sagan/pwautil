import { createSHA1, createSHA256 } from "hash-wasm";
import { bytesEqual, bytesToHex } from "./bencode";
import type { InputTorrentFile } from "./torrent-engine";
import type {
  CompareFileItem,
  CompareTorrentResult,
  ParsedTorrent,
  TorrentFileItem,
  VerifyExtraFile,
  VerifyFileResult,
  VerifyTorrentOptions,
  VerifyTorrentProgress,
  VerifyTorrentResult,
} from "./torrent-types";

const BLOCK_SIZE = 16384; // 16 KiB
const ZERO_HASH = new Uint8Array(32);
const READ_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MiB

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function nextPowerOf2(n: number): number {
  if (n <= 1) return 1;
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function concatTwo(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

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

// ── Feature 2: Compare Two Torrents ──────────────────────────────────────────

/**
 * Compare two parsed .torrent files by their content file list (path & size),
 * ignoring BEP 47 padding files and ignoring piece length / piece hash / tracker / version differences.
 */
export function compareTorrents(a: ParsedTorrent, b: ParsedTorrent): CompareTorrentResult {
  const mapA = new Map<string, number>();
  const mapB = new Map<string, number>();

  for (const f of a.files) {
    if (f.isPadding) continue;
    mapA.set(normalizePath(f.path), f.length);
  }
  for (const f of b.files) {
    if (f.isPadding) continue;
    mapB.set(normalizePath(f.path), f.length);
  }

  const allPaths = [...new Set([...mapA.keys(), ...mapB.keys()])].sort((x, y) =>
    x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }),
  );

  let sameCount = 0;
  let sizeDiffCount = 0;
  let onlyACount = 0;
  let onlyBCount = 0;
  const items: CompareFileItem[] = [];

  for (const path of allPaths) {
    const hasA = mapA.has(path);
    const hasB = mapB.has(path);
    const sizeA = mapA.get(path);
    const sizeB = mapB.get(path);

    if (hasA && hasB) {
      if (sizeA === sizeB) {
        sameCount++;
        items.push({ path, status: "same", sizeA, sizeB, sizeDiff: 0 });
      } else {
        sizeDiffCount++;
        items.push({
          path,
          status: "size_diff",
          sizeA,
          sizeB,
          sizeDiff: (sizeB ?? 0) - (sizeA ?? 0),
        });
      }
    } else if (hasA) {
      onlyACount++;
      items.push({ path, status: "only_a", sizeA });
    } else {
      onlyBCount++;
      items.push({ path, status: "only_b", sizeB });
    }
  }

  return {
    identicalContent: sizeDiffCount === 0 && onlyACount === 0 && onlyBCount === 0,
    sameCount,
    sizeDiffCount,
    onlyACount,
    onlyBCount,
    totalSizeA: a.totalSize,
    totalSizeB: b.totalSize,
    items,
  };
}

// ── Feature 1: Verify Torrent Against Local Disk Files ───────────────────────

function matchLocalFiles(
  torrent: ParsedTorrent,
  localFiles: InputTorrentFile[],
): { matchedMap: Map<string, File>; extraFiles: VerifyExtraFile[]; strippedPrefix?: string } {
  const expectedPaths = new Set(
    torrent.files.filter((f) => !f.isPadding).map((f) => normalizePath(f.path)),
  );

  const normalized = localFiles
    .map((item) => ({ path: normalizePath(item.path), file: item.file }))
    .filter((item) => item.path.length > 0);

  // Check if all local files share a single top-level directory prefix (e.g. user picked the torrent's root folder)
  let commonTopDir: string | undefined;
  if (normalized.length > 0 && normalized.every((i) => i.path.includes("/"))) {
    const firstTop = normalized[0].path.slice(0, normalized[0].path.indexOf("/"));
    if (normalized.every((i) => i.path.startsWith(firstTop + "/"))) {
      commonTopDir = firstTop;
    }
  }

  let useStripped = false;
  if (commonTopDir) {
    let rawMatches = 0;
    let strippedMatches = 0;
    const prefixLen = commonTopDir.length + 1;
    for (const item of normalized) {
      if (expectedPaths.has(item.path)) rawMatches++;
      if (expectedPaths.has(item.path.slice(prefixLen))) strippedMatches++;
    }
    if (strippedMatches > rawMatches || (strippedMatches > 0 && strippedMatches === rawMatches && commonTopDir === torrent.name)) {
      useStripped = true;
    }
  }

  const strippedPrefix = useStripped ? commonTopDir : undefined;
  const prefixLen = strippedPrefix ? strippedPrefix.length + 1 : 0;

  const matchedMap = new Map<string, File>();
  const extraFiles: VerifyExtraFile[] = [];

  for (const item of normalized) {
    const relPath = strippedPrefix ? item.path.slice(prefixLen) : item.path;
    if (expectedPaths.has(relPath) && !matchedMap.has(relPath)) {
      matchedMap.set(relPath, item.file);
    } else {
      extraFiles.push({ path: relPath, size: item.file.size });
    }
  }

  extraFiles.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }));

  return { matchedMap, extraFiles, strippedPrefix };
}

/**
 * Hash a single BEP 52 v2 piece subtree of `localFile` at `pieceIndex`.
 */
async function hashV2Piece(
  sha256Hasher: Awaited<ReturnType<typeof createSHA256>>,
  localFile: File,
  pieceIndex: number,
  pieceLength: number,
  blocksPerPiece: number,
  onBytes: (n: number) => void,
): Promise<Uint8Array> {
  const start = pieceIndex * pieceLength;
  const end = Math.min(start + pieceLength, localFile.size);
  const blockHashes: Uint8Array[] = [];
  let carry: Uint8Array = new Uint8Array(0);

  let offset = start;
  while (offset < end) {
    const stepEnd = Math.min(offset + READ_CHUNK_SIZE, end);
    const chunk = new Uint8Array(await localFile.slice(offset, stepEnd).arrayBuffer());
    offset = stepEnd;
    onBytes(chunk.length);

    let data: Uint8Array = chunk;
    if (carry.length > 0) {
      data = concatTwo(carry, chunk);
      carry = new Uint8Array(0);
    }

    let pos = 0;
    while (pos + BLOCK_SIZE <= data.length) {
      sha256Hasher.init();
      sha256Hasher.update(data.subarray(pos, pos + BLOCK_SIZE));
      blockHashes.push(sha256Hasher.digest("binary"));
      pos += BLOCK_SIZE;
    }
    if (pos < data.length) {
      carry = data.slice(pos);
    }
  }

  if (carry.length > 0) {
    sha256Hasher.init();
    sha256Hasher.update(carry);
    blockHashes.push(sha256Hasher.digest("binary"));
  }

  return computeMerkleRoot(sha256Hasher, blockHashes, blocksPerPiece, ZERO_HASH);
}

/**
 * Compute full BEP 52 Merkle `pieces root` for a single file.
 */
async function computeV2FileRoot(
  sha256Hasher: Awaited<ReturnType<typeof createSHA256>>,
  localFile: File,
  pieceLength: number,
  blocksPerPiece: number,
  zeroPads: Uint8Array[],
  pieceDepth: number,
  onBytes: (n: number) => void,
): Promise<Uint8Array> {
  const fileSize = localFile.size;
  const pieceLayerHashes: Uint8Array[] = [];
  const currentPieceBlocks: Uint8Array[] = [];
  let carry: Uint8Array = new Uint8Array(0);

  let offset = 0;
  while (offset < fileSize) {
    const stepEnd = Math.min(offset + READ_CHUNK_SIZE, fileSize);
    const chunk = new Uint8Array(await localFile.slice(offset, stepEnd).arrayBuffer());
    offset = stepEnd;
    onBytes(chunk.length);

    let data: Uint8Array = chunk;
    if (carry.length > 0) {
      data = concatTwo(carry, chunk);
      carry = new Uint8Array(0);
    }

    let pos = 0;
    while (pos + BLOCK_SIZE <= data.length) {
      sha256Hasher.init();
      sha256Hasher.update(data.subarray(pos, pos + BLOCK_SIZE));
      currentPieceBlocks.push(sha256Hasher.digest("binary"));
      pos += BLOCK_SIZE;

      if (fileSize > pieceLength && currentPieceBlocks.length === blocksPerPiece) {
        pieceLayerHashes.push(
          await computeMerkleRoot(sha256Hasher, currentPieceBlocks, blocksPerPiece, ZERO_HASH),
        );
        currentPieceBlocks.length = 0;
      }
    }
    if (pos < data.length) {
      carry = data.slice(pos);
    }
  }

  if (carry.length > 0) {
    sha256Hasher.init();
    sha256Hasher.update(carry);
    currentPieceBlocks.push(sha256Hasher.digest("binary"));
  }

  if (fileSize <= pieceLength) {
    const targetLeaves = nextPowerOf2(currentPieceBlocks.length);
    return computeMerkleRoot(sha256Hasher, currentPieceBlocks, targetLeaves, ZERO_HASH);
  }

  if (currentPieceBlocks.length > 0) {
    pieceLayerHashes.push(
      await computeMerkleRoot(sha256Hasher, currentPieceBlocks, blocksPerPiece, ZERO_HASH),
    );
  }
  const targetPieces = nextPowerOf2(pieceLayerHashes.length);
  return computeMerkleRoot(sha256Hasher, pieceLayerHashes, targetPieces, zeroPads[pieceDepth]);
}

/**
 * Verify local files/folder against a parsed .torrent file.
 */
export async function verifyTorrent(
  torrent: ParsedTorrent,
  localFiles: InputTorrentFile[],
  options: VerifyTorrentOptions,
  onProgress?: (progress: VerifyTorrentProgress) => void,
): Promise<VerifyTorrentResult> {
  const emitProgress = (
    phase: VerifyTorrentProgress["phase"],
    bytesProcessed: number,
    totalBytes: number,
    currentFile: string,
  ) => {
    if (!onProgress) return;
    const percent =
      totalBytes > 0 ? Math.min(99, Math.round((bytesProcessed / totalBytes) * 100)) : phase === "hashing" ? 99 : 0;
    onProgress({ phase, bytesProcessed, totalBytes, currentFile, percent });
  };

  emitProgress("matching", 0, 1, "");

  const { matchedMap, extraFiles, strippedPrefix } = matchLocalFiles(torrent, localFiles);
  const realTorrentFiles = torrent.files.filter((f) => !f.isPadding);
  const pieceLength = torrent.pieceLength || 16384;

  // Step 1: Metadata check (path & size)
  const fileResults: VerifyFileResult[] = realTorrentFiles.map((tf) => {
    const path = normalizePath(tf.path);
    const localFile = matchedMap.get(path);
    const totalPieces = tf.length > 0 ? Math.ceil(tf.length / pieceLength) : 0;

    if (!localFile) {
      return {
        path,
        expectedSize: tf.length,
        status: "missing",
        checkedPieces: 0,
        failedPieces: 0,
        totalPieces,
      };
    }

    if (localFile.size !== tf.length) {
      return {
        path,
        expectedSize: tf.length,
        actualSize: localFile.size,
        status: "size_mismatch",
        checkedPieces: 0,
        failedPieces: 0,
        totalPieces,
      };
    }

    return {
      path,
      expectedSize: tf.length,
      actualSize: localFile.size,
      status: "matched",
      checkedPieces: 0,
      failedPieces: 0,
      totalPieces,
    };
  });

  // If metadata-only mode, we're done!
  if (options.mode === "metadata") {
    return finalizeResult("metadata", undefined, fileResults, extraFiles, strippedPrefix);
  }

  // Step 2: Hash verification ("quick" or "full")
  const canUseV2 =
    (torrent.version === "v2" || torrent.version === "hybrid") &&
    realTorrentFiles.every((f) => f.length === 0 || Boolean(f.piecesRoot));

  const quickSampleBytes = Math.max(options.quickSampleBytes || pieceLength, pieceLength);

  if (canUseV2) {
    const sha256Hasher = await createSHA256();
    const blocksPerPiece = Math.max(1, pieceLength / BLOCK_SIZE);
    const pieceDepth = Math.round(Math.log2(blocksPerPiece));
    const zeroPads = await buildZeroPadHashes(sha256Hasher, Math.max(pieceDepth + 1, 2));

    // Estimate total bytes to hash for progress bar
    let totalBytesToHash = 0;
    const plan: Array<{
      idx: number;
      tf: TorrentFileItem;
      localFile: File;
      pieceIndices?: number[]; // undefined => full Merkle root
    }> = [];

    for (let i = 0; i < realTorrentFiles.length; i++) {
      const res = fileResults[i];
      if (res.status !== "matched" || res.expectedSize === 0) continue;
      const tf = realTorrentFiles[i];
      const localFile = matchedMap.get(res.path)!;
      const totalPieces = Math.ceil(tf.length / pieceLength);
      const layers = tf.piecesRoot ? torrent.v2PieceLayers?.[tf.piecesRoot] : undefined;

      if (options.mode === "quick" && tf.length > pieceLength && layers && layers.length >= totalPieces * 32) {
        const samplePieces = Math.max(1, Math.ceil(quickSampleBytes / pieceLength));
        if (samplePieces * 2 >= totalPieces) {
          plan.push({ idx: i, tf, localFile });
          totalBytesToHash += tf.length;
        } else {
          const indices: number[] = [];
          for (let p = 0; p < samplePieces; p++) indices.push(p);
          for (let p = totalPieces - samplePieces; p < totalPieces; p++) indices.push(p);
          plan.push({ idx: i, tf, localFile, pieceIndices: indices });
          for (const p of indices) {
            const pStart = p * pieceLength;
            totalBytesToHash += Math.min(pieceLength, tf.length - pStart);
          }
        }
      } else {
        plan.push({ idx: i, tf, localFile });
        totalBytesToHash += tf.length;
      }
    }

    let bytesProcessed = 0;
    let lastEmit = 0;
    const bumpBytes = (n: number, fileName: string) => {
      bytesProcessed += n;
      const now = Date.now();
      if (now - lastEmit >= 50) {
        lastEmit = now;
        emitProgress("hashing", bytesProcessed, totalBytesToHash, fileName);
      }
    };

    for (const job of plan) {
      const res = fileResults[job.idx];
      emitProgress("hashing", bytesProcessed, totalBytesToHash, res.path);

      if (job.pieceIndices) {
        const layers = torrent.v2PieceLayers![job.tf.piecesRoot!];
        let failed = 0;
        for (const p of job.pieceIndices) {
          const actual = await hashV2Piece(
            sha256Hasher,
            job.localFile,
            p,
            pieceLength,
            blocksPerPiece,
            (n) => bumpBytes(n, res.path),
          );
          const expected = layers.subarray(p * 32, (p + 1) * 32);
          if (!bytesEqual(actual, expected)) {
            failed++;
          }
        }
        res.checkedPieces = job.pieceIndices.length;
        res.failedPieces = failed;
        if (failed > 0) {
          res.status = "hash_mismatch";
        }
      } else {
        const actualRoot = await computeV2FileRoot(
          sha256Hasher,
          job.localFile,
          pieceLength,
          blocksPerPiece,
          zeroPads,
          pieceDepth,
          (n) => bumpBytes(n, res.path),
        );
        const totalPieces = Math.ceil(job.tf.length / pieceLength);
        res.checkedPieces = totalPieces;
        if (bytesToHex(actualRoot) !== job.tf.piecesRoot) {
          res.failedPieces = totalPieces;
          res.status = "hash_mismatch";
        }
      }
    }

    return finalizeResult(options.mode, "v2-sha256", fileResults, extraFiles, strippedPrefix);
  }

  // Fallback / Pure v1 SHA-1 verification
  if (!torrent.v1PiecesBytes || torrent.v1PiecesBytes.length === 0) {
    throw new Error("Torrent does not contain verifiable piece hashes");
  }

  const sha1Hasher = await createSHA1();

  // Build full v1 stream segments (including BEP 47 padding files)
  interface V1Segment {
    start: number;
    end: number;
    isPadding: boolean;
    localFile?: File;
    sizeOk: boolean;
  }

  const segments: V1Segment[] = [];
  let streamEnd = 0;
  for (const tf of torrent.files) {
    const start = tf.offset ?? streamEnd;
    const end = start + tf.length;
    if (end > streamEnd) streamEnd = end;
    if (tf.length === 0) continue;

    if (tf.isPadding) {
      segments.push({ start, end, isPadding: true, sizeOk: true });
    } else {
      const path = normalizePath(tf.path);
      const localFile = matchedMap.get(path);
      segments.push({
        start,
        end,
        isPadding: false,
        localFile,
        sizeOk: Boolean(localFile && localFile.size === tf.length),
      });
    }
  }

  // Determine which piece indices each matched file needs checked
  const fileTargetPieces = new Map<number, number[]>();
  const uniquePieces = new Set<number>();

  for (let i = 0; i < realTorrentFiles.length; i++) {
    const res = fileResults[i];
    if (res.status !== "matched" || res.expectedSize === 0) continue;
    const tf = realTorrentFiles[i];
    const start = tf.offset ?? 0;
    const end = start + tf.length;
    const firstPiece = Math.floor(start / pieceLength);
    const lastPiece = Math.floor((end - 1) / pieceLength);

    const piecesForFile: number[] = [];
    if (options.mode === "full") {
      for (let p = firstPiece; p <= lastPiece; p++) {
        piecesForFile.push(p);
        uniquePieces.add(p);
      }
    } else {
      // Quick mode: head N bytes (>= 1 piece) + tail N bytes (>= 1 piece)
      const headEnd = Math.min(end, start + quickSampleBytes);
      const headLast = Math.floor((headEnd - 1) / pieceLength);
      const tailStart = Math.max(start, end - quickSampleBytes);
      const tailFirst = Math.floor(tailStart / pieceLength);

      const pSet = new Set<number>();
      for (let p = firstPiece; p <= headLast; p++) pSet.add(p);
      for (let p = tailFirst; p <= lastPiece; p++) pSet.add(p);
      for (const p of [...pSet].sort((a, b) => a - b)) {
        piecesForFile.push(p);
        uniquePieces.add(p);
      }
    }
    fileTargetPieces.set(i, piecesForFile);
  }

  const sortedPieces = [...uniquePieces].sort((a, b) => a - b);
  let totalBytesToHash = 0;
  for (const p of sortedPieces) {
    const pStart = p * pieceLength;
    totalBytesToHash += Math.min(pieceLength, streamEnd - pStart);
  }

  const pieceOutcome = new Map<number, "pass" | "fail" | "unverifiable">();
  let bytesProcessed = 0;
  let lastEmit = 0;
  const zeroBuf = new Uint8Array(65536);

  for (const p of sortedPieces) {
    const pStart = p * pieceLength;
    const pEnd = Math.min(pStart + pieceLength, streamEnd);
    const expectedHash = torrent.v1PiecesBytes.subarray(p * 20, (p + 1) * 20);
    if (expectedHash.length < 20) {
      pieceOutcome.set(p, "unverifiable");
      continue;
    }

    // Find overlapping segments
    const overlapping = segments.filter((s) => s.end > pStart && s.start < pEnd);
    if (overlapping.some((s) => !s.sizeOk)) {
      pieceOutcome.set(p, "unverifiable");
      bytesProcessed += pEnd - pStart;
      continue;
    }

    sha1Hasher.init();
    for (const seg of overlapping) {
      const sliceStart = Math.max(pStart, seg.start);
      const sliceEnd = Math.min(pEnd, seg.end);
      const sliceLen = sliceEnd - sliceStart;

      if (seg.isPadding) {
        let rem = sliceLen;
        while (rem > 0) {
          const step = Math.min(rem, zeroBuf.length);
          sha1Hasher.update(step === zeroBuf.length ? zeroBuf : zeroBuf.subarray(0, step));
          rem -= step;
        }
        bytesProcessed += sliceLen;
      } else if (seg.localFile) {
        const localStart = sliceStart - seg.start;
        let offset = localStart;
        const localEnd = localStart + sliceLen;
        while (offset < localEnd) {
          const stepEnd = Math.min(offset + READ_CHUNK_SIZE, localEnd);
          const chunk = new Uint8Array(await seg.localFile.slice(offset, stepEnd).arrayBuffer());
          sha1Hasher.update(chunk);
          offset = stepEnd;
          bytesProcessed += chunk.length;
          const now = Date.now();
          if (now - lastEmit >= 50) {
            lastEmit = now;
            emitProgress("hashing", bytesProcessed, totalBytesToHash, seg.localFile.name);
          }
        }
      }
    }

    const actualHash = sha1Hasher.digest("binary");
    pieceOutcome.set(p, bytesEqual(actualHash, expectedHash) ? "pass" : "fail");
  }

  // Aggregate per-file outcomes
  for (const [idx, pieces] of fileTargetPieces.entries()) {
    const res = fileResults[idx];
    let checked = 0;
    let failed = 0;
    let unverifiable = 0;
    for (const p of pieces) {
      const out = pieceOutcome.get(p);
      if (out === "pass") checked++;
      else if (out === "fail") {
        checked++;
        failed++;
      } else {
        unverifiable++;
      }
    }
    res.checkedPieces = checked;
    res.failedPieces = failed;
    if (failed > 0) {
      res.status = "hash_mismatch";
    } else if (unverifiable > 0) {
      res.status = "partial";
      res.note = `${unverifiable} boundary piece(s) skipped due to missing/mismatched adjacent file`;
    }
  }

  return finalizeResult(options.mode, "v1-sha1", fileResults, extraFiles, strippedPrefix);
}

function finalizeResult(
  mode: VerifyTorrentResult["mode"],
  hashAlgorithm: VerifyTorrentResult["hashAlgorithm"],
  files: VerifyFileResult[],
  extraFiles: VerifyExtraFile[],
  strippedPrefix?: string,
): VerifyTorrentResult {
  let matchedCount = 0;
  let sizeMismatchCount = 0;
  let hashMismatchCount = 0;
  let missingCount = 0;
  let partialCount = 0;

  for (const f of files) {
    if (f.status === "matched") matchedCount++;
    else if (f.status === "size_mismatch") sizeMismatchCount++;
    else if (f.status === "hash_mismatch") hashMismatchCount++;
    else if (f.status === "missing") missingCount++;
    else if (f.status === "partial") partialCount++;
  }

  return {
    mode,
    hashAlgorithm,
    passed: sizeMismatchCount === 0 && hashMismatchCount === 0 && missingCount === 0 && partialCount === 0,
    totalTorrentFiles: files.length,
    matchedCount,
    sizeMismatchCount,
    hashMismatchCount,
    missingCount,
    partialCount,
    extraFiles,
    files,
    strippedPrefix,
  };
}

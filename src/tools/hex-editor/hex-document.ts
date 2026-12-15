/**
 * In-memory Piece Table document model backed by an immutable File / Blob.
 *
 * - Original File/Blob bytes are never loaded wholly into RAM; they are paged
 *   on demand via Blob.slice() through a bounded LRU cache.
 * - All edits (overwrites, insertions, deletions) live purely in memory as
 *   compact Uint8Array edit pieces.
 * - Export constructs a Blob from originalBlob.slice() + edit Uint8Arrays,
 *   requiring almost zero extra memory even for multi-GB files.
 */

export interface OriginalPiece {
  readonly source: "original";
  readonly start: number;
  readonly length: number;
}

export interface EditPiece {
  readonly source: "edit";
  readonly data: Uint8Array;
  readonly start: number;
  readonly length: number;
}

export type Piece = OriginalPiece | EditPiece;

export interface ReadResult {
  data: Uint8Array;
  /** 1 if byte comes from an in-memory edit piece, 0 if original unmodified byte */
  modified: Uint8Array;
}

export interface HexPatternByte {
  value: number;
  mask: number;
}

export interface SearchMatch {
  offset: number;
  length: number;
}

export interface SearchResult {
  matches: SearchMatch[];
  truncated: boolean;
  cancelled: boolean;
}

interface HistoryEntry {
  pieces: Piece[];
  totalLength: number;
  cursorOffset: number;
  coalesceKey?: string;
}

const PAGE_SIZE = 64 * 1024; // 64 KB
const MAX_CACHED_PAGES = 64; // ~4 MB max cache
const MAX_HISTORY = 200;
const SEARCH_CHUNK_SIZE = 1024 * 1024; // 1 MB
const MAX_SEARCH_MATCHES = 10_000;

export class HexDocument {
  readonly originalBlob: Blob;
  readonly fileName: string;
  readonly originalSize: number;

  private pieces: Piece[] = [];
  private _length = 0;
  private _revision = 0;

  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  // LRU page cache for originalBlob (Map preserves insertion order)
  private pageCache = new Map<number, Uint8Array>();
  private inflightPages = new Map<number, Promise<Uint8Array>>();

  constructor(source: Blob | Uint8Array, fileName: string) {
    this.fileName = fileName;
    if (source instanceof Blob) {
      this.originalBlob = source;
      this.originalSize = source.size;
      if (source.size > 0) {
        this.pieces = [{ source: "original", start: 0, length: source.size }];
      }
      this._length = source.size;
    } else {
      const copy = new Uint8Array(source);
      this.originalBlob = new Blob([copy]);
      this.originalSize = copy.byteLength;
      if (copy.byteLength > 0) {
        this.pieces = [{ source: "original", start: 0, length: copy.byteLength }];
        // Pre-populate cache if small
        if (copy.byteLength <= PAGE_SIZE * 4) {
          for (let off = 0; off < copy.byteLength; off += PAGE_SIZE) {
            const pageIndex = Math.floor(off / PAGE_SIZE);
            this.pageCache.set(pageIndex, copy.subarray(off, Math.min(off + PAGE_SIZE, copy.byteLength)));
          }
        }
      }
      this._length = copy.byteLength;
    }
  }

  get length(): number {
    return this._length;
  }

  get revision(): number {
    return this._revision;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get isDirty(): boolean {
    if (this._length !== this.originalSize) return true;
    if (this.pieces.length === 0) return this.originalSize !== 0;
    if (this.pieces.length === 1) {
      const p = this.pieces[0];
      return p.source !== "original" || p.start !== 0 || p.length !== this.originalSize;
    }
    return true;
  }

  get modifiedByteCount(): number {
    let count = 0;
    for (const p of this.pieces) {
      if (p.source === "edit") count += p.length;
    }
    return count;
  }

  private pushUndo(cursorOffset: number, coalesceKey?: string): void {
    if (coalesceKey && this.undoStack.length > 0) {
      const top = this.undoStack[this.undoStack.length - 1];
      if (top.coalesceKey === coalesceKey) {
        // Keep the pre-edit snapshot already on top of the undo stack
        this.redoStack.length = 0;
        return;
      }
    }
    this.undoStack.push({
      pieces: this.pieces.slice(),
      totalLength: this._length,
      cursorOffset,
      coalesceKey,
    });
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  undo(currentCursor: number): number | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push({
      pieces: this.pieces.slice(),
      totalLength: this._length,
      cursorOffset: currentCursor,
    });
    this.pieces = entry.pieces;
    this._length = entry.totalLength;
    this._revision += 1;
    return entry.cursorOffset;
  }

  redo(currentCursor: number): number | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push({
      pieces: this.pieces.slice(),
      totalLength: this._length,
      cursorOffset: currentCursor,
    });
    this.pieces = entry.pieces;
    this._length = entry.totalLength;
    this._revision += 1;
    return entry.cursorOffset;
  }

  revert(): void {
    this.pieces = this.originalSize > 0 ? [{ source: "original", start: 0, length: this.originalSize }] : [];
    this._length = this.originalSize;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this._revision += 1;
  }

  /**
   * Replace bytes in [offset, offset + deleteLen) with `insertBytes`.
   * This single primitive handles overwrite, insert, append, delete, and fill.
   */
  splice(
    offset: number,
    deleteLen: number,
    insertBytes: Uint8Array | null,
    cursorForUndo = offset,
    coalesceKey?: string,
  ): void {
    const clampedOffset = Math.max(0, Math.min(offset, this._length));
    const clampedDelete = Math.max(0, Math.min(deleteLen, this._length - clampedOffset));
    const insLen = insertBytes ? insertBytes.byteLength : 0;

    if (clampedDelete === 0 && insLen === 0) return;

    this.pushUndo(cursorForUndo, coalesceKey);

    const next: Piece[] = [];
    const cutStart = clampedOffset;
    const cutEnd = clampedOffset + clampedDelete;

    let pos = 0;
    let inserted = false;

    const emitInsert = () => {
      if (inserted) return;
      inserted = true;
      if (insertBytes && insertBytes.byteLength > 0) {
        const copy = new Uint8Array(insertBytes);
        next.push({ source: "edit", data: copy, start: 0, length: copy.byteLength });
      }
    };

    for (const piece of this.pieces) {
      const pieceStart = pos;
      const pieceEnd = pos + piece.length;
      pos = pieceEnd;

      if (pieceEnd <= cutStart) {
        // Entirely before cut
        next.push(piece);
        continue;
      }

      if (pieceStart >= cutEnd) {
        // Entirely after cut
        if (!inserted) emitInsert();
        next.push(piece);
        continue;
      }

      // Piece overlaps [cutStart, cutEnd]
      if (pieceStart < cutStart) {
        const leftLen = cutStart - pieceStart;
        next.push(this.slicePiece(piece, 0, leftLen));
      }

      if (!inserted) emitInsert();

      if (pieceEnd > cutEnd) {
        const rightSkip = cutEnd - pieceStart;
        const rightLen = pieceEnd - cutEnd;
        next.push(this.slicePiece(piece, rightSkip, rightLen));
      }
    }

    if (!inserted) emitInsert();

    this.pieces = this.compactPieces(next);
    this._length = this._length - clampedDelete + insLen;
    this._revision += 1;
  }

  overwriteBytes(offset: number, bytes: Uint8Array, coalesceKey?: string): void {
    const clampedOffset = Math.max(0, Math.min(offset, this._length));
    const overwriteLen = Math.min(bytes.byteLength, this._length - clampedOffset);
    this.splice(clampedOffset, overwriteLen, bytes, clampedOffset, coalesceKey);
  }

  overwriteByte(offset: number, value: number, coalesceKey?: string): void {
    this.overwriteBytes(offset, new Uint8Array([value & 0xff]), coalesceKey);
  }

  insertBytes(offset: number, bytes: Uint8Array): void {
    this.splice(offset, 0, bytes, offset);
  }

  deleteRange(offset: number, length: number): void {
    this.splice(offset, length, null, offset);
  }

  fillRange(offset: number, length: number, byteValue: number): void {
    if (length <= 0) return;
    const clampedOffset = Math.max(0, Math.min(offset, this._length));
    const clampedLen = Math.min(length, this._length - clampedOffset);
    if (clampedLen <= 0) return;
    const buf = new Uint8Array(clampedLen);
    buf.fill(byteValue & 0xff);
    this.splice(clampedOffset, clampedLen, buf, clampedOffset);
  }

  private slicePiece(piece: Piece, relStart: number, length: number): Piece {
    if (piece.source === "original") {
      return { source: "original", start: piece.start + relStart, length };
    }
    return { source: "edit", data: piece.data, start: piece.start + relStart, length };
  }

  private compactPieces(list: Piece[]): Piece[] {
    if (list.length <= 1) return list;
    const out: Piece[] = [];
    for (const p of list) {
      if (p.length <= 0) continue;
      const prev = out[out.length - 1];
      if (prev && prev.source === "original" && p.source === "original" && prev.start + prev.length === p.start) {
        out[out.length - 1] = {
          source: "original",
          start: prev.start,
          length: prev.length + p.length,
        };
      } else if (
        prev &&
        prev.source === "edit" &&
        p.source === "edit" &&
        prev.length + p.length <= 4096
      ) {
        const merged = new Uint8Array(prev.length + p.length);
        merged.set(prev.data.subarray(prev.start, prev.start + prev.length), 0);
        merged.set(p.data.subarray(p.start, p.start + p.length), prev.length);
        out[out.length - 1] = {
          source: "edit",
          data: merged,
          start: 0,
          length: merged.byteLength,
        };
      } else {
        out.push(p);
      }
    }
    return out;
  }

  private getCachedPage(pageIndex: number): Uint8Array | undefined {
    const cached = this.pageCache.get(pageIndex);
    if (cached) {
      // Refresh LRU order
      this.pageCache.delete(pageIndex);
      this.pageCache.set(pageIndex, cached);
    }
    return cached;
  }

  private async loadOriginalPage(pageIndex: number): Promise<Uint8Array> {
    const cached = this.getCachedPage(pageIndex);
    if (cached) return cached;

    const inflight = this.inflightPages.get(pageIndex);
    if (inflight) return inflight;

    const start = pageIndex * PAGE_SIZE;
    const end = Math.min(start + PAGE_SIZE, this.originalSize);
    const promise = this.originalBlob
      .slice(start, end)
      .arrayBuffer()
      .then((ab) => {
        const arr = new Uint8Array(ab);
        this.pageCache.set(pageIndex, arr);
        if (this.pageCache.size > MAX_CACHED_PAGES) {
          const oldestKey = this.pageCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.pageCache.delete(oldestKey);
          }
        }
        this.inflightPages.delete(pageIndex);
        return arr;
      })
      .catch((err) => {
        this.inflightPages.delete(pageIndex);
        throw err;
      });

    this.inflightPages.set(pageIndex, promise);
    return promise;
  }

  /**
   * Synchronous read attempt. Returns null if any required original page is not
   * yet in the LRU cache. Avoids UI flicker when scrolling/editing cached pages.
   */
  readRangeSync(offset: number, length: number): ReadResult | null {
    const start = Math.max(0, Math.min(offset, this._length));
    const avail = Math.max(0, Math.min(length, this._length - start));
    const data = new Uint8Array(avail);
    const modified = new Uint8Array(avail);
    if (avail === 0) return { data, modified };

    const end = start + avail;
    let pos = 0;

    for (const piece of this.pieces) {
      const pStart = pos;
      const pEnd = pos + piece.length;
      pos = pEnd;

      if (pEnd <= start) continue;
      if (pStart >= end) break;

      const copyStart = Math.max(start, pStart);
      const copyEnd = Math.min(end, pEnd);
      const copyLen = copyEnd - copyStart;
      const dstOff = copyStart - start;
      const pieceOff = copyStart - pStart;

      if (piece.source === "edit") {
        data.set(piece.data.subarray(piece.start + pieceOff, piece.start + pieceOff + copyLen), dstOff);
        modified.fill(1, dstOff, dstOff + copyLen);
      } else {
        let origPos = piece.start + pieceOff;
        let remaining = copyLen;
        let curDst = dstOff;
        while (remaining > 0) {
          const pageIdx = Math.floor(origPos / PAGE_SIZE);
          const page = this.getCachedPage(pageIdx);
          if (!page) return null;
          const inPageOff = origPos - pageIdx * PAGE_SIZE;
          const take = Math.min(remaining, page.byteLength - inPageOff);
          if (take <= 0) break;
          data.set(page.subarray(inPageOff, inPageOff + take), curDst);
          origPos += take;
          curDst += take;
          remaining -= take;
        }
      }
    }

    return { data, modified };
  }

  /**
   * Asynchronous read of [offset, offset + length). Loads any uncached pages
   * from originalBlob on demand.
   */
  async readRange(offset: number, length: number): Promise<ReadResult> {
    const sync = this.readRangeSync(offset, length);
    if (sync) return sync;

    const start = Math.max(0, Math.min(offset, this._length));
    const avail = Math.max(0, Math.min(length, this._length - start));
    const data = new Uint8Array(avail);
    const modified = new Uint8Array(avail);
    if (avail === 0) return { data, modified };

    const end = start + avail;
    let pos = 0;

    // Collect pages needed first so we can load them in parallel
    const neededPages = new Set<number>();
    for (const piece of this.pieces) {
      const pStart = pos;
      const pEnd = pos + piece.length;
      pos = pEnd;

      if (pEnd <= start) continue;
      if (pStart >= end) break;

      if (piece.source === "original") {
        const copyStart = Math.max(start, pStart);
        const copyEnd = Math.min(end, pEnd);
        const origStart = piece.start + (copyStart - pStart);
        const origEnd = origStart + (copyEnd - copyStart);
        const firstPage = Math.floor(origStart / PAGE_SIZE);
        const lastPage = Math.floor((origEnd - 1) / PAGE_SIZE);
        for (let pg = firstPage; pg <= lastPage; pg++) {
          if (!this.pageCache.has(pg)) neededPages.add(pg);
        }
      }
    }

    if (neededPages.size > 0) {
      await Promise.all(Array.from(neededPages, (pg) => this.loadOriginalPage(pg)));
    }

    // Now copy all bytes (pages may still have been evicted if range > cache size, so handle chunked)
    pos = 0;
    for (const piece of this.pieces) {
      const pStart = pos;
      const pEnd = pos + piece.length;
      pos = pEnd;

      if (pEnd <= start) continue;
      if (pStart >= end) break;

      const copyStart = Math.max(start, pStart);
      const copyEnd = Math.min(end, pEnd);
      const copyLen = copyEnd - copyStart;
      const dstOff = copyStart - start;
      const pieceOff = copyStart - pStart;

      if (piece.source === "edit") {
        data.set(piece.data.subarray(piece.start + pieceOff, piece.start + pieceOff + copyLen), dstOff);
        modified.fill(1, dstOff, dstOff + copyLen);
      } else {
        let origPos = piece.start + pieceOff;
        let remaining = copyLen;
        let curDst = dstOff;
        while (remaining > 0) {
          const pageIdx = Math.floor(origPos / PAGE_SIZE);
          const page = await this.loadOriginalPage(pageIdx);
          const inPageOff = origPos - pageIdx * PAGE_SIZE;
          const take = Math.min(remaining, page.byteLength - inPageOff);
          if (take <= 0) break;
          data.set(page.subarray(inPageOff, inPageOff + take), curDst);
          origPos += take;
          curDst += take;
          remaining -= take;
        }
      }
    }

    return { data, modified };
  }

  /**
   * Zero-copy Blob construction for saving/downloading even very large files.
   */
  toBlob(mimeType = "application/octet-stream"): Blob {
    const parts: BlobPart[] = [];
    for (const piece of this.pieces) {
      if (piece.length <= 0) continue;
      if (piece.source === "original") {
        parts.push(this.originalBlob.slice(piece.start, piece.start + piece.length));
      } else {
        // Copy subarray to a clean Uint8Array backed by ArrayBuffer for strict TS BlobPart compatibility
        const slice = new Uint8Array(piece.length);
        slice.set(piece.data.subarray(piece.start, piece.start + piece.length));
        parts.push(slice);
      }
    }
    return new Blob(parts, { type: mimeType });
  }

  /**
   * Read raw bytes for search without polluting the viewport LRU cache.
   */
  private async readRangeUncached(offset: number, length: number): Promise<Uint8Array> {
    const start = Math.max(0, Math.min(offset, this._length));
    const avail = Math.max(0, Math.min(length, this._length - start));
    const data = new Uint8Array(avail);
    if (avail === 0) return data;

    const end = start + avail;
    let pos = 0;
    for (const piece of this.pieces) {
      const pStart = pos;
      const pEnd = pos + piece.length;
      pos = pEnd;

      if (pEnd <= start) continue;
      if (pStart >= end) break;

      const copyStart = Math.max(start, pStart);
      const copyEnd = Math.min(end, pEnd);
      const copyLen = copyEnd - copyStart;
      const dstOff = copyStart - start;
      const pieceOff = copyStart - pStart;

      if (piece.source === "edit") {
        data.set(piece.data.subarray(piece.start + pieceOff, piece.start + pieceOff + copyLen), dstOff);
      } else {
        const origStart = piece.start + pieceOff;
        const ab = await this.originalBlob.slice(origStart, origStart + copyLen).arrayBuffer();
        data.set(new Uint8Array(ab), dstOff);
      }
    }
    return data;
  }

  /**
   * Streaming chunked search for Hex (with ? / ?? wildcards), UTF-8 text, or Regex.
   */
  async searchHex(
    pattern: HexPatternByte[],
    onProgress?: (progress: number) => void,
    signal?: AbortSignal,
  ): Promise<SearchResult> {
    const matches: SearchMatch[] = [];
    if (pattern.length === 0 || this._length < pattern.length) {
      return { matches, truncated: false, cancelled: false };
    }

    const patLen = pattern.length;
    const total = this._length;
    let pos = 0;
    let chunkCount = 0;

    while (pos < total) {
      if (signal?.aborted) {
        return { matches, truncated: false, cancelled: true };
      }

      const readLen = Math.min(SEARCH_CHUNK_SIZE + patLen - 1, total - pos);
      const buf = await this.readRangeUncached(pos, readLen);
      const scanLimit = Math.min(SEARCH_CHUNK_SIZE, buf.byteLength - patLen + 1);

      const firstVal = pattern[0].value;
      const firstMask = pattern[0].mask;

      for (let i = 0; i < scanLimit; i++) {
        if ((buf[i] & firstMask) !== firstVal) continue;
        let ok = true;
        for (let j = 1; j < patLen; j++) {
          if ((buf[i + j] & pattern[j].mask) !== pattern[j].value) {
            ok = false;
            break;
          }
        }
        if (ok) {
          matches.push({ offset: pos + i, length: patLen });
          if (matches.length >= MAX_SEARCH_MATCHES) {
            onProgress?.(1);
            return { matches, truncated: true, cancelled: false };
          }
        }
      }

      pos += SEARCH_CHUNK_SIZE;
      chunkCount += 1;
      onProgress?.(Math.min(1, pos / total));
      if (chunkCount % 4 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    onProgress?.(1);
    return { matches, truncated: false, cancelled: false };
  }

  async searchText(
    query: string,
    options: { caseSensitive: boolean; regex: boolean },
    onProgress?: (progress: number) => void,
    signal?: AbortSignal,
  ): Promise<SearchResult> {
    const matches: SearchMatch[] = [];
    if (!query || this._length === 0) {
      return { matches, truncated: false, cancelled: false };
    }

    // Fast byte-level path for non-regex case-sensitive UTF-8
    if (!options.regex && options.caseSensitive) {
      const encoded = new TextEncoder().encode(query);
      const pattern: HexPatternByte[] = Array.from(encoded, (b) => ({ value: b, mask: 0xff }));
      return this.searchHex(pattern, onProgress, signal);
    }

    // Fast ASCII case-insensitive path when query is pure ASCII and not regex
    if (!options.regex && !options.caseSensitive && /^[\x00-\x7f]+$/.test(query)) {
      const lower = query.toLowerCase();
      const patLen = lower.length;
      if (this._length < patLen) return { matches, truncated: false, cancelled: false };
      const lowerCodes = new Uint8Array(patLen);
      for (let i = 0; i < patLen; i++) lowerCodes[i] = lower.charCodeAt(i);

      const total = this._length;
      let pos = 0;
      let chunkCount = 0;

      while (pos < total) {
        if (signal?.aborted) return { matches, truncated: false, cancelled: true };
        const readLen = Math.min(SEARCH_CHUNK_SIZE + patLen - 1, total - pos);
        const buf = await this.readRangeUncached(pos, readLen);
        const scanLimit = Math.min(SEARCH_CHUNK_SIZE, buf.byteLength - patLen + 1);

        for (let i = 0; i < scanLimit; i++) {
          let ok = true;
          for (let j = 0; j < patLen; j++) {
            let b = buf[i + j];
            if (b >= 65 && b <= 90) b += 32;
            if (b !== lowerCodes[j]) {
              ok = false;
              break;
            }
          }
          if (ok) {
            matches.push({ offset: pos + i, length: patLen });
            if (matches.length >= MAX_SEARCH_MATCHES) {
              onProgress?.(1);
              return { matches, truncated: true, cancelled: false };
            }
          }
        }

        pos += SEARCH_CHUNK_SIZE;
        chunkCount += 1;
        onProgress?.(Math.min(1, pos / total));
        if (chunkCount % 4 === 0) await new Promise((r) => setTimeout(r, 0));
      }

      onProgress?.(1);
      return { matches, truncated: false, cancelled: false };
    }

    // General regex or non-ASCII case-insensitive search (chunked Latin-1/UTF-8)
    let re: RegExp;
    if (options.regex) {
      re = new RegExp(query, options.caseSensitive ? "g" : "gi");
    } else {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      re = new RegExp(escaped, options.caseSensitive ? "g" : "gi");
    }

    const OVERLAP = 256;
    const total = this._length;
    let pos = 0;
    let chunkCount = 0;

    while (pos < total) {
      if (signal?.aborted) return { matches, truncated: false, cancelled: true };
      const readLen = Math.min(SEARCH_CHUNK_SIZE + OVERLAP, total - pos);
      const buf = await this.readRangeUncached(pos, readLen);

      // Decode as Latin-1 so 1 char == 1 byte offset accurately for binary regexes
      let str = "";
      const step = 32768;
      for (let i = 0; i < buf.byteLength; i += step) {
        str += String.fromCharCode(...buf.subarray(i, Math.min(i + step, buf.byteLength)));
      }

      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(str)) !== null) {
        if (m[0].length === 0) {
          re.lastIndex += 1;
          continue;
        }
        // Only record matches starting inside the non-overlap portion of this chunk
        if (m.index < SEARCH_CHUNK_SIZE) {
          matches.push({ offset: pos + m.index, length: m[0].length });
          if (matches.length >= MAX_SEARCH_MATCHES) {
            onProgress?.(1);
            return { matches, truncated: true, cancelled: false };
          }
        }
      }

      pos += SEARCH_CHUNK_SIZE;
      chunkCount += 1;
      onProgress?.(Math.min(1, pos / total));
      if (chunkCount % 2 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    onProgress?.(1);
    return { matches, truncated: false, cancelled: false };
  }
}

/**
 * Parse a hex search string such as "4D 5A ?? 00" or "4d5a?0" into masked pattern bytes.
 * Returns null if invalid.
 */
export function parseHexPattern(input: string): HexPatternByte[] | null {
  const cleaned = input.replace(/0x/gi, "").replace(/[\s,:-]+/g, "");
  if (cleaned.length === 0) return [];
  if (cleaned.length % 2 !== 0) return null;

  const out: HexPatternByte[] = [];
  for (let i = 0; i < cleaned.length; i += 2) {
    const hi = cleaned[i];
    const lo = cleaned[i + 1];
    let value = 0;
    let mask = 0;

    if (hi !== "?") {
      const v = parseInt(hi, 16);
      if (Number.isNaN(v)) return null;
      value |= v << 4;
      mask |= 0xf0;
    }
    if (lo !== "?") {
      const v = parseInt(lo, 16);
      if (Number.isNaN(v)) return null;
      value |= v;
      mask |= 0x0f;
    }

    out.push({ value, mask });
  }
  return out;
}

/**
 * Parse a strict hex string (no wildcards) into a Uint8Array. Returns null if invalid.
 */
export function parseHexBytes(input: string): Uint8Array | null {
  const cleaned = input.replace(/0x/gi, "").replace(/[\s,:-]+/g, "");
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 2 !== 0) return null;
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < cleaned.length; i += 2) {
    const v = parseInt(cleaned.slice(i, i + 2), 16);
    if (Number.isNaN(v)) return null;
    out[i / 2] = v;
  }
  return out;
}

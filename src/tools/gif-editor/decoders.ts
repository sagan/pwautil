import type { DecodedAnimation, DetectedFormat } from "./types";

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readU16LE(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

function readU24LE(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
}

function readU32LE(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function readU16BE(b: Uint8Array, o: number): number {
  return (b[o] << 8) | b[o + 1];
}

function readU32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readFourCC(b: Uint8Array, o: number): string {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

function isPngBytes(b: Uint8Array): boolean {
  if (b.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (b[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

function isGifBytes(b: Uint8Array): boolean {
  return b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38;
}

function isWebpBytes(b: Uint8Array): boolean {
  return (
    b.length >= 12 &&
    readFourCC(b, 0) === "RIFF" &&
    readFourCC(b, 8) === "WEBP"
  );
}

export function detectImageFormat(bytes: Uint8Array): DetectedFormat {
  if (isGifBytes(bytes)) return "gif";

  if (isPngBytes(bytes)) {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const len = readU32BE(bytes, offset);
      const type = readFourCC(bytes, offset + 4);
      if (type === "acTL") return "apng";
      if (type === "IDAT" || type === "IEND") break;
      offset += 12 + len;
    }
    return "static";
  }

  if (isWebpBytes(bytes)) {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const type = readFourCC(bytes, offset);
      const size = readU32LE(bytes, offset + 4);
      if (type === "VP8X" && offset + 9 <= bytes.length) {
        if ((bytes[offset + 8] & 0x02) !== 0) return "webp";
      }
      if (type === "ANIM" || type === "ANMF") return "webp";
      offset += 8 + size + (size & 1);
    }
    return "static";
  }

  return "static";
}

function extractLoopCount(bytes: Uint8Array, format: DetectedFormat): number {
  if (format === "gif") {
    // Search for NETSCAPE2.0 or ANIMEXTS1.0 application extension
    for (let i = 0; i + 19 <= bytes.length; i++) {
      if (bytes[i] === 0x21 && bytes[i + 1] === 0xff && bytes[i + 2] === 0x0b) {
        const app = String.fromCharCode(...bytes.subarray(i + 3, i + 14));
        if (app === "NETSCAPE2.0" || app === "ANIMEXTS1.0") {
          if (bytes[i + 14] === 0x03 && bytes[i + 15] === 0x01) {
            return readU16LE(bytes, i + 16);
          }
        }
      }
    }
    return 0;
  }

  if (format === "apng") {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const len = readU32BE(bytes, offset);
      const type = readFourCC(bytes, offset + 4);
      if (type === "acTL" && len >= 8 && offset + 16 <= bytes.length) {
        return readU32BE(bytes, offset + 12);
      }
      if (type === "IDAT" || type === "IEND") break;
      offset += 12 + len;
    }
    return 0;
  }

  if (format === "webp") {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const type = readFourCC(bytes, offset);
      const size = readU32LE(bytes, offset + 4);
      if (type === "ANIM" && size >= 6 && offset + 14 <= bytes.length) {
        return readU16LE(bytes, offset + 12);
      }
      offset += 8 + size + (size & 1);
    }
    return 0;
  }

  return 0;
}

function createCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function cloneCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = createCanvas(src.width, src.height);
  const ctx = c.getContext("2d");
  if (ctx) ctx.drawImage(src, 0, 0);
  return c;
}

function normalizeDelay(ms: number | null | undefined): number {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return 100;
  return Math.max(10, Math.round(ms));
}

// ============================================================================
// WebCodecs ImageDecoder fast path
// ============================================================================

interface WebCodecsImageDecoder {
  completed: Promise<void>;
  tracks: {
    ready: Promise<void>;
    selectedTrack: {
      frameCount: number;
      repetitionCount?: number;
    } | null;
  };
  decode(options: { frameIndex: number; completeFramesOnly?: boolean }): Promise<{
    image: VideoFrame;
    complete: boolean;
  }>;
  close(): void;
}

interface ImageDecoderCtor {
  new (init: { data: BufferSource; type: string }): WebCodecsImageDecoder;
  isTypeSupported(type: string): Promise<boolean>;
}

async function tryDecodeWithImageDecoder(
  bytes: Uint8Array,
  mime: string,
  format: DetectedFormat,
): Promise<DecodedAnimation | null> {
  const Ctor = (globalThis as unknown as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder;
  if (!Ctor) return null;

  try {
    const supported = await Ctor.isTypeSupported(mime);
    if (!supported) return null;
  } catch {
    return null;
  }

  let decoder: WebCodecsImageDecoder | null = null;
  try {
    const copy = bytes.slice();
    decoder = new Ctor({ data: copy, type: mime });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track || track.frameCount <= 0) return null;

    const frameCount = track.frameCount;
    const frames: Array<{ canvas: HTMLCanvasElement; delayMs: number }> = [];
    let width = 0;
    let height = 0;

    for (let i = 0; i < frameCount; i++) {
      const result = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
      const vf = result.image;
      try {
        const fw = vf.displayWidth || vf.codedWidth;
        const fh = vf.displayHeight || vf.codedHeight;
        if (i === 0) {
          width = fw;
          height = fh;
        }
        const canvas = createCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(vf, 0, 0, width, height);
        }
        const delayMs = normalizeDelay(vf.duration != null ? vf.duration / 1000 : 100);
        frames.push({ canvas, delayMs });
      } finally {
        vf.close();
      }
    }

    if (frames.length === 0) return null;
    const loopCount = extractLoopCount(bytes, format);
    return { format, width, height, loopCount, frames };
  } catch {
    return null;
  } finally {
    try {
      decoder?.close();
    } catch {
      // ignore
    }
  }
}

// ============================================================================
// Pure-JS GIF87a / GIF89a Decoder (fallback)
// ============================================================================

function lzwDecode(minCodeSize: number, data: Uint8Array, pixelCount: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  const maxTableSize = 4096;

  const prefix = new Int32Array(maxTableSize);
  const suffix = new Uint8Array(maxTableSize);
  const pixelStack = new Uint8Array(maxTableSize + 1);

  for (let i = 0; i < clearCode; i++) {
    prefix[i] = -1;
    suffix[i] = i;
  }

  const out = new Uint8Array(pixelCount);
  let outPos = 0;

  let bitPos = 0;
  const totalBits = data.length * 8;
  const readCode = (): number => {
    if (bitPos + codeSize > totalBits) return eoiCode;
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const byteIdx = (bitPos + i) >> 3;
      const bitIdx = (bitPos + i) & 7;
      if ((data[byteIdx] >> bitIdx) & 1) {
        code |= 1 << i;
      }
    }
    bitPos += codeSize;
    return code;
  };

  let prevCode = -1;
  let firstChar = 0;

  while (outPos < pixelCount) {
    const code = readCode();
    if (code === eoiCode) break;
    if (code === clearCode) {
      codeSize = minCodeSize + 1;
      nextCode = eoiCode + 1;
      prevCode = -1;
      continue;
    }

    let inCode = code;
    let stackTop = 0;

    if (code >= nextCode) {
      if (prevCode === -1) break;
      pixelStack[stackTop++] = firstChar;
      inCode = prevCode;
    }

    while (inCode >= clearCode && stackTop < maxTableSize) {
      pixelStack[stackTop++] = suffix[inCode];
      inCode = prefix[inCode];
    }

    firstChar = suffix[inCode];
    pixelStack[stackTop++] = firstChar;

    if (prevCode !== -1 && nextCode < maxTableSize) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      if (nextCode === 1 << codeSize && codeSize < 12) {
        codeSize++;
      }
    }

    prevCode = code;

    while (stackTop > 0 && outPos < pixelCount) {
      out[outPos++] = pixelStack[--stackTop];
    }
  }

  return out;
}

function decodeGifPure(bytes: Uint8Array): DecodedAnimation {
  if (!isGifBytes(bytes) || bytes.length < 13) {
    throw new Error("Invalid GIF file");
  }

  const width = readU16LE(bytes, 6);
  const height = readU16LE(bytes, 8);
  const packed = bytes[10];
  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;

  let pos = 13;
  let gct: Uint8Array | null = null;
  if (hasGct) {
    gct = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  const compCanvas = createCanvas(width, height);
  const compCtx = compCanvas.getContext("2d")!;
  const frames: Array<{ canvas: HTMLCanvasElement; delayMs: number }> = [];

  let gceDelay = 100;
  let gceDisposal = 0;
  let gceTransparent = -1;
  let loopCount = extractLoopCount(bytes, "gif");

  const readSubBlocks = (): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (pos < bytes.length) {
      const size = bytes[pos++];
      if (size === 0) break;
      const chunk = bytes.subarray(pos, Math.min(pos + size, bytes.length));
      chunks.push(chunk);
      total += chunk.length;
      pos += size;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    return merged;
  };

  while (pos < bytes.length) {
    const intro = bytes[pos++];
    if (intro === 0x3b) break; // Trailer

    if (intro === 0x21) {
      // Extension
      const label = bytes[pos++];
      if (label === 0xf9) {
        // Graphic Control Extension
        const blockSize = bytes[pos++];
        if (blockSize >= 4 && pos + blockSize <= bytes.length) {
          const flags = bytes[pos];
          gceDisposal = (flags >> 2) & 0x07;
          const hasTrans = (flags & 0x01) !== 0;
          const delayCs = readU16LE(bytes, pos + 1);
          gceDelay = normalizeDelay(delayCs * 10);
          gceTransparent = hasTrans ? bytes[pos + 3] : -1;
        }
        pos += blockSize;
        if (bytes[pos] === 0) pos++;
      } else {
        // Skip other extensions
        readSubBlocks();
      }
    } else if (intro === 0x2c) {
      // Image Descriptor
      if (pos + 9 > bytes.length) break;
      const fx = readU16LE(bytes, pos);
      const fy = readU16LE(bytes, pos + 2);
      const fw = readU16LE(bytes, pos + 4);
      const fh = readU16LE(bytes, pos + 6);
      const imgPacked = bytes[pos + 8];
      pos += 9;

      const hasLct = (imgPacked & 0x80) !== 0;
      const interlaced = (imgPacked & 0x40) !== 0;
      const lctSize = hasLct ? 1 << ((imgPacked & 0x07) + 1) : 0;

      let palette = gct;
      if (hasLct) {
        palette = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }

      const minCodeSize = bytes[pos++];
      const lzwData = readSubBlocks();
      const indices = lzwDecode(minCodeSize, lzwData, fw * fh);

      // Save previous canvas if disposal === 3
      let prevSnapshot: ImageData | null = null;
      if (gceDisposal === 3) {
        prevSnapshot = compCtx.getImageData(0, 0, width, height);
      }

      // Render patch onto temporary ImageData
      const patchCanvas = createCanvas(fw, fh);
      const patchCtx = patchCanvas.getContext("2d")!;
      const imgData = patchCtx.createImageData(fw, fh);
      const d = imgData.data;

      const writeRow = (srcRow: number, dstRow: number) => {
        const srcBase = srcRow * fw;
        const dstBase = dstRow * fw * 4;
        for (let x = 0; x < fw; x++) {
          const idx = indices[srcBase + x];
          if (idx === gceTransparent || !palette || idx * 3 + 2 >= palette.length) {
            d[dstBase + x * 4 + 3] = 0;
          } else {
            d[dstBase + x * 4] = palette[idx * 3];
            d[dstBase + x * 4 + 1] = palette[idx * 3 + 1];
            d[dstBase + x * 4 + 2] = palette[idx * 3 + 2];
            d[dstBase + x * 4 + 3] = 255;
          }
        }
      };

      if (interlaced) {
        const starts = [0, 4, 2, 1];
        const steps = [8, 8, 4, 2];
        let srcRow = 0;
        for (let pass = 0; pass < 4; pass++) {
          for (let y = starts[pass]; y < fh; y += steps[pass]) {
            writeRow(srcRow++, y);
          }
        }
      } else {
        for (let y = 0; y < fh; y++) {
          writeRow(y, y);
        }
      }

      patchCtx.putImageData(imgData, 0, 0);
      compCtx.drawImage(patchCanvas, fx, fy);

      frames.push({
        canvas: cloneCanvas(compCanvas),
        delayMs: gceDelay,
      });

      // Apply disposal
      if (gceDisposal === 2) {
        compCtx.clearRect(fx, fy, fw, fh);
      } else if (gceDisposal === 3 && prevSnapshot) {
        compCtx.putImageData(prevSnapshot, 0, 0);
      }

      // Reset GCE state
      gceDelay = 100;
      gceDisposal = 0;
      gceTransparent = -1;
    } else {
      break;
    }
  }

  if (frames.length === 0) {
    throw new Error("No frames decoded from GIF");
  }

  return { format: "gif", width, height, loopCount, frames };
}

// ============================================================================
// Pure-JS APNG Decoder (fallback)
// ============================================================================

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc, false);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function decodeImageBlob(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob);
    } catch {
      // fall through to HTMLImageElement
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decodeApngPure(bytes: Uint8Array): Promise<DecodedAnimation> {
  if (!isPngBytes(bytes)) throw new Error("Invalid PNG/APNG file");

  let ihdrData: Uint8Array | null = null;
  let width = 0;
  let height = 0;
  let loopCount = 0;
  const sharedAncillary: Uint8Array[] = [];

  interface RawApngFrame {
    w: number;
    h: number;
    x: number;
    y: number;
    delayMs: number;
    disposeOp: number;
    blendOp: number;
    dataChunks: Uint8Array[];
  }

  const rawFrames: RawApngFrame[] = [];
  let currentFrame: RawApngFrame | null = null;

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const len = readU32BE(bytes, offset);
    const type = readFourCC(bytes, offset + 4);
    const data = bytes.subarray(offset + 8, offset + 8 + len);
    const fullChunk = bytes.subarray(offset, offset + 12 + len);
    offset += 12 + len;

    if (type === "IHDR") {
      ihdrData = data.slice();
      width = readU32BE(data, 0);
      height = readU32BE(data, 4);
    } else if (type === "acTL") {
      loopCount = readU32BE(data, 4);
    } else if (type === "PLTE" || type === "tRNS" || type === "gAMA" || type === "cHRM" || type === "sRGB") {
      sharedAncillary.push(fullChunk);
    } else if (type === "fcTL") {
      const fw = readU32BE(data, 4);
      const fh = readU32BE(data, 8);
      const fx = readU32BE(data, 12);
      const fy = readU32BE(data, 16);
      const delayNum = readU16BE(data, 20);
      const delayDen = readU16BE(data, 22) || 100;
      const disposeOp = data[24];
      const blendOp = data[25];
      currentFrame = {
        w: fw,
        h: fh,
        x: fx,
        y: fy,
        delayMs: normalizeDelay((delayNum / delayDen) * 1000),
        disposeOp,
        blendOp,
        dataChunks: [],
      };
      rawFrames.push(currentFrame);
    } else if (type === "IDAT") {
      if (currentFrame) {
        currentFrame.dataChunks.push(data);
      }
    } else if (type === "fdAT") {
      if (currentFrame && data.length > 4) {
        currentFrame.dataChunks.push(data.subarray(4));
      }
    } else if (type === "IEND") {
      break;
    }
  }

  if (!ihdrData || rawFrames.length === 0) {
    throw new Error("No animation frames found in APNG");
  }

  const sig = new Uint8Array(PNG_SIG);
  const iend = makePngChunk("IEND", new Uint8Array(0));
  const compCanvas = createCanvas(width, height);
  const compCtx = compCanvas.getContext("2d")!;
  const frames: Array<{ canvas: HTMLCanvasElement; delayMs: number }> = [];

  for (const rf of rawFrames) {
    if (rf.dataChunks.length === 0) continue;
    const frameIhdr = ihdrData.slice();
    const dv = new DataView(frameIhdr.buffer);
    dv.setUint32(0, rf.w, false);
    dv.setUint32(4, rf.h, false);

    const parts: Uint8Array[] = [sig, makePngChunk("IHDR", frameIhdr), ...sharedAncillary];
    for (const idat of rf.dataChunks) {
      parts.push(makePngChunk("IDAT", idat));
    }
    parts.push(iend);

    const pngBlob = new Blob([concatBytes(parts) as BlobPart], { type: "image/png" });
    const bmp = await decodeImageBlob(pngBlob);

    let prevSnapshot: ImageData | null = null;
    if (rf.disposeOp === 2) {
      prevSnapshot = compCtx.getImageData(0, 0, width, height);
    }

    if (rf.blendOp === 0) {
      compCtx.clearRect(rf.x, rf.y, rf.w, rf.h);
    }
    compCtx.drawImage(bmp, rf.x, rf.y, rf.w, rf.h);
    if ("close" in bmp && typeof bmp.close === "function") bmp.close();

    frames.push({
      canvas: cloneCanvas(compCanvas),
      delayMs: rf.delayMs,
    });

    if (rf.disposeOp === 1) {
      compCtx.clearRect(rf.x, rf.y, rf.w, rf.h);
    } else if (rf.disposeOp === 2 && prevSnapshot) {
      compCtx.putImageData(prevSnapshot, 0, 0);
    }
  }

  if (frames.length === 0) {
    throw new Error("Failed to decode APNG frames");
  }

  return { format: "apng", width, height, loopCount, frames };
}

// ============================================================================
// Pure-JS Animated WebP Decoder (fallback)
// ============================================================================

function writeU24LE(arr: Uint8Array, offset: number, val: number) {
  arr[offset] = val & 0xff;
  arr[offset + 1] = (val >> 8) & 0xff;
  arr[offset + 2] = (val >> 16) & 0xff;
}

function makeRiffChunk(fourcc: string, payload: Uint8Array): Uint8Array {
  const pad = payload.length & 1;
  const out = new Uint8Array(8 + payload.length + pad);
  for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
  const dv = new DataView(out.buffer);
  dv.setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function wrapSingleWebp(subChunks: Uint8Array[], w: number, h: number, hasAlpha: boolean): Uint8Array {
  const bodyParts: Uint8Array[] = [];
  if (hasAlpha) {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x10; // alpha flag
    writeU24LE(vp8x, 4, w - 1);
    writeU24LE(vp8x, 7, h - 1);
    bodyParts.push(makeRiffChunk("VP8X", vp8x));
  }
  bodyParts.push(...subChunks);
  const body = concatBytes(bodyParts);
  const out = new Uint8Array(12 + body.length);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  new DataView(out.buffer).setUint32(4, 4 + body.length, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  out.set(body, 12);
  return out;
}

async function decodeWebpPure(bytes: Uint8Array): Promise<DecodedAnimation> {
  if (!isWebpBytes(bytes)) throw new Error("Invalid WebP file");

  let width = 0;
  let height = 0;
  let loopCount = 0;
  const anmfList: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    delayMs: number;
    blendOver: boolean;
    disposeBg: boolean;
    payload: Uint8Array;
  }> = [];

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = readFourCC(bytes, offset);
    const size = readU32LE(bytes, offset + 4);
    const data = bytes.subarray(offset + 8, Math.min(offset + 8 + size, bytes.length));
    offset += 8 + size + (size & 1);

    if (type === "VP8X" && data.length >= 10) {
      width = readU24LE(data, 4) + 1;
      height = readU24LE(data, 7) + 1;
    } else if (type === "ANIM" && data.length >= 6) {
      loopCount = readU16LE(data, 4);
    } else if (type === "ANMF" && data.length > 16) {
      const fx = readU24LE(data, 0) * 2;
      const fy = readU24LE(data, 3) * 2;
      const fw = readU24LE(data, 6) + 1;
      const fh = readU24LE(data, 9) + 1;
      const duration = readU24LE(data, 12);
      const flags = data[15];
      const blendOver = (flags & 0x02) === 0; // bit 1: 0 = alpha blend, 1 = do not blend
      const disposeBg = (flags & 0x01) !== 0; // bit 0: 1 = dispose to bg
      anmfList.push({
        x: fx,
        y: fy,
        w: fw,
        h: fh,
        delayMs: normalizeDelay(duration),
        blendOver,
        disposeBg,
        payload: data.subarray(16),
      });
    }
  }

  if (width <= 0 || height <= 0 || anmfList.length === 0) {
    throw new Error("No animation frames found in WebP");
  }

  const compCanvas = createCanvas(width, height);
  const compCtx = compCanvas.getContext("2d")!;
  const frames: Array<{ canvas: HTMLCanvasElement; delayMs: number }> = [];

  for (const f of anmfList) {
    const subChunks: Uint8Array[] = [];
    let hasAlpha = false;
    let p = 0;
    while (p + 8 <= f.payload.length) {
      const stype = readFourCC(f.payload, p);
      const ssize = readU32LE(f.payload, p + 4);
      const sdata = f.payload.subarray(p + 8, Math.min(p + 8 + ssize, f.payload.length));
      p += 8 + ssize + (ssize & 1);
      if (stype === "ALPH") {
        hasAlpha = true;
        subChunks.push(makeRiffChunk(stype, sdata));
      } else if (stype === "VP8 " || stype === "VP8L") {
        subChunks.push(makeRiffChunk(stype, sdata));
      }
    }
    if (subChunks.length === 0) continue;

    const singleWebp = wrapSingleWebp(subChunks, f.w, f.h, hasAlpha);
    const blob = new Blob([singleWebp as BlobPart], { type: "image/webp" });
    const bmp = await decodeImageBlob(blob);

    if (!f.blendOver) {
      compCtx.clearRect(f.x, f.y, f.w, f.h);
    }
    compCtx.drawImage(bmp, f.x, f.y, f.w, f.h);
    if ("close" in bmp && typeof bmp.close === "function") bmp.close();

    frames.push({
      canvas: cloneCanvas(compCanvas),
      delayMs: f.delayMs,
    });

    if (f.disposeBg) {
      compCtx.clearRect(f.x, f.y, f.w, f.h);
    }
  }

  if (frames.length === 0) {
    throw new Error("Failed to decode WebP frames");
  }

  return { format: "webp", width, height, loopCount, frames };
}

// ============================================================================
// Static image decoder
// ============================================================================

async function decodeStaticImage(file: Blob): Promise<DecodedAnimation> {
  const bmp = await decodeImageBlob(file);
  const w = "width" in bmp ? bmp.width : (bmp as HTMLImageElement).naturalWidth;
  const h = "height" in bmp ? bmp.height : (bmp as HTMLImageElement).naturalHeight;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0, w, h);
  if ("close" in bmp && typeof bmp.close === "function") bmp.close();

  return {
    format: "static",
    width: canvas.width,
    height: canvas.height,
    loopCount: 0,
    frames: [{ canvas, delayMs: 100 }],
  };
}

// ============================================================================
// Unified entry point
// ============================================================================

export async function decodeAnimationFile(file: Blob): Promise<DecodedAnimation> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const format = detectImageFormat(bytes);

  if (format === "gif") {
    const fast = await tryDecodeWithImageDecoder(bytes, "image/gif", "gif");
    if (fast && fast.frames.length > 0) return fast;
    return decodeGifPure(bytes);
  }

  if (format === "apng") {
    const fast = await tryDecodeWithImageDecoder(bytes, "image/png", "apng");
    if (fast && fast.frames.length > 0) return fast;
    return decodeApngPure(bytes);
  }

  if (format === "webp") {
    const fast = await tryDecodeWithImageDecoder(bytes, "image/webp", "webp");
    if (fast && fast.frames.length > 0) return fast;
    return decodeWebpPure(bytes);
  }

  return decodeStaticImage(file);
}

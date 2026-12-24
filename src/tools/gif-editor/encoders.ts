import { crc32, makePngChunk } from "./decoders";
import type { AnimFrame, ExportOptions, ExportResult } from "./types";

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function renderFrameAtSize(frame: AnimFrame, width: number, height: number): HTMLCanvasElement {
  if (frame.canvas.width === width && frame.canvas.height === height) {
    return frame.canvas;
  }
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(frame.canvas, 0, 0, width, height);
  return c;
}

// ============================================================================
// Pure-JS GIF89a Encoder (Median-Cut quantization + optional Floyd-Steinberg + LZW)
// ============================================================================

interface ColorBox {
  colors: number[]; // packed 0xRRGGBB
  counts: number[];
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
  total: number;
}

function makeColorBox(colors: number[], counts: number[]): ColorBox {
  let rMin = 255, rMax = 0;
  let gMin = 255, gMax = 0;
  let bMin = 255, bMax = 0;
  let total = 0;
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    const r = (c >> 16) & 0xff;
    const g = (c >> 8) & 0xff;
    const b = c & 0xff;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
    total += counts[i];
  }
  return { colors, counts, rMin, rMax, gMin, gMax, bMin, bMax, total };
}

function quantizeFrame(
  rgba: Uint8ClampedArray,
  maxColors: number,
  dither: boolean,
  width: number,
  height: number,
): { palette: Uint8Array; indices: Uint8Array; transparentIndex: number; colorBits: number } {
  const pixelCount = width * height;
  let hasTransparency = false;

  // Build 15-bit RGB histogram (5 bits per channel) for fast median-cut
  const hist = new Map<number, number>();
  for (let i = 0; i < pixelCount; i++) {
    const a = rgba[i * 4 + 3];
    if (a < 128) {
      hasTransparency = true;
      continue;
    }
    const r = rgba[i * 4] & 0xf8;
    const g = rgba[i * 4 + 1] & 0xf8;
    const b = rgba[i * 4 + 2] & 0xf8;
    const key = (r << 16) | (g << 8) | b;
    hist.set(key, (hist.get(key) ?? 0) + 1);
  }

  const targetOpaqueColors = Math.max(2, Math.min(hasTransparency ? maxColors - 1 : maxColors, 255));
  const uniqueColors: number[] = [];
  const uniqueCounts: number[] = [];
  for (const [k, v] of hist) {
    uniqueColors.push(k);
    uniqueCounts.push(v);
  }

  const paletteColors: Array<[number, number, number]> = [];

  if (uniqueColors.length === 0) {
    paletteColors.push([0, 0, 0]);
  } else if (uniqueColors.length <= targetOpaqueColors) {
    for (const c of uniqueColors) {
      paletteColors.push([(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff]);
    }
  } else {
    const boxes: ColorBox[] = [makeColorBox(uniqueColors, uniqueCounts)];
    while (boxes.length < targetOpaqueColors) {
      // Pick box with largest range * count
      let bestIdx = -1;
      let bestScore = -1;
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (box.colors.length <= 1) continue;
        const range = Math.max(box.rMax - box.rMin, box.gMax - box.gMin, box.bMax - box.bMin);
        if (range <= 0) continue;
        const score = range * Math.sqrt(box.total);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;

      const box = boxes[bestIdx];
      const rRange = box.rMax - box.rMin;
      const gRange = box.gMax - box.gMin;
      const bRange = box.bMax - box.bMin;
      const shift = rRange >= gRange && rRange >= bRange ? 16 : gRange >= bRange ? 8 : 0;

      const order = Array.from({ length: box.colors.length }, (_, idx) => idx);
      order.sort((a, b) => ((box.colors[a] >> shift) & 0xff) - ((box.colors[b] >> shift) & 0xff));

      const half = box.total / 2;
      let acc = 0;
      let splitAt = 1;
      for (let i = 0; i < order.length - 1; i++) {
        acc += box.counts[order[i]];
        if (acc >= half) {
          splitAt = i + 1;
          break;
        }
      }

      const leftColors: number[] = [];
      const leftCounts: number[] = [];
      const rightColors: number[] = [];
      const rightCounts: number[] = [];
      for (let i = 0; i < order.length; i++) {
        const idx = order[i];
        if (i < splitAt) {
          leftColors.push(box.colors[idx]);
          leftCounts.push(box.counts[idx]);
        } else {
          rightColors.push(box.colors[idx]);
          rightCounts.push(box.counts[idx]);
        }
      }

      boxes.splice(bestIdx, 1, makeColorBox(leftColors, leftCounts), makeColorBox(rightColors, rightCounts));
    }

    for (const box of boxes) {
      let rSum = 0, gSum = 0, bSum = 0;
      for (let i = 0; i < box.colors.length; i++) {
        const c = box.colors[i];
        const w = box.counts[i];
        rSum += ((c >> 16) & 0xff) * w;
        gSum += ((c >> 8) & 0xff) * w;
        bSum += (c & 0xff) * w;
      }
      const total = Math.max(1, box.total);
      paletteColors.push([Math.round(rSum / total), Math.round(gSum / total), Math.round(bSum / total)]);
    }
  }

  const transparentIndex = hasTransparency ? paletteColors.length : -1;
  const usedEntries = paletteColors.length + (hasTransparency ? 1 : 0);
  let colorBits = 2;
  while (1 << colorBits < usedEntries && colorBits < 8) colorBits++;
  const tableSize = 1 << colorBits;

  const palette = new Uint8Array(tableSize * 3);
  for (let i = 0; i < paletteColors.length; i++) {
    palette[i * 3] = paletteColors[i][0];
    palette[i * 3 + 1] = paletteColors[i][1];
    palette[i * 3 + 2] = paletteColors[i][2];
  }

  const palLen = paletteColors.length;
  const palR = new Int32Array(palLen);
  const palG = new Int32Array(palLen);
  const palB = new Int32Array(palLen);
  for (let i = 0; i < palLen; i++) {
    palR[i] = paletteColors[i][0];
    palG[i] = paletteColors[i][1];
    palB[i] = paletteColors[i][2];
  }

  // Nearest color cache (15-bit RGB -> palette index)
  const nearestCache = new Int16Array(32768).fill(-1);
  const findNearest = (r: number, g: number, b: number): number => {
    const cr = r < 0 ? 0 : r > 255 ? 255 : r;
    const cg = g < 0 ? 0 : g > 255 ? 255 : g;
    const cb = b < 0 ? 0 : b > 255 ? 255 : b;
    const key = ((cr >> 3) << 10) | ((cg >> 3) << 5) | (cb >> 3);
    const cached = nearestCache[key];
    if (cached !== -1) return cached;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < palLen; i++) {
      const dr = cr - palR[i];
      const dg = cg - palG[i];
      const db = cb - palB[i];
      const dist = dr * dr * 2 + dg * dg * 4 + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
        if (dist === 0) break;
      }
    }
    nearestCache[key] = best;
    return best;
  };

  const indices = new Uint8Array(pixelCount);

  if (!dither) {
    for (let i = 0; i < pixelCount; i++) {
      if (rgba[i * 4 + 3] < 128) {
        indices[i] = transparentIndex;
      } else {
        indices[i] = findNearest(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
      }
    }
  } else {
    // Floyd-Steinberg error diffusion
    const errR = new Float32Array(pixelCount);
    const errG = new Float32Array(pixelCount);
    const errB = new Float32Array(pixelCount);

    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const i = rowOff + x;
        if (rgba[i * 4 + 3] < 128) {
          indices[i] = transparentIndex;
          continue;
        }
        const r = rgba[i * 4] + errR[i];
        const g = rgba[i * 4 + 1] + errG[i];
        const b = rgba[i * 4 + 2] + errB[i];
        const idx = findNearest(Math.round(r), Math.round(g), Math.round(b));
        indices[i] = idx;

        const dr = r - palR[idx];
        const dg = g - palG[idx];
        const db = b - palB[idx];

        if (x + 1 < width) {
          const j = i + 1;
          errR[j] += dr * (7 / 16);
          errG[j] += dg * (7 / 16);
          errB[j] += db * (7 / 16);
        }
        if (y + 1 < height) {
          if (x > 0) {
            const j = i + width - 1;
            errR[j] += dr * (3 / 16);
            errG[j] += dg * (3 / 16);
            errB[j] += db * (3 / 16);
          }
          const j = i + width;
          errR[j] += dr * (5 / 16);
          errG[j] += dg * (5 / 16);
          errB[j] += db * (5 / 16);
          if (x + 1 < width) {
            const k = i + width + 1;
            errR[k] += dr * (1 / 16);
            errG[k] += dg * (1 / 16);
            errB[k] += db * (1 / 16);
          }
        }
      }
    }
  }

  return { palette, indices, transparentIndex, colorBits };
}

function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;

  const outBytes: number[] = [];
  let bitBuf = 0;
  let bitCount = 0;
  let subBlock: number[] = [];

  const flushSubBlock = () => {
    if (subBlock.length === 0) return;
    outBytes.push(subBlock.length);
    for (let i = 0; i < subBlock.length; i++) outBytes.push(subBlock[i]);
    subBlock = [];
  };

  const emitCode = (code: number, size: number) => {
    bitBuf |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      subBlock.push(bitBuf & 0xff);
      if (subBlock.length === 255) flushSubBlock();
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };

  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  // Open-addressing hash table for (prefix << 8 | k) -> code
  const tableSize = 8192;
  const keys = new Int32Array(tableSize).fill(-1);
  const vals = new Int16Array(tableSize);

  const resetTable = () => {
    keys.fill(-1);
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emitCode(clearCode, codeSize);
  if (indices.length === 0) {
    emitCode(eoiCode, codeSize);
  } else {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const combined = (prefix << 8) | k;
      let slot = ((combined * 2654435761) >>> 19) & (tableSize - 1);
      let found = -1;
      while (keys[slot] !== -1) {
        if (keys[slot] === combined) {
          found = vals[slot];
          break;
        }
        slot = (slot + 1) & (tableSize - 1);
      }

      if (found !== -1) {
        prefix = found;
      } else {
        emitCode(prefix, codeSize);
        if (nextCode < 4096) {
          keys[slot] = combined;
          vals[slot] = nextCode++;
          if (nextCode > 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
        } else {
          emitCode(clearCode, codeSize);
          resetTable();
        }
        prefix = k;
      }
    }
    emitCode(prefix, codeSize);
    emitCode(eoiCode, codeSize);
  }

  if (bitCount > 0) {
    subBlock.push(bitBuf & 0xff);
  }
  flushSubBlock();
  outBytes.push(0); // Block terminator

  return new Uint8Array(outBytes);
}

async function encodeGif(
  frames: AnimFrame[],
  options: ExportOptions,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  const { width, height, loopCount, gifColors, gifDither } = options;
  const parts: Uint8Array[] = [];

  // Header + Logical Screen Descriptor (no global color table; each frame has its own optimal local palette)
  const header = new Uint8Array(13);
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  header[6] = width & 0xff;
  header[7] = (width >> 8) & 0xff;
  header[8] = height & 0xff;
  header[9] = (height >> 8) & 0xff;
  header[10] = 0x70; // color resolution = 8 bits, no GCT
  header[11] = 0;
  header[12] = 0;
  parts.push(header);

  // NETSCAPE2.0 looping extension
  if (frames.length > 1) {
    const netscape = new Uint8Array(19);
    netscape.set([0x21, 0xff, 0x0b], 0);
    const appId = "NETSCAPE2.0";
    for (let i = 0; i < 11; i++) netscape[3 + i] = appId.charCodeAt(i);
    netscape[14] = 0x03;
    netscape[15] = 0x01;
    const loops = Math.max(0, Math.min(65535, Math.round(loopCount)));
    netscape[16] = loops & 0xff;
    netscape[17] = (loops >> 8) & 0xff;
    netscape[18] = 0x00;
    parts.push(netscape);
  }

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const canvas = renderFrameAtSize(frame, width, height);
    const ctx = canvas.getContext("2d")!;
    const rgba = ctx.getImageData(0, 0, width, height).data;

    const { palette, indices, transparentIndex, colorBits } = quantizeFrame(
      rgba,
      gifColors,
      gifDither,
      width,
      height,
    );

    // Graphic Control Extension
    const gce = new Uint8Array(8);
    gce[0] = 0x21;
    gce[1] = 0xf9;
    gce[2] = 0x04;
    const disposal = transparentIndex >= 0 ? 2 : 1; // 2 = restore to background (clears transparent areas)
    gce[3] = (disposal << 2) | (transparentIndex >= 0 ? 1 : 0);
    const delayCs = Math.max(1, Math.round(frame.delayMs / 10));
    gce[4] = delayCs & 0xff;
    gce[5] = (delayCs >> 8) & 0xff;
    gce[6] = transparentIndex >= 0 ? transparentIndex : 0;
    gce[7] = 0x00;
    parts.push(gce);

    // Image Descriptor with Local Color Table
    const desc = new Uint8Array(10);
    desc[0] = 0x2c;
    desc[1] = 0; desc[2] = 0; // left
    desc[3] = 0; desc[4] = 0; // top
    desc[5] = width & 0xff;
    desc[6] = (width >> 8) & 0xff;
    desc[7] = height & 0xff;
    desc[8] = (height >> 8) & 0xff;
    desc[9] = 0x80 | (colorBits - 1); // LCT flag + LCT size
    parts.push(desc);
    parts.push(palette);

    // LZW image data
    const minCodeSize = Math.max(2, colorBits);
    parts.push(new Uint8Array([minCodeSize]));
    parts.push(lzwEncode(indices, minCodeSize));

    onProgress?.(Math.round(((i + 1) / frames.length) * 100));
    await yieldToMain();
  }

  parts.push(new Uint8Array([0x3b])); // GIF Trailer
  return new Blob(parts as BlobPart[], { type: "image/gif" });
}

// ============================================================================
// Pure-JS APNG Encoder (PNG Sub-filter + CompressionStream deflate)
// ============================================================================

async function zlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "function") {
    const cs = new CompressionStream("deflate");
    const writer = cs.writable.getWriter();
    void writer.write(raw as BufferSource);
    void writer.close();
    const res = new Response(cs.readable);
    return new Uint8Array(await res.arrayBuffer());
  }
  throw new Error("CompressionStream('deflate') is not supported in this browser");
}

function buildFilteredScanlines(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = width * 4;
  const out = new Uint8Array((rowBytes + 1) * height);
  for (let y = 0; y < height; y++) {
    const srcOff = y * rowBytes;
    const dstOff = y * (rowBytes + 1);
    out[dstOff] = 1; // Filter type 1 = Sub (fast & compresses well for RGBA)
    for (let x = 0; x < rowBytes; x++) {
      const cur = rgba[srcOff + x];
      const left = x >= 4 ? rgba[srcOff + x - 4] : 0;
      out[dstOff + 1 + x] = (cur - left) & 0xff;
    }
  }
  return out;
}

async function encodeApng(
  frames: AnimFrame[],
  options: ExportOptions,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  const { width, height, loopCount } = options;
  const parts: Uint8Array[] = [];

  // PNG Signature
  parts.push(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  // IHDR: 8-bit RGBA (colorType = 6)
  const ihdr = new Uint8Array(13);
  const ihdrDv = new DataView(ihdr.buffer);
  ihdrDv.setUint32(0, width, false);
  ihdrDv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  parts.push(makePngChunk("IHDR", ihdr));

  // acTL (only needed when > 1 frame, but valid for 1 frame too as APNG)
  const actl = new Uint8Array(8);
  const actlDv = new DataView(actl.buffer);
  actlDv.setUint32(0, frames.length, false);
  actlDv.setUint32(4, Math.max(0, Math.round(loopCount)), false);
  parts.push(makePngChunk("acTL", actl));

  let seqNum = 0;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const canvas = renderFrameAtSize(frame, width, height);
    const ctx = canvas.getContext("2d")!;
    const rgba = ctx.getImageData(0, 0, width, height).data;

    // fcTL
    const fctl = new Uint8Array(26);
    const fctlDv = new DataView(fctl.buffer);
    fctlDv.setUint32(0, seqNum++, false);
    fctlDv.setUint32(4, width, false);
    fctlDv.setUint32(8, height, false);
    fctlDv.setUint32(12, 0, false); // x_offset
    fctlDv.setUint32(16, 0, false); // y_offset
    fctlDv.setUint16(20, Math.max(10, Math.min(65535, Math.round(frame.delayMs))), false);
    fctlDv.setUint16(22, 1000, false); // delay_den = 1000 (ms)
    fctl[24] = 1; // APNG_DISPOSE_OP_BACKGROUND
    fctl[25] = 0; // APNG_BLEND_OP_SOURCE
    parts.push(makePngChunk("fcTL", fctl));

    const scanlines = buildFilteredScanlines(rgba, width, height);
    const compressed = await zlibDeflate(scanlines);

    if (i === 0) {
      parts.push(makePngChunk("IDAT", compressed));
    } else {
      const fdat = new Uint8Array(4 + compressed.length);
      new DataView(fdat.buffer).setUint32(0, seqNum++, false);
      fdat.set(compressed, 4);
      parts.push(makePngChunk("fdAT", fdat));
    }

    onProgress?.(Math.round(((i + 1) / frames.length) * 100));
    await yieldToMain();
  }

  parts.push(makePngChunk("IEND", new Uint8Array(0)));
  // Ensure crc32 is referenced (used inside makePngChunk)
  void crc32;
  return new Blob(parts as BlobPart[], { type: "image/apng" });
}

// ============================================================================
// Pure-JS Animated WebP Muxer (canvas.toBlob("image/webp") + RIFF ANMF muxing)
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
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

function extractWebpFrameBitstream(webpBytes: Uint8Array): { chunks: Uint8Array[]; hasAlpha: boolean } {
  const dv = new DataView(webpBytes.buffer, webpBytes.byteOffset, webpBytes.byteLength);
  const riff = String.fromCharCode(webpBytes[0], webpBytes[1], webpBytes[2], webpBytes[3]);
  const webp = String.fromCharCode(webpBytes[8], webpBytes[9], webpBytes[10], webpBytes[11]);
  if (riff !== "RIFF" || webp !== "WEBP") {
    throw new Error("Browser does not support WebP canvas encoding");
  }

  const chunks: Uint8Array[] = [];
  let hasAlpha = false;
  let offset = 12;

  while (offset + 8 <= webpBytes.length) {
    const fourcc = String.fromCharCode(
      webpBytes[offset],
      webpBytes[offset + 1],
      webpBytes[offset + 2],
      webpBytes[offset + 3],
    );
    const size = dv.getUint32(offset + 4, true);
    const payload = webpBytes.subarray(offset + 8, Math.min(offset + 8 + size, webpBytes.length));
    offset += 8 + size + (size & 1);

    if (fourcc === "ALPH") {
      hasAlpha = true;
      chunks.push(makeRiffChunk(fourcc, payload));
    } else if (fourcc === "VP8 " || fourcc === "VP8L") {
      if (fourcc === "VP8L") {
        // VP8L may contain alpha; check bit 4 of byte 4 (alpha_is_used)
        if (payload.length >= 5 && (payload[4] & 0x10) !== 0) {
          hasAlpha = true;
        }
      }
      chunks.push(makeRiffChunk(fourcc, payload));
    }
  }

  return { chunks, hasAlpha };
}

async function encodeAnimatedWebp(
  frames: AnimFrame[],
  options: ExportOptions,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  const { width, height, loopCount, webpQuality } = options;
  const q = Math.max(0.01, Math.min(1, webpQuality / 100));

  // If single frame, just encode directly
  if (frames.length === 1) {
    const canvas = renderFrameAtSize(frames[0], width, height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", q));
    if (!blob) throw new Error("Failed to encode WebP frame");
    const check = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (String.fromCharCode(check[8], check[9], check[10], check[11]) !== "WEBP") {
      throw new Error("Browser does not support WebP canvas encoding");
    }
    onProgress?.(100);
    return blob;
  }

  const anmfChunks: Uint8Array[] = [];
  let anyAlpha = false;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const canvas = renderFrameAtSize(frame, width, height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", q));
    if (!blob) throw new Error("Failed to encode WebP frame");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const { chunks, hasAlpha } = extractWebpFrameBitstream(bytes);
    if (hasAlpha) anyAlpha = true;

    let bitstreamLen = 0;
    for (const c of chunks) bitstreamLen += c.length;

    const anmfPayload = new Uint8Array(16 + bitstreamLen);
    writeU24LE(anmfPayload, 0, 0); // frame X / 2
    writeU24LE(anmfPayload, 3, 0); // frame Y / 2
    writeU24LE(anmfPayload, 6, width - 1);
    writeU24LE(anmfPayload, 9, height - 1);
    writeU24LE(anmfPayload, 12, Math.max(10, Math.round(frame.delayMs)));
    anmfPayload[15] = 0x03; // bit 1 = 1 (do not blend), bit 0 = 1 (dispose to background)

    let p = 16;
    for (const c of chunks) {
      anmfPayload.set(c, p);
      p += c.length;
    }

    anmfChunks.push(makeRiffChunk("ANMF", anmfPayload));
    onProgress?.(Math.round(((i + 1) / frames.length) * 100));
    await yieldToMain();
  }

  // VP8X header
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x02 | (anyAlpha ? 0x10 : 0x00); // Animation flag + optional Alpha flag
  writeU24LE(vp8x, 4, width - 1);
  writeU24LE(vp8x, 7, height - 1);
  const vp8xChunk = makeRiffChunk("VP8X", vp8x);

  // ANIM header
  const anim = new Uint8Array(6);
  // background color BGRA = transparent (0,0,0,0)
  const loops = Math.max(0, Math.min(65535, Math.round(loopCount)));
  anim[4] = loops & 0xff;
  anim[5] = (loops >> 8) & 0xff;
  const animChunk = makeRiffChunk("ANIM", anim);

  let bodySize = 4 + vp8xChunk.length + animChunk.length;
  for (const c of anmfChunks) bodySize += c.length;

  const riffHeader = new Uint8Array(12);
  riffHeader.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  new DataView(riffHeader.buffer).setUint32(4, bodySize, true);
  riffHeader.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP

  return new Blob([riffHeader, vp8xChunk, animChunk, ...anmfChunks] as BlobPart[], {
    type: "image/webp",
  });
}

// ============================================================================
// Unified Export Entry Point
// ============================================================================

export async function encodeAnimation(
  frames: AnimFrame[],
  options: ExportOptions,
  onProgress?: (pct: number) => void,
): Promise<ExportResult> {
  if (frames.length === 0) {
    throw new Error("Cannot export an animation with 0 frames");
  }

  const durationMs = frames.reduce((sum, f) => sum + f.delayMs, 0);

  if (options.format === "gif") {
    const blob = await encodeGif(frames, options, onProgress);
    return {
      blob,
      format: "gif",
      mimeType: "image/gif",
      extension: "gif",
      width: options.width,
      height: options.height,
      frameCount: frames.length,
      durationMs,
    };
  }

  if (options.format === "apng") {
    const blob = await encodeApng(frames, options, onProgress);
    return {
      blob,
      format: "apng",
      mimeType: "image/apng",
      extension: "png",
      width: options.width,
      height: options.height,
      frameCount: frames.length,
      durationMs,
    };
  }

  const blob = await encodeAnimatedWebp(frames, options, onProgress);
  return {
    blob,
    format: "webp",
    mimeType: "image/webp",
    extension: "webp",
    width: options.width,
    height: options.height,
    frameCount: frames.length,
    durationMs,
  };
}

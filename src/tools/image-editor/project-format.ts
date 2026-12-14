import { BlendMode, cloneImageFromRaw } from "./jimp-instance";
import type { EditorLayer, Rect, TextLayerData } from "./editor-types";

/**
 * Custom binary project format (.pwimg) for saving and restoring full editor state:
 *
 * Header (9 bytes):
 *   [0..5]  Magic: "PWIMG\0" (0x50, 0x57, 0x49, 0x4D, 0x47, 0x00)
 *   [6]     Version major (1)
 *   [7]     Version minor (0)
 *   [8]     Flags: bit 0 (0x01) = gzip-compressed payload
 *
 * Payload (uncompressed or gzip-compressed):
 *   [0..3]  uint32 LE: manifestByteLength
 *   [4 .. 4 + manifestByteLength - 1]: UTF-8 JSON manifest
 *   [remaining]: concatenated raw RGBA pixel buffers for each layer in manifest order
 */

const MAGIC = [0x50, 0x57, 0x49, 0x4d, 0x47, 0x00] as const;
const FORMAT_MAJOR = 1;
const FORMAT_MINOR = 0;
const HEADER_SIZE = 9;
const FLAG_GZIP = 0x01;

export const PROJECT_FILE_EXT = "pwimg";

interface SerializedLayerMeta {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
  x: number;
  y: number;
  width: number;
  height: number;
  byteLength: number;
  textData?: TextLayerData;
}

interface ProjectManifest {
  version: number;
  docName: string;
  width: number;
  height: number;
  activeLayerId: string;
  fgColor: string;
  bgColor: string;
  selection: Rect | null;
  layers: SerializedLayerMeta[];
}

export interface ProjectState {
  docName: string;
  width: number;
  height: number;
  activeLayerId: string;
  fgColor: string;
  bgColor: string;
  selection: Rect | null;
  layers: EditorLayer[];
}

export function isProjectBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < HEADER_SIZE + 4) return false;
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC[i]) return false;
  }
  return true;
}

async function gzipCompress(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    writer.write(copy);
    writer.close();
    const compressed = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(compressed);
  } catch {
    return null;
  }
}

async function gzipDecompress(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream is not supported in this browser");
  }
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  writer.write(copy);
  writer.close();
  const decompressed = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(decompressed);
}

export async function encodeProjectFile(state: ProjectState): Promise<Blob> {
  const layerMetas: SerializedLayerMeta[] = state.layers.map((l) => ({
    id: l.id,
    name: l.name,
    visible: l.visible,
    locked: l.locked,
    opacity: l.opacity,
    blendMode: l.blendMode,
    x: l.x,
    y: l.y,
    width: l.image.width,
    height: l.image.height,
    byteLength: l.image.bitmap.data.byteLength,
    textData: l.textData ? { ...l.textData } : undefined,
  }));

  const manifest: ProjectManifest = {
    version: FORMAT_MAJOR,
    docName: state.docName,
    width: state.width,
    height: state.height,
    activeLayerId: state.activeLayerId,
    fgColor: state.fgColor,
    bgColor: state.bgColor,
    selection: state.selection,
    layers: layerMetas,
  };

  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  let totalPixelBytes = 0;
  for (const l of state.layers) {
    totalPixelBytes += l.image.bitmap.data.byteLength;
  }

  const rawPayload = new Uint8Array(4 + manifestBytes.byteLength + totalPixelBytes);
  const payloadView = new DataView(rawPayload.buffer);
  payloadView.setUint32(0, manifestBytes.byteLength, true);
  rawPayload.set(manifestBytes, 4);

  let offset = 4 + manifestBytes.byteLength;
  for (const l of state.layers) {
    rawPayload.set(l.image.bitmap.data, offset);
    offset += l.image.bitmap.data.byteLength;
  }

  const compressed = await gzipCompress(rawPayload);
  const useGzip = compressed !== null;
  const body = useGzip ? compressed : rawPayload;

  const out = new Uint8Array(HEADER_SIZE + body.byteLength);
  out.set(MAGIC, 0);
  out[6] = FORMAT_MAJOR;
  out[7] = FORMAT_MINOR;
  out[8] = useGzip ? FLAG_GZIP : 0;
  out.set(body, HEADER_SIZE);

  return new Blob([out], { type: "application/octet-stream" });
}

export async function decodeProjectFile(bytes: Uint8Array): Promise<ProjectState> {
  if (!isProjectBytes(bytes)) {
    throw new Error("Invalid PWIMG project header");
  }
  const major = bytes[6]!;
  if (major > FORMAT_MAJOR) {
    throw new Error(`Unsupported project version: ${major}`);
  }
  const flags = bytes[8]!;
  const body = bytes.subarray(HEADER_SIZE);
  const payload = (flags & FLAG_GZIP) !== 0 ? await gzipDecompress(body) : body;

  if (payload.byteLength < 4) {
    throw new Error("Corrupted project file: payload too short");
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const manifestLen = view.getUint32(0, true);
  if (4 + manifestLen > payload.byteLength) {
    throw new Error("Corrupted project file: invalid manifest length");
  }

  const manifestJson = new TextDecoder().decode(payload.subarray(4, 4 + manifestLen));
  const manifest = JSON.parse(manifestJson) as ProjectManifest;

  if (!Array.isArray(manifest.layers) || manifest.layers.length === 0) {
    throw new Error("Corrupted project file: no layers found");
  }

  let offset = 4 + manifestLen;
  const validBlendModes = new Set<string>(Object.values(BlendMode));
  const layers: EditorLayer[] = [];

  for (const meta of manifest.layers) {
    const expectedBytes = meta.width * meta.height * 4;
    const byteLen = meta.byteLength || expectedBytes;
    if (offset + byteLen > payload.byteLength || byteLen !== expectedBytes) {
      throw new Error(`Corrupted layer data for "${meta.name}"`);
    }
    const pixelSlice = payload.subarray(offset, offset + byteLen);
    offset += byteLen;

    layers.push({
      id: meta.id,
      name: meta.name,
      visible: Boolean(meta.visible),
      locked: Boolean(meta.locked),
      opacity: Math.max(0, Math.min(100, Number(meta.opacity) || 0)),
      blendMode: validBlendModes.has(meta.blendMode) ? meta.blendMode : BlendMode.SRC_OVER,
      x: Math.round(Number(meta.x) || 0),
      y: Math.round(Number(meta.y) || 0),
      image: cloneImageFromRaw(meta.width, meta.height, pixelSlice),
      textData: meta.textData ? { ...meta.textData } : undefined,
    });
  }

  const activeLayerId = layers.some((l) => l.id === manifest.activeLayerId)
    ? manifest.activeLayerId
    : layers[layers.length - 1]!.id;

  return {
    docName: manifest.docName || "project",
    width: Math.max(1, Math.round(manifest.width)),
    height: Math.max(1, Math.round(manifest.height)),
    activeLayerId,
    fgColor: manifest.fgColor || "#2563eb",
    bgColor: manifest.bgColor || "#ffffff",
    selection: manifest.selection ?? null,
    layers,
  };
}

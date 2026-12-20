import type {
  AiGenerationSummary,
  ExifEntry,
  GpsCoordinates,
  ParsedImageMetadata,
  PngTextChunk,
} from "./types";

const textDecoderUtf8 = new TextDecoder("utf-8", { fatal: false });
const textDecoderLatin1 = new TextDecoder("iso-8859-1", { fatal: false });

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function formatAspectRatio(w: number, h: number): string {
  if (!w || !h) return "";
  const d = gcd(w, h);
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  if (rw > 40 || rh > 40) {
    return `${(w / h).toFixed(2)}:1`;
  }
  return `${rw}:${rh}`;
}

async function inflateZlib(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === "undefined") return null;
  for (const format of ["deflate", "deflate-raw"] as const) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      void writer.write(copy);
      void writer.close();
      const resp = new Response(ds.readable);
      const buf = await resp.arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // try next format
    }
  }
  return null;
}

function tryPrettyJson(text: string): { isJson: boolean; prettyJson?: string; parsed?: unknown } {
  const trimmed = text.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        isJson: true,
        prettyJson: JSON.stringify(parsed, null, 2),
        parsed,
      };
    } catch {
      return { isJson: false };
    }
  }
  return { isJson: false };
}

function findBytes(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
  const limit = haystack.length - needle.length;
  outer: for (let i = start; i <= limit; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

/* ===========================
 * EXIF / TIFF Parser
 * =========================== */

interface TagMeta {
  name: string;
  group: ExifEntry["group"];
}

const IFD0_TAGS: Record<number, TagMeta> = {
  0x010e: { name: "ImageDescription", group: "image" },
  0x010f: { name: "Make", group: "camera" },
  0x0110: { name: "Model", group: "camera" },
  0x0112: { name: "Orientation", group: "image" },
  0x011a: { name: "XResolution", group: "image" },
  0x011b: { name: "YResolution", group: "image" },
  0x0128: { name: "ResolutionUnit", group: "image" },
  0x0131: { name: "Software", group: "image" },
  0x0132: { name: "DateTime", group: "datetime" },
  0x013b: { name: "Artist", group: "image" },
  0x013e: { name: "WhitePoint", group: "image" },
  0x8298: { name: "Copyright", group: "image" },
  0x8769: { name: "ExifIFDPointer", group: "other" },
  0x8825: { name: "GPSInfoIFDPointer", group: "gps" },
  0x9c9b: { name: "XPTitle", group: "image" },
  0x9c9c: { name: "XPComment", group: "other" },
  0x9c9d: { name: "XPAuthor", group: "image" },
  0x9c9e: { name: "XPKeywords", group: "image" },
  0x9c9f: { name: "XPSubject", group: "image" },
};

const EXIF_TAGS: Record<number, TagMeta> = {
  0x829a: { name: "ExposureTime", group: "exposure" },
  0x829d: { name: "FNumber", group: "exposure" },
  0x8822: { name: "ExposureProgram", group: "exposure" },
  0x8827: { name: "ISOSpeedRatings", group: "exposure" },
  0x8832: { name: "RecommendedExposureIndex", group: "exposure" },
  0x9000: { name: "ExifVersion", group: "image" },
  0x9003: { name: "DateTimeOriginal", group: "datetime" },
  0x9004: { name: "DateTimeDigitized", group: "datetime" },
  0x9010: { name: "OffsetTime", group: "datetime" },
  0x9011: { name: "OffsetTimeOriginal", group: "datetime" },
  0x9201: { name: "ShutterSpeedValue", group: "exposure" },
  0x9202: { name: "ApertureValue", group: "exposure" },
  0x9203: { name: "BrightnessValue", group: "exposure" },
  0x9204: { name: "ExposureBiasValue", group: "exposure" },
  0x9205: { name: "MaxApertureValue", group: "exposure" },
  0x9207: { name: "MeteringMode", group: "exposure" },
  0x9208: { name: "LightSource", group: "exposure" },
  0x9209: { name: "Flash", group: "exposure" },
  0x920a: { name: "FocalLength", group: "exposure" },
  0x9286: { name: "UserComment", group: "other" },
  0xa001: { name: "ColorSpace", group: "image" },
  0xa002: { name: "PixelXDimension", group: "image" },
  0xa003: { name: "PixelYDimension", group: "image" },
  0xa20e: { name: "FocalPlaneXResolution", group: "camera" },
  0xa20f: { name: "FocalPlaneYResolution", group: "camera" },
  0xa402: { name: "ExposureMode", group: "exposure" },
  0xa403: { name: "WhiteBalance", group: "exposure" },
  0xa404: { name: "DigitalZoomRatio", group: "exposure" },
  0xa405: { name: "FocalLengthIn35mmFilm", group: "exposure" },
  0xa406: { name: "SceneCaptureType", group: "exposure" },
  0xa420: { name: "ImageUniqueID", group: "image" },
  0xa430: { name: "CameraOwnerName", group: "camera" },
  0xa431: { name: "BodySerialNumber", group: "camera" },
  0xa432: { name: "LensSpecification", group: "camera" },
  0xa433: { name: "LensMake", group: "camera" },
  0xa434: { name: "LensModel", group: "camera" },
};

const GPS_TAGS: Record<number, TagMeta> = {
  0x0000: { name: "GPSVersionID", group: "gps" },
  0x0001: { name: "GPSLatitudeRef", group: "gps" },
  0x0002: { name: "GPSLatitude", group: "gps" },
  0x0003: { name: "GPSLongitudeRef", group: "gps" },
  0x0004: { name: "GPSLongitude", group: "gps" },
  0x0005: { name: "GPSAltitudeRef", group: "gps" },
  0x0006: { name: "GPSAltitude", group: "gps" },
  0x0007: { name: "GPSTimeStamp", group: "gps" },
  0x001d: { name: "GPSDateStamp", group: "gps" },
};

const ORIENTATION_MAP: Record<number, string> = {
  1: "1 (Normal)",
  2: "2 (Mirror Horizontal)",
  3: "3 (Rotate 180°)",
  4: "4 (Mirror Vertical)",
  5: "5 (Mirror Horizontal & Rotate 270° CW)",
  6: "6 (Rotate 90° CW)",
  7: "7 (Mirror Horizontal & Rotate 90° CW)",
  8: "8 (Rotate 270° CW)",
};

const EXPOSURE_PROGRAM_MAP: Record<number, string> = {
  0: "Not Defined",
  1: "Manual",
  2: "Program AE",
  3: "Aperture-priority AE",
  4: "Shutter speed priority AE",
  5: "Creative (Slow speed)",
  6: "Action (High speed)",
  7: "Portrait",
  8: "Landscape",
};

const METERING_MODE_MAP: Record<number, string> = {
  0: "Unknown",
  1: "Average",
  2: "Center-weighted average",
  3: "Spot",
  4: "Multi-spot",
  5: "Multi-segment",
  6: "Partial",
  255: "Other",
};

const COLOR_SPACE_MAP: Record<number, string> = {
  1: "sRGB",
  2: "Adobe RGB",
  65535: "Uncalibrated",
};

const WHITE_BALANCE_MAP: Record<number, string> = {
  0: "Auto",
  1: "Manual",
};

function decodeUserComment(bytes: Uint8Array): string {
  if (bytes.length < 8) {
    return textDecoderUtf8.decode(bytes).replace(/\0+$/g, "").trim();
  }
  const prefix = textDecoderLatin1.decode(bytes.subarray(0, 8));
  const payload = bytes.subarray(8);
  if (prefix.startsWith("ASCII")) {
    return textDecoderUtf8.decode(payload).replace(/\0+$/g, "").trim();
  }
  if (prefix.startsWith("UNICODE")) {
    // Detect UTF-16BE vs UTF-16LE
    let zerosEven = 0;
    let zerosOdd = 0;
    const sample = Math.min(payload.length, 64);
    for (let i = 0; i < sample; i++) {
      if (payload[i] === 0) {
        if (i % 2 === 0) zerosEven++;
        else zerosOdd++;
      }
    }
    const encoding = zerosEven > zerosOdd ? "utf-16be" : "utf-16le";
    try {
      return new TextDecoder(encoding).decode(payload).replace(/\0+$/g, "").trim();
    } catch {
      return textDecoderUtf8.decode(payload).replace(/\0+$/g, "").trim();
    }
  }
  return textDecoderUtf8.decode(bytes).replace(/\0+$/g, "").trim();
}

function decodeUtf16Le(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-16le").decode(bytes).replace(/\0+$/g, "").trim();
  } catch {
    return textDecoderUtf8.decode(bytes).replace(/\0+$/g, "").trim();
  }
}

function formatExifValue(tagId: number, name: string, raw: string | number | number[]): string {
  if (typeof raw === "string") return raw;
  const num = Array.isArray(raw) ? raw[0] : raw;

  if (tagId === 0x0112 && typeof num === "number") {
    return ORIENTATION_MAP[num] ?? String(num);
  }
  if (tagId === 0x8822 && typeof num === "number") {
    return EXPOSURE_PROGRAM_MAP[num] ?? String(num);
  }
  if (tagId === 0x9207 && typeof num === "number") {
    return METERING_MODE_MAP[num] ?? String(num);
  }
  if (tagId === 0xa001 && typeof num === "number") {
    return COLOR_SPACE_MAP[num] ?? String(num);
  }
  if (tagId === 0xa403 && typeof num === "number") {
    return WHITE_BALANCE_MAP[num] ?? String(num);
  }
  if (tagId === 0x9209 && typeof num === "number") {
    return (num & 1) === 1 ? `Fired (${num})` : `Did not fire (${num})`;
  }
  if (tagId === 0x829a && typeof num === "number" && num > 0) {
    if (num >= 1) return `${Number(num.toFixed(2))} s`;
    const denom = Math.round(1 / num);
    return `1/${denom} s`;
  }
  if (tagId === 0x829d && typeof num === "number" && num > 0) {
    return `f/${Number(num.toFixed(1))}`;
  }
  if (tagId === 0x920a && typeof num === "number") {
    return `${Number(num.toFixed(1))} mm`;
  }
  if (tagId === 0xa405 && typeof num === "number") {
    return `${num} mm`;
  }
  if (tagId === 0x9204 && typeof num === "number") {
    const sign = num > 0 ? "+" : "";
    return `${sign}${Number(num.toFixed(2))} EV`;
  }
  if (tagId === 0x0128 && typeof num === "number") {
    return num === 2 ? "inches" : num === 3 ? "cm" : String(num);
  }
  if (name === "GPSLatitude" || name === "GPSLongitude") {
    if (Array.isArray(raw) && raw.length >= 3) {
      return `${raw[0]}° ${raw[1]}' ${Number(raw[2]).toFixed(2)}"`;
    }
  }
  if (Array.isArray(raw)) {
    return raw.map((v) => (Number.isInteger(v) ? String(v) : Number(v.toFixed(4)))).join(", ");
  }
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(4)));
}

function parseTiffExif(tiffBytes: Uint8Array): { entries: ExifEntry[]; gps?: GpsCoordinates } {
  const entries: ExifEntry[] = [];
  if (tiffBytes.length < 8) return { entries };

  const view = new DataView(tiffBytes.buffer, tiffBytes.byteOffset, tiffBytes.byteLength);
  const byteOrder = view.getUint16(0, false);
  const littleEndian = byteOrder === 0x4949; // "II"
  if (!littleEndian && byteOrder !== 0x4d4d) return { entries }; // "MM"

  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) return { entries };

  const firstIfdOffset = view.getUint32(4, littleEndian);
  const visitedOffsets = new Set<number>();

  const gpsData: {
    latRef?: string;
    lat?: number[];
    lonRef?: string;
    lon?: number[];
    altRef?: number;
    alt?: number;
  } = {};

  function readIfd(offset: number, tagDict: Record<number, TagMeta>, isGps = false) {
    if (offset <= 0 || offset + 2 > tiffBytes.length || visitedOffsets.has(offset)) return;
    visitedOffsets.add(offset);

    const count = view.getUint16(offset, littleEndian);
    let exifPointer = 0;
    let gpsPointer = 0;

    const TYPE_SIZES: Record<number, number> = {
      1: 1, // BYTE
      2: 1, // ASCII
      3: 2, // SHORT
      4: 4, // LONG
      5: 8, // RATIONAL
      6: 1, // SBYTE
      7: 1, // UNDEFINED
      8: 2, // SSHORT
      9: 4, // SLONG
      10: 8, // SRATIONAL
      11: 4, // FLOAT
      12: 8, // DOUBLE
    };

    for (let i = 0; i < count; i++) {
      const entryOffset = offset + 2 + i * 12;
      if (entryOffset + 12 > tiffBytes.length) break;

      const tagId = view.getUint16(entryOffset, littleEndian);
      const type = view.getUint16(entryOffset + 2, littleEndian);
      const numValues = view.getUint32(entryOffset + 4, littleEndian);
      const typeSize = TYPE_SIZES[type] ?? 0;
      if (!typeSize || numValues > 1000000) continue;

      const totalBytes = typeSize * numValues;
      const valueOffset =
        totalBytes <= 4 ? entryOffset + 8 : view.getUint32(entryOffset + 8, littleEndian);

      if (valueOffset + totalBytes > tiffBytes.length) continue;

      if (tagId === 0x8769 && !isGps) {
        exifPointer = view.getUint32(entryOffset + 8, littleEndian);
        continue;
      }
      if (tagId === 0x8825 && !isGps) {
        gpsPointer = view.getUint32(entryOffset + 8, littleEndian);
        continue;
      }

      const meta = tagDict[tagId];
      if (!meta) continue;

      let raw: string | number | number[] | undefined;

      if (tagId === 0x9286) {
        // UserComment
        raw = decodeUserComment(tiffBytes.subarray(valueOffset, valueOffset + totalBytes));
      } else if (tagId >= 0x9c9b && tagId <= 0x9c9f) {
        // Windows XP* UTF-16LE tags
        raw = decodeUtf16Le(tiffBytes.subarray(valueOffset, valueOffset + totalBytes));
      } else if (tagId === 0x9000) {
        // ExifVersion
        raw = textDecoderLatin1.decode(tiffBytes.subarray(valueOffset, valueOffset + totalBytes));
      } else if (type === 2) {
        // ASCII
        const slice = tiffBytes.subarray(valueOffset, valueOffset + totalBytes);
        raw = textDecoderUtf8.decode(slice).replace(/\0+$/g, "").trim();
      } else if (type === 1 || type === 7) {
        if (numValues === 1) {
          raw = view.getUint8(valueOffset);
        } else if (numValues <= 16) {
          const arr: number[] = [];
          for (let j = 0; j < numValues; j++) arr.push(view.getUint8(valueOffset + j));
          raw = arr;
        }
      } else if (type === 3) {
        if (numValues === 1) {
          raw = view.getUint16(valueOffset, littleEndian);
        } else if (numValues <= 16) {
          const arr: number[] = [];
          for (let j = 0; j < numValues; j++) {
            arr.push(view.getUint16(valueOffset + j * 2, littleEndian));
          }
          raw = arr;
        }
      } else if (type === 4) {
        if (numValues === 1) {
          raw = view.getUint32(valueOffset, littleEndian);
        } else if (numValues <= 16) {
          const arr: number[] = [];
          for (let j = 0; j < numValues; j++) {
            arr.push(view.getUint32(valueOffset + j * 4, littleEndian));
          }
          raw = arr;
        }
      } else if (type === 5) {
        // RATIONAL
        const arr: number[] = [];
        for (let j = 0; j < Math.min(numValues, 8); j++) {
          const num = view.getUint32(valueOffset + j * 8, littleEndian);
          const den = view.getUint32(valueOffset + j * 8 + 4, littleEndian);
          arr.push(den ? num / den : 0);
        }
        raw = arr.length === 1 ? arr[0] : arr;
      } else if (type === 9) {
        raw = view.getInt32(valueOffset, littleEndian);
      } else if (type === 10) {
        // SRATIONAL
        const arr: number[] = [];
        for (let j = 0; j < Math.min(numValues, 8); j++) {
          const num = view.getInt32(valueOffset + j * 8, littleEndian);
          const den = view.getInt32(valueOffset + j * 8 + 4, littleEndian);
          arr.push(den ? num / den : 0);
        }
        raw = arr.length === 1 ? arr[0] : arr;
      }

      if (raw === undefined || raw === "") continue;

      if (isGps) {
        if (tagId === 0x0001 && typeof raw === "string") gpsData.latRef = raw;
        if (tagId === 0x0002 && Array.isArray(raw)) gpsData.lat = raw;
        if (tagId === 0x0003 && typeof raw === "string") gpsData.lonRef = raw;
        if (tagId === 0x0004 && Array.isArray(raw)) gpsData.lon = raw;
        if (tagId === 0x0005 && typeof raw === "number") gpsData.altRef = raw;
        if (tagId === 0x0006 && typeof raw === "number") gpsData.alt = raw;
      }

      entries.push({
        tagId,
        tagName: meta.name,
        group: meta.group,
        value: formatExifValue(tagId, meta.name, raw),
        rawValue: raw,
      });
    }

    if (exifPointer > 0) readIfd(exifPointer, EXIF_TAGS, false);
    if (gpsPointer > 0) readIfd(gpsPointer, GPS_TAGS, true);
  }

  readIfd(firstIfdOffset, IFD0_TAGS, false);

  let gps: GpsCoordinates | undefined;
  if (gpsData.lat && gpsData.lat.length >= 3 && gpsData.lon && gpsData.lon.length >= 3) {
    let lat = gpsData.lat[0] + gpsData.lat[1] / 60 + gpsData.lat[2] / 3600;
    let lon = gpsData.lon[0] + gpsData.lon[1] / 60 + gpsData.lon[2] / 3600;
    if (gpsData.latRef?.toUpperCase() === "S") lat = -lat;
    if (gpsData.lonRef?.toUpperCase() === "W") lon = -lon;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      const alt =
        typeof gpsData.alt === "number"
          ? gpsData.altRef === 1
            ? -gpsData.alt
            : gpsData.alt
          : undefined;
      gps = {
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lon.toFixed(6)),
        altitude: alt !== undefined ? Number(alt.toFixed(1)) : undefined,
        formatted: `${lat.toFixed(6)}, ${lon.toFixed(6)}${alt !== undefined ? ` (${alt.toFixed(1)}m)` : ""}`,
      };
    }
  }

  return { entries, gps };
}

/* ===========================
 * Format-specific parsers
 * =========================== */

const PNG_COLOR_TYPES: Record<number, string> = {
  0: "Grayscale",
  2: "RGB",
  3: "Indexed Palette",
  4: "Grayscale + Alpha",
  6: "RGBA",
};

async function parsePng(
  bytes: Uint8Array,
  meta: ParsedImageMetadata,
): Promise<void> {
  meta.basic.format = "PNG";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8; // skip 8-byte PNG signature

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = textDecoderLatin1.decode(bytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;

    const data = bytes.subarray(dataStart, dataEnd);

    if (type === "IHDR" && length >= 13) {
      meta.basic.width = view.getUint32(dataStart, false);
      meta.basic.height = view.getUint32(dataStart + 4, false);
      meta.basic.bitDepth = bytes[dataStart + 8];
      const ct = bytes[dataStart + 9];
      meta.basic.colorType = PNG_COLOR_TYPES[ct] ?? `Type ${ct}`;
    } else if (type === "pHYs" && length >= 9) {
      const ppuX = view.getUint32(dataStart, false);
      const ppuY = view.getUint32(dataStart + 4, false);
      const unit = bytes[dataStart + 8];
      if (unit === 1 && ppuX > 0 && ppuY > 0) {
        const dpiX = Math.round(ppuX * 0.0254);
        const dpiY = Math.round(ppuY * 0.0254);
        meta.basic.dpi = dpiX === dpiY ? `${dpiX} DPI` : `${dpiX} × ${dpiY} DPI`;
      }
    } else if (type === "tEXt") {
      const nullIdx = data.indexOf(0);
      if (nullIdx > 0) {
        const keyword = textDecoderLatin1.decode(data.subarray(0, nullIdx));
        // ComfyUI & A1111 write UTF-8 or Latin-1 in tEXt; UTF-8 handles ASCII & Unicode gracefully
        const text = textDecoderUtf8.decode(data.subarray(nullIdx + 1));
        const jsonInfo = tryPrettyJson(text);
        meta.pngChunks.push({
          type: "tEXt",
          keyword,
          text,
          isJson: jsonInfo.isJson,
          prettyJson: jsonInfo.prettyJson,
        });
      }
    } else if (type === "zTXt") {
      const nullIdx = data.indexOf(0);
      if (nullIdx > 0 && nullIdx + 2 <= data.length) {
        const keyword = textDecoderLatin1.decode(data.subarray(0, nullIdx));
        const compressed = data.subarray(nullIdx + 2);
        const inflated = await inflateZlib(compressed);
        if (inflated) {
          const text = textDecoderUtf8.decode(inflated);
          const jsonInfo = tryPrettyJson(text);
          meta.pngChunks.push({
            type: "zTXt",
            keyword,
            text,
            isJson: jsonInfo.isJson,
            prettyJson: jsonInfo.prettyJson,
          });
        }
      }
    } else if (type === "iTXt") {
      const null1 = data.indexOf(0);
      if (null1 > 0 && null1 + 3 <= data.length) {
        const keyword = textDecoderLatin1.decode(data.subarray(0, null1));
        const compFlag = data[null1 + 1];
        // compMethod at null1 + 2
        const null2 = data.indexOf(0, null1 + 3);
        if (null2 !== -1) {
          const languageTag = textDecoderLatin1.decode(data.subarray(null1 + 3, null2));
          const null3 = data.indexOf(0, null2 + 1);
          if (null3 !== -1) {
            const translatedKeyword = textDecoderUtf8.decode(data.subarray(null2 + 1, null3));
            const rawTextBytes = data.subarray(null3 + 1);
            let text = "";
            if (compFlag === 1) {
              const inflated = await inflateZlib(rawTextBytes);
              if (inflated) text = textDecoderUtf8.decode(inflated);
            } else {
              text = textDecoderUtf8.decode(rawTextBytes);
            }
            if (keyword === "XML:com.adobe.xmp") {
              meta.xmpRaw = text;
            }
            const jsonInfo = tryPrettyJson(text);
            meta.pngChunks.push({
              type: "iTXt",
              keyword,
              text,
              languageTag: languageTag || undefined,
              translatedKeyword: translatedKeyword || undefined,
              isJson: jsonInfo.isJson,
              prettyJson: jsonInfo.prettyJson,
            });
          }
        }
      }
    } else if (type === "eXIf") {
      const parsed = parseTiffExif(data);
      meta.exif.push(...parsed.entries);
      if (parsed.gps) meta.gps = parsed.gps;
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4; // skip 4-byte CRC
  }
}

function parseJpeg(bytes: Uint8Array, meta: ParsedImageMetadata): void {
  meta.basic.format = "JPEG";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2; // skip SOI (0xFFD8)

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];

    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (offset + 2 > bytes.length) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > bytes.length) break;

    const segData = bytes.subarray(offset + 2, offset + segLen);

    if (marker === 0xe1) {
      // APP1: EXIF or XMP
      if (
        segData.length >= 6 &&
        segData[0] === 0x45 &&
        segData[1] === 0x78 &&
        segData[2] === 0x69 &&
        segData[3] === 0x66 &&
        segData[4] === 0x00 &&
        segData[5] === 0x00
      ) {
        const parsed = parseTiffExif(segData.subarray(6));
        meta.exif.push(...parsed.entries);
        if (parsed.gps) meta.gps = parsed.gps;
      } else {
        const xmpHeader = "http://ns.adobe.com/xap/1.0/\0";
        if (segData.length > xmpHeader.length) {
          const prefix = textDecoderLatin1.decode(segData.subarray(0, xmpHeader.length));
          if (prefix === xmpHeader) {
            meta.xmpRaw = textDecoderUtf8.decode(segData.subarray(xmpHeader.length)).trim();
          }
        }
      }
    } else if (marker === 0xfe) {
      // COM comment
      const comment = textDecoderUtf8.decode(segData).trim();
      if (comment) meta.comments.push(comment);
    } else if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3
    ) {
      // SOF0..SOF3
      if (segData.length >= 6) {
        meta.basic.bitDepth = segData[0];
        meta.basic.height = (segData[1] << 8) | segData[2];
        meta.basic.width = (segData[3] << 8) | segData[4];
      }
    }

    offset += segLen;
  }
}

function parseWebp(bytes: Uint8Array, meta: ParsedImageMetadata): void {
  meta.basic.format = "WebP";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12; // skip RIFF + size + WEBP

  while (offset + 8 <= bytes.length) {
    const fourcc = textDecoderLatin1.decode(bytes.subarray(offset, offset + 4));
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = Math.min(bytes.length, dataStart + chunkSize);
    const data = bytes.subarray(dataStart, dataEnd);

    if (fourcc === "VP8X" && data.length >= 10) {
      meta.basic.width = 1 + (data[4] | (data[5] << 8) | (data[6] << 16));
      meta.basic.height = 1 + (data[7] | (data[8] << 8) | (data[9] << 16));
    } else if (fourcc === "VP8 " && data.length >= 10 && !meta.basic.width) {
      if (data[3] === 0x9d && data[4] === 0x01 && data[5] === 0x2a) {
        meta.basic.width = (data[6] | (data[7] << 8)) & 0x3fff;
        meta.basic.height = (data[8] | (data[9] << 8)) & 0x3fff;
      }
    } else if (fourcc === "VP8L" && data.length >= 5 && !meta.basic.width) {
      if (data[0] === 0x2f) {
        const bits = data[1] | (data[2] << 8) | (data[3] << 16) | (data[4] << 24);
        meta.basic.width = (bits & 0x3fff) + 1;
        meta.basic.height = ((bits >> 14) & 0x3fff) + 1;
      }
    } else if (fourcc === "EXIF") {
      let tiffSlice = data;
      if (
        data.length >= 6 &&
        data[0] === 0x45 &&
        data[1] === 0x78 &&
        data[2] === 0x69 &&
        data[3] === 0x66
      ) {
        tiffSlice = data.subarray(6);
      }
      const parsed = parseTiffExif(tiffSlice);
      meta.exif.push(...parsed.entries);
      if (parsed.gps) meta.gps = parsed.gps;
    } else if (fourcc === "XMP ") {
      meta.xmpRaw = textDecoderUtf8.decode(data).trim();
    }

    offset = dataStart + chunkSize + (chunkSize % 2);
  }
}

function parseGif(bytes: Uint8Array, meta: ParsedImageMetadata): void {
  const header = textDecoderLatin1.decode(bytes.subarray(0, 6));
  meta.basic.format = header;
  if (bytes.length >= 10) {
    meta.basic.width = bytes[6] | (bytes[7] << 8);
    meta.basic.height = bytes[8] | (bytes[9] << 8);
  }
}

function parseIsoBmff(bytes: Uint8Array, meta: ParsedImageMetadata): void {
  const brand = textDecoderLatin1.decode(bytes.subarray(8, 12)).trim();
  meta.basic.format = brand.toUpperCase() || "AVIF/HEIF";
  // Scan first 512KB for embedded Exif\0\0 or XMP
  const scanLimit = Math.min(bytes.length, 512 * 1024);
  const slice = bytes.subarray(0, scanLimit);
  const exifIdx = findBytes(slice, asciiBytes("Exif\0\0"));
  if (exifIdx !== -1 && exifIdx + 14 < bytes.length) {
    const parsed = parseTiffExif(bytes.subarray(exifIdx + 6));
    meta.exif.push(...parsed.entries);
    if (parsed.gps) meta.gps = parsed.gps;
  }
  const xmpStart = findBytes(slice, asciiBytes("<x:xmpmeta"));
  if (xmpStart !== -1) {
    const xmpEnd = findBytes(bytes, asciiBytes("</x:xmpmeta>"), xmpStart);
    if (xmpEnd !== -1) {
      meta.xmpRaw = textDecoderUtf8.decode(bytes.subarray(xmpStart, xmpEnd + 12)).trim();
    }
  }
}

function parseSvg(bytes: Uint8Array, meta: ParsedImageMetadata): void {
  meta.basic.format = "SVG";
  const text = textDecoderUtf8.decode(bytes.subarray(0, Math.min(bytes.length, 64 * 1024)));
  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) meta.comments.push(`Title: ${titleMatch[1].trim()}`);
  const descMatch = text.match(/<desc[^>]*>([\s\S]*?)<\/desc>/i);
  if (descMatch?.[1]) meta.comments.push(`Description: ${descMatch[1].trim()}`);
}

/* ===========================
 * AI Generation Metadata Extractor
 * (ComfyUI, Automatic1111, NovelAI)
 * =========================== */

function parseComfyUiPrompt(
  promptObj: Record<string, any>,
  rawPromptJson: string,
  rawWorkflowJson?: string,
): AiGenerationSummary {
  const summary: AiGenerationSummary = {
    tool: "ComfyUI",
    comfyPromptJson: rawPromptJson,
    comfyWorkflowJson: rawWorkflowJson,
  };

  const positivePrompts: string[] = [];
  const negativePrompts: string[] = [];
  const loras: string[] = [];
  const positiveNodeIds = new Set<string>();
  const negativeNodeIds = new Set<string>();

  // First pass: find KSampler / SamplerCustom to identify positive/negative conditioning links
  for (const [, node] of Object.entries(promptObj)) {
    if (!node || typeof node !== "object") continue;
    const ct = String(node.class_type ?? "");
    const inputs = node.inputs ?? {};
    if (ct.includes("Sampler") || ct === "KSampler" || ct === "KSamplerAdvanced") {
      if (Array.isArray(inputs.positive) && inputs.positive[0]) {
        positiveNodeIds.add(String(inputs.positive[0]));
      }
      if (Array.isArray(inputs.negative) && inputs.negative[0]) {
        negativeNodeIds.add(String(inputs.negative[0]));
      }
      if (inputs.steps !== undefined && !summary.steps) summary.steps = String(inputs.steps);
      if (inputs.cfg !== undefined && !summary.cfgScale) summary.cfgScale = String(inputs.cfg);
      if (inputs.sampler_name && !summary.sampler) summary.sampler = String(inputs.sampler_name);
      if (inputs.scheduler && !summary.scheduler) summary.scheduler = String(inputs.scheduler);
      const seedVal = inputs.seed ?? inputs.noise_seed;
      if (seedVal !== undefined && !Array.isArray(seedVal) && !summary.seed) {
        summary.seed = String(seedVal);
      }
    }
  }

  // Second pass: collect prompts, checkpoints, LoRAs, latent sizes
  for (const [nodeId, node] of Object.entries(promptObj)) {
    if (!node || typeof node !== "object") continue;
    const ct = String(node.class_type ?? "");
    const inputs = node.inputs ?? {};
    const title = String(node._meta?.title ?? "").toLowerCase();

    if (
      ct.includes("CheckpointLoader") ||
      ct === "UNETLoader" ||
      ct === "DiffusionModelLoader"
    ) {
      const ckpt = inputs.ckpt_name ?? inputs.unet_name ?? inputs.model_name;
      if (typeof ckpt === "string" && !summary.model) {
        summary.model = ckpt;
      }
    }

    if (ct.includes("LoraLoader")) {
      const loraName = inputs.lora_name;
      if (typeof loraName === "string") {
        const strength = inputs.strength_model ?? inputs.strength;
        loras.push(
          strength !== undefined ? `${loraName} (${strength})` : loraName,
        );
      }
    }

    if (ct.includes("EmptyLatent") || ct.includes("EmptySD3Latent")) {
      if (inputs.width && inputs.height && !summary.size) {
        summary.size = `${inputs.width} × ${inputs.height}`;
      }
    }

    if (ct.includes("CLIPTextEncode") || ct.includes("Prompt")) {
      const textVal =
        typeof inputs.text === "string"
          ? inputs.text
          : typeof inputs.clip_l === "string"
            ? inputs.clip_l
            : typeof inputs.t5xxl === "string"
              ? inputs.t5xxl
              : undefined;
      if (textVal && textVal.trim()) {
        if (negativeNodeIds.has(nodeId) || title.includes("negative")) {
          negativePrompts.push(textVal.trim());
        } else if (positiveNodeIds.has(nodeId) || title.includes("positive") || !negativeNodeIds.size) {
          positivePrompts.push(textVal.trim());
        }
      }
    }
  }

  if (positivePrompts.length > 0) summary.positivePrompt = positivePrompts.join("\n\n");
  if (negativePrompts.length > 0) summary.negativePrompt = negativePrompts.join("\n\n");
  if (loras.length > 0) summary.loras = loras;

  return summary;
}

function parseA1111Parameters(raw: string): AiGenerationSummary {
  const summary: AiGenerationSummary = {
    tool: "Automatic1111",
    extraParams: {},
  };

  const lines = raw.split(/\r?\n/);
  const negIdx = lines.findIndex((l) => l.startsWith("Negative prompt:"));
  const stepsIdx = lines.findIndex((l) => /^Steps:\s*\d+/i.test(l));

  if (negIdx !== -1) {
    summary.positivePrompt = lines.slice(0, negIdx).join("\n").trim();
    const negEnd = stepsIdx > negIdx ? stepsIdx : lines.length;
    summary.negativePrompt = lines
      .slice(negIdx, negEnd)
      .join("\n")
      .replace(/^Negative prompt:\s*/i, "")
      .trim();
  } else if (stepsIdx !== -1) {
    summary.positivePrompt = lines.slice(0, stepsIdx).join("\n").trim();
  } else {
    summary.positivePrompt = raw.trim();
  }

  if (stepsIdx !== -1) {
    const paramLine = lines.slice(stepsIdx).join(", ");
    // Split key: value pairs respecting quotes
    const parts = paramLine.match(/(?:[^,"]+|"[^"]*")+/g) ?? [];
    for (const part of parts) {
      const colonIdx = part.indexOf(":");
      if (colonIdx === -1) continue;
      const key = part.slice(0, colonIdx).trim();
      const val = part.slice(colonIdx + 1).trim();
      const lower = key.toLowerCase();
      if (lower === "steps") summary.steps = val;
      else if (lower === "sampler") summary.sampler = val;
      else if (lower === "schedule type" || lower === "scheduler") summary.scheduler = val;
      else if (lower === "cfg scale") summary.cfgScale = val;
      else if (lower === "seed") summary.seed = val;
      else if (lower === "size") summary.size = val;
      else if (lower === "model") summary.model = val;
      else if (key && val) summary.extraParams![key] = val;
    }
  }

  return summary;
}

function extractAiMetadata(meta: ParsedImageMetadata): AiGenerationSummary | undefined {
  // 1. Check PNG chunks for ComfyUI prompt / workflow
  const promptChunk = meta.pngChunks.find((c) => c.keyword === "prompt");
  const workflowChunk = meta.pngChunks.find((c) => c.keyword === "workflow");

  if (promptChunk?.isJson || workflowChunk?.isJson) {
    let promptObj: Record<string, any> | null = null;
    if (promptChunk?.isJson) {
      try {
        promptObj = JSON.parse(promptChunk.text);
      } catch {
        promptObj = null;
      }
    }
    if (promptObj && typeof promptObj === "object" && !Array.isArray(promptObj)) {
      return parseComfyUiPrompt(
        promptObj,
        promptChunk!.prettyJson ?? promptChunk!.text,
        workflowChunk?.prettyJson ?? workflowChunk?.text,
      );
    }
    if (workflowChunk?.isJson) {
      return {
        tool: "ComfyUI",
        comfyWorkflowJson: workflowChunk.prettyJson ?? workflowChunk.text,
      };
    }
  }

  // 2. Check WebP / JPEG EXIF tags where ComfyUI saves "Prompt:{...}" and "Workflow:{...}"
  let exifComfyPrompt: string | undefined;
  let exifComfyWorkflow: string | undefined;
  for (const e of meta.exif) {
    if (typeof e.value === "string") {
      if (e.value.startsWith("Prompt:{")) {
        exifComfyPrompt = e.value.slice("Prompt:".length);
      } else if (e.value.startsWith("Workflow:{")) {
        exifComfyWorkflow = e.value.slice("Workflow:".length);
      }
    }
  }
  if (exifComfyPrompt || exifComfyWorkflow) {
    const pJson = exifComfyPrompt ? tryPrettyJson(exifComfyPrompt) : { isJson: false };
    const wJson = exifComfyWorkflow ? tryPrettyJson(exifComfyWorkflow) : { isJson: false };
    if (pJson.isJson && pJson.parsed && typeof pJson.parsed === "object") {
      return parseComfyUiPrompt(
        pJson.parsed as Record<string, any>,
        pJson.prettyJson ?? exifComfyPrompt!,
        wJson.prettyJson ?? exifComfyWorkflow,
      );
    }
    return {
      tool: "ComfyUI",
      comfyPromptJson: pJson.prettyJson ?? exifComfyPrompt,
      comfyWorkflowJson: wJson.prettyJson ?? exifComfyWorkflow,
    };
  }

  // 3. Check Automatic1111 "parameters" chunk or EXIF UserComment
  const paramsChunk = meta.pngChunks.find((c) => c.keyword === "parameters");
  if (paramsChunk?.text) {
    return parseA1111Parameters(paramsChunk.text);
  }
  const userComment = meta.exif.find((e) => e.tagName === "UserComment")?.value;
  if (userComment && /Steps:\s*\d+/i.test(userComment)) {
    return parseA1111Parameters(userComment);
  }

  // 4. Check NovelAI
  const softwareChunk = meta.pngChunks.find((c) => c.keyword === "Software");
  if (softwareChunk?.text?.includes("NovelAI")) {
    const descChunk = meta.pngChunks.find((c) => c.keyword === "Description");
    const commentChunk = meta.pngChunks.find((c) => c.keyword === "Comment");
    const summary: AiGenerationSummary = {
      tool: "NovelAI",
      positivePrompt: descChunk?.text,
    };
    if (commentChunk?.isJson) {
      try {
        const c = JSON.parse(commentChunk.text);
        if (c.prompt && !summary.positivePrompt) summary.positivePrompt = String(c.prompt);
        if (c.uc) summary.negativePrompt = String(c.uc);
        if (c.steps !== undefined) summary.steps = String(c.steps);
        if (c.sampler) summary.sampler = String(c.sampler);
        if (c.scale !== undefined) summary.cfgScale = String(c.scale);
        if (c.seed !== undefined) summary.seed = String(c.seed);
      } catch {
        // ignore
      }
    }
    return summary;
  }

  // 5. Check InvokeAI
  const invokeChunk = meta.pngChunks.find((c) => c.keyword === "invokeai_metadata");
  if (invokeChunk?.isJson) {
    try {
      const inv = JSON.parse(invokeChunk.text);
      return {
        tool: "InvokeAI",
        positivePrompt: inv.positive_prompt,
        negativePrompt: inv.negative_prompt,
        model: inv.model?.name,
        steps: inv.steps !== undefined ? String(inv.steps) : undefined,
        cfgScale: inv.cfg_scale !== undefined ? String(inv.cfg_scale) : undefined,
        seed: inv.seed !== undefined ? String(inv.seed) : undefined,
        sampler: inv.scheduler,
      };
    } catch {
      // ignore
    }
  }

  return undefined;
}

/* ===========================
 * Public Entry Point
 * =========================== */

export async function parseImageMetadata(
  blob: Blob,
  info: {
    fileName: string;
    relPath: string;
    lastModified?: number;
    naturalWidth?: number;
    naturalHeight?: number;
  },
): Promise<ParsedImageMetadata> {
  const meta: ParsedImageMetadata = {
    basic: {
      fileName: info.fileName,
      relPath: info.relPath,
      fileSize: blob.size,
      mimeType: blob.type || "application/octet-stream",
      format: "Unknown",
      lastModified: info.lastModified,
      width: info.naturalWidth,
      height: info.naturalHeight,
    },
    exif: [],
    pngChunks: [],
    comments: [],
  };

  try {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length >= 8) {
      // PNG: 89 50 4E 47 0D 0A 1A 0A
      if (
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47
      ) {
        await parsePng(bytes, meta);
      }
      // JPEG: FF D8
      else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
        parseJpeg(bytes, meta);
      }
      // WebP: RIFF....WEBP
      else if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      ) {
        parseWebp(bytes, meta);
      }
      // GIF
      else if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
        parseGif(bytes, meta);
      }
      // TIFF: II*\0 or MM\0*
      else if (
        (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
        (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
      ) {
        meta.basic.format = "TIFF";
        const parsed = parseTiffExif(bytes);
        meta.exif.push(...parsed.entries);
        if (parsed.gps) meta.gps = parsed.gps;
      }
      // AVIF / HEIF: ....ftyp
      else if (
        bytes.length >= 12 &&
        bytes[4] === 0x66 &&
        bytes[5] === 0x74 &&
        bytes[6] === 0x79 &&
        bytes[7] === 0x70
      ) {
        parseIsoBmff(bytes, meta);
      }
      // BMP
      else if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
        meta.basic.format = "BMP";
      }
      // SVG
      else if (
        info.fileName.toLowerCase().endsWith(".svg") ||
        blob.type === "image/svg+xml"
      ) {
        parseSvg(bytes, meta);
      }
    }
  } catch {
    // Graceful degradation — keep basic info
  }

  // Fallback dimensions from rendered <img>
  if (!meta.basic.width && info.naturalWidth) meta.basic.width = info.naturalWidth;
  if (!meta.basic.height && info.naturalHeight) meta.basic.height = info.naturalHeight;

  if (meta.basic.width && meta.basic.height) {
    const mp = (meta.basic.width * meta.basic.height) / 1_000_000;
    meta.basic.megapixels = `${mp.toFixed(2)} MP`;
    meta.basic.aspectRatio = formatAspectRatio(meta.basic.width, meta.basic.height);
  }

  // Extract AI metadata if present
  meta.ai = extractAiMetadata(meta);

  return meta;
}

export function formatMetadataAsText(meta: ParsedImageMetadata): string {
  const lines: string[] = [];
  lines.push("=== Basic Info ===");
  lines.push(`File: ${meta.basic.fileName}`);
  if (meta.basic.relPath && meta.basic.relPath !== meta.basic.fileName) {
    lines.push(`Path: ${meta.basic.relPath}`);
  }
  lines.push(`Format: ${meta.basic.format} (${meta.basic.mimeType})`);
  if (meta.basic.width && meta.basic.height) {
    lines.push(
      `Dimensions: ${meta.basic.width} × ${meta.basic.height} (${meta.basic.aspectRatio || ""}, ${meta.basic.megapixels || ""})`,
    );
  }
  lines.push(`Size: ${meta.basic.fileSize} bytes`);
  if (meta.basic.bitDepth) lines.push(`Bit Depth: ${meta.basic.bitDepth}`);
  if (meta.basic.colorType) lines.push(`Color Type: ${meta.basic.colorType}`);
  if (meta.basic.dpi) lines.push(`DPI: ${meta.basic.dpi}`);

  if (meta.ai) {
    lines.push("");
    lines.push(`=== AI Generation (${meta.ai.tool}) ===`);
    if (meta.ai.positivePrompt) lines.push(`Positive Prompt: ${meta.ai.positivePrompt}`);
    if (meta.ai.negativePrompt) lines.push(`Negative Prompt: ${meta.ai.negativePrompt}`);
    if (meta.ai.model) lines.push(`Model: ${meta.ai.model}`);
    if (meta.ai.sampler) lines.push(`Sampler: ${meta.ai.sampler}`);
    if (meta.ai.scheduler) lines.push(`Scheduler: ${meta.ai.scheduler}`);
    if (meta.ai.steps) lines.push(`Steps: ${meta.ai.steps}`);
    if (meta.ai.cfgScale) lines.push(`CFG Scale: ${meta.ai.cfgScale}`);
    if (meta.ai.seed) lines.push(`Seed: ${meta.ai.seed}`);
    if (meta.ai.size) lines.push(`Size: ${meta.ai.size}`);
    if (meta.ai.loras?.length) lines.push(`LoRAs: ${meta.ai.loras.join(", ")}`);
  }

  if (meta.exif.length > 0) {
    lines.push("");
    lines.push("=== EXIF ===");
    for (const e of meta.exif) {
      lines.push(`${e.tagName}: ${e.value}`);
    }
  }

  if (meta.gps) {
    lines.push("");
    lines.push("=== GPS ===");
    lines.push(`Coordinates: ${meta.gps.formatted}`);
  }

  if (meta.pngChunks.length > 0) {
    lines.push("");
    lines.push("=== PNG Text Chunks ===");
    for (const c of meta.pngChunks) {
      lines.push(`[${c.type}] ${c.keyword}: ${c.text}`);
    }
  }

  if (meta.comments.length > 0) {
    lines.push("");
    lines.push("=== Comments ===");
    for (const c of meta.comments) lines.push(c);
  }

  return lines.join("\n");
}

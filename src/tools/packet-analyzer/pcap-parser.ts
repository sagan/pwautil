import type { CaptureFormat, CaptureInterface, CaptureMetadata, RawPacketRecord } from "./types";

export const LINK_TYPES: Record<number, string> = {
  0: "BSD Loopback (NULL)",
  1: "Ethernet (EN10MB)",
  6: "IEEE 802.5 Token Ring",
  9: "PPP",
  12: "Raw IP",
  101: "Raw IP",
  105: "IEEE 802.11 Wireless",
  108: "OpenBSD Loopback (LOOP)",
  113: "Linux Cooked Capture v1 (SLL)",
  127: "IEEE 802.11 Radiotap",
  228: "Raw IPv4",
  229: "Raw IPv6",
  276: "Linux Cooked Capture v2 (SLL2)",
};

export function getLinkTypeName(linkType: number): string {
  return LINK_TYPES[linkType] ?? `LinkType ${linkType}`;
}

export interface RawCaptureResult {
  format: CaptureFormat;
  byteOrder: "little" | "big";
  versionMajor: number;
  versionMinor: number;
  snapLen: number;
  linkType: number;
  interfaces: CaptureInterface[];
  records: RawPacketRecord[];
  warnings: string[];
}

/**
 * Parse a classic libpcap (.pcap) or PCAP Next Generation (.pcapng) buffer.
 */
export function parseCaptureBuffer(buffer: ArrayBuffer): RawCaptureResult {
  if (buffer.byteLength < 24) {
    throw new Error("File is too small to be a valid PCAP or PCAPNG capture (minimum 24 bytes).");
  }

  const view = new DataView(buffer);
  const magicBE = view.getUint32(0, false);

  // Classic PCAP magic numbers:
  // 0xa1b2c3d4 = big-endian microseconds
  // 0xd4c3b2a1 = little-endian microseconds
  // 0xa1b23c4d = big-endian nanoseconds
  // 0x4d3cb2a1 = little-endian nanoseconds
  if (
    magicBE === 0xa1b2c3d4 ||
    magicBE === 0xd4c3b2a1 ||
    magicBE === 0xa1b23c4d ||
    magicBE === 0x4d3cb2a1
  ) {
    return parseClassicPcap(buffer, view, magicBE);
  }

  // PCAPNG Section Header Block type = 0x0a0d0d0a (palindromic across endianness)
  if (magicBE === 0x0a0d0d0a) {
    return parsePcapNg(buffer, view);
  }

  throw new Error(
    `Unrecognized capture file magic: 0x${magicBE.toString(16).padStart(8, "0")}. Expected .pcap or .pcapng format.`,
  );
}

function parseClassicPcap(buffer: ArrayBuffer, view: DataView, magicBE: number): RawCaptureResult {
  const littleEndian = magicBE === 0xd4c3b2a1 || magicBE === 0x4d3cb2a1;
  const nano = magicBE === 0xa1b23c4d || magicBE === 0x4d3cb2a1;
  const subsecDivisor = nano ? 1_000_000_000 : 1_000_000;

  const versionMajor = view.getUint16(4, littleEndian);
  const versionMinor = view.getUint16(6, littleEndian);
  // 8..11 thiszone, 12..15 sigfigs
  const snapLen = view.getUint32(16, littleEndian);
  const rawNetwork = view.getUint32(20, littleEndian);
  const linkType = rawNetwork & 0x0fffffff;

  const bytes = new Uint8Array(buffer);
  const records: RawPacketRecord[] = [];
  const warnings: string[] = [];

  let offset = 24;
  let index = 0;

  while (offset + 16 <= buffer.byteLength) {
    const tsSec = view.getUint32(offset, littleEndian);
    const tsSub = view.getUint32(offset + 4, littleEndian);
    const inclLen = view.getUint32(offset + 8, littleEndian);
    const origLen = view.getUint32(offset + 12, littleEndian);
    offset += 16;

    if (inclLen > buffer.byteLength - offset) {
      warnings.push(
        `Truncated packet #${index + 1} at byte offset ${offset - 16} (declared ${inclLen} bytes, remaining ${buffer.byteLength - offset}).`,
      );
      if (buffer.byteLength - offset > 0) {
        index += 1;
        records.push({
          index,
          timestampSec: tsSec + tsSub / subsecDivisor,
          capLen: buffer.byteLength - offset,
          origLen,
          linkType,
          data: bytes.subarray(offset, buffer.byteLength),
        });
      }
      break;
    }

    index += 1;
    records.push({
      index,
      timestampSec: tsSec + tsSub / subsecDivisor,
      capLen: inclLen,
      origLen,
      linkType,
      data: bytes.subarray(offset, offset + inclLen),
    });

    offset += inclLen;
  }

  const iface: CaptureInterface = {
    id: 0,
    linkType,
    linkTypeName: getLinkTypeName(linkType),
    snapLen,
    tsResolPower: nano ? -9 : -6,
  };

  return {
    format: "pcap",
    byteOrder: littleEndian ? "little" : "big",
    versionMajor,
    versionMinor,
    snapLen,
    linkType,
    interfaces: [iface],
    records,
    warnings,
  };
}

function parsePcapNg(buffer: ArrayBuffer, view: DataView): RawCaptureResult {
  const bytes = new Uint8Array(buffer);
  const records: RawPacketRecord[] = [];
  const interfaces: CaptureInterface[] = [];
  const warnings: string[] = [];

  let offset = 0;
  let littleEndian = true;
  let versionMajor = 1;
  let versionMinor = 0;
  let index = 0;
  const decoder = new TextDecoder("utf-8", { fatal: false });

  while (offset + 12 <= buffer.byteLength) {
    const rawBlockType = view.getUint32(offset, littleEndian);

    // Section Header Block (0x0A0D0D0A) determines byte order for the section
    if (rawBlockType === 0x0a0d0d0a) {
      if (offset + 28 > buffer.byteLength) {
        warnings.push(`Truncated PCAPNG Section Header Block at offset ${offset}.`);
        break;
      }
      const bomLE = view.getUint32(offset + 8, true);
      if (bomLE === 0x1a2b3c4d) {
        littleEndian = true;
      } else if (bomLE === 0x4d3c2b1a) {
        littleEndian = false;
      } else {
        throw new Error(`Invalid PCAPNG Byte-Order Magic: 0x${bomLE.toString(16)}`);
      }
      const blockLen = view.getUint32(offset + 4, littleEndian);
      if (blockLen < 28 || offset + blockLen > buffer.byteLength) {
        warnings.push(`Invalid PCAPNG SHB length ${blockLen} at offset ${offset}.`);
        break;
      }
      versionMajor = view.getUint16(offset + 12, littleEndian);
      versionMinor = view.getUint16(offset + 14, littleEndian);
      offset += blockLen;
      continue;
    }

    const blockLen = view.getUint32(offset + 4, littleEndian);
    if (blockLen < 12 || offset + blockLen > buffer.byteLength) {
      warnings.push(`Truncated or invalid PCAPNG block (type 0x${rawBlockType.toString(16)}, len ${blockLen}) at offset ${offset}.`);
      break;
    }

    const bodyStart = offset + 8;
    const bodyEnd = offset + blockLen - 4;

    if (rawBlockType === 0x00000001) {
      // Interface Description Block (IDB)
      if (bodyEnd - bodyStart >= 8) {
        const linkType = view.getUint16(bodyStart, littleEndian);
        const snapLen = view.getUint32(bodyStart + 4, littleEndian);
        let name: string | undefined;
        let description: string | undefined;
        let tsResolPower = -6;

        // Parse IDB options
        let optOff = bodyStart + 8;
        while (optOff + 4 <= bodyEnd) {
          const optCode = view.getUint16(optOff, littleEndian);
          const optLen = view.getUint16(optOff + 2, littleEndian);
          optOff += 4;
          if (optCode === 0) break; // opt_endofopt
          if (optOff + optLen > bodyEnd) break;

          if (optCode === 2) {
            name = decoder.decode(bytes.subarray(optOff, optOff + optLen)).replace(/\0+$/, "");
          } else if (optCode === 3) {
            description = decoder.decode(bytes.subarray(optOff, optOff + optLen)).replace(/\0+$/, "");
          } else if (optCode === 9 && optLen >= 1) {
            const val = bytes[optOff];
            if ((val & 0x80) === 0) {
              tsResolPower = -val;
            } else {
              // Binary power of 2^-n; approximate as power of 10 only if needed, handle specially
              tsResolPower = -(val & 0x7f) * Math.LOG10E * Math.LN2;
            }
          }

          const paddedLen = (optLen + 3) & ~3;
          optOff += paddedLen;
        }

        interfaces.push({
          id: interfaces.length,
          linkType,
          linkTypeName: getLinkTypeName(linkType),
          snapLen,
          name,
          description,
          tsResolPower,
        });
      }
    } else if (rawBlockType === 0x00000006) {
      // Enhanced Packet Block (EPB)
      if (bodyEnd - bodyStart >= 20) {
        const ifaceId = view.getUint32(bodyStart, littleEndian);
        const tsHigh = view.getUint32(bodyStart + 4, littleEndian);
        const tsLow = view.getUint32(bodyStart + 8, littleEndian);
        const capLen = view.getUint32(bodyStart + 12, littleEndian);
        const origLen = view.getUint32(bodyStart + 16, littleEndian);
        const pktStart = bodyStart + 20;

        if (pktStart + capLen <= bodyEnd) {
          const iface = interfaces[ifaceId];
          const linkType = iface?.linkType ?? 1;
          const power = iface?.tsResolPower ?? -6;
          const tsRaw = tsHigh * 4294967296 + tsLow;
          const timestampSec = tsRaw * Math.pow(10, power);

          index += 1;
          records.push({
            index,
            timestampSec,
            capLen,
            origLen,
            linkType,
            data: bytes.subarray(pktStart, pktStart + capLen),
          });
        }
      }
    } else if (rawBlockType === 0x00000003) {
      // Simple Packet Block (SPB)
      if (bodyEnd - bodyStart >= 4) {
        const origLen = view.getUint32(bodyStart, littleEndian);
        const iface = interfaces[0];
        const snapLen = iface?.snapLen || origLen;
        const capLen = Math.min(origLen, snapLen, bodyEnd - (bodyStart + 4));
        const linkType = iface?.linkType ?? 1;

        index += 1;
        records.push({
          index,
          timestampSec: 0,
          capLen,
          origLen,
          linkType,
          data: bytes.subarray(bodyStart + 4, bodyStart + 4 + capLen),
        });
      }
    }

    offset += blockLen;
  }

  const primaryIface = interfaces[0];
  return {
    format: "pcapng",
    byteOrder: littleEndian ? "little" : "big",
    versionMajor,
    versionMinor,
    snapLen: primaryIface?.snapLen ?? 65535,
    linkType: primaryIface?.linkType ?? 1,
    interfaces,
    records,
    warnings,
  };
}

export function buildCaptureMetadata(
  fileName: string,
  fileSize: number,
  raw: RawCaptureResult,
): CaptureMetadata {
  let totalBytes = 0;
  let startTimeSec = Infinity;
  let endTimeSec = -Infinity;

  for (const r of raw.records) {
    totalBytes += r.capLen;
    if (r.timestampSec < startTimeSec) startTimeSec = r.timestampSec;
    if (r.timestampSec > endTimeSec) endTimeSec = r.timestampSec;
  }

  if (!Number.isFinite(startTimeSec)) startTimeSec = 0;
  if (!Number.isFinite(endTimeSec)) endTimeSec = 0;

  return {
    fileName,
    fileSize,
    format: raw.format,
    byteOrder: raw.byteOrder,
    versionMajor: raw.versionMajor,
    versionMinor: raw.versionMinor,
    snapLen: raw.snapLen,
    linkType: raw.linkType,
    linkTypeName: getLinkTypeName(raw.linkType),
    interfaces: raw.interfaces,
    packetCount: raw.records.length,
    totalBytes,
    startTimeSec,
    endTimeSec,
    durationSec: Math.max(0, endTimeSec - startTimeSec),
    warnings: raw.warnings,
  };
}

/**
 * Serialize packets back into a standard little-endian microsecond .pcap binary.
 */
export function exportPacketsToPcap(
  packets: { timestampSec: number; origLen: number; raw: Uint8Array; linkType: number }[],
  defaultLinkType = 1,
): Uint8Array {
  const linkType = packets[0]?.linkType ?? defaultLinkType;
  let totalLen = 24;
  for (const p of packets) {
    totalLen += 16 + p.raw.length;
  }

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  // Global Header (24 bytes, little-endian microsecond)
  view.setUint32(0, 0xa1b2c3d4, true);
  view.setUint16(4, 2, true);
  view.setUint16(6, 4, true);
  view.setInt32(8, 0, true);
  view.setUint32(12, 0, true);
  view.setUint32(16, 65535, true);
  view.setUint32(20, linkType, true);

  let offset = 24;
  for (const p of packets) {
    const sec = Math.floor(p.timestampSec);
    const usec = Math.round((p.timestampSec - sec) * 1_000_000);
    view.setUint32(offset, sec >>> 0, true);
    view.setUint32(offset + 4, Math.min(999999, Math.max(0, usec)) >>> 0, true);
    view.setUint32(offset + 8, p.raw.length >>> 0, true);
    view.setUint32(offset + 12, p.origLen >>> 0, true);
    offset += 16;
    out.set(p.raw, offset);
    offset += p.raw.length;
  }

  return out;
}

import type { FollowStreamResult, ParsedPacket, StreamSegment } from "./types";

/**
 * Reassemble a TCP or UDP stream in chronological order (Wireshark "Follow Stream").
 */
export function followStream(
  packets: ParsedPacket[],
  protocol: "tcp" | "udp",
  streamId: number,
): FollowStreamResult | null {
  const matching = packets.filter((p) =>
    protocol === "tcp" ? p.tcp?.streamId === streamId : p.udp?.streamId === streamId,
  );
  if (matching.length === 0) return null;

  const first = matching[0];
  const clientEndpoint = `${first.ipSrc ?? first.src}:${first.srcPort ?? 0}`;
  const serverEndpoint = `${first.ipDst ?? first.dst}:${first.dstPort ?? 0}`;

  const segments: StreamSegment[] = [];
  let clientBytes = 0;
  let serverBytes = 0;

  for (const pkt of matching) {
    const meta = protocol === "tcp" ? pkt.tcp : pkt.udp;
    if (!meta || meta.payloadLen <= 0) continue;

    const srcEp = `${pkt.ipSrc ?? pkt.src}:${pkt.srcPort ?? 0}`;
    const dstEp = `${pkt.ipDst ?? pkt.dst}:${pkt.dstPort ?? 0}`;
    const direction: "client" | "server" = srcEp === clientEndpoint ? "client" : "server";
    const data = pkt.raw.subarray(meta.payloadOffset, meta.payloadOffset + meta.payloadLen);

    if (direction === "client") clientBytes += data.length;
    else serverBytes += data.length;

    segments.push({
      packetIndex: pkt.index,
      timestampSec: pkt.timestampSec,
      direction,
      src: srcEp,
      dst: dstEp,
      data,
    });
  }

  return {
    protocol,
    streamId,
    clientEndpoint,
    serverEndpoint,
    segments,
    clientBytes,
    serverBytes,
    totalBytes: clientBytes + serverBytes,
    packetCount: matching.length,
  };
}

export function formatHexDump(bytes: Uint8Array, bytesPerRow = 16): string {
  const lines: string[] = [];
  for (let off = 0; off < bytes.length; off += bytesPerRow) {
    const addr = off.toString(16).padStart(8, "0");
    const hexLeft: string[] = [];
    const hexRight: string[] = [];
    let ascii = "";
    for (let i = 0; i < bytesPerRow; i++) {
      if (off + i < bytes.length) {
        const b = bytes[off + i];
        const h = b.toString(16).padStart(2, "0");
        if (i < 8) hexLeft.push(h);
        else hexRight.push(h);
        ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".";
      } else {
        if (i < 8) hexLeft.push("  ");
        else hexRight.push("  ");
        ascii += " ";
      }
    }
    lines.push(`${addr}  ${hexLeft.join(" ")}  ${hexRight.join(" ")}  |${ascii}|`);
  }
  return lines.join("\n");
}

export function formatAsciiPayload(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x0a || b === 0x0d || b === 0x09 || (b >= 0x20 && b <= 0x7e)) {
      out += String.fromCharCode(b);
    } else {
      out += ".";
    }
  }
  return out;
}

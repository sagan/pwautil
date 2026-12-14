import type {
  CaptureStats,
  ConversationStat,
  PacketColorCategory,
  ParsedPacket,
  ProtocolStat,
  TimelineBucket,
} from "./types";

export function computeCaptureStats(packets: ParsedPacket[]): CaptureStats {
  const totalPackets = packets.length;
  let totalBytes = 0;
  const protoMap = new Map<string, { packets: number; bytes: number; colorCategory: PacketColorCategory }>();
  const convMap = new Map<
    string,
    {
      addressA: string;
      addressB: string;
      packets: number;
      packetsAtoB: number;
      packetsBtoA: number;
      bytes: number;
      bytesAtoB: number;
      bytesBtoA: number;
      protocols: Set<string>;
      firstSeenSec: number;
      lastSeenSec: number;
    }
  >();

  let minRel = Infinity;
  let maxRel = 0;

  for (const p of packets) {
    totalBytes += p.origLen;
    if (p.relativeTimeSec < minRel) minRel = p.relativeTimeSec;
    if (p.relativeTimeSec > maxRel) maxRel = p.relativeTimeSec;

    // Protocol hierarchy
    const pEntry = protoMap.get(p.protocol);
    if (pEntry) {
      pEntry.packets += 1;
      pEntry.bytes += p.origLen;
    } else {
      protoMap.set(p.protocol, { packets: 1, bytes: p.origLen, colorCategory: p.colorCategory });
    }

    // Endpoint conversations
    const a = p.ipSrc ?? p.src;
    const b = p.ipDst ?? p.dst;
    const [addrA, addrB, isAtoB] = a <= b ? [a, b, true] : [b, a, false];
    const key = `${addrA} <-> ${addrB}`;
    let conv = convMap.get(key);
    if (!conv) {
      conv = {
        addressA: addrA,
        addressB: addrB,
        packets: 0,
        packetsAtoB: 0,
        packetsBtoA: 0,
        bytes: 0,
        bytesAtoB: 0,
        bytesBtoA: 0,
        protocols: new Set<string>(),
        firstSeenSec: p.relativeTimeSec,
        lastSeenSec: p.relativeTimeSec,
      };
      convMap.set(key, conv);
    }
    conv.packets += 1;
    conv.bytes += p.origLen;
    if (isAtoB) {
      conv.packetsAtoB += 1;
      conv.bytesAtoB += p.origLen;
    } else {
      conv.packetsBtoA += 1;
      conv.bytesBtoA += p.origLen;
    }
    conv.protocols.add(p.protocol);
    if (p.relativeTimeSec < conv.firstSeenSec) conv.firstSeenSec = p.relativeTimeSec;
    if (p.relativeTimeSec > conv.lastSeenSec) conv.lastSeenSec = p.relativeTimeSec;
  }

  const durationSec = totalPackets > 1 && Number.isFinite(minRel) ? Math.max(0, maxRel - minRel) : 0;

  const protocols: ProtocolStat[] = Array.from(protoMap.entries())
    .map(([protocol, v]) => ({
      protocol,
      packets: v.packets,
      packetPct: totalPackets > 0 ? (v.packets / totalPackets) * 100 : 0,
      bytes: v.bytes,
      bytePct: totalBytes > 0 ? (v.bytes / totalBytes) * 100 : 0,
      colorCategory: v.colorCategory,
    }))
    .sort((a, b) => b.packets - a.packets);

  const conversations: ConversationStat[] = Array.from(convMap.entries())
    .map(([key, c]) => ({
      key,
      addressA: c.addressA,
      addressB: c.addressB,
      packets: c.packets,
      packetsAtoB: c.packetsAtoB,
      packetsBtoA: c.packetsBtoA,
      bytes: c.bytes,
      bytesAtoB: c.bytesAtoB,
      bytesBtoA: c.bytesBtoA,
      protocols: Array.from(c.protocols),
      firstSeenSec: c.firstSeenSec,
      lastSeenSec: c.lastSeenSec,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  // Build 40-bucket I/O timeline graph
  const bucketCount = Math.min(40, Math.max(10, totalPackets));
  const timeline: TimelineBucket[] = [];
  if (totalPackets > 0) {
    const span = durationSec > 0 ? durationSec : 1;
    const step = span / bucketCount;
    for (let i = 0; i < bucketCount; i++) {
      timeline.push({ timeSec: i * step, packets: 0, bytes: 0 });
    }
    for (const p of packets) {
      const idx = durationSec > 0 ? Math.min(bucketCount - 1, Math.floor((p.relativeTimeSec - minRel) / step)) : 0;
      timeline[idx].packets += 1;
      timeline[idx].bytes += p.origLen;
    }
  }

  return {
    totalPackets,
    totalBytes,
    durationSec,
    avgPacketSize: totalPackets > 0 ? totalBytes / totalPackets : 0,
    avgPacketsPerSec: durationSec > 0 ? totalPackets / durationSec : totalPackets,
    avgBytesPerSec: durationSec > 0 ? totalBytes / durationSec : totalBytes,
    protocols,
    conversations,
    timeline,
  };
}

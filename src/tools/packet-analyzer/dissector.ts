import { getLinkTypeName } from "./pcap-parser";
import type {
  PacketColorCategory,
  ParsedPacket,
  ProtocolField,
  ProtocolLayer,
  RawPacketRecord,
  TcpMeta,
  UdpMeta,
} from "./types";

const textDecoder = new TextDecoder("utf-8", { fatal: false });

function u16(b: Uint8Array, off: number): number {
  return (b[off] << 8) | b[off + 1];
}

function u16LE(b: Uint8Array, off: number): number {
  return b[off] | (b[off + 1] << 8);
}

function u32(b: Uint8Array, off: number): number {
  return ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0;
}

function u32LE(b: Uint8Array, off: number): number {
  return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}

function hex(n: number, digits = 2): string {
  return `0x${(n >>> 0).toString(16).padStart(digits, "0")}`;
}

function formatMac(b: Uint8Array, off: number): string {
  const parts: string[] = [];
  for (let i = 0; i < 6; i++) {
    parts.push(b[off + i].toString(16).padStart(2, "0"));
  }
  return parts.join(":");
}

function formatIpv4(b: Uint8Array, off: number): string {
  return `${b[off]}.${b[off + 1]}.${b[off + 2]}.${b[off + 3]}`;
}

function formatIpv6(b: Uint8Array, off: number): string {
  const groups: number[] = [];
  for (let i = 0; i < 8; i++) {
    groups.push(u16(b, off + i * 2));
  }
  // Find longest run of zeroes for :: compression
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(":");
  }
  const left = groups.slice(0, bestStart).map((g) => g.toString(16)).join(":");
  const right = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(":");
  return `${left}::${right}`;
}

function formatBytesHex(b: Uint8Array, off: number, len: number, maxBytes = 24): string {
  const count = Math.min(len, maxBytes);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    parts.push(b[off + i].toString(16).padStart(2, "0"));
  }
  return len > maxBytes ? `${parts.join("")}... (${len} bytes)` : parts.join("");
}

function isPrintableAscii(byte: number): boolean {
  return byte >= 0x20 && byte <= 0x7e;
}

function decodeAsciiPreview(b: Uint8Array, off: number, len: number, maxLen = 120): string {
  const count = Math.min(len, maxLen);
  let out = "";
  for (let i = 0; i < count; i++) {
    const c = b[off + i];
    if (isPrintableAscii(c)) out += String.fromCharCode(c);
    else if (c === 0x0d) out += "\\r";
    else if (c === 0x0a) out += "\\n";
    else if (c === 0x09) out += "\\t";
    else out += ".";
  }
  return len > maxLen ? `${out}...` : out;
}

const ETHER_TYPES: Record<number, string> = {
  0x0800: "IPv4",
  0x0806: "ARP",
  0x0842: "Wake-on-LAN",
  0x8035: "RARP",
  0x8100: "802.1Q VLAN",
  0x86dd: "IPv6",
  0x8847: "MPLS Unicast",
  0x8863: "PPPoE Discovery",
  0x8864: "PPPoE Session",
  0x88a8: "802.1ad QinQ",
  0x88cc: "LLDP",
  0x88e5: "MACsec",
};

const IP_PROTOS: Record<number, string> = {
  1: "ICMP",
  2: "IGMP",
  6: "TCP",
  17: "UDP",
  41: "IPv6-in-IPv4",
  47: "GRE",
  50: "ESP",
  51: "AH",
  58: "ICMPv6",
  89: "OSPF",
  132: "SCTP",
};

const WELL_KNOWN_PORTS: Record<number, string> = {
  20: "FTP-DATA",
  21: "FTP",
  22: "SSH",
  23: "TELNET",
  25: "SMTP",
  53: "DNS",
  67: "DHCP",
  68: "DHCP",
  80: "HTTP",
  110: "POP3",
  123: "NTP",
  143: "IMAP",
  161: "SNMP",
  443: "HTTPS",
  465: "SMTPS",
  587: "SMTP",
  993: "IMAPS",
  995: "POP3S",
  1883: "MQTT",
  3306: "MySQL",
  3389: "RDP",
  5353: "mDNS",
  5432: "PostgreSQL",
  6379: "Redis",
  8080: "HTTP-Alt",
  8443: "HTTPS-Alt",
};

const DNS_TYPES: Record<number, string> = {
  1: "A",
  2: "NS",
  5: "CNAME",
  6: "SOA",
  12: "PTR",
  15: "MX",
  16: "TXT",
  28: "AAAA",
  33: "SRV",
  41: "OPT",
  64: "SVCB",
  65: "HTTPS",
  255: "ANY",
};

const DNS_RCODES: Record<number, string> = {
  0: "No error",
  1: "Format error",
  2: "Server failure",
  3: "No such name (NXDOMAIN)",
  4: "Not implemented",
  5: "Refused",
};

const TLS_VERSIONS: Record<number, string> = {
  0x0300: "SSL 3.0",
  0x0301: "TLS 1.0",
  0x0302: "TLS 1.1",
  0x0303: "TLS 1.2",
  0x0304: "TLS 1.3",
};

const TLS_CONTENT_TYPES: Record<number, string> = {
  20: "Change Cipher Spec",
  21: "Alert",
  22: "Handshake",
  23: "Application Data",
  24: "Heartbeat",
};

const TLS_HANDSHAKE_TYPES: Record<number, string> = {
  0: "Hello Request",
  1: "Client Hello",
  2: "Server Hello",
  4: "New Session Ticket",
  8: "Encrypted Extensions",
  11: "Certificate",
  12: "Server Key Exchange",
  13: "Certificate Request",
  14: "Server Hello Done",
  15: "Certificate Verify",
  16: "Client Key Exchange",
  20: "Finished",
};

const TLS_CIPHERS: Record<number, string> = {
  0x1301: "TLS_AES_128_GCM_SHA256",
  0x1302: "TLS_AES_256_GCM_SHA384",
  0x1303: "TLS_CHACHA20_POLY1305_SHA256",
  0xc02f: "TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256",
  0xc030: "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384",
  0xc02b: "TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256",
  0xc02c: "TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384",
  0xcca8: "TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256",
  0xcca9: "TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256",
  0x009c: "TLS_RSA_WITH_AES_128_GCM_SHA256",
  0x009d: "TLS_RSA_WITH_AES_256_GCM_SHA384",
};

const ICMP_TYPES: Record<number, string> = {
  0: "Echo (ping) reply",
  3: "Destination unreachable",
  4: "Source quench",
  5: "Redirect",
  8: "Echo (ping) request",
  9: "Router advertisement",
  10: "Router solicitation",
  11: "Time-to-live exceeded",
  12: "Parameter problem",
};

const ICMPV6_TYPES: Record<number, string> = {
  1: "Destination Unreachable",
  2: "Packet Too Big",
  3: "Time Exceeded",
  128: "Echo (ping) request",
  129: "Echo (ping) reply",
  133: "Router Solicitation",
  134: "Router Advertisement",
  135: "Neighbor Solicitation",
  136: "Neighbor Advertisement",
};

interface TcpStreamState {
  id: number;
  endpointA: string;
  isnA?: number;
  isnB?: number;
}

class StreamTracker {
  private tcpStreams = new Map<string, TcpStreamState>();
  private udpStreams = new Map<string, number>();
  private nextTcpId = 0;
  private nextUdpId = 0;

  private canonicalKey(srcIp: string, srcPort: number, dstIp: string, dstPort: number): { key: string; aKey: string } {
    const ep1 = `${srcIp}:${srcPort}`;
    const ep2 = `${dstIp}:${dstPort}`;
    return ep1 <= ep2 ? { key: `${ep1}<->${ep2}`, aKey: ep1 } : { key: `${ep2}<->${ep1}`, aKey: ep2 };
  }

  trackTcp(
    srcIp: string,
    srcPort: number,
    dstIp: string,
    dstPort: number,
    seq: number,
    ack: number,
    hasAck: boolean,
  ): { streamId: number; relSeq: number; relAck: number } {
    const { key, aKey } = this.canonicalKey(srcIp, srcPort, dstIp, dstPort);
    const srcEp = `${srcIp}:${srcPort}`;
    let state = this.tcpStreams.get(key);
    if (!state) {
      state = { id: this.nextTcpId++, endpointA: aKey };
      this.tcpStreams.set(key, state);
    }

    const isA = srcEp === state.endpointA;
    if (isA) {
      if (state.isnA === undefined) state.isnA = seq;
      const relSeq = (seq - state.isnA) >>> 0;
      const relAck = hasAck && state.isnB !== undefined ? (ack - state.isnB) >>> 0 : hasAck ? ack : 0;
      return { streamId: state.id, relSeq, relAck };
    } else {
      if (state.isnB === undefined) state.isnB = seq;
      const relSeq = (seq - state.isnB) >>> 0;
      const relAck = hasAck && state.isnA !== undefined ? (ack - state.isnA) >>> 0 : hasAck ? ack : 0;
      return { streamId: state.id, relSeq, relAck };
    }
  }

  trackUdp(srcIp: string, srcPort: number, dstIp: string, dstPort: number): number {
    const { key } = this.canonicalKey(srcIp, srcPort, dstIp, dstPort);
    let id = this.udpStreams.get(key);
    if (id === undefined) {
      id = this.nextUdpId++;
      this.udpStreams.set(key, id);
    }
    return id;
  }
}

/**
 * Dissect all raw packet records from a capture into full Wireshark-style ParsedPackets.
 */
export function dissectPackets(records: RawPacketRecord[]): ParsedPacket[] {
  const tracker = new StreamTracker();
  const firstTs = records.length > 0 ? records[0].timestampSec : 0;
  let prevTs = firstTs;

  return records.map((rec) => {
    const relativeTimeSec = Math.max(0, rec.timestampSec - firstTs);
    const deltaTimeSec = rec.index === 1 ? 0 : rec.timestampSec - prevTs;
    prevTs = rec.timestampSec;
    return dissectSinglePacket(rec, relativeTimeSec, deltaTimeSec, tracker);
  });
}

function dissectSinglePacket(
  rec: RawPacketRecord,
  relativeTimeSec: number,
  deltaTimeSec: number,
  tracker: StreamTracker,
): ParsedPacket {
  const raw = rec.data;
  const layers: ProtocolLayer[] = [];
  const protocols: string[] = [];

  const pkt: ParsedPacket = {
    index: rec.index,
    timestampSec: rec.timestampSec,
    relativeTimeSec,
    deltaTimeSec,
    capLen: rec.capLen,
    origLen: rec.origLen,
    linkType: rec.linkType,
    raw,
    src: "-",
    dst: "-",
    protocol: "RAW",
    protocols,
    info: `Length ${rec.origLen} bytes`,
    colorCategory: "other",
    layers,
  };

  // Frame meta layer (filled with protocol chain at the end)
  const frameLayer: ProtocolLayer = {
    id: `frame-${rec.index}`,
    name: `Frame ${rec.index}`,
    summary: `${rec.origLen} bytes on wire (${rec.origLen * 8} bits), ${rec.capLen} bytes captured`,
    protocol: "frame",
    offset: 0,
    length: raw.length,
    fields: [
      {
        id: "frame.number",
        label: "Frame Number",
        value: String(rec.index),
        filterExpr: `frame.number == ${rec.index}`,
        offset: 0,
        length: raw.length,
      },
      {
        id: "frame.encap",
        label: "Encapsulation type",
        value: `${getLinkTypeName(rec.linkType)} (${rec.linkType})`,
        offset: 0,
        length: raw.length,
      },
      {
        id: "frame.time_epoch",
        label: "Arrival Time",
        value: rec.timestampSec > 0 ? new Date(rec.timestampSec * 1000).toISOString() : "N/A",
        offset: 0,
        length: raw.length,
      },
      {
        id: "frame.time_relative",
        label: "Time since first frame",
        value: `${relativeTimeSec.toFixed(6)} seconds`,
        offset: 0,
        length: raw.length,
      },
      {
        id: "frame.time_delta",
        label: "Time delta from previous frame",
        value: `${deltaTimeSec.toFixed(6)} seconds`,
        offset: 0,
        length: raw.length,
      },
      {
        id: "frame.len",
        label: "Frame Length",
        value: `${rec.origLen} bytes (${rec.origLen * 8} bits)`,
        filterExpr: `frame.len == ${rec.origLen}`,
        offset: 0,
        length: raw.length,
      },
      {
        id: "frame.cap_len",
        label: "Capture Length",
        value: `${rec.capLen} bytes (${rec.capLen * 8} bits)`,
        offset: 0,
        length: raw.length,
      },
    ],
  };
  layers.push(frameLayer);

  // Dispatch Link Layer
  let nextOffset = 0;
  let etherType: number | null = null;

  if (rec.linkType === 1) {
    // Ethernet II
    if (raw.length >= 14) {
      const dstMac = formatMac(raw, 0);
      const srcMac = formatMac(raw, 6);
      etherType = u16(raw, 12);
      pkt.ethDst = dstMac;
      pkt.ethSrc = srcMac;
      pkt.src = srcMac;
      pkt.dst = dstMac;
      pkt.protocol = "Ethernet";
      protocols.push("eth");

      const ethTypeName = ETHER_TYPES[etherType] ?? "Unknown";
      layers.push({
        id: "eth",
        name: "Ethernet II",
        summary: `Src: ${srcMac}, Dst: ${dstMac}`,
        protocol: "eth",
        offset: 0,
        length: 14,
        fields: [
          {
            id: "eth.dst",
            label: "Destination",
            value: dstMac === "ff:ff:ff:ff:ff:ff" ? `${dstMac} (Broadcast)` : dstMac,
            filterExpr: `eth.dst == ${dstMac}`,
            offset: 0,
            length: 6,
          },
          {
            id: "eth.src",
            label: "Source",
            value: srcMac,
            filterExpr: `eth.src == ${srcMac}`,
            offset: 6,
            length: 6,
          },
          {
            id: "eth.type",
            label: "Type",
            value: `${ethTypeName} (${hex(etherType, 4)})`,
            filterExpr: `eth.type == ${hex(etherType, 4)}`,
            offset: 12,
            length: 2,
          },
        ],
      });
      nextOffset = 14;

      // 802.1Q / QinQ VLAN tags
      while ((etherType === 0x8100 || etherType === 0x88a8) && raw.length >= nextOffset + 4) {
        const tci = u16(raw, nextOffset);
        const prio = (tci >> 13) & 0x7;
        const dei = (tci >> 12) & 0x1;
        const vid = tci & 0x0fff;
        const innerType = u16(raw, nextOffset + 2);
        protocols.push("vlan");
        layers.push({
          id: `vlan-${nextOffset}`,
          name: "802.1Q Virtual LAN",
          summary: `PRI: ${prio}, DEI: ${dei}, ID: ${vid}`,
          protocol: "vlan",
          offset: nextOffset,
          length: 4,
          fields: [
            { id: "vlan.priority", label: "Priority", value: String(prio), offset: nextOffset, length: 2 },
            { id: "vlan.id", label: "VLAN ID", value: String(vid), offset: nextOffset, length: 2 },
            {
              id: "vlan.etype",
              label: "Type",
              value: `${ETHER_TYPES[innerType] ?? "Unknown"} (${hex(innerType, 4)})`,
              offset: nextOffset + 2,
              length: 2,
            },
          ],
        });
        etherType = innerType;
        nextOffset += 4;
      }
    }
  } else if (rec.linkType === 0 || rec.linkType === 108) {
    // BSD Loopback (NULL / LOOP)
    if (raw.length >= 4) {
      const family = rec.linkType === 0 ? u32LE(raw, 0) : u32(raw, 0);
      protocols.push("null");
      const familyName = family === 2 ? "IPv4 (2)" : family === 24 || family === 28 || family === 30 ? `IPv6 (${family})` : String(family);
      layers.push({
        id: "null",
        name: "Null/Loopback",
        summary: `Family: ${familyName}`,
        protocol: "null",
        offset: 0,
        length: 4,
        fields: [{ id: "null.family", label: "Family", value: familyName, offset: 0, length: 4 }],
      });
      nextOffset = 4;
      if (family === 2) etherType = 0x0800;
      else if (family === 24 || family === 28 || family === 30 || family === 10) etherType = 0x86dd;
    }
  } else if (rec.linkType === 113) {
    // Linux Cooked Capture v1 (SLL, 16 bytes)
    if (raw.length >= 16) {
      const pktType = u16(raw, 0);
      const arphrd = u16(raw, 2);
      const addrLen = u16(raw, 4);
      etherType = u16(raw, 14);
      protocols.push("sll");
      layers.push({
        id: "sll",
        name: "Linux cooked capture v1",
        summary: `Protocol: ${ETHER_TYPES[etherType] ?? hex(etherType, 4)}`,
        protocol: "sll",
        offset: 0,
        length: 16,
        fields: [
          { id: "sll.pkttype", label: "Packet type", value: String(pktType), offset: 0, length: 2 },
          { id: "sll.hatype", label: "Link-layer address type", value: String(arphrd), offset: 2, length: 2 },
          { id: "sll.halen", label: "Link-layer address length", value: String(addrLen), offset: 4, length: 2 },
          {
            id: "sll.src",
            label: "Source",
            value: addrLen === 6 ? formatMac(raw, 6) : formatBytesHex(raw, 6, Math.min(8, addrLen)),
            offset: 6,
            length: 8,
          },
          {
            id: "sll.etype",
            label: "Protocol",
            value: `${ETHER_TYPES[etherType] ?? "Unknown"} (${hex(etherType, 4)})`,
            offset: 14,
            length: 2,
          },
        ],
      });
      nextOffset = 16;
    }
  } else if (rec.linkType === 276) {
    // Linux Cooked Capture v2 (SLL2, 20 bytes)
    if (raw.length >= 20) {
      etherType = u16(raw, 0);
      const ifIndex = u32(raw, 4);
      const arphrd = u16(raw, 8);
      const pktType = raw[10];
      const addrLen = raw[11];
      protocols.push("sll");
      layers.push({
        id: "sll2",
        name: "Linux cooked capture v2",
        summary: `Protocol: ${ETHER_TYPES[etherType] ?? hex(etherType, 4)}, Interface: ${ifIndex}`,
        protocol: "sll",
        offset: 0,
        length: 20,
        fields: [
          {
            id: "sll.etype",
            label: "Protocol",
            value: `${ETHER_TYPES[etherType] ?? "Unknown"} (${hex(etherType, 4)})`,
            offset: 0,
            length: 2,
          },
          { id: "sll.ifindex", label: "Interface index", value: String(ifIndex), offset: 4, length: 4 },
          { id: "sll.hatype", label: "ARPHRD type", value: String(arphrd), offset: 8, length: 2 },
          { id: "sll.pkttype", label: "Packet type", value: String(pktType), offset: 10, length: 1 },
          {
            id: "sll.src",
            label: "Link-layer address",
            value: addrLen === 6 ? formatMac(raw, 12) : formatBytesHex(raw, 12, Math.min(8, addrLen)),
            offset: 12,
            length: 8,
          },
        ],
      });
      nextOffset = 20;
    }
  } else if (rec.linkType === 12 || rec.linkType === 101 || rec.linkType === 228 || rec.linkType === 229) {
    // Raw IP
    if (raw.length >= 1) {
      const ver = raw[0] >> 4;
      if (ver === 4) etherType = 0x0800;
      else if (ver === 6) etherType = 0x86dd;
      nextOffset = 0;
    }
  }

  // Dispatch Network Layer
  if (etherType === 0x0806) {
    dissectArp(raw, nextOffset, pkt);
  } else if (etherType === 0x0800) {
    dissectIpv4(raw, nextOffset, pkt, tracker);
  } else if (etherType === 0x86dd) {
    dissectIpv6(raw, nextOffset, pkt, tracker);
  } else if (nextOffset < raw.length) {
    const rem = raw.length - nextOffset;
    layers.push({
      id: "data",
      name: "Data",
      summary: `${rem} bytes`,
      protocol: "data",
      offset: nextOffset,
      length: rem,
      fields: [
        {
          id: "data.data",
          label: "Data",
          value: formatBytesHex(raw, nextOffset, rem, 32),
          offset: nextOffset,
          length: rem,
        },
      ],
    });
  }

  // Append protocols-in-frame field
  frameLayer.fields.push({
    id: "frame.protocols",
    label: "Protocols in frame",
    value: protocols.join(":") || "raw",
    offset: 0,
    length: raw.length,
  });

  return pkt;
}

function dissectArp(raw: Uint8Array, off: number, pkt: ParsedPacket): void {
  if (raw.length < off + 28) return;
  const htype = u16(raw, off);
  const ptype = u16(raw, off + 2);
  const hlen = raw[off + 4];
  const plen = raw[off + 5];
  const oper = u16(raw, off + 6);
  const sha = formatMac(raw, off + 8);
  const spa = formatIpv4(raw, off + 14);
  const tha = formatMac(raw, off + 18);
  const tpa = formatIpv4(raw, off + 24);

  const operName = oper === 1 ? "request (1)" : oper === 2 ? "reply (2)" : `opcode ${oper}`;

  pkt.protocols.push("arp");
  pkt.protocol = "ARP";
  pkt.colorCategory = "arp";
  pkt.src = sha;
  pkt.dst = oper === 1 && (pkt.ethDst === "ff:ff:ff:ff:ff:ff" || tha === "00:00:00:00:00:00") ? "Broadcast" : tha;
  pkt.ipSrc = spa;
  pkt.ipDst = tpa;
  pkt.info =
    oper === 1
      ? `Who has ${tpa}? Tell ${spa}`
      : oper === 2
        ? `${spa} is at ${sha}`
        : `ARP opcode ${oper} (${spa} -> ${tpa})`;

  pkt.layers.push({
    id: "arp",
    name: `Address Resolution Protocol (${oper === 1 ? "request" : oper === 2 ? "reply" : oper})`,
    summary: pkt.info,
    protocol: "arp",
    offset: off,
    length: 28,
    fields: [
      { id: "arp.hw.type", label: "Hardware type", value: htype === 1 ? "Ethernet (1)" : String(htype), offset: off, length: 2 },
      {
        id: "arp.proto.type",
        label: "Protocol type",
        value: `${ETHER_TYPES[ptype] ?? "Unknown"} (${hex(ptype, 4)})`,
        offset: off + 2,
        length: 2,
      },
      { id: "arp.hw.size", label: "Hardware size", value: String(hlen), offset: off + 4, length: 1 },
      { id: "arp.proto.size", label: "Protocol size", value: String(plen), offset: off + 5, length: 1 },
      { id: "arp.opcode", label: "Opcode", value: operName, filterExpr: `arp.opcode == ${oper}`, offset: off + 6, length: 2 },
      { id: "arp.src.hw_mac", label: "Sender MAC address", value: sha, offset: off + 8, length: 6 },
      {
        id: "arp.src.proto_ipv4",
        label: "Sender IP address",
        value: spa,
        filterExpr: `ip.addr == ${spa}`,
        offset: off + 14,
        length: 4,
      },
      { id: "arp.dst.hw_mac", label: "Target MAC address", value: tha, offset: off + 18, length: 6 },
      {
        id: "arp.dst.proto_ipv4",
        label: "Target IP address",
        value: tpa,
        filterExpr: `ip.addr == ${tpa}`,
        offset: off + 24,
        length: 4,
      },
    ],
  });
}

function dissectIpv4(raw: Uint8Array, off: number, pkt: ParsedPacket, tracker: StreamTracker): void {
  if (raw.length < off + 20) return;
  const vihl = raw[off];
  const version = vihl >> 4;
  const ihl = (vihl & 0x0f) * 4;
  if (version !== 4 || ihl < 20 || raw.length < off + ihl) return;

  const dscp = raw[off + 1] >> 2;
  const ecn = raw[off + 1] & 0x03;
  const totalLen = u16(raw, off + 2);
  const ident = u16(raw, off + 4);
  const flagsFrag = u16(raw, off + 6);
  const df = (flagsFrag & 0x4000) !== 0;
  const mf = (flagsFrag & 0x2000) !== 0;
  const fragOffset = (flagsFrag & 0x1fff) * 8;
  const ttl = raw[off + 8];
  const proto = raw[off + 9];
  const checksum = u16(raw, off + 10);
  const srcIp = formatIpv4(raw, off + 12);
  const dstIp = formatIpv4(raw, off + 16);

  const protoName = IP_PROTOS[proto] ?? `Proto ${proto}`;
  pkt.protocols.push("ip");
  pkt.ipVersion = 4;
  pkt.ipSrc = srcIp;
  pkt.ipDst = dstIp;
  pkt.ipTtl = ttl;
  pkt.ipProto = proto;
  pkt.src = srcIp;
  pkt.dst = dstIp;
  pkt.protocol = protoName;
  pkt.info = `IPv4 ${protoName} (${totalLen} bytes)`;

  const flagStr = [df ? "DF" : "", mf ? "MF" : ""].filter(Boolean).join(", ") || "None";

  const fields: ProtocolField[] = [
    { id: "ip.version", label: "Version", value: "4", offset: off, length: 1 },
    { id: "ip.hdr_len", label: "Header Length", value: `${ihl} bytes (${ihl / 4})`, offset: off, length: 1 },
    {
      id: "ip.dsfield",
      label: "Differentiated Services Field",
      value: `${hex(raw[off + 1], 2)} (DSCP: ${dscp}, ECN: ${ecn})`,
      offset: off + 1,
      length: 1,
    },
    { id: "ip.len", label: "Total Length", value: String(totalLen), offset: off + 2, length: 2 },
    { id: "ip.id", label: "Identification", value: `${hex(ident, 4)} (${ident})`, offset: off + 4, length: 2 },
    {
      id: "ip.flags",
      label: "Flags",
      value: `${hex(flagsFrag >> 13, 2)} (${flagStr}), Fragment Offset: ${fragOffset}`,
      offset: off + 6,
      length: 2,
    },
    { id: "ip.ttl", label: "Time to Live", value: String(ttl), filterExpr: `ip.ttl == ${ttl}`, offset: off + 8, length: 1 },
    {
      id: "ip.proto",
      label: "Protocol",
      value: `${protoName} (${proto})`,
      filterExpr: `ip.proto == ${proto}`,
      offset: off + 9,
      length: 1,
    },
    { id: "ip.checksum", label: "Header Checksum", value: hex(checksum, 4), offset: off + 10, length: 2 },
    { id: "ip.src", label: "Source Address", value: srcIp, filterExpr: `ip.src == ${srcIp}`, offset: off + 12, length: 4 },
    { id: "ip.dst", label: "Destination Address", value: dstIp, filterExpr: `ip.dst == ${dstIp}`, offset: off + 16, length: 4 },
  ];

  if (ihl > 20) {
    fields.push({
      id: "ip.options",
      label: "Options",
      value: `${ihl - 20} bytes`,
      offset: off + 20,
      length: ihl - 20,
    });
  }

  pkt.layers.push({
    id: "ip",
    name: "Internet Protocol Version 4",
    summary: `Src: ${srcIp}, Dst: ${dstIp}`,
    protocol: "ip",
    offset: off,
    length: ihl,
    fields,
  });

  const payloadOff = off + ihl;
  const payloadEnd = Math.min(raw.length, off + Math.max(ihl, totalLen));
  const payloadLen = Math.max(0, payloadEnd - payloadOff);

  if (fragOffset > 0) {
    pkt.info = `Fragmented IPv4 protocol (${protoName}, offset=${fragOffset}, len=${payloadLen})`;
    return;
  }

  dissectTransport(raw, payloadOff, payloadLen, proto, srcIp, dstIp, pkt, tracker);
}

function dissectIpv6(raw: Uint8Array, off: number, pkt: ParsedPacket, tracker: StreamTracker): void {
  if (raw.length < off + 40) return;
  const firstWord = u32(raw, off);
  const version = firstWord >>> 28;
  if (version !== 6) return;

  const trafficClass = (firstWord >>> 20) & 0xff;
  const flowLabel = firstWord & 0xfffff;
  const payloadLen = u16(raw, off + 4);
  let nextHeader = raw[off + 6];
  const hopLimit = raw[off + 7];
  const srcIp = formatIpv6(raw, off + 8);
  const dstIp = formatIpv6(raw, off + 24);

  const protoName = IP_PROTOS[nextHeader] ?? `Proto ${nextHeader}`;
  pkt.protocols.push("ipv6");
  pkt.ipVersion = 6;
  pkt.ipSrc = srcIp;
  pkt.ipDst = dstIp;
  pkt.ipTtl = hopLimit;
  pkt.ipProto = nextHeader;
  pkt.src = srcIp;
  pkt.dst = dstIp;
  pkt.protocol = protoName;
  pkt.info = `IPv6 ${protoName} (${payloadLen} bytes)`;

  pkt.layers.push({
    id: "ipv6",
    name: "Internet Protocol Version 6",
    summary: `Src: ${srcIp}, Dst: ${dstIp}`,
    protocol: "ipv6",
    offset: off,
    length: 40,
    fields: [
      { id: "ipv6.version", label: "Version", value: "6", offset: off, length: 1 },
      { id: "ipv6.tclass", label: "Traffic Class", value: hex(trafficClass, 2), offset: off, length: 2 },
      { id: "ipv6.flow", label: "Flow Label", value: hex(flowLabel, 5), offset: off + 1, length: 3 },
      { id: "ipv6.plen", label: "Payload Length", value: String(payloadLen), offset: off + 4, length: 2 },
      {
        id: "ipv6.nxt",
        label: "Next Header",
        value: `${protoName} (${nextHeader})`,
        offset: off + 6,
        length: 1,
      },
      { id: "ipv6.hlim", label: "Hop Limit", value: String(hopLimit), offset: off + 7, length: 1 },
      { id: "ipv6.src", label: "Source Address", value: srcIp, filterExpr: `ip.src == ${srcIp}`, offset: off + 8, length: 16 },
      { id: "ipv6.dst", label: "Destination Address", value: dstIp, filterExpr: `ip.dst == ${dstIp}`, offset: off + 24, length: 16 },
    ],
  });

  // Skip standard IPv6 extension headers (Hop-by-Hop=0, Routing=43, DestOpts=60)
  let payloadOff = off + 40;
  const maxEnd = Math.min(raw.length, off + 40 + payloadLen);
  let hops = 0;
  while ((nextHeader === 0 || nextHeader === 43 || nextHeader === 60) && payloadOff + 2 <= maxEnd && hops < 6) {
    const extNext = raw[payloadOff];
    const extLen = (raw[payloadOff + 1] + 1) * 8;
    if (payloadOff + extLen > maxEnd) break;
    payloadOff += extLen;
    nextHeader = extNext;
    hops++;
  }

  const actualPayloadLen = Math.max(0, maxEnd - payloadOff);
  dissectTransport(raw, payloadOff, actualPayloadLen, nextHeader, srcIp, dstIp, pkt, tracker);
}

function dissectTransport(
  raw: Uint8Array,
  off: number,
  len: number,
  proto: number,
  srcIp: string,
  dstIp: string,
  pkt: ParsedPacket,
  tracker: StreamTracker,
): void {
  if (proto === 1) {
    dissectIcmp(raw, off, len, pkt, false);
  } else if (proto === 58) {
    dissectIcmp(raw, off, len, pkt, true);
  } else if (proto === 6) {
    dissectTcp(raw, off, len, srcIp, dstIp, pkt, tracker);
  } else if (proto === 17) {
    dissectUdp(raw, off, len, srcIp, dstIp, pkt, tracker);
  }
}

function dissectIcmp(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket, isV6: boolean): void {
  if (len < 4 || raw.length < off + 4) return;
  const type = raw[off];
  const code = raw[off + 1];
  const checksum = u16(raw, off + 2);

  const protoTag = isV6 ? "icmpv6" : "icmp";
  const protoLabel = isV6 ? "ICMPv6" : "ICMP";
  const typeDesc = (isV6 ? ICMPV6_TYPES[type] : ICMP_TYPES[type]) ?? `Type ${type}`;

  pkt.protocols.push(protoTag);
  pkt.protocol = protoLabel;
  pkt.colorCategory = "icmp";
  pkt.icmpType = type;
  pkt.icmpCode = code;

  const fields: ProtocolField[] = [
    { id: `${protoTag}.type`, label: "Type", value: `${type} (${typeDesc})`, filterExpr: `${protoTag}.type == ${type}`, offset: off, length: 1 },
    { id: `${protoTag}.code`, label: "Code", value: String(code), offset: off + 1, length: 1 },
    { id: `${protoTag}.checksum`, label: "Checksum", value: hex(checksum, 4), offset: off + 2, length: 2 },
  ];

  let extraInfo = "";
  const isEcho = (!isV6 && (type === 8 || type === 0)) || (isV6 && (type === 128 || type === 129));
  if (isEcho && len >= 8 && raw.length >= off + 8) {
    const id = u16(raw, off + 4);
    const seq = u16(raw, off + 6);
    fields.push(
      { id: `${protoTag}.ident`, label: "Identifier", value: `${id} (${hex(id, 4)})`, offset: off + 4, length: 2 },
      { id: `${protoTag}.seq`, label: "Sequence Number", value: String(seq), offset: off + 6, length: 2 },
    );
    extraInfo = ` id=${hex(id, 4)}, seq=${seq}, ttl=${pkt.ipTtl ?? "?"}`;
    if (len > 8) {
      fields.push({
        id: `${protoTag}.data`,
        label: "Data",
        value: `${len - 8} bytes (${decodeAsciiPreview(raw, off + 8, len - 8, 40)})`,
        offset: off + 8,
        length: len - 8,
      });
    }
  }

  pkt.info = `${typeDesc}${extraInfo}`;
  if ((!isV6 && (type === 3 || type === 11)) || (isV6 && (type === 1 || type === 3))) {
    pkt.colorCategory = "error";
  }

  pkt.layers.push({
    id: protoTag,
    name: isV6 ? "Internet Control Message Protocol v6" : "Internet Control Message Protocol",
    summary: pkt.info,
    protocol: protoTag,
    offset: off,
    length: len,
    fields,
  });
}

function dissectTcp(
  raw: Uint8Array,
  off: number,
  len: number,
  srcIp: string,
  dstIp: string,
  pkt: ParsedPacket,
  tracker: StreamTracker,
): void {
  if (len < 20 || raw.length < off + 20) return;

  const srcPort = u16(raw, off);
  const dstPort = u16(raw, off + 2);
  const seq = u32(raw, off + 4);
  const ack = u32(raw, off + 8);
  const dataOffset = (raw[off + 12] >> 4) * 4;
  const headerLen = Math.min(len, Math.max(20, dataOffset));
  const flags = raw[off + 13];
  const windowSize = u16(raw, off + 14);
  const checksum = u16(raw, off + 16);
  const urgentPtr = u16(raw, off + 18);

  const isFin = (flags & 0x01) !== 0;
  const isSyn = (flags & 0x02) !== 0;
  const isRst = (flags & 0x04) !== 0;
  const isPsh = (flags & 0x08) !== 0;
  const isAck = (flags & 0x10) !== 0;
  const isUrg = (flags & 0x20) !== 0;
  const isEce = (flags & 0x40) !== 0;
  const isCwr = (flags & 0x80) !== 0;

  const flagNames: string[] = [];
  if (isCwr) flagNames.push("CWR");
  if (isEce) flagNames.push("ECE");
  if (isUrg) flagNames.push("URG");
  if (isAck) flagNames.push("ACK");
  if (isPsh) flagNames.push("PSH");
  if (isRst) flagNames.push("RST");
  if (isSyn) flagNames.push("SYN");
  if (isFin) flagNames.push("FIN");

  const payloadOffset = off + headerLen;
  const payloadLen = Math.max(0, len - headerLen);
  const { streamId, relSeq, relAck } = tracker.trackTcp(srcIp, srcPort, dstIp, dstPort, seq, ack, isAck);

  const tcpMeta: TcpMeta = {
    srcPort,
    dstPort,
    seq,
    ack,
    relSeq,
    relAck,
    flags,
    flagNames,
    window: windowSize,
    headerLen,
    payloadOffset,
    payloadLen,
    streamId,
    isSyn,
    isAck,
    isFin,
    isRst,
    isPsh,
    isUrg,
  };

  pkt.tcp = tcpMeta;
  pkt.srcPort = srcPort;
  pkt.dstPort = dstPort;
  pkt.protocols.push("tcp");
  pkt.protocol = "TCP";

  if (isRst) pkt.colorCategory = "error";
  else if (isSyn || isFin) pkt.colorCategory = "synfin";
  else pkt.colorCategory = "tcp";

  const flagsBracket = `[${flagNames.join(", ") || "NONE"}]`;
  pkt.info = `${srcPort} → ${dstPort} ${flagsBracket} Seq=${relSeq}${isAck ? ` Ack=${relAck}` : ""} Win=${windowSize} Len=${payloadLen}`;

  const flagChildren: ProtocolField[] = [
    { id: "tcp.flags.cwr", label: "Congestion Window Reduced (CWR)", value: isCwr ? "Set (1)" : "Not set (0)", offset: off + 13, length: 1 },
    { id: "tcp.flags.ece", label: "ECN-Echo (ECE)", value: isEce ? "Set (1)" : "Not set (0)", offset: off + 13, length: 1 },
    { id: "tcp.flags.urg", label: "Urgent (URG)", value: isUrg ? "Set (1)" : "Not set (0)", offset: off + 13, length: 1 },
    { id: "tcp.flags.ack", label: "Acknowledgment (ACK)", value: isAck ? "Set (1)" : "Not set (0)", filterExpr: `tcp.flags.ack == ${isAck ? 1 : 0}`, offset: off + 13, length: 1 },
    { id: "tcp.flags.push", label: "Push (PSH)", value: isPsh ? "Set (1)" : "Not set (0)", offset: off + 13, length: 1 },
    { id: "tcp.flags.reset", label: "Reset (RST)", value: isRst ? "Set (1)" : "Not set (0)", filterExpr: `tcp.flags.rst == ${isRst ? 1 : 0}`, offset: off + 13, length: 1, severity: isRst ? "error" : "normal" },
    { id: "tcp.flags.syn", label: "Syn (SYN)", value: isSyn ? "Set (1)" : "Not set (0)", filterExpr: `tcp.flags.syn == ${isSyn ? 1 : 0}`, offset: off + 13, length: 1 },
    { id: "tcp.flags.fin", label: "Fin (FIN)", value: isFin ? "Set (1)" : "Not set (0)", filterExpr: `tcp.flags.fin == ${isFin ? 1 : 0}`, offset: off + 13, length: 1 },
  ];

  const fields: ProtocolField[] = [
    {
      id: "tcp.srcport",
      label: "Source Port",
      value: WELL_KNOWN_PORTS[srcPort] ? `${srcPort} (${WELL_KNOWN_PORTS[srcPort]})` : String(srcPort),
      filterExpr: `tcp.srcport == ${srcPort}`,
      offset: off,
      length: 2,
    },
    {
      id: "tcp.dstport",
      label: "Destination Port",
      value: WELL_KNOWN_PORTS[dstPort] ? `${dstPort} (${WELL_KNOWN_PORTS[dstPort]})` : String(dstPort),
      filterExpr: `tcp.dstport == ${dstPort}`,
      offset: off + 2,
      length: 2,
    },
    {
      id: "tcp.stream",
      label: "Stream index",
      value: String(streamId),
      filterExpr: `tcp.stream == ${streamId}`,
      offset: off,
      length: headerLen,
    },
    {
      id: "tcp.seq",
      label: "Sequence Number",
      value: `${relSeq} (relative) / ${seq} (raw)`,
      offset: off + 4,
      length: 4,
    },
    {
      id: "tcp.ack",
      label: "Acknowledgment Number",
      value: isAck ? `${relAck} (relative) / ${ack} (raw)` : `${ack} (raw)`,
      offset: off + 8,
      length: 4,
    },
    {
      id: "tcp.hdr_len",
      label: "Header Length",
      value: `${headerLen} bytes (${headerLen / 4})`,
      offset: off + 12,
      length: 1,
    },
    {
      id: "tcp.flags",
      label: "Flags",
      value: `${hex(flags, 3)} (${flagNames.join(", ") || "None"})`,
      offset: off + 12,
      length: 2,
      children: flagChildren,
    },
    { id: "tcp.window_size", label: "Window", value: String(windowSize), offset: off + 14, length: 2 },
    { id: "tcp.checksum", label: "Checksum", value: hex(checksum, 4), offset: off + 16, length: 2 },
    { id: "tcp.urgent_pointer", label: "Urgent Pointer", value: String(urgentPtr), offset: off + 18, length: 2 },
  ];

  // Parse TCP options if present
  if (headerLen > 20) {
    const optChildren = parseTcpOptions(raw, off + 20, headerLen - 20);
    fields.push({
      id: "tcp.options",
      label: "Options",
      value: `${headerLen - 20} bytes`,
      offset: off + 20,
      length: headerLen - 20,
      children: optChildren,
    });
  }

  if (payloadLen > 0) {
    fields.push({
      id: "tcp.payload",
      label: "TCP Payload",
      value: `${payloadLen} bytes`,
      offset: payloadOffset,
      length: payloadLen,
    });
  }

  pkt.layers.push({
    id: "tcp",
    name: "Transmission Control Protocol",
    summary: `Src Port: ${srcPort}, Dst Port: ${dstPort}, Seq: ${relSeq}${isAck ? `, Ack: ${relAck}` : ""}, Len: ${payloadLen}`,
    protocol: "tcp",
    offset: off,
    length: headerLen,
    fields,
  });

  if (payloadLen > 0) {
    dissectAppLayer(raw, payloadOffset, payloadLen, "tcp", srcPort, dstPort, pkt);
  }
}

function parseTcpOptions(raw: Uint8Array, start: number, len: number): ProtocolField[] {
  const opts: ProtocolField[] = [];
  let pos = start;
  const end = start + len;
  let idx = 0;

  while (pos < end) {
    const kind = raw[pos];
    if (kind === 0) {
      opts.push({ id: `tcp.opt.${idx++}`, label: "End of Option List (EOL)", offset: pos, length: 1 });
      break;
    }
    if (kind === 1) {
      opts.push({ id: `tcp.opt.${idx++}`, label: "No-Operation (NOP)", offset: pos, length: 1 });
      pos += 1;
      continue;
    }
    if (pos + 2 > end) break;
    const optLen = raw[pos + 1];
    if (optLen < 2 || pos + optLen > end) break;

    if (kind === 2 && optLen === 4) {
      opts.push({
        id: `tcp.opt.${idx++}`,
        label: "Maximum Segment Size (MSS)",
        value: `${u16(raw, pos + 2)} bytes`,
        offset: pos,
        length: optLen,
      });
    } else if (kind === 3 && optLen === 3) {
      const shift = raw[pos + 2];
      opts.push({
        id: `tcp.opt.${idx++}`,
        label: "Window Scale",
        value: `${shift} (multiply by ${1 << shift})`,
        offset: pos,
        length: optLen,
      });
    } else if (kind === 4 && optLen === 2) {
      opts.push({ id: `tcp.opt.${idx++}`, label: "SACK Permitted", value: "True", offset: pos, length: optLen });
    } else if (kind === 8 && optLen === 10) {
      const tsVal = u32(raw, pos + 2);
      const tsEcr = u32(raw, pos + 6);
      opts.push({
        id: `tcp.opt.${idx++}`,
        label: "Timestamps",
        value: `TSval=${tsVal}, TSecr=${tsEcr}`,
        offset: pos,
        length: optLen,
      });
    } else {
      opts.push({
        id: `tcp.opt.${idx++}`,
        label: `Option Kind ${kind}`,
        value: `${optLen} bytes`,
        offset: pos,
        length: optLen,
      });
    }
    pos += optLen;
  }

  return opts;
}

function dissectUdp(
  raw: Uint8Array,
  off: number,
  len: number,
  srcIp: string,
  dstIp: string,
  pkt: ParsedPacket,
  tracker: StreamTracker,
): void {
  if (len < 8 || raw.length < off + 8) return;

  const srcPort = u16(raw, off);
  const dstPort = u16(raw, off + 2);
  const udpLen = u16(raw, off + 4);
  const checksum = u16(raw, off + 6);
  const payloadOffset = off + 8;
  const payloadLen = Math.max(0, Math.min(len - 8, udpLen - 8));
  const streamId = tracker.trackUdp(srcIp, srcPort, dstIp, dstPort);

  const udpMeta: UdpMeta = {
    srcPort,
    dstPort,
    length: udpLen,
    payloadOffset,
    payloadLen,
    streamId,
  };

  pkt.udp = udpMeta;
  pkt.srcPort = srcPort;
  pkt.dstPort = dstPort;
  pkt.protocols.push("udp");
  pkt.protocol = "UDP";
  pkt.colorCategory = "udp";
  pkt.info = `${srcPort} → ${dstPort} Len=${payloadLen}`;

  pkt.layers.push({
    id: "udp",
    name: "User Datagram Protocol",
    summary: `Src Port: ${srcPort}, Dst Port: ${dstPort}, Length: ${udpLen}`,
    protocol: "udp",
    offset: off,
    length: 8,
    fields: [
      {
        id: "udp.srcport",
        label: "Source Port",
        value: WELL_KNOWN_PORTS[srcPort] ? `${srcPort} (${WELL_KNOWN_PORTS[srcPort]})` : String(srcPort),
        filterExpr: `udp.srcport == ${srcPort}`,
        offset: off,
        length: 2,
      },
      {
        id: "udp.dstport",
        label: "Destination Port",
        value: WELL_KNOWN_PORTS[dstPort] ? `${dstPort} (${WELL_KNOWN_PORTS[dstPort]})` : String(dstPort),
        filterExpr: `udp.dstport == ${dstPort}`,
        offset: off + 2,
        length: 2,
      },
      { id: "udp.length", label: "Length", value: String(udpLen), offset: off + 4, length: 2 },
      { id: "udp.checksum", label: "Checksum", value: hex(checksum, 4), offset: off + 6, length: 2 },
      {
        id: "udp.stream",
        label: "Stream index",
        value: String(streamId),
        filterExpr: `udp.stream == ${streamId}`,
        offset: off,
        length: 8,
      },
    ],
  });

  if (payloadLen > 0) {
    dissectAppLayer(raw, payloadOffset, payloadLen, "udp", srcPort, dstPort, pkt);
  }
}

function dissectAppLayer(
  raw: Uint8Array,
  off: number,
  len: number,
  transport: "tcp" | "udp",
  srcPort: number,
  dstPort: number,
  pkt: ParsedPacket,
): void {
  // DNS (UDP/TCP 53, 5353)
  if (srcPort === 53 || dstPort === 53 || srcPort === 5353 || dstPort === 5353) {
    if (transport === "udp" && len >= 12) {
      dissectDns(raw, off, len, pkt, srcPort === 5353 || dstPort === 5353);
      return;
    }
    if (transport === "tcp" && len >= 14) {
      const dnsLen = u16(raw, off);
      if (dnsLen <= len - 2 && dnsLen >= 12) {
        dissectDns(raw, off + 2, dnsLen, pkt, false);
        return;
      }
    }
  }

  // DHCP (UDP 67/68)
  if (transport === "udp" && (srcPort === 67 || srcPort === 68 || dstPort === 67 || dstPort === 68) && len >= 240) {
    dissectDhcp(raw, off, len, pkt);
    return;
  }

  // NTP (UDP 123)
  if (transport === "udp" && (srcPort === 123 || dstPort === 123) && len >= 48) {
    dissectNtp(raw, off, len, pkt);
    return;
  }

  // QUIC (UDP 443)
  if (transport === "udp" && (srcPort === 443 || dstPort === 443) && len >= 5) {
    dissectQuic(raw, off, len, pkt);
    return;
  }

  // TCP Application Protocols
  if (transport === "tcp") {
    // HTTP/1.x heuristic
    if (looksLikeHttp(raw, off, len)) {
      dissectHttp(raw, off, len, pkt);
      return;
    }

    // TLS/SSL record heuristic
    if (looksLikeTls(raw, off, len)) {
      dissectTls(raw, off, len, pkt);
      return;
    }

    // SSH
    if (srcPort === 22 || dstPort === 22 || startsWithAscii(raw, off, len, "SSH-")) {
      dissectSsh(raw, off, len, pkt);
      return;
    }
  }

  // Generic data layer
  pkt.layers.push({
    id: "data",
    name: "Data",
    summary: `${len} bytes`,
    protocol: "data",
    offset: off,
    length: len,
    fields: [
      {
        id: "data.len",
        label: "Length",
        value: `${len} bytes`,
        offset: off,
        length: len,
      },
      {
        id: "data.text",
        label: "Preview",
        value: decodeAsciiPreview(raw, off, len, 120),
        offset: off,
        length: len,
      },
    ],
  });
}

function startsWithAscii(raw: Uint8Array, off: number, len: number, prefix: string): boolean {
  if (len < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (raw[off + i] !== prefix.charCodeAt(i)) return false;
  }
  return true;
}

function looksLikeHttp(raw: Uint8Array, off: number, len: number): boolean {
  if (len < 12) return false;
  const prefixes = ["GET ", "POST ", "PUT ", "DELETE ", "HEAD ", "OPTIONS ", "PATCH ", "HTTP/1.", "HTTP/2"];
  return prefixes.some((p) => startsWithAscii(raw, off, len, p));
}

function dissectHttp(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket): void {
  const text = textDecoder.decode(raw.subarray(off, off + len));
  const sepIdx = text.indexOf("\r\n\r\n");
  const headerPart = sepIdx >= 0 ? text.slice(0, sepIdx) : text;
  const lines = headerPart.split("\r\n");
  const firstLine = lines[0] ?? "";

  pkt.protocols.push("http");
  pkt.protocol = "HTTP";
  pkt.colorCategory = "http";

  const fields: ProtocolField[] = [];
  let byteCursor = off;

  // Parse request or response line
  const isResponse = firstLine.startsWith("HTTP/");
  if (isResponse) {
    const parts = firstLine.split(" ");
    const status = parseInt(parts[1] ?? "", 10);
    if (!Number.isNaN(status)) pkt.httpStatus = status;
    fields.push({
      id: "http.response.line",
      label: "Status Line",
      value: firstLine,
      filterExpr: !Number.isNaN(status) ? `http.status == ${status}` : undefined,
      offset: byteCursor,
      length: firstLine.length,
    });
  } else {
    const parts = firstLine.split(" ");
    pkt.httpMethod = parts[0];
    pkt.httpUri = parts[1];
    fields.push({
      id: "http.request.line",
      label: "Request Line",
      value: firstLine,
      filterExpr: pkt.httpMethod ? `http.method == "${pkt.httpMethod}"` : undefined,
      offset: byteCursor,
      length: firstLine.length,
    });
  }
  byteCursor += firstLine.length + 2;

  let contentType = "";
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const colon = line.indexOf(":");
    const headerLen = Math.min(line.length, off + len - byteCursor);
    if (colon > 0) {
      const k = line.slice(0, colon).trim();
      const v = line.slice(colon + 1).trim();
      const lk = k.toLowerCase();
      if (lk === "host") pkt.httpHost = v;
      if (lk === "content-type") contentType = v.split(";")[0].trim();
      fields.push({
        id: `http.header.${i}`,
        label: k,
        value: v,
        filterExpr: lk === "host" ? `http.host == "${v}"` : undefined,
        offset: Math.min(byteCursor, off + len - 1),
        length: Math.max(0, headerLen),
      });
    } else {
      fields.push({
        id: `http.header.${i}`,
        label: "Header",
        value: line,
        offset: Math.min(byteCursor, off + len - 1),
        length: Math.max(0, headerLen),
      });
    }
    byteCursor += line.length + 2;
  }

  if (sepIdx >= 0) {
    const bodyStart = off + sepIdx + 4;
    const bodyLen = Math.max(0, off + len - bodyStart);
    if (bodyLen > 0) {
      const bodyPreview = textDecoder.decode(raw.subarray(bodyStart, Math.min(bodyStart + 400, off + len)));
      fields.push({
        id: "http.body",
        label: `Body (${bodyLen} bytes)`,
        value: bodyPreview.length > 200 ? `${bodyPreview.slice(0, 200)}...` : bodyPreview,
        offset: bodyStart,
        length: bodyLen,
      });
    }
  }

  pkt.info = contentType ? `${firstLine} (${contentType})` : firstLine;
  if (pkt.httpStatus && pkt.httpStatus >= 400) {
    pkt.colorCategory = "error";
  }

  pkt.layers.push({
    id: "http",
    name: "Hypertext Transfer Protocol",
    summary: firstLine,
    protocol: "http",
    offset: off,
    length: len,
    fields,
  });
}

function looksLikeTls(raw: Uint8Array, off: number, len: number): boolean {
  if (len < 5) return false;
  const contentType = raw[off];
  const verMajor = raw[off + 1];
  const verMinor = raw[off + 2];
  const recLen = u16(raw, off + 3);
  return (
    contentType >= 20 &&
    contentType <= 24 &&
    verMajor === 3 &&
    verMinor <= 4 &&
    recLen > 0 &&
    recLen <= 16640
  );
}

function dissectTls(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket): void {
  pkt.protocols.push("tls");
  pkt.protocol = "TLS";
  pkt.colorCategory = "tls";

  const fields: ProtocolField[] = [];
  const summaryParts: string[] = [];
  let pos = off;
  const end = off + len;
  let recIdx = 0;
  let detectedVersion = "TLS";

  while (pos + 5 <= end && recIdx < 8) {
    const ct = raw[pos];
    const ver = u16(raw, pos + 1);
    const recLen = u16(raw, pos + 3);
    if (ct < 20 || ct > 24 || raw[pos + 1] !== 3 || raw[pos + 2] > 4) break;

    const availRecLen = Math.min(recLen, end - (pos + 5));
    const ctName = TLS_CONTENT_TYPES[ct] ?? `Type ${ct}`;
    const verName = TLS_VERSIONS[ver] ?? hex(ver, 4);
    detectedVersion = verName;

    const recChildren: ProtocolField[] = [
      { id: `tls.rec.${recIdx}.ct`, label: "Content Type", value: `${ctName} (${ct})`, offset: pos, length: 1 },
      { id: `tls.rec.${recIdx}.ver`, label: "Version", value: `${verName} (${hex(ver, 4)})`, offset: pos + 1, length: 2 },
      { id: `tls.rec.${recIdx}.len`, label: "Length", value: String(recLen), offset: pos + 3, length: 2 },
    ];

    let recSummary = ctName;

    // Parse Handshake sub-message
    if (ct === 22 && availRecLen >= 4) {
      const hsOff = pos + 5;
      const hsType = raw[hsOff];
      const hsLen = (raw[hsOff + 1] << 16) | (raw[hsOff + 2] << 8) | raw[hsOff + 3];
      const hsName = TLS_HANDSHAKE_TYPES[hsType] ?? `Handshake (${hsType})`;
      recSummary = hsName;

      const hsChildren: ProtocolField[] = [
        { id: `tls.hs.${recIdx}.type`, label: "Handshake Type", value: `${hsName} (${hsType})`, offset: hsOff, length: 1 },
        { id: `tls.hs.${recIdx}.len`, label: "Length", value: String(hsLen), offset: hsOff + 1, length: 3 },
      ];

      // ClientHello (1) or ServerHello (2)
      if ((hsType === 1 || hsType === 2) && availRecLen >= 38) {
        const clientVer = u16(raw, hsOff + 4);
        hsChildren.push({
          id: `tls.hs.${recIdx}.ver`,
          label: "Version",
          value: `${TLS_VERSIONS[clientVer] ?? hex(clientVer, 4)} (${hex(clientVer, 4)})`,
          offset: hsOff + 4,
          length: 2,
        });
        hsChildren.push({
          id: `tls.hs.${recIdx}.random`,
          label: "Random",
          value: formatBytesHex(raw, hsOff + 6, 32, 16),
          offset: hsOff + 6,
          length: 32,
        });

        let cursor = hsOff + 38;
        const hsEnd = Math.min(end, hsOff + 4 + hsLen);
        if (cursor < hsEnd) {
          const sidLen = raw[cursor];
          cursor += 1 + sidLen;
        }
        if (hsType === 1 && cursor + 2 <= hsEnd) {
          const csLen = u16(raw, cursor);
          const csCount = Math.floor(csLen / 2);
          hsChildren.push({
            id: `tls.hs.${recIdx}.ciphers`,
            label: "Cipher Suites",
            value: `${csCount} cipher suites`,
            offset: cursor,
            length: Math.min(2 + csLen, hsEnd - cursor),
          });
          cursor += 2 + csLen;
          if (cursor < hsEnd) {
            const compLen = raw[cursor];
            cursor += 1 + compLen;
          }
        } else if (hsType === 2 && cursor + 3 <= hsEnd) {
          const chosenCipher = u16(raw, cursor);
          const cipherName = TLS_CIPHERS[chosenCipher] ?? hex(chosenCipher, 4);
          hsChildren.push({
            id: `tls.hs.${recIdx}.cipher`,
            label: "Cipher Suite",
            value: `${cipherName} (${hex(chosenCipher, 4)})`,
            offset: cursor,
            length: 2,
          });
          cursor += 3; // cipher(2) + compression(1)
        }

        // Parse TLS extensions (SNI, supported_versions, ALPN)
        if (cursor + 2 <= hsEnd) {
          const extTotalLen = u16(raw, cursor);
          cursor += 2;
          const extEnd = Math.min(hsEnd, cursor + extTotalLen);
          while (cursor + 4 <= extEnd) {
            const extType = u16(raw, cursor);
            const extLen = u16(raw, cursor + 2);
            const extDataOff = cursor + 4;
            if (extDataOff + extLen > extEnd) break;

            if (extType === 0x0000 && extLen >= 5) {
              // Server Name Indication (SNI)
              const nameLen = u16(raw, extDataOff + 3);
              if (extDataOff + 5 + nameLen <= extEnd) {
                const sni = textDecoder.decode(raw.subarray(extDataOff + 5, extDataOff + 5 + nameLen));
                pkt.tlsSni = sni;
                recSummary = `${hsName} (SNI=${sni})`;
                hsChildren.push({
                  id: `tls.hs.${recIdx}.sni`,
                  label: "Extension: server_name (SNI)",
                  value: sni,
                  filterExpr: `tls.sni == "${sni}"`,
                  offset: cursor,
                  length: 4 + extLen,
                });
              }
            } else if (extType === 0x002b) {
              // supported_versions
              if (hsType === 2 && extLen === 2) {
                const sv = u16(raw, extDataOff);
                detectedVersion = TLS_VERSIONS[sv] ?? detectedVersion;
                hsChildren.push({
                  id: `tls.hs.${recIdx}.sv`,
                  label: "Extension: supported_versions",
                  value: TLS_VERSIONS[sv] ?? hex(sv, 4),
                  offset: cursor,
                  length: 4 + extLen,
                });
              } else if (hsType === 1 && extLen >= 3) {
                const listLen = raw[extDataOff];
                const vers: string[] = [];
                for (let k = 0; k + 1 < listLen && extDataOff + 1 + k + 1 < extEnd; k += 2) {
                  const v = u16(raw, extDataOff + 1 + k);
                  if (TLS_VERSIONS[v]) vers.push(TLS_VERSIONS[v]);
                }
                if (vers.includes("TLS 1.3")) detectedVersion = "TLSv1.3";
                hsChildren.push({
                  id: `tls.hs.${recIdx}.sv`,
                  label: "Extension: supported_versions",
                  value: vers.join(", ") || `${listLen / 2} versions`,
                  offset: cursor,
                  length: 4 + extLen,
                });
              }
            } else if (extType === 0x0010 && extLen >= 3) {
              // ALPN
              const alpnListLen = u16(raw, extDataOff);
              const alpnProtos: string[] = [];
              let aPos = extDataOff + 2;
              const aEnd = Math.min(extDataOff + 2 + alpnListLen, extEnd);
              while (aPos < aEnd) {
                const pLen = raw[aPos++];
                if (aPos + pLen > aEnd) break;
                alpnProtos.push(textDecoder.decode(raw.subarray(aPos, aPos + pLen)));
                aPos += pLen;
              }
              hsChildren.push({
                id: `tls.hs.${recIdx}.alpn`,
                label: "Extension: ALPN",
                value: alpnProtos.join(", "),
                offset: cursor,
                length: 4 + extLen,
              });
            }

            cursor = extDataOff + extLen;
          }
        }
      }

      recChildren.push({
        id: `tls.hs.${recIdx}`,
        label: `Handshake Protocol: ${hsName}`,
        offset: hsOff,
        length: availRecLen,
        children: hsChildren,
      });
    } else if (ct === 21 && availRecLen >= 2) {
      const level = raw[pos + 5] === 2 ? "Fatal" : "Warning";
      const desc = raw[pos + 6];
      recSummary = `Alert (${level}, desc=${desc})`;
      if (raw[pos + 5] === 2) pkt.colorCategory = "error";
    }

    fields.push({
      id: `tls.record.${recIdx}`,
      label: `TLS Record Layer: ${recSummary}`,
      value: `${verName}, ${recLen} bytes`,
      offset: pos,
      length: 5 + availRecLen,
      children: recChildren,
    });

    summaryParts.push(recSummary);
    pos += 5 + recLen;
    recIdx++;
  }

  const shortVer = detectedVersion.replace("TLS ", "TLSv");
  pkt.protocol = shortVer;
  pkt.info = summaryParts.join(", ") || "TLS Record";

  pkt.layers.push({
    id: "tls",
    name: "Transport Layer Security",
    summary: pkt.info,
    protocol: "tls",
    offset: off,
    length: len,
    fields,
  });
}

function readDnsName(raw: Uint8Array, dnsStart: number, pos: number, dnsEnd: number): { name: string; nextPos: number } {
  const labels: string[] = [];
  let cur = pos;
  let jumped = false;
  let nextPos = pos;
  let guard = 0;

  while (cur < dnsEnd && guard < 64) {
    guard++;
    const lenByte = raw[cur];
    if (lenByte === 0) {
      if (!jumped) nextPos = cur + 1;
      break;
    }
    if ((lenByte & 0xc0) === 0xc0) {
      if (cur + 1 >= dnsEnd) break;
      const ptr = ((lenByte & 0x3f) << 8) | raw[cur + 1];
      if (!jumped) nextPos = cur + 2;
      jumped = true;
      cur = dnsStart + ptr;
      continue;
    }
    cur += 1;
    if (cur + lenByte > dnsEnd) break;
    labels.push(textDecoder.decode(raw.subarray(cur, cur + lenByte)));
    cur += lenByte;
    if (!jumped) nextPos = cur;
  }

  return { name: labels.join(".") || "<Root>", nextPos };
}

function dissectDns(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket, isMdns: boolean): void {
  if (len < 12) return;
  const txId = u16(raw, off);
  const flags = u16(raw, off + 2);
  const qdCount = u16(raw, off + 4);
  const anCount = u16(raw, off + 6);
  const nsCount = u16(raw, off + 8);
  const arCount = u16(raw, off + 10);

  const isResponse = (flags & 0x8000) !== 0;
  const rcode = flags & 0x000f;
  const rcodeName = DNS_RCODES[rcode] ?? `RCODE ${rcode}`;

  pkt.protocols.push("dns");
  pkt.protocol = isMdns ? "mDNS" : "DNS";
  pkt.colorCategory = rcode !== 0 && isResponse ? "error" : "dns";

  const fields: ProtocolField[] = [
    { id: "dns.id", label: "Transaction ID", value: hex(txId, 4), filterExpr: `dns.id == ${hex(txId, 4)}`, offset: off, length: 2 },
    {
      id: "dns.flags",
      label: "Flags",
      value: `${hex(flags, 4)} (${isResponse ? "Standard query response" : "Standard query"}, ${rcodeName})`,
      offset: off + 2,
      length: 2,
    },
    { id: "dns.count.queries", label: "Questions", value: String(qdCount), offset: off + 4, length: 2 },
    { id: "dns.count.answers", label: "Answer RRs", value: String(anCount), offset: off + 6, length: 2 },
    { id: "dns.count.auth_rr", label: "Authority RRs", value: String(nsCount), offset: off + 8, length: 2 },
    { id: "dns.count.add_rr", label: "Additional RRs", value: String(arCount), offset: off + 10, length: 2 },
  ];

  let pos = off + 12;
  const end = off + len;
  const querySummaries: string[] = [];
  const answerSummaries: string[] = [];

  // Queries
  const qChildren: ProtocolField[] = [];
  const qStart = pos;
  for (let i = 0; i < qdCount && pos < end; i++) {
    const itemStart = pos;
    const { name, nextPos } = readDnsName(raw, off, pos, end);
    pos = nextPos;
    if (pos + 4 > end) break;
    const qType = u16(raw, pos);
    const qClass = u16(raw, pos + 2);
    pos += 4;
    const typeName = DNS_TYPES[qType] ?? `TYPE${qType}`;
    if (!pkt.dnsQuery) pkt.dnsQuery = name;
    querySummaries.push(`${typeName} ${name}`);
    qChildren.push({
      id: `dns.qry.${i}`,
      label: `${name}: type ${typeName}, class ${qClass === 1 ? "IN" : hex(qClass, 4)}`,
      filterExpr: `dns.qry.name == "${name}"`,
      offset: itemStart,
      length: pos - itemStart,
    });
  }
  if (qChildren.length > 0) {
    fields.push({
      id: "dns.queries",
      label: "Queries",
      offset: qStart,
      length: Math.max(0, pos - qStart),
      children: qChildren,
    });
  }

  // Answers
  const aChildren: ProtocolField[] = [];
  const aStart = pos;
  for (let i = 0; i < anCount && pos < end; i++) {
    const itemStart = pos;
    const { name, nextPos } = readDnsName(raw, off, pos, end);
    pos = nextPos;
    if (pos + 10 > end) break;
    const rType = u16(raw, pos);
    const rTtl = u32(raw, pos + 4);
    const rdLen = u16(raw, pos + 8);
    const rdataOff = pos + 10;
    if (rdataOff + rdLen > end) break;

    const typeName = DNS_TYPES[rType] ?? `TYPE${rType}`;
    let rdataStr = formatBytesHex(raw, rdataOff, rdLen, 16);
    if (rType === 1 && rdLen === 4) {
      rdataStr = formatIpv4(raw, rdataOff);
    } else if (rType === 28 && rdLen === 16) {
      rdataStr = formatIpv6(raw, rdataOff);
    } else if (rType === 5 || rType === 2 || rType === 12) {
      rdataStr = readDnsName(raw, off, rdataOff, end).name;
    } else if (rType === 15 && rdLen >= 3) {
      const pref = u16(raw, rdataOff);
      const exch = readDnsName(raw, off, rdataOff + 2, end).name;
      rdataStr = `${pref} ${exch}`;
    } else if (rType === 16 && rdLen >= 1) {
      const txtLen = raw[rdataOff];
      rdataStr = textDecoder.decode(raw.subarray(rdataOff + 1, Math.min(rdataOff + 1 + txtLen, rdataOff + rdLen)));
    }

    answerSummaries.push(`${typeName} ${rdataStr}`);
    pos = rdataOff + rdLen;
    aChildren.push({
      id: `dns.ans.${i}`,
      label: `${name}: type ${typeName}, TTL ${rTtl}`,
      value: rdataStr,
      offset: itemStart,
      length: pos - itemStart,
    });
  }
  if (aChildren.length > 0) {
    fields.push({
      id: "dns.answers",
      label: "Answers",
      offset: aStart,
      length: Math.max(0, pos - aStart),
      children: aChildren,
    });
  }

  const baseInfo = isResponse
    ? `Standard query response ${hex(txId, 4)}${rcode !== 0 ? ` ${rcodeName}` : ""} ${querySummaries.join(", ")}${answerSummaries.length ? ` ${answerSummaries.join(", ")}` : ""}`
    : `Standard query ${hex(txId, 4)} ${querySummaries.join(", ")}`;
  pkt.info = baseInfo.trim();

  pkt.layers.push({
    id: "dns",
    name: `Domain Name System (${isResponse ? "response" : "query"})`,
    summary: pkt.info,
    protocol: "dns",
    offset: off,
    length: len,
    fields,
  });
}

function dissectDhcp(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket): void {
  const op = raw[off];
  const xid = u32(raw, off + 4);
  const ciaddr = formatIpv4(raw, off + 12);
  const yiaddr = formatIpv4(raw, off + 16);
  const chaddr = formatMac(raw, off + 28);

  let msgTypeName = op === 1 ? "Request" : "Reply";
  const fields: ProtocolField[] = [
    { id: "dhcp.op", label: "Message type", value: op === 1 ? "Boot Request (1)" : "Boot Reply (2)", offset: off, length: 1 },
    { id: "dhcp.xid", label: "Transaction ID", value: hex(xid, 8), offset: off + 4, length: 4 },
    { id: "dhcp.ciaddr", label: "Client IP address", value: ciaddr, offset: off + 12, length: 4 },
    { id: "dhcp.yiaddr", label: "Your (client) IP address", value: yiaddr, offset: off + 16, length: 4 },
    { id: "dhcp.chaddr", label: "Client MAC address", value: chaddr, offset: off + 28, length: 6 },
  ];

  // Magic cookie 0x63825363 at off + 236
  if (len >= 240 && u32(raw, off + 236) === 0x63825363) {
    let pos = off + 240;
    const end = off + len;
    const msgTypes: Record<number, string> = {
      1: "Discover",
      2: "Offer",
      3: "Request",
      4: "Decline",
      5: "ACK",
      6: "NAK",
      7: "Release",
      8: "Inform",
    };
    while (pos < end) {
      const code = raw[pos++];
      if (code === 255) break;
      if (code === 0) continue;
      if (pos >= end) break;
      const optLen = raw[pos++];
      if (pos + optLen > end) break;
      if (code === 53 && optLen >= 1) {
        msgTypeName = msgTypes[raw[pos]] ?? `Type ${raw[pos]}`;
        fields.push({
          id: "dhcp.option.53",
          label: "Option: (53) DHCP Message Type",
          value: msgTypeName,
          offset: pos - 2,
          length: optLen + 2,
        });
      } else if (code === 50 && optLen === 4) {
        fields.push({
          id: "dhcp.option.50",
          label: "Option: (50) Requested IP Address",
          value: formatIpv4(raw, pos),
          offset: pos - 2,
          length: optLen + 2,
        });
      }
      pos += optLen;
    }
  }

  pkt.protocols.push("dhcp");
  pkt.protocol = "DHCP";
  pkt.colorCategory = "dhcp";
  pkt.info = `DHCP ${msgTypeName} - Transaction ID ${hex(xid, 8)}`;

  pkt.layers.push({
    id: "dhcp",
    name: `Dynamic Host Configuration Protocol (${msgTypeName})`,
    summary: pkt.info,
    protocol: "dhcp",
    offset: off,
    length: len,
    fields,
  });
}

function dissectNtp(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket): void {
  const b0 = raw[off];
  const li = (b0 >> 6) & 0x3;
  const ver = (b0 >> 3) & 0x7;
  const mode = b0 & 0x7;
  const stratum = raw[off + 1];
  const modes: Record<number, string> = {
    1: "symmetric active",
    2: "symmetric passive",
    3: "client",
    4: "server",
    5: "broadcast",
  };
  const modeName = modes[mode] ?? `mode ${mode}`;

  pkt.protocols.push("ntp");
  pkt.protocol = "NTP";
  pkt.colorCategory = "udp";
  pkt.info = `NTP Version ${ver}, ${modeName}`;

  pkt.layers.push({
    id: "ntp",
    name: "Network Time Protocol",
    summary: pkt.info,
    protocol: "ntp",
    offset: off,
    length: len,
    fields: [
      { id: "ntp.li", label: "Leap Indicator", value: String(li), offset: off, length: 1 },
      { id: "ntp.version", label: "Version", value: String(ver), offset: off, length: 1 },
      { id: "ntp.mode", label: "Mode", value: `${modeName} (${mode})`, offset: off, length: 1 },
      { id: "ntp.stratum", label: "Stratum", value: String(stratum), offset: off + 1, length: 1 },
    ],
  });
}

function dissectQuic(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket): void {
  const first = raw[off];
  const isLong = (first & 0x80) !== 0;
  pkt.protocols.push("quic");
  pkt.protocol = "QUIC";
  pkt.colorCategory = "tls";

  const fields: ProtocolField[] = [
    { id: "quic.header_form", label: "Header Form", value: isLong ? "Long Header (1)" : "Short Header (0)", offset: off, length: 1 },
  ];

  if (isLong && len >= 6) {
    const longTypes = ["Initial", "0-RTT", "Handshake", "Retry"];
    const pType = longTypes[(first >> 4) & 0x3] ?? "Long";
    const version = u32(raw, off + 1);
    const dcidLen = raw[off + 5];
    fields.push(
      { id: "quic.long.type", label: "Packet Type", value: pType, offset: off, length: 1 },
      { id: "quic.version", label: "Version", value: hex(version, 8), offset: off + 1, length: 4 },
      { id: "quic.dcid.len", label: "DCID Length", value: String(dcidLen), offset: off + 5, length: 1 },
    );
    pkt.info = `${pType}, Version ${hex(version, 8)}, Len=${len}`;
  } else {
    pkt.info = `Protected Payload (Short Header), Len=${len}`;
  }

  pkt.layers.push({
    id: "quic",
    name: "QUIC IETF",
    summary: pkt.info,
    protocol: "quic",
    offset: off,
    length: len,
    fields,
  });
}

function dissectSsh(raw: Uint8Array, off: number, len: number, pkt: ParsedPacket): void {
  pkt.protocols.push("ssh");
  pkt.protocol = "SSH";
  pkt.colorCategory = "ssh";

  const isBanner = startsWithAscii(raw, off, len, "SSH-");
  const banner = isBanner ? textDecoder.decode(raw.subarray(off, Math.min(off + len, off + 128))).trim() : "";
  pkt.info = isBanner ? `Protocol (${banner})` : `Encrypted packet (len=${len})`;

  pkt.layers.push({
    id: "ssh",
    name: "SSH Protocol",
    summary: pkt.info,
    protocol: "ssh",
    offset: off,
    length: len,
    fields: isBanner
      ? [{ id: "ssh.protocol", label: "Protocol", value: banner, offset: off, length: len }]
      : [{ id: "ssh.encrypted", label: "Encrypted Packet", value: `${len} bytes`, offset: off, length: len }],
  });
}

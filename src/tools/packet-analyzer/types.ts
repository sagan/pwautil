export type CaptureFormat = "pcap" | "pcapng";

export interface CaptureInterface {
  id: number;
  linkType: number;
  linkTypeName: string;
  snapLen: number;
  name?: string;
  description?: string;
  tsResolPower: number; // e.g. -6 for microseconds, -9 for nanoseconds
}

export interface CaptureMetadata {
  fileName: string;
  fileSize: number;
  format: CaptureFormat;
  byteOrder: "little" | "big";
  versionMajor: number;
  versionMinor: number;
  snapLen: number;
  linkType: number;
  linkTypeName: string;
  interfaces: CaptureInterface[];
  packetCount: number;
  totalBytes: number;
  startTimeSec: number;
  endTimeSec: number;
  durationSec: number;
  warnings: string[];
}

/**
 * A single node in the Wireshark-like Packet Details protocol tree.
 * Every node carries its byte range [offset, offset + length) in the raw frame
 * so clicking it highlights the exact bytes in the Hex/ASCII pane.
 */
export interface ProtocolField {
  id: string;
  label: string;
  value?: string;
  /** Optional display-filter expression (e.g. "ip.src == 192.168.1.10") */
  filterExpr?: string;
  /** Byte offset in the raw packet buffer */
  offset: number;
  /** Byte length in the raw packet buffer */
  length: number;
  children?: ProtocolField[];
  /** Visual emphasis for warnings/errors/headers */
  severity?: "normal" | "info" | "warn" | "error";
}

export interface ProtocolLayer {
  id: string;
  name: string;
  summary: string;
  protocol: string;
  offset: number;
  length: number;
  fields: ProtocolField[];
}

export type PacketColorCategory =
  | "tcp"
  | "http"
  | "tls"
  | "dns"
  | "udp"
  | "arp"
  | "icmp"
  | "dhcp"
  | "ssh"
  | "error"
  | "synfin"
  | "other";

export interface TcpMeta {
  srcPort: number;
  dstPort: number;
  seq: number;
  ack: number;
  relSeq: number;
  relAck: number;
  flags: number;
  flagNames: string[];
  window: number;
  headerLen: number;
  payloadOffset: number;
  payloadLen: number;
  streamId: number;
  isSyn: boolean;
  isAck: boolean;
  isFin: boolean;
  isRst: boolean;
  isPsh: boolean;
  isUrg: boolean;
}

export interface UdpMeta {
  srcPort: number;
  dstPort: number;
  length: number;
  payloadOffset: number;
  payloadLen: number;
  streamId: number;
}

export interface ParsedPacket {
  /** 1-based frame number */
  index: number;
  /** Absolute epoch timestamp in seconds (float) */
  timestampSec: number;
  /** Time relative to first packet in seconds */
  relativeTimeSec: number;
  /** Delta from previous packet in seconds */
  deltaTimeSec: number;
  /** Captured length in bytes */
  capLen: number;
  /** Original wire length in bytes */
  origLen: number;
  /** Link-layer header type (DLT_*) */
  linkType: number;
  /** Raw captured bytes */
  raw: Uint8Array;

  /** Summary columns (Wireshark Packet List) */
  src: string;
  dst: string;
  srcPort?: number;
  dstPort?: number;
  protocol: string;
  protocols: string[]; // e.g. ["eth", "ip", "tcp", "http"]
  info: string;
  colorCategory: PacketColorCategory;

  /** Extracted quick-filter metadata */
  ethSrc?: string;
  ethDst?: string;
  ipVersion?: 4 | 6;
  ipSrc?: string;
  ipDst?: string;
  ipTtl?: number;
  ipProto?: number;
  tcp?: TcpMeta;
  udp?: UdpMeta;
  dnsQuery?: string;
  httpMethod?: string;
  httpStatus?: number;
  httpHost?: string;
  httpUri?: string;
  tlsSni?: string;
  icmpType?: number;
  icmpCode?: number;

  /** Detailed protocol layers for the Packet Details tree */
  layers: ProtocolLayer[];
}

export interface RawPacketRecord {
  index: number;
  timestampSec: number;
  capLen: number;
  origLen: number;
  linkType: number;
  data: Uint8Array;
}

export interface ParseResult {
  metadata: CaptureMetadata;
  packets: ParsedPacket[];
}

export interface StreamSegment {
  packetIndex: number;
  timestampSec: number;
  direction: "client" | "server";
  src: string;
  dst: string;
  data: Uint8Array;
}

export interface FollowStreamResult {
  protocol: "tcp" | "udp";
  streamId: number;
  clientEndpoint: string;
  serverEndpoint: string;
  segments: StreamSegment[];
  clientBytes: number;
  serverBytes: number;
  totalBytes: number;
  packetCount: number;
}

export interface ProtocolStat {
  protocol: string;
  packets: number;
  packetPct: number;
  bytes: number;
  bytePct: number;
  colorCategory: PacketColorCategory;
}

export interface ConversationStat {
  key: string;
  addressA: string;
  addressB: string;
  packets: number;
  packetsAtoB: number;
  packetsBtoA: number;
  bytes: number;
  bytesAtoB: number;
  bytesBtoA: number;
  protocols: string[];
  firstSeenSec: number;
  lastSeenSec: number;
}

export interface TimelineBucket {
  timeSec: number;
  packets: number;
  bytes: number;
}

export interface CaptureStats {
  totalPackets: number;
  totalBytes: number;
  durationSec: number;
  avgPacketSize: number;
  avgPacketsPerSec: number;
  avgBytesPerSec: number;
  protocols: ProtocolStat[];
  conversations: ConversationStat[];
  timeline: TimelineBucket[];
}

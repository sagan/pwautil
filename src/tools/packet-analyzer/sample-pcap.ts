import { exportPacketsToPcap } from "./pcap-parser";

const enc = new TextEncoder();

function mac(str: string): Uint8Array {
  return new Uint8Array(str.split(":").map((x) => parseInt(x, 16)));
}

function ipv4(str: string): Uint8Array {
  return new Uint8Array(str.split(".").map((x) => parseInt(x, 10)));
}

function concat(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function buildEth(dst: Uint8Array, src: Uint8Array, etherType: number, payload: Uint8Array): Uint8Array {
  const hdr = new Uint8Array(14);
  hdr.set(dst, 0);
  hdr.set(src, 6);
  hdr[12] = (etherType >> 8) & 0xff;
  hdr[13] = etherType & 0xff;
  return concat(hdr, payload);
}

function checksum16(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 2) {
    const word = (data[i] << 8) | (i + 1 < data.length ? data[i + 1] : 0);
    sum += word;
  }
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return ~sum & 0xffff;
}

function buildIpv4(src: Uint8Array, dst: Uint8Array, proto: number, payload: Uint8Array, id = 1, ttl = 64): Uint8Array {
  const totalLen = 20 + payload.length;
  const hdr = new Uint8Array(20);
  hdr[0] = 0x45;
  hdr[2] = (totalLen >> 8) & 0xff;
  hdr[3] = totalLen & 0xff;
  hdr[4] = (id >> 8) & 0xff;
  hdr[5] = id & 0xff;
  hdr[6] = 0x40; // DF
  hdr[8] = ttl;
  hdr[9] = proto;
  hdr.set(src, 12);
  hdr.set(dst, 16);
  const csum = checksum16(hdr);
  hdr[10] = (csum >> 8) & 0xff;
  hdr[11] = csum & 0xff;
  return concat(hdr, payload);
}

function buildTcp(
  srcPort: number,
  dstPort: number,
  seq: number,
  ack: number,
  flags: number,
  payload: Uint8Array,
  window = 65535,
): Uint8Array {
  const hdr = new Uint8Array(20);
  const v = new DataView(hdr.buffer);
  v.setUint16(0, srcPort, false);
  v.setUint16(2, dstPort, false);
  v.setUint32(4, seq >>> 0, false);
  v.setUint32(8, ack >>> 0, false);
  hdr[12] = 0x50; // 20 bytes
  hdr[13] = flags;
  v.setUint16(14, window, false);
  return concat(hdr, payload);
}

function buildUdp(srcPort: number, dstPort: number, payload: Uint8Array): Uint8Array {
  const hdr = new Uint8Array(8);
  const v = new DataView(hdr.buffer);
  v.setUint16(0, srcPort, false);
  v.setUint16(2, dstPort, false);
  v.setUint16(4, 8 + payload.length, false);
  return concat(hdr, payload);
}

function buildArp(oper: number, sha: Uint8Array, spa: Uint8Array, tha: Uint8Array, tpa: Uint8Array): Uint8Array {
  const buf = new Uint8Array(28);
  buf[1] = 1; // Ethernet
  buf[2] = 0x08;
  buf[3] = 0x00; // IPv4
  buf[4] = 6;
  buf[5] = 4;
  buf[7] = oper;
  buf.set(sha, 8);
  buf.set(spa, 14);
  buf.set(tha, 18);
  buf.set(tpa, 24);
  return buf;
}

function encodeDnsName(domain: string): Uint8Array {
  const parts = domain.split(".");
  const chunks: Uint8Array[] = [];
  for (const part of parts) {
    const b = enc.encode(part);
    chunks.push(new Uint8Array([b.length]), b);
  }
  chunks.push(new Uint8Array([0]));
  return concat(...chunks);
}

function buildDnsQuery(txId: number, domain: string, qType = 1): Uint8Array {
  const hdr = new Uint8Array(12);
  const v = new DataView(hdr.buffer);
  v.setUint16(0, txId, false);
  v.setUint16(2, 0x0100, false); // Standard query, RD=1
  v.setUint16(4, 1, false);
  const qname = encodeDnsName(domain);
  const qtail = new Uint8Array([0, qType, 0, 1]);
  return concat(hdr, qname, qtail);
}

function buildDnsResponseA(txId: number, domain: string, ipStr: string): Uint8Array {
  const hdr = new Uint8Array(12);
  const v = new DataView(hdr.buffer);
  v.setUint16(0, txId, false);
  v.setUint16(2, 0x8180, false); // Response, RD=1, RA=1, No error
  v.setUint16(4, 1, false);
  v.setUint16(6, 1, false);
  const qname = encodeDnsName(domain);
  const qtail = new Uint8Array([0, 1, 0, 1]);
  const ans = new Uint8Array([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0x01, 0x2c, 0, 4]); // Pointer to 0x0c, A, IN, TTL 300, len 4
  return concat(hdr, qname, qtail, ans, ipv4(ipStr));
}

function buildIcmpEcho(type: number, id: number, seq: number, text: string): Uint8Array {
  const payload = enc.encode(text);
  const pkt = new Uint8Array(8 + payload.length);
  pkt[0] = type;
  pkt[4] = (id >> 8) & 0xff;
  pkt[5] = id & 0xff;
  pkt[6] = (seq >> 8) & 0xff;
  pkt[7] = seq & 0xff;
  pkt.set(payload, 8);
  const csum = checksum16(pkt);
  pkt[2] = (csum >> 8) & 0xff;
  pkt[3] = csum & 0xff;
  return pkt;
}

function buildTlsClientHello(sni: string): Uint8Array {
  const sniBytes = enc.encode(sni);
  // SNI extension (0x0000)
  const sniExt = new Uint8Array(9 + sniBytes.length);
  const sv = new DataView(sniExt.buffer);
  sv.setUint16(0, 0x0000, false); // ext type: server_name
  sv.setUint16(2, 5 + sniBytes.length, false);
  sv.setUint16(4, 3 + sniBytes.length, false);
  sniExt[6] = 0; // host_name
  sv.setUint16(7, sniBytes.length, false);
  sniExt.set(sniBytes, 9);

  // supported_versions extension (0x002b) -> TLS 1.3 (0x0304), TLS 1.2 (0x0303)
  const svExt = new Uint8Array([0x00, 0x2b, 0x00, 0x05, 0x04, 0x03, 0x04, 0x03, 0x03]);
  // ALPN extension (0x0010) -> h2, http/1.1
  const alpnExt = new Uint8Array([0x00, 0x10, 0x00, 0x0e, 0x00, 0x0c, 0x02, 0x68, 0x32, 0x08, 0x68, 0x74, 0x74, 0x70, 0x2f, 0x31, 0x2e, 0x31]);

  const exts = concat(sniExt, svExt, alpnExt);
  const random = new Uint8Array(32);
  for (let i = 0; i < 32; i++) random[i] = (i * 17 + 0x42) & 0xff;

  const body = concat(
    new Uint8Array([0x03, 0x03]), // legacy_version TLS 1.2
    random,
    new Uint8Array([0x00]), // session_id len 0
    new Uint8Array([0x00, 0x06, 0x13, 0x01, 0x13, 0x02, 0xc0, 0x2f]), // 3 cipher suites
    new Uint8Array([0x01, 0x00]), // compression
    new Uint8Array([(exts.length >> 8) & 0xff, exts.length & 0xff]),
    exts,
  );

  const hs = new Uint8Array(4 + body.length);
  hs[0] = 1; // ClientHello
  hs[1] = (body.length >> 16) & 0xff;
  hs[2] = (body.length >> 8) & 0xff;
  hs[3] = body.length & 0xff;
  hs.set(body, 4);

  const rec = new Uint8Array(5 + hs.length);
  rec[0] = 22; // Handshake
  rec[1] = 0x03;
  rec[2] = 0x01; // Record version TLS 1.0
  rec[3] = (hs.length >> 8) & 0xff;
  rec[4] = hs.length & 0xff;
  rec.set(hs, 5);
  return rec;
}

function buildTlsServerHello(): Uint8Array {
  const random = new Uint8Array(32);
  for (let i = 0; i < 32; i++) random[i] = (i * 29 + 0x11) & 0xff;
  const svExt = new Uint8Array([0x00, 0x2b, 0x00, 0x02, 0x03, 0x04]); // TLS 1.3
  const body = concat(
    new Uint8Array([0x03, 0x03]),
    random,
    new Uint8Array([0x00]),
    new Uint8Array([0x13, 0x01]), // TLS_AES_128_GCM_SHA256
    new Uint8Array([0x00]),
    new Uint8Array([0x00, svExt.length]),
    svExt,
  );
  const hs = new Uint8Array(4 + body.length);
  hs[0] = 2; // ServerHello
  hs[1] = (body.length >> 16) & 0xff;
  hs[2] = (body.length >> 8) & 0xff;
  hs[3] = body.length & 0xff;
  hs.set(body, 4);

  const rec = new Uint8Array(5 + hs.length);
  rec[0] = 22;
  rec[1] = 0x03;
  rec[2] = 0x03;
  rec[3] = (hs.length >> 8) & 0xff;
  rec[4] = hs.length & 0xff;
  rec.set(hs, 5);
  return rec;
}

function buildTlsAppData(len: number): Uint8Array {
  const rec = new Uint8Array(5 + len);
  rec[0] = 23; // Application Data
  rec[1] = 0x03;
  rec[2] = 0x03;
  rec[3] = (len >> 8) & 0xff;
  rec[4] = len & 0xff;
  for (let i = 0; i < len; i++) rec[5 + i] = (i * 37 + 0x9a) & 0xff;
  return rec;
}

/**
 * Generates a realistic, valid .pcap binary containing ARP, DNS, HTTP, TLS 1.3, ICMP, and TCP handshake/teardown.
 */
export function generateSamplePcap(): Uint8Array {
  const clientMac = mac("00:1a:2b:3c:4d:5e");
  const routerMac = mac("aa:bb:cc:dd:ee:01");
  const bcastMac = mac("ff:ff:ff:ff:ff:ff");
  const zeroMac = mac("00:00:00:00:00:00");

  const clientIp = ipv4("192.168.1.42");
  const gatewayIp = ipv4("192.168.1.1");
  const dnsIp = ipv4("8.8.8.8");
  const webIp = ipv4("93.184.216.34");
  const tlsIp = ipv4("104.21.48.12");

  const baseTs = 1734160800.125; // fixed readable UTC timestamp
  let ipId = 100;
  const frames: { timestampSec: number; origLen: number; raw: Uint8Array; linkType: number }[] = [];

  const push = (dtSec: number, raw: Uint8Array) => {
    frames.push({ timestampSec: baseTs + dtSec, origLen: raw.length, raw, linkType: 1 });
  };

  // 1-2. ARP Request & Reply
  push(0.0, buildEth(bcastMac, clientMac, 0x0806, buildArp(1, clientMac, clientIp, zeroMac, gatewayIp)));
  push(0.00142, buildEth(clientMac, routerMac, 0x0806, buildArp(2, routerMac, gatewayIp, clientMac, clientIp)));

  // 3-4. DNS Query & Response for api.example.com
  push(
    0.0152,
    buildEth(
      routerMac,
      clientMac,
      0x0800,
      buildIpv4(clientIp, dnsIp, 17, buildUdp(54321, 53, buildDnsQuery(0x4a2f, "api.example.com")), ipId++),
    ),
  );
  push(
    0.0389,
    buildEth(
      clientMac,
      routerMac,
      0x0800,
      buildIpv4(dnsIp, clientIp, 17, buildUdp(53, 54321, buildDnsResponseA(0x4a2f, "api.example.com", "93.184.216.34")), ipId++, 57),
    ),
  );

  // 5-11. HTTP TCP Stream (Stream 0): 3-way handshake + GET + 200 OK JSON + FIN teardown
  const cSeq0 = 100000;
  const sSeq0 = 500000;
  push(0.0421, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, webIp, 6, buildTcp(51820, 80, cSeq0, 0, 0x02, new Uint8Array()), ipId++)));
  push(0.0645, buildEth(clientMac, routerMac, 0x0800, buildIpv4(webIp, clientIp, 6, buildTcp(80, 51820, sSeq0, cSeq0 + 1, 0x12, new Uint8Array()), ipId++, 55)));
  push(0.0649, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, webIp, 6, buildTcp(51820, 80, cSeq0 + 1, sSeq0 + 1, 0x10, new Uint8Array()), ipId++)));

  const httpReq = enc.encode(
    "GET /api/v1/status HTTP/1.1\r\nHost: api.example.com\r\nUser-Agent: PWAUtil-Analyzer/1.0\r\nAccept: application/json\r\nConnection: close\r\n\r\n",
  );
  push(0.0654, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, webIp, 6, buildTcp(51820, 80, cSeq0 + 1, sSeq0 + 1, 0x18, httpReq), ipId++)));

  const httpRes = enc.encode(
    'HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nServer: nginx/1.27\r\nContent-Length: 52\r\n\r\n{"status":"ok","service":"pwautil","latency_ms":12}',
  );
  push(0.0912, buildEth(clientMac, routerMac, 0x0800, buildIpv4(webIp, clientIp, 6, buildTcp(80, 51820, sSeq0 + 1, cSeq0 + 1 + httpReq.length, 0x18, httpRes), ipId++, 55)));
  push(0.0918, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, webIp, 6, buildTcp(51820, 80, cSeq0 + 1 + httpReq.length, sSeq0 + 1 + httpRes.length, 0x11, new Uint8Array()), ipId++)));
  push(0.1140, buildEth(clientMac, routerMac, 0x0800, buildIpv4(webIp, clientIp, 6, buildTcp(80, 51820, sSeq0 + 1 + httpRes.length, cSeq0 + 2 + httpReq.length, 0x11, new Uint8Array()), ipId++, 55)));

  // 12-13. DNS for cloud.pwautil.dev
  push(
    0.1502,
    buildEth(
      routerMac,
      clientMac,
      0x0800,
      buildIpv4(clientIp, dnsIp, 17, buildUdp(54322, 53, buildDnsQuery(0x91c3, "cloud.pwautil.dev")), ipId++),
    ),
  );
  push(
    0.1725,
    buildEth(
      clientMac,
      routerMac,
      0x0800,
      buildIpv4(dnsIp, clientIp, 17, buildUdp(53, 54322, buildDnsResponseA(0x91c3, "cloud.pwautil.dev", "104.21.48.12")), ipId++, 57),
    ),
  );

  // 14-19. TLS 1.3 TCP Stream (Stream 1)
  const cSeq1 = 200000;
  const sSeq1 = 800000;
  push(0.1750, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, tlsIp, 6, buildTcp(52104, 443, cSeq1, 0, 0x02, new Uint8Array()), ipId++)));
  push(0.1984, buildEth(clientMac, routerMac, 0x0800, buildIpv4(tlsIp, clientIp, 6, buildTcp(443, 52104, sSeq1, cSeq1 + 1, 0x12, new Uint8Array()), ipId++, 58)));
  push(0.1987, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, tlsIp, 6, buildTcp(52104, 443, cSeq1 + 1, sSeq1 + 1, 0x10, new Uint8Array()), ipId++)));

  const clientHello = buildTlsClientHello("cloud.pwautil.dev");
  push(0.1995, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, tlsIp, 6, buildTcp(52104, 443, cSeq1 + 1, sSeq1 + 1, 0x18, clientHello), ipId++)));

  const serverHello = buildTlsServerHello();
  push(0.2248, buildEth(clientMac, routerMac, 0x0800, buildIpv4(tlsIp, clientIp, 6, buildTcp(443, 52104, sSeq1 + 1, cSeq1 + 1 + clientHello.length, 0x18, serverHello), ipId++, 58)));

  const appData = buildTlsAppData(96);
  push(0.2410, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, tlsIp, 6, buildTcp(52104, 443, cSeq1 + 1 + clientHello.length, sSeq1 + 1 + serverHello.length, 0x18, appData), ipId++)));

  // 20-23. ICMP Ping / Pong
  push(0.3100, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, dnsIp, 1, buildIcmpEcho(8, 0x1234, 1, "pwautil-ping-payload-01"), ipId++)));
  push(0.3284, buildEth(clientMac, routerMac, 0x0800, buildIpv4(dnsIp, clientIp, 1, buildIcmpEcho(0, 0x1234, 1, "pwautil-ping-payload-01"), ipId++, 57)));
  push(0.4102, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, dnsIp, 1, buildIcmpEcho(8, 0x1234, 2, "pwautil-ping-payload-02"), ipId++)));
  push(0.4279, buildEth(clientMac, routerMac, 0x0800, buildIpv4(dnsIp, clientIp, 1, buildIcmpEcho(0, 0x1234, 2, "pwautil-ping-payload-02"), ipId++, 57)));

  // 24. TCP RST example (port closed)
  push(0.5120, buildEth(routerMac, clientMac, 0x0800, buildIpv4(clientIp, webIp, 6, buildTcp(52999, 8080, 900001, 0, 0x02, new Uint8Array()), ipId++)));
  push(0.5351, buildEth(clientMac, routerMac, 0x0800, buildIpv4(webIp, clientIp, 6, buildTcp(8080, 52999, 0, 900002, 0x14, new Uint8Array()), ipId++, 55)));

  return exportPacketsToPcap(frames, 1);
}

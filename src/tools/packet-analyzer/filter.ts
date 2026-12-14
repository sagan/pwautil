import type { ParsedPacket } from "./types";

export interface CompiledFilter {
  ok: true;
  expression: string;
  predicate: (pkt: ParsedPacket) => boolean;
}

export interface FilterError {
  ok: false;
  expression: string;
  error: string;
}

export type FilterCompileResult = CompiledFilter | FilterError;

type TokenKind = "ident" | "string" | "op" | "lparen" | "rparen" | "and" | "or" | "not";

interface Token {
  kind: TokenKind;
  value: string;
}

type AstNode =
  | { type: "and"; left: AstNode; right: AstNode }
  | { type: "or"; left: AstNode; right: AstNode }
  | { type: "not"; operand: AstNode }
  | { type: "exists"; field: string }
  | { type: "cmp"; field: string; op: string; value: string };

const OPERATORS = new Set(["==", "!=", ">=", "<=", ">", "<", "contains", "matches", "~="]);

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")" });
      i++;
      continue;
    }
    if (ch === "&" && input[i + 1] === "&") {
      tokens.push({ kind: "and", value: "&&" });
      i += 2;
      continue;
    }
    if (ch === "|" && input[i + 1] === "|") {
      tokens.push({ kind: "or", value: "||" });
      i += 2;
      continue;
    }
    if (ch === "!" && input[i + 1] === "=") {
      tokens.push({ kind: "op", value: "!=" });
      i += 2;
      continue;
    }
    if (ch === "!") {
      tokens.push({ kind: "not", value: "!" });
      i++;
      continue;
    }
    if ((ch === "=" && input[i + 1] === "=") || (ch === ">" && input[i + 1] === "=") || (ch === "<" && input[i + 1] === "=") || (ch === "~" && input[i + 1] === "=")) {
      tokens.push({ kind: "op", value: input.slice(i, i + 2) });
      i += 2;
      continue;
    }
    if (ch === ">" || ch === "<") {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = "";
      while (i < n && input[i] !== quote) {
        if (input[i] === "\\" && i + 1 < n) {
          str += input[i + 1];
          i += 2;
        } else {
          str += input[i++];
        }
      }
      if (i >= n) throw new Error("Unterminated string literal");
      i++; // closing quote
      tokens.push({ kind: "string", value: str });
      continue;
    }

    // Bare identifier, IP address (IPv4/IPv6), MAC, number, hex
    let start = i;
    while (i < n && !/[\s()&|!<>=~]/.test(input[i])) {
      i++;
    }
    const word = input.slice(start, i);
    const lower = word.toLowerCase();
    if (lower === "and") tokens.push({ kind: "and", value: word });
    else if (lower === "or") tokens.push({ kind: "or", value: word });
    else if (lower === "not") tokens.push({ kind: "not", value: word });
    else if (lower === "contains" || lower === "matches") tokens.push({ kind: "op", value: lower });
    else tokens.push({ kind: "ident", value: word });
  }

  return tokens;
}

function parseTokens(tokens: Token[]): AstNode {
  let pos = 0;

  function peek(): Token | undefined {
    return tokens[pos];
  }

  function consume(): Token {
    return tokens[pos++];
  }

  function parseOr(): AstNode {
    let left = parseAnd();
    while (peek()?.kind === "or") {
      consume();
      const right = parseAnd();
      left = { type: "or", left, right };
    }
    return left;
  }

  function parseAnd(): AstNode {
    let left = parseNot();
    while (peek()?.kind === "and") {
      consume();
      const right = parseNot();
      left = { type: "and", left, right };
    }
    return left;
  }

  function parseNot(): AstNode {
    if (peek()?.kind === "not") {
      consume();
      return { type: "not", operand: parseNot() };
    }
    return parsePrimary();
  }

  function parsePrimary(): AstNode {
    const tok = peek();
    if (!tok) throw new Error("Unexpected end of filter expression");

    if (tok.kind === "lparen") {
      consume();
      const inner = parseOr();
      if (peek()?.kind !== "rparen") throw new Error("Missing closing parenthesis ')'");
      consume();
      return inner;
    }

    if (tok.kind === "ident") {
      consume();
      const next = peek();
      if (next && next.kind === "op" && OPERATORS.has(next.value)) {
        const op = consume().value;
        const valTok = peek();
        if (!valTok || (valTok.kind !== "ident" && valTok.kind !== "string")) {
          throw new Error(`Expected value after operator '${op}'`);
        }
        consume();
        return { type: "cmp", field: tok.value.toLowerCase(), op, value: valTok.value };
      }
      return { type: "exists", field: tok.value.toLowerCase() };
    }

    throw new Error(`Unexpected token '${tok.value}'`);
  }

  const ast = parseOr();
  if (pos < tokens.length) {
    throw new Error(`Unexpected trailing token '${tokens[pos].value}'`);
  }
  return ast;
}

function getFieldValues(pkt: ParsedPacket, field: string): (string | number | boolean)[] {
  switch (field) {
    case "frame.number":
    case "no":
      return [pkt.index];
    case "frame.len":
    case "len":
      return [pkt.origLen];
    case "frame.cap_len":
      return [pkt.capLen];
    case "frame.protocols":
      return [pkt.protocols.join(":")];
    case "eth.src":
      return pkt.ethSrc ? [pkt.ethSrc] : [];
    case "eth.dst":
      return pkt.ethDst ? [pkt.ethDst] : [];
    case "eth.addr":
      return [pkt.ethSrc, pkt.ethDst].filter((x): x is string => Boolean(x));
    case "ip.src":
    case "ipv6.src":
    case "src":
      return pkt.ipSrc ? [pkt.ipSrc] : [pkt.src];
    case "ip.dst":
    case "ipv6.dst":
    case "dst":
      return pkt.ipDst ? [pkt.ipDst] : [pkt.dst];
    case "ip.addr":
    case "ipv6.addr":
    case "addr":
      return [pkt.ipSrc ?? pkt.src, pkt.ipDst ?? pkt.dst];
    case "ip.ttl":
      return pkt.ipTtl !== undefined ? [pkt.ipTtl] : [];
    case "ip.proto":
      return pkt.ipProto !== undefined ? [pkt.ipProto] : [];
    case "ip.version":
      return pkt.ipVersion !== undefined ? [pkt.ipVersion] : [];
    case "tcp.srcport":
      return pkt.tcp ? [pkt.tcp.srcPort] : [];
    case "tcp.dstport":
      return pkt.tcp ? [pkt.tcp.dstPort] : [];
    case "tcp.port":
      return pkt.tcp ? [pkt.tcp.srcPort, pkt.tcp.dstPort] : [];
    case "tcp.stream":
      return pkt.tcp ? [pkt.tcp.streamId] : [];
    case "tcp.len":
      return pkt.tcp ? [pkt.tcp.payloadLen] : [];
    case "tcp.window":
    case "tcp.window_size":
      return pkt.tcp ? [pkt.tcp.window] : [];
    case "tcp.flags.syn":
      return pkt.tcp ? [pkt.tcp.isSyn ? 1 : 0] : [];
    case "tcp.flags.ack":
      return pkt.tcp ? [pkt.tcp.isAck ? 1 : 0] : [];
    case "tcp.flags.fin":
      return pkt.tcp ? [pkt.tcp.isFin ? 1 : 0] : [];
    case "tcp.flags.rst":
    case "tcp.flags.reset":
      return pkt.tcp ? [pkt.tcp.isRst ? 1 : 0] : [];
    case "tcp.flags.psh":
    case "tcp.flags.push":
      return pkt.tcp ? [pkt.tcp.isPsh ? 1 : 0] : [];
    case "udp.srcport":
      return pkt.udp ? [pkt.udp.srcPort] : [];
    case "udp.dstport":
      return pkt.udp ? [pkt.udp.dstPort] : [];
    case "udp.port":
      return pkt.udp ? [pkt.udp.srcPort, pkt.udp.dstPort] : [];
    case "udp.stream":
      return pkt.udp ? [pkt.udp.streamId] : [];
    case "udp.length":
      return pkt.udp ? [pkt.udp.length] : [];
    case "port":
      return [pkt.srcPort, pkt.dstPort].filter((x): x is number => x !== undefined);
    case "dns.qry.name":
    case "dns.name":
      return pkt.dnsQuery ? [pkt.dnsQuery] : [];
    case "http.request.method":
    case "http.method":
      return pkt.httpMethod ? [pkt.httpMethod] : [];
    case "http.response.code":
    case "http.status":
      return pkt.httpStatus !== undefined ? [pkt.httpStatus] : [];
    case "http.host":
      return pkt.httpHost ? [pkt.httpHost] : [];
    case "http.request.uri":
    case "http.uri":
      return pkt.httpUri ? [pkt.httpUri] : [];
    case "tls.sni":
    case "tls.handshake.extensions_server_name":
      return pkt.tlsSni ? [pkt.tlsSni] : [];
    case "icmp.type":
    case "icmpv6.type":
      return pkt.icmpType !== undefined ? [pkt.icmpType] : [];
    case "protocol":
    case "proto":
      return [pkt.protocol];
    case "info":
      return [pkt.info];
    default: {
      // Fallback: search field ids in layers
      const found: string[] = [];
      for (const layer of pkt.layers) {
        for (const f of layer.fields) {
          if (f.id.toLowerCase() === field && f.value !== undefined) {
            found.push(f.value);
          }
        }
      }
      return found;
    }
  }
}

function evalExists(pkt: ParsedPacket, field: string): boolean {
  // Protocol presence shorthand: tcp, udp, http, dns, tls, arp, icmp, icmpv6, dhcp, ssh, quic, ntp, ipv6, ip, eth
  if (pkt.protocols.includes(field) || pkt.protocol.toLowerCase() === field) {
    return true;
  }
  if (field === "https" && pkt.protocols.includes("tls")) return true;
  if (field === "ssl" && pkt.protocols.includes("tls")) return true;
  if (field === "ipv4" && pkt.ipVersion === 4) return true;

  const vals = getFieldValues(pkt, field);
  if (vals.length === 0) return false;
  if (vals.length === 1 && typeof vals[0] === "number" && field.startsWith("tcp.flags.")) {
    return vals[0] !== 0;
  }
  return true;
}

function compareValue(actual: string | number | boolean, op: string, target: string): boolean {
  const actualStr = String(actual);
  const actualLower = actualStr.toLowerCase();
  const targetLower = target.toLowerCase();

  if (op === "contains") {
    return actualLower.includes(targetLower);
  }
  if (op === "matches" || op === "~=") {
    try {
      return new RegExp(target, "i").test(actualStr);
    } catch {
      return false;
    }
  }

  const numActual = typeof actual === "number" ? actual : Number(actual);
  const numTarget = target.startsWith("0x") ? parseInt(target, 16) : Number(target);
  const bothNumeric = !Number.isNaN(numActual) && !Number.isNaN(numTarget) && target.trim() !== "";

  if (op === "==") {
    return bothNumeric ? numActual === numTarget : actualLower === targetLower;
  }
  if (op === "!=") {
    return bothNumeric ? numActual !== numTarget : actualLower !== targetLower;
  }
  if (bothNumeric) {
    if (op === ">") return numActual > numTarget;
    if (op === ">=") return numActual >= numTarget;
    if (op === "<") return numActual < numTarget;
    if (op === "<=") return numActual <= numTarget;
  }
  return false;
}

function evalNode(node: AstNode, pkt: ParsedPacket): boolean {
  switch (node.type) {
    case "and":
      return evalNode(node.left, pkt) && evalNode(node.right, pkt);
    case "or":
      return evalNode(node.left, pkt) || evalNode(node.right, pkt);
    case "not":
      return !evalNode(node.operand, pkt);
    case "exists":
      return evalExists(pkt, node.field);
    case "cmp": {
      const vals = getFieldValues(pkt, node.field);
      if (vals.length === 0) return false;
      if (node.op === "!=") {
        return vals.every((v) => compareValue(v, "!=", node.value));
      }
      return vals.some((v) => compareValue(v, node.op, node.value));
    }
  }
}

/**
 * Compile a Wireshark-style display filter expression.
 * Examples:
 * - "http"
 * - "tcp.port == 443 && ip.addr == 192.168.1.10"
 * - "dns || arp"
 * - "tcp.flags.syn == 1 && !tcp.flags.ack"
 * - "info contains \"GET\""
 */
export function compileDisplayFilter(expression: string): FilterCompileResult {
  const trimmed = expression.trim();
  if (!trimmed) {
    return { ok: true, expression: "", predicate: () => true };
  }

  try {
    const tokens = tokenize(trimmed);
    if (tokens.length === 0) {
      return { ok: true, expression: "", predicate: () => true };
    }
    const ast = parseTokens(tokens);
    return {
      ok: true,
      expression: trimmed,
      predicate: (pkt: ParsedPacket) => evalNode(ast, pkt),
    };
  } catch (err) {
    return {
      ok: false,
      expression: trimmed,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

import type { ParseResult, StringifyOptions, StringifyResult } from "./types";

class YamlParseError extends Error {
  line: number;
  column: number;
  constructor(message: string, line: number, column = 1) {
    super(message);
    this.line = line;
    this.column = column;
  }
}

function stripYamlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && line[i + 1] === "'") {
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === '"' && !inSingle) {
      if (inDouble && line[i - 1] !== "\\") {
        inDouble = !inDouble;
      } else if (!inDouble) {
        inDouble = true;
      }
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function parseDoubleQuoted(raw: string, lineNum: number): string {
  let out = "";
  for (let i = 1; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch === "\\") {
      i++;
      if (i >= raw.length - 1) throw new YamlParseError("Unterminated escape in string", lineNum, i + 1);
      const esc = raw[i];
      switch (esc) {
        case "0":
          out += "\0";
          break;
        case "a":
          out += "\x07";
          break;
        case "b":
          out += "\b";
          break;
        case "t":
          out += "\t";
          break;
        case "n":
          out += "\n";
          break;
        case "v":
          out += "\v";
          break;
        case "f":
          out += "\f";
          break;
        case "r":
          out += "\r";
          break;
        case "e":
          out += "\x1b";
          break;
        case " ":
          out += " ";
          break;
        case '"':
          out += '"';
          break;
        case "/":
          out += "/";
          break;
        case "\\":
          out += "\\";
          break;
        case "x": {
          const hex = raw.slice(i + 1, i + 3);
          if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new YamlParseError("Invalid \\xHH escape", lineNum, i + 1);
          out += String.fromCharCode(parseInt(hex, 16));
          i += 2;
          break;
        }
        case "u": {
          const hex = raw.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new YamlParseError("Invalid \\uHHHH escape", lineNum, i + 1);
          out += String.fromCodePoint(parseInt(hex, 16));
          i += 4;
          break;
        }
        default:
          out += esc;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function parseSingleQuoted(raw: string): string {
  return raw.slice(1, -1).replace(/''/g, "'");
}

function parseScalar(raw: string, lineNum: number, anchors: Map<string, unknown>): unknown {
  const s = raw.trim();
  if (s === "" || s === "null" || s === "Null" || s === "NULL" || s === "~") return null;

  if (s.startsWith("*")) {
    const alias = s.slice(1).trim();
    if (!anchors.has(alias)) {
      throw new YamlParseError(`Undefined alias "*${alias}"`, lineNum, 1);
    }
    return anchors.get(alias);
  }

  if (s.startsWith('"')) {
    if (s.length < 2 || !s.endsWith('"') || (s.endsWith('\\"') && !s.endsWith('\\\\"'))) {
      throw new YamlParseError("Unclosed double-quoted string", lineNum, 1);
    }
    return parseDoubleQuoted(s, lineNum);
  }
  if (s.startsWith("'")) {
    if (s.length < 2 || !s.endsWith("'")) {
      throw new YamlParseError("Unclosed single-quoted string", lineNum, 1);
    }
    return parseSingleQuoted(s);
  }

  if (s === "true" || s === "True" || s === "TRUE") return true;
  if (s === "false" || s === "False" || s === "FALSE") return false;
  if (s === ".inf" || s === ".Inf" || s === ".INF" || s === "+.inf") return Infinity;
  if (s === "-.inf" || s === "-.Inf" || s === "-.INF") return -Infinity;
  if (s === ".nan" || s === ".NaN" || s === ".NAN") return NaN;

  if (/^[-+]?0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16);
  if (/^0o[0-7]+$/.test(s)) return parseInt(s.slice(2), 8);
  if (/^[-+]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }

  return s;
}

function parseFlow(text: string, lineNum: number, anchors: Map<string, unknown>): unknown {
  let pos = 0;
  const len = text.length;

  const skipWs = () => {
    while (pos < len && /\s/.test(text[pos])) pos++;
  };

  const readFlowValue = (): unknown => {
    skipWs();
    if (pos >= len) throw new YamlParseError("Unexpected end of flow collection", lineNum, pos + 1);

    const ch = text[pos];
    if (ch === "[") {
      pos++;
      const arr: unknown[] = [];
      while (true) {
        skipWs();
        if (pos >= len) throw new YamlParseError("Unclosed flow sequence '['", lineNum, pos + 1);
        if (text[pos] === "]") {
          pos++;
          return arr;
        }
        arr.push(readFlowValue());
        skipWs();
        if (text[pos] === ",") {
          pos++;
          skipWs();
          if (text[pos] === "]") {
            pos++;
            return arr;
          }
        } else if (text[pos] === "]") {
          pos++;
          return arr;
        } else {
          throw new YamlParseError("Expected ',' or ']' in flow sequence", lineNum, pos + 1);
        }
      }
    }

    if (ch === "{") {
      pos++;
      const obj: Record<string, unknown> = {};
      while (true) {
        skipWs();
        if (pos >= len) throw new YamlParseError("Unclosed flow mapping '{'", lineNum, pos + 1);
        if (text[pos] === "}") {
          pos++;
          return obj;
        }
        const keyRaw = readFlowToken(true);
        const key = String(parseScalar(keyRaw, lineNum, anchors) ?? "");
        skipWs();
        if (text[pos] !== ":") {
          throw new YamlParseError(`Expected ':' after key "${key}" in flow mapping`, lineNum, pos + 1);
        }
        pos++;
        skipWs();
        const val = text[pos] === "," || text[pos] === "}" ? null : readFlowValue();
        obj[key] = val;
        skipWs();
        if (text[pos] === ",") {
          pos++;
          skipWs();
          if (text[pos] === "}") {
            pos++;
            return obj;
          }
        } else if (text[pos] === "}") {
          pos++;
          return obj;
        } else {
          throw new YamlParseError("Expected ',' or '}' in flow mapping", lineNum, pos + 1);
        }
      }
    }

    const token = readFlowToken(false);
    return parseScalar(token, lineNum, anchors);
  };

  const readFlowToken = (isKey: boolean): string => {
    skipWs();
    const start = pos;
    const quote = text[pos];
    if (quote === '"' || quote === "'") {
      pos++;
      while (pos < len) {
        if (quote === '"' && text[pos] === "\\") {
          pos += 2;
          continue;
        }
        if (quote === "'" && text[pos] === "'" && text[pos + 1] === "'") {
          pos += 2;
          continue;
        }
        if (text[pos] === quote) {
          pos++;
          return text.slice(start, pos);
        }
        pos++;
      }
      throw new YamlParseError("Unclosed quoted string in flow collection", lineNum, start + 1);
    }

    while (pos < len) {
      const c = text[pos];
      if (c === "," || c === "]" || c === "}") break;
      if (isKey && c === ":") break;
      if (!isKey && c === ":" && (pos + 1 >= len || /[\s,\]}]/.test(text[pos + 1]))) break;
      pos++;
    }
    return text.slice(start, pos).trim();
  };

  const val = readFlowValue();
  skipWs();
  if (pos < len) {
    throw new YamlParseError(`Unexpected trailing content "${text.slice(pos)}"`, lineNum, pos + 1);
  }
  return val;
}

function splitMappingLine(content: string): { key: string; rest: string } | null {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === "'" && !inDouble) {
      if (inSingle && content[i + 1] === "'") {
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === '"' && !inSingle) {
      if (inDouble && content[i - 1] !== "\\") {
        inDouble = !inDouble;
      } else if (!inDouble) {
        inDouble = true;
      }
    } else if (ch === ":" && !inSingle && !inDouble) {
      if (i + 1 === content.length || /\s/.test(content[i + 1])) {
        return {
          key: content.slice(0, i).trim(),
          rest: content.slice(i + 1).trim(),
        };
      }
    }
  }
  return null;
}

interface YamlLine {
  lineNum: number;
  indent: number;
  raw: string;
  content: string;
}

export function parseYaml(input: string): ParseResult {
  const clean = input.replace(/^\uFEFF/, "");
  if (!clean.trim()) {
    return { ok: false, error: "Empty YAML input" };
  }

  const rawLines = clean.split(/\r?\n/);
  const lines: YamlLine[] = [];

  try {
    for (let i = 0; i < rawLines.length; i++) {
      const lineNum = i + 1;
      const raw = rawLines[i];
      const leadingMatch = raw.match(/^([ \t]*)/);
      const leading = leadingMatch ? leadingMatch[1] : "";
      if (leading.includes("\t")) {
        const trimmed = raw.trim();
        if (trimmed && !trimmed.startsWith("#")) {
          throw new YamlParseError(
            "YAML forbids tabs in indentation; use spaces instead",
            lineNum,
            leading.indexOf("\t") + 1,
          );
        }
      }
      const noComment = stripYamlComment(raw);
      const trimmed = noComment.trim();
      if (!trimmed || trimmed === "---" || trimmed === "...") continue;
      lines.push({
        lineNum,
        indent: leading.length,
        raw,
        content: trimmed,
      });
    }

    if (lines.length === 0) {
      return { ok: false, error: "Empty YAML document" };
    }

    const anchors = new Map<string, unknown>();
    let idx = 0;

    const extractAnchor = (valStr: string): { anchor?: string; value: string } => {
      const m = valStr.match(/^&([A-Za-z0-9_-]+)(?:\s+(.*))?$/);
      if (m) {
        return { anchor: m[1], value: (m[2] ?? "").trim() };
      }
      return { value: valStr };
    };

    const collectFlow = (startLine: YamlLine, initialText: string): string => {
      let buf = initialText;
      let depth = 0;
      let inS = false;
      let inD = false;

      const scan = (s: string) => {
        for (let i = 0; i < s.length; i++) {
          const c = s[i];
          if (c === "'" && !inD) inS = !inS;
          else if (c === '"' && !inS && s[i - 1] !== "\\") inD = !inD;
          else if (!inS && !inD) {
            if (c === "[" || c === "{") depth++;
            else if (c === "]" || c === "}") depth--;
          }
        }
      };

      scan(buf);
      while (depth > 0 && idx < lines.length) {
        const nextLine = lines[idx++];
        buf += " " + nextLine.content;
        scan(nextLine.content);
      }
      if (depth !== 0) {
        throw new YamlParseError("Unclosed flow collection", startLine.lineNum, 1);
      }
      return buf;
    };

    const parseBlockScalar = (headerLine: YamlLine, indicator: string): string => {
      const folded = indicator.startsWith(">");
      const chomp = indicator.endsWith("-") ? "strip" : indicator.endsWith("+") ? "keep" : "clip";
      const startRawIdx = headerLine.lineNum; // 0-based index of next line in rawLines

      let blockIndent: number | null = null;
      const collected: string[] = [];
      let rawCursor = startRawIdx;

      while (rawCursor < rawLines.length) {
        const rLine = rawLines[rawCursor];
        if (rLine.trim() === "") {
          collected.push("");
          rawCursor++;
          continue;
        }
        const lead = rLine.match(/^( *)/)?.[1].length ?? 0;
        if (blockIndent === null) {
          if (lead <= headerLine.indent) break;
          blockIndent = lead;
        } else if (lead < blockIndent) {
          break;
        }
        collected.push(rLine.slice(blockIndent));
        rawCursor++;
      }

      // Advance `idx` past any non-empty lines consumed
      while (idx < lines.length && lines[idx].lineNum <= rawCursor) {
        idx++;
      }

      let trailing = "";
      if (chomp === "clip") trailing = "\n";
      else if (chomp === "keep") {
        while (collected.length > 0 && collected[collected.length - 1] === "") {
          collected.pop();
          trailing += "\n";
        }
        trailing += "\n";
      }
      while (chomp !== "keep" && collected.length > 0 && collected[collected.length - 1] === "") {
        collected.pop();
      }

      if (collected.length === 0) return "";
      if (folded) {
        return collected.join(" ") + trailing;
      }
      return collected.join("\n") + trailing;
    };

    const parseValueToken = (line: YamlLine, rawVal: string, parentIndent: number): unknown => {
      const { anchor, value } = extractAnchor(rawVal);
      let result: unknown;

      if (value === "" || value === "null" || value === "~") {
        if (value === "" && idx < lines.length && lines[idx].indent > parentIndent) {
          result = parseNode(lines[idx].indent);
        } else {
          result = null;
        }
      } else if (/^[|>][+-]?$/.test(value)) {
        result = parseBlockScalar(line, value);
      } else if (value.startsWith("[") || value.startsWith("{")) {
        const flowText = collectFlow(line, value);
        result = parseFlow(flowText, line.lineNum, anchors);
      } else {
        result = parseScalar(value, line.lineNum, anchors);
      }

      if (anchor) {
        anchors.set(anchor, result);
      }
      return result;
    };

    const parseNode = (expectedIndent: number): unknown => {
      if (idx >= lines.length) return null;
      const first = lines[idx];
      if (first.indent < expectedIndent) return null;

      if (first.content === "-" || first.content.startsWith("- ")) {
        return parseSequence(first.indent);
      }
      if (splitMappingLine(first.content)) {
        return parseMapping(first.indent);
      }
      idx++;
      return parseValueToken(first, first.content, first.indent);
    };

    const parseSequence = (seqIndent: number): unknown[] => {
      const arr: unknown[] = [];
      while (idx < lines.length) {
        const line = lines[idx];
        if (line.indent < seqIndent) break;
        if (line.indent > seqIndent) {
          throw new YamlParseError(
            `Unexpected indentation (expected ${seqIndent} spaces, got ${line.indent})`,
            line.lineNum,
            1,
          );
        }
        if (line.content !== "-" && !line.content.startsWith("- ")) {
          break;
        }

        idx++;
        const afterDash = line.content === "-" ? "" : line.content.slice(2).trim();

        if (!afterDash) {
          if (idx < lines.length && lines[idx].indent > seqIndent) {
            arr.push(parseNode(lines[idx].indent));
          } else {
            arr.push(null);
          }
          continue;
        }

        // Check for `- key: value` (inline mapping inside sequence item)
        const inlineMap = splitMappingLine(afterDash);
        if (
          inlineMap &&
          !afterDash.startsWith('"') &&
          !afterDash.startsWith("'") &&
          !afterDash.startsWith("{") &&
          !afterDash.startsWith("[")
        ) {
          const itemIndent = seqIndent + 2;
          const obj: Record<string, unknown> = {};
          const key = String(parseScalar(inlineMap.key, line.lineNum, anchors) ?? "");
          obj[key] = parseValueToken(line, inlineMap.rest, itemIndent);

          while (idx < lines.length && lines[idx].indent >= itemIndent) {
            const next = lines[idx];
            if (next.indent > itemIndent) {
              throw new YamlParseError(`Unexpected indentation inside sequence mapping`, next.lineNum, 1);
            }
            const m = splitMappingLine(next.content);
            if (!m) {
              throw new YamlParseError(`Expected "key: value" in mapping`, next.lineNum, 1);
            }
            idx++;
            const k = String(parseScalar(m.key, next.lineNum, anchors) ?? "");
            obj[k] = parseValueToken(next, m.rest, itemIndent);
          }
          arr.push(obj);
        } else {
          arr.push(parseValueToken(line, afterDash, seqIndent));
        }
      }
      return arr;
    };

    const parseMapping = (mapIndent: number): Record<string, unknown> => {
      const obj: Record<string, unknown> = {};
      while (idx < lines.length) {
        const line = lines[idx];
        if (line.indent < mapIndent) break;
        if (line.indent > mapIndent) {
          throw new YamlParseError(
            `Unexpected indentation (expected ${mapIndent} spaces, got ${line.indent})`,
            line.lineNum,
            1,
          );
        }
        if (line.content === "-" || line.content.startsWith("- ")) {
          break;
        }
        const m = splitMappingLine(line.content);
        if (!m) {
          throw new YamlParseError(`Invalid YAML mapping syntax; expected "key: value"`, line.lineNum, 1);
        }
        idx++;
        const key = String(parseScalar(m.key, line.lineNum, anchors) ?? "");
        obj[key] = parseValueToken(line, m.rest, mapIndent);
      }
      return obj;
    };

    const data = parseNode(lines[0].indent);
    if (idx < lines.length) {
      throw new YamlParseError(`Unexpected trailing YAML content`, lines[idx].lineNum, 1);
    }
    return { ok: true, data };
  } catch (e) {
    if (e instanceof YamlParseError) {
      return { ok: false, error: e.message, line: e.line, column: e.column };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function needsYamlQuotes(str: string): boolean {
  if (str === "") return true;
  if (/^\s|\s$/.test(str)) return true;
  if (/^(true|false|yes|no|on|off|null|~)$/i.test(str)) return true;
  if (/^[-+]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(str)) return true;
  if (/^[:#\-?[\]{}&*!|>'"%@`]/.test(str)) return true;
  if (str.includes(": ") || str.includes(" #") || str.includes("\n") || str.includes("\r")) return true;
  return false;
}

function formatYamlString(str: string, indent: string, depth: number): string {
  if (str.includes("\n") && !str.includes("\r")) {
    const pad = indent.repeat(depth + 1);
    const lines = str.split("\n").map((l) => (l === "" ? "" : pad + l));
    return "|-\n" + lines.join("\n");
  }
  if (needsYamlQuotes(str)) {
    return JSON.stringify(str);
  }
  return str;
}

function formatYamlFlow(val: unknown): string {
  if (val === null || val === undefined) return "null";
  if (typeof val === "boolean" || typeof val === "number") return String(val);
  if (val instanceof Date) return JSON.stringify(val.toISOString());
  if (typeof val === "string") return needsYamlQuotes(val) || /[,[\]{}]/.test(val) ? JSON.stringify(val) : val;
  if (Array.isArray(val)) return `[${val.map(formatYamlFlow).join(",")}]`;
  if (typeof val === "object") {
    const parts = Object.entries(val as Record<string, unknown>).map(([k, v]) => {
      const keyStr = needsYamlQuotes(k) || /[,[\]{}:]/.test(k) ? JSON.stringify(k) : k;
      return `${keyStr}:${formatYamlFlow(v)}`;
    });
    return `{${parts.join(",")}}`;
  }
  return String(val);
}

function renderYamlBlock(val: unknown, indent: string, depth: number): string {
  if (val === null || val === undefined) return "null";
  if (typeof val === "boolean" || typeof val === "number") return String(val);
  if (val instanceof Date) return JSON.stringify(val.toISOString());
  if (typeof val === "string") return formatYamlString(val, indent, depth);

  const pad = indent.repeat(depth);

  if (Array.isArray(val)) {
    if (val.length === 0) return "[]";
    return val
      .map((item) => {
        if (item !== null && typeof item === "object" && !(item instanceof Date)) {
          if (Array.isArray(item) && item.length === 0) return `${pad}- []`;
          if (!Array.isArray(item) && Object.keys(item).length === 0) return `${pad}- {}`;
          const nested = renderYamlBlock(item, indent, depth + 1);
          const stripped = nested.slice(pad.length + indent.length);
          return `${pad}- ${stripped}`;
        }
        return `${pad}- ${formatYamlString(String(item ?? "null"), indent, depth)}`;
      })
      .map((line, i) => {
        // Fix scalar null/bool/number inside array
        const item = val[i];
        if (item === null || item === undefined) return `${pad}- null`;
        if (typeof item === "boolean" || typeof item === "number") return `${pad}- ${item}`;
        return line;
      })
      .join("\n");
  }

  const entries = Object.entries(val as Record<string, unknown>);
  if (entries.length === 0) return "{}";

  return entries
    .map(([k, v]) => {
      const keyStr = needsYamlQuotes(k) || k.includes(":") ? JSON.stringify(k) : k;
      if (v !== null && typeof v === "object" && !(v instanceof Date)) {
        if (Array.isArray(v) && v.length === 0) return `${pad}${keyStr}: []`;
        if (!Array.isArray(v) && Object.keys(v).length === 0) return `${pad}${keyStr}: {}`;
        return `${pad}${keyStr}:\n${renderYamlBlock(v, indent, depth + 1)}`;
      }
      return `${pad}${keyStr}: ${renderYamlBlock(v, indent, depth)}`;
    })
    .join("\n");
}

export function stringifyYaml(data: unknown, options: StringifyOptions): StringifyResult {
  const warnings: string[] = [];
  if (options.mode === "minify") {
    return {
      output: formatYamlFlow(data),
      warnings,
    };
  }
  let indent = "  ";
  if (options.indent === "4") {
    indent = "    ";
  } else if (options.indent === "tab") {
    warnings.push("YAML forbids tab indentation; using 2 spaces instead");
  }
  return {
    output: renderYamlBlock(data, indent, 0),
    warnings,
  };
}

import { getLineColFromOffset, type ParseResult, type StringifyOptions, type StringifyResult } from "./types";

class TomlParseError extends Error {
  line: number;
  column: number;
  constructor(message: string, line: number, column: number) {
    super(message);
    this.line = line;
    this.column = column;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
}

export function parseToml(input: string): ParseResult {
  const src = input.replace(/^\uFEFF/, "");
  if (!src.trim()) {
    return { ok: false, error: "Empty TOML input" };
  }

  let pos = 0;
  const len = src.length;

  const fail = (msg: string, offset = pos): never => {
    const lc = getLineColFromOffset(src, offset);
    throw new TomlParseError(msg, lc.line, lc.column);
  };

  const skipSpaces = () => {
    while (pos < len && (src[pos] === " " || src[pos] === "\t")) pos++;
  };

  const skipComment = () => {
    if (src[pos] === "#") {
      while (pos < len && src[pos] !== "\n") pos++;
    }
  };

  const skipWsAndComments = () => {
    while (pos < len) {
      if (src[pos] === " " || src[pos] === "\t" || src[pos] === "\r" || src[pos] === "\n") {
        pos++;
      } else if (src[pos] === "#") {
        skipComment();
      } else {
        break;
      }
    }
  };

  const expectLineEnd = () => {
    skipSpaces();
    skipComment();
    if (pos < len) {
      if (src[pos] === "\r") pos++;
      if (pos < len && src[pos] === "\n") {
        pos++;
      } else if (pos < len) {
        fail(`Unexpected trailing character '${src[pos]}'`, pos);
      }
    }
  };

  const parseBasicString = (multiline: boolean): string => {
    const start = pos;
    if (multiline) {
      pos += 3;
      if (src[pos] === "\r") pos++;
      if (src[pos] === "\n") pos++;
    } else {
      pos += 1;
    }

    let out = "";
    while (pos < len) {
      if (multiline && src.startsWith('"""', pos)) {
        pos += 3;
        // Up to 2 extra quotes at end
        while (src[pos] === '"' && out.length >= 0) {
          if (src.startsWith('"""', pos)) break;
          out += '"';
          pos++;
        }
        return out;
      }
      const ch = src[pos];
      if (!multiline && ch === '"') {
        pos++;
        return out;
      }
      if (!multiline && (ch === "\n" || ch === "\r")) {
        fail("Unterminated basic string", start);
      }
      if (ch === "\\") {
        pos++;
        if (pos >= len) fail("Unterminated escape sequence", pos);
        const esc = src[pos++];
        switch (esc) {
          case "b":
            out += "\b";
            break;
          case "t":
            out += "\t";
            break;
          case "n":
            out += "\n";
            break;
          case "f":
            out += "\f";
            break;
          case "r":
            out += "\r";
            break;
          case '"':
            out += '"';
            break;
          case "\\":
            out += "\\";
            break;
          case "u": {
            const hex = src.slice(pos, pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("Invalid \\uXXXX escape", pos);
            out += String.fromCodePoint(parseInt(hex, 16));
            pos += 4;
            break;
          }
          case "U": {
            const hex = src.slice(pos, pos + 8);
            if (!/^[0-9a-fA-F]{8}$/.test(hex)) fail("Invalid \\UXXXXXXXX escape", pos);
            out += String.fromCodePoint(parseInt(hex, 16));
            pos += 8;
            break;
          }
          case "\r":
          case "\n":
          case " ":
          case "\t":
            if (!multiline) fail(`Invalid escape '\\${esc}'`, pos - 1);
            while (pos < len && (src[pos] === " " || src[pos] === "\t" || src[pos] === "\r" || src[pos] === "\n")) {
              pos++;
            }
            break;
          default:
            fail(`Unknown escape sequence '\\${esc}'`, pos - 1);
        }
      } else {
        out += ch;
        pos++;
      }
    }
    return fail("Unterminated string", start);
  };

  const parseLiteralString = (multiline: boolean): string => {
    const start = pos;
    if (multiline) {
      pos += 3;
      if (src[pos] === "\r") pos++;
      if (src[pos] === "\n") pos++;
      const end = src.indexOf("'''", pos);
      if (end === -1) fail("Unterminated multiline literal string", start);
      const out = src.slice(pos, end);
      pos = end + 3;
      return out;
    } else {
      pos += 1;
      let out = "";
      while (pos < len) {
        const ch = src[pos];
        if (ch === "'") {
          pos++;
          return out;
        }
        if (ch === "\n" || ch === "\r") {
          fail("Unterminated literal string", start);
        }
        out += ch;
        pos++;
      }
      return fail("Unterminated literal string", start);
    }
  };

  const parseKeySegment = (): string => {
    skipSpaces();
    if (src[pos] === '"') return parseBasicString(false);
    if (src[pos] === "'") return parseLiteralString(false);
    const start = pos;
    while (pos < len && /[A-Za-z0-9_-]/.test(src[pos])) pos++;
    if (pos === start) {
      fail("Expected valid TOML key", pos);
    }
    return src.slice(start, pos);
  };

  const parseKeyPath = (): string[] => {
    const parts: string[] = [parseKeySegment()];
    while (true) {
      skipSpaces();
      if (src[pos] === ".") {
        pos++;
        parts.push(parseKeySegment());
      } else {
        break;
      }
    }
    return parts;
  };

  const parseValue = (): unknown => {
    skipSpaces();
    if (pos >= len) fail("Expected TOML value", pos);

    if (src.startsWith('"""', pos)) return parseBasicString(true);
    if (src[pos] === '"') return parseBasicString(false);
    if (src.startsWith("'''", pos)) return parseLiteralString(true);
    if (src[pos] === "'") return parseLiteralString(false);

    if (src[pos] === "[") {
      const start = pos;
      pos++;
      const arr: unknown[] = [];
      while (true) {
        skipWsAndComments();
        if (pos >= len) fail("Unterminated array", start);
        if (src[pos] === "]") {
          pos++;
          return arr;
        }
        arr.push(parseValue());
        skipWsAndComments();
        if (src[pos] === ",") {
          pos++;
        } else if (src[pos] === "]") {
          pos++;
          return arr;
        } else {
          fail("Expected ',' or ']' in array", pos);
        }
      }
    }

    if (src[pos] === "{") {
      const start = pos;
      pos++;
      const tbl: Record<string, unknown> = {};
      while (true) {
        skipSpaces();
        if (pos >= len) fail("Unterminated inline table", start);
        if (src[pos] === "}") {
          pos++;
          return tbl;
        }
        const keyPath = parseKeyPath();
        skipSpaces();
        if (src[pos] !== "=") fail("Expected '=' in inline table", pos);
        pos++;
        const val = parseValue();
        assignPath(tbl, keyPath, val, start);
        skipSpaces();
        if (src[pos] === ",") {
          pos++;
        } else if (src[pos] === "}") {
          pos++;
          return tbl;
        } else {
          fail("Expected ',' or '}' in inline table", pos);
        }
      }
    }

    // Bare value: bool, number, date/time
    const start = pos;
    while (pos < len && !/[\s,#\]}]/.test(src[pos])) {
      pos++;
    }
    const raw = src.slice(start, pos);
    if (!raw) fail("Expected value", start);

    if (raw === "true") return true;
    if (raw === "false") return false;
    if (raw === "inf" || raw === "+inf") return Infinity;
    if (raw === "-inf") return -Infinity;
    if (raw === "nan" || raw === "+nan" || raw === "-nan") return NaN;

    // ISO 8601 Date / DateTime / Time
    if (
      /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/.test(raw) ||
      /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
    ) {
      return raw;
    }

    // Hex / Oct / Bin integers
    if (/^0x[0-9a-fA-F_]+$/.test(raw)) {
      return parseInt(raw.replace(/_/g, ""), 16);
    }
    if (/^0o[0-7_]+$/.test(raw)) {
      return parseInt(raw.slice(2).replace(/_/g, ""), 8);
    }
    if (/^0b[01_]+$/.test(raw)) {
      return parseInt(raw.slice(2).replace(/_/g, ""), 2);
    }

    // Decimal int / float
    const noUnderscore = raw.replace(/_/g, "");
    if (/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(noUnderscore) && !/^_|_$|__/.test(raw)) {
      const n = Number(noUnderscore);
      if (Number.isFinite(n)) return n;
    }

    return fail(`Invalid TOML value "${raw}"`, start);
  };

  const assignPath = (target: Record<string, unknown>, path: string[], value: unknown, offset: number) => {
    let curr: Record<string, unknown> = target;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      if (!Object.prototype.hasOwnProperty.call(curr, seg)) {
        curr[seg] = {};
      }
      const next = curr[seg];
      if (Array.isArray(next)) {
        const last = next[next.length - 1];
        if (!isPlainObject(last)) {
          fail(`Cannot traverse through "${seg}"`, offset);
        }
        curr = last;
      } else if (isPlainObject(next)) {
        curr = next;
      } else {
        fail(`Key "${seg}" is already defined as a non-table value`, offset);
      }
    }
    const leaf = path[path.length - 1];
    if (Object.prototype.hasOwnProperty.call(curr, leaf)) {
      fail(`Duplicate key "${path.join(".")}"`, offset);
    }
    curr[leaf] = value;
  };

  const root: Record<string, unknown> = {};
  let currentTable: Record<string, unknown> = root;
  const definedTables = new Set<string>();

  try {
    while (pos < len) {
      skipWsAndComments();
      if (pos >= len) break;

      if (src[pos] === "[") {
        const headerStart = pos;
        const isArrayTable = src.startsWith("[[", pos);
        pos += isArrayTable ? 2 : 1;
        const path = parseKeyPath();
        skipSpaces();
        if (isArrayTable) {
          if (!src.startsWith("]]", pos)) fail("Expected ']]' to close array of tables", pos);
          pos += 2;
        } else {
          if (src[pos] !== "]") fail("Expected ']' to close table header", pos);
          pos += 1;
        }
        expectLineEnd();

        let curr: Record<string, unknown> = root;
        for (let i = 0; i < path.length - 1; i++) {
          const seg = path[i];
          if (!Object.prototype.hasOwnProperty.call(curr, seg)) {
            curr[seg] = {};
          }
          const next = curr[seg];
          if (Array.isArray(next)) {
            const last = next[next.length - 1];
            if (!isPlainObject(last)) fail(`Invalid table path "${path.join(".")}"`, headerStart);
            curr = last;
          } else if (isPlainObject(next)) {
            curr = next;
          } else {
            fail(`"${seg}" is not a table`, headerStart);
          }
        }

        const leaf = path[path.length - 1];
        const fullKey = path.join(".");
        if (isArrayTable) {
          if (!Object.prototype.hasOwnProperty.call(curr, leaf)) {
            curr[leaf] = [];
          }
          const arr = curr[leaf];
          if (!Array.isArray(arr)) {
            return fail(`"${fullKey}" is already defined as a non-array`, headerStart);
          }
          const nextObj: Record<string, unknown> = {};
          arr.push(nextObj);
          currentTable = nextObj;
        } else {
          if (definedTables.has(fullKey)) {
            return fail(`Table [${fullKey}] cannot be redefined`, headerStart);
          }
          definedTables.add(fullKey);
          if (!Object.prototype.hasOwnProperty.call(curr, leaf)) {
            curr[leaf] = {};
          }
          const tbl = curr[leaf];
          if (!isPlainObject(tbl)) {
            return fail(`"${fullKey}" is already defined`, headerStart);
          }
          currentTable = tbl;
        }
      } else {
        const keyStart = pos;
        const keyPath = parseKeyPath();
        skipSpaces();
        if (src[pos] !== "=") {
          fail(`Expected '=' after key "${keyPath.join(".")}"`, pos);
        }
        pos++;
        const val = parseValue();
        expectLineEnd();
        assignPath(currentTable, keyPath, val, keyStart);
      }
    }
    return { ok: true, data: root };
  } catch (e) {
    if (e instanceof TomlParseError) {
      return { ok: false, error: e.message, line: e.line, column: e.column };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function formatTomlKey(key: string): string {
  if (/^[A-Za-z0-9_-]+$/.test(key)) return key;
  return JSON.stringify(key);
}

function formatTomlScalar(val: unknown, state: { omittedNulls: number }): string | undefined {
  if (val === null || val === undefined) {
    state.omittedNulls++;
    return undefined;
  }
  if (typeof val === "boolean") return val ? "true" : "false";
  if (typeof val === "number") {
    if (Number.isNaN(val)) return "nan";
    if (val === Infinity) return "inf";
    if (val === -Infinity) return "-inf";
    return String(val);
  }
  if (val instanceof Date) return val.toISOString();
  if (typeof val === "string") return JSON.stringify(val);
  return JSON.stringify(String(val));
}

function formatTomlValue(val: unknown, minify: boolean, state: { omittedNulls: number }): string | undefined {
  if (val === null || val === undefined) {
    state.omittedNulls++;
    return undefined;
  }
  if (Array.isArray(val)) {
    const items: string[] = [];
    for (const item of val) {
      const formatted = formatTomlValue(item, minify, state);
      if (formatted !== undefined) items.push(formatted);
    }
    return minify ? `[${items.join(",")}]` : `[${items.join(", ")}]`;
  }
  if (isPlainObject(val)) {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(val)) {
      const formatted = formatTomlValue(v, minify, state);
      if (formatted !== undefined) {
        parts.push(`${formatTomlKey(k)}${minify ? "=" : " = "}${formatted}`);
      }
    }
    return minify ? `{${parts.join(",")}}` : `{ ${parts.join(", ")} }`;
  }
  return formatTomlScalar(val, state);
}

function writeTomlTable(
  obj: Record<string, unknown>,
  prefix: string[],
  lines: string[],
  minify: boolean,
  state: { omittedNulls: number },
) {
  const eq = minify ? "=" : " = ";
  const scalarEntries: [string, unknown][] = [];
  const tableEntries: [string, Record<string, unknown>][] = [];
  const arrayTableEntries: [string, Record<string, unknown>[]][] = [];

  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) {
      state.omittedNulls++;
      continue;
    }
    if (isPlainObject(v)) {
      tableEntries.push([k, v]);
    } else if (Array.isArray(v) && v.length > 0 && v.every((item) => isPlainObject(item))) {
      arrayTableEntries.push([k, v as Record<string, unknown>[]]);
    } else {
      scalarEntries.push([k, v]);
    }
  }

  for (const [k, v] of scalarEntries) {
    const formatted = formatTomlValue(v, minify, state);
    if (formatted !== undefined) {
      lines.push(`${formatTomlKey(k)}${eq}${formatted}`);
    }
  }

  for (const [k, tbl] of tableEntries) {
    if (!minify && lines.length > 0) lines.push("");
    const nextPath = [...prefix, formatTomlKey(k)];
    lines.push(`[${nextPath.join(".")}]`);
    writeTomlTable(tbl, nextPath, lines, minify, state);
  }

  for (const [k, arr] of arrayTableEntries) {
    const nextPath = [...prefix, formatTomlKey(k)];
    for (const item of arr) {
      if (!minify && lines.length > 0) lines.push("");
      lines.push(`[[${nextPath.join(".")}]]`);
      writeTomlTable(item, nextPath, lines, minify, state);
    }
  }
}

export function stringifyToml(data: unknown, options: StringifyOptions): StringifyResult {
  const minify = options.mode === "minify";
  const warnings: string[] = [];
  const state = { omittedNulls: 0 };

  let rootObj: Record<string, unknown>;
  if (isPlainObject(data)) {
    rootObj = data;
  } else if (Array.isArray(data)) {
    warnings.push('TOML requires a root table; wrapped array under "items"');
    rootObj = { items: data };
  } else {
    warnings.push('TOML requires a root table; wrapped value under "value"');
    rootObj = { value: data };
  }

  const lines: string[] = [];
  writeTomlTable(rootObj, [], lines, minify, state);

  if (state.omittedNulls > 0) {
    warnings.push(`TOML does not support null; omitted ${state.omittedNulls} null value(s)`);
  }

  return {
    output: lines.join("\n"),
    warnings,
  };
}

import {
  detectFormat,
  parseByFormat,
  sortObjectDeep,
  stringifyByFormat,
  type DataFormat,
  type InputFormatOption,
} from "../../lib/formats";
import { generateUnifiedPatch } from "./diff-engine";

export type StructuralChangeKind = "unchanged" | "added" | "removed" | "modified" | "nested";

export type ValueType = "null" | "boolean" | "number" | "string" | "array" | "object" | "date" | "undefined";

export interface StructuralDiffNode {
  id: string;
  key: string;
  /** Human-readable path, e.g. $.meta.author or $.items[2].name */
  path: string;
  /** RFC 6901 JSON Pointer, e.g. /meta/author or /items/2/name */
  pointer: string;
  kind: StructuralChangeKind;
  oldValue?: unknown;
  newValue?: unknown;
  oldType?: ValueType;
  newType?: ValueType;
  children?: StructuralDiffNode[];
  /** Number of leaf changes inside this subtree */
  changeCount: number;
}

export interface StructuralChange {
  kind: "added" | "removed" | "modified";
  path: string;
  pointer: string;
  oldValue?: unknown;
  newValue?: unknown;
  oldType?: ValueType;
  newType?: ValueType;
}

export interface JsonPatchOp {
  op: "add" | "remove" | "replace";
  path: string;
  value?: unknown;
}

export interface StructuralDiffStats {
  added: number;
  removed: number;
  modified: number;
  unchanged: number;
}

export interface StructuralDiffOptions {
  format?: InputFormatOption;
  srcFileName?: string;
  dstFileName?: string;
  ignoreArrayOrder?: boolean;
  contextLines?: number;
}

export interface StructuralParseError {
  side: "src" | "dst";
  format: DataFormat;
  message: string;
  line?: number;
  column?: number;
}

export interface StructuralDiffResult {
  ok: boolean;
  srcFormat: DataFormat | null;
  dstFormat: DataFormat | null;
  error?: StructuralParseError;
  root?: StructuralDiffNode;
  changes: StructuralChange[];
  stats: StructuralDiffStats;
  jsonPatch: JsonPatchOp[];
  unifiedPatch: string;
  canonicalSrc: string;
  canonicalDst: string;
}

const EXT_TO_FORMAT: Record<string, DataFormat> = {
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  svg: "xml",
  plist: "xml",
  csv: "csv",
  tsv: "csv",
};

export function detectFormatFromFileName(fileName?: string): DataFormat | null {
  if (!fileName) return null;
  const dot = fileName.lastIndexOf(".");
  if (dot === -1 || dot === fileName.length - 1) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  return EXT_TO_FORMAT[ext] ?? null;
}

export function isStructuredFileName(fileName?: string): boolean {
  return detectFormatFromFileName(fileName) !== null;
}

export function resolveFormat(text: string, option: InputFormatOption, fileName?: string): DataFormat {
  if (option !== "auto") return option;
  const byExt = detectFormatFromFileName(fileName);
  if (byExt) return byExt;
  return detectFormat(text);
}

export function getValueType(value: unknown): ValueType {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (value instanceof Date) return "date";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "string":
      return "string";
    case "object":
      return "object";
    default:
      return "string";
  }
}

function escapeJsonPointer(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function appendPath(parentPath: string, key: string, isArrayIndex: boolean): string {
  if (isArrayIndex) return `${parentPath}[${key}]`;
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return `${parentPath}.${key}`;
  }
  return `${parentPath}[${JSON.stringify(key)}]`;
}

function appendPointer(parentPointer: string, key: string): string {
  return `${parentPointer}/${escapeJsonPointer(key)}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
}

/**
 * Deterministic canonical JSON representation for deep structural equality & array sorting.
 */
function canonicalKey(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (value instanceof Date) return `date:${value.toISOString()}`;
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(canonicalKey).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalKey(obj[k])}`).join(",")}}`;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function normalizeForComparison(value: unknown, ignoreArrayOrder: boolean): unknown {
  if (Array.isArray(value)) {
    const mapped = value.map((item) => normalizeForComparison(item, ignoreArrayOrder));
    if (ignoreArrayOrder) {
      return [...mapped].sort((a, b) => canonicalKey(a).localeCompare(canonicalKey(b)));
    }
    return mapped;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort((a, b) => a.localeCompare(b))) {
      out[key] = normalizeForComparison(value[key], ignoreArrayOrder);
    }
    return out;
  }
  return value;
}

function lcsArrayOps(
  a: unknown[],
  b: unknown[],
): Array<{ type: "same" | "del" | "add"; aIdx?: number; bIdx?: number }> {
  const n = a.length;
  const m = b.length;

  // Guard for very large arrays: fall back to positional comparison
  if (n * m > 250_000) {
    const ops: Array<{ type: "same" | "del" | "add"; aIdx?: number; bIdx?: number }> = [];
    const minLen = Math.min(n, m);
    for (let i = 0; i < minLen; i++) {
      if (deepEqual(a[i], b[i])) {
        ops.push({ type: "same", aIdx: i, bIdx: i });
      } else {
        ops.push({ type: "del", aIdx: i });
        ops.push({ type: "add", bIdx: i });
      }
    }
    for (let i = minLen; i < n; i++) ops.push({ type: "del", aIdx: i });
    for (let j = minLen; j < m; j++) ops.push({ type: "add", bIdx: j });
    return ops;
  }

  const aKeys = a.map(canonicalKey);
  const bKeys = b.map(canonicalKey);

  // Trim common prefix & suffix
  let prefix = 0;
  while (prefix < n && prefix < m && aKeys[prefix] === bKeys[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    aKeys[n - 1 - suffix] === bKeys[m - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = n - prefix - suffix;
  const bMid = m - prefix - suffix;
  const ops: Array<{ type: "same" | "del" | "add"; aIdx?: number; bIdx?: number }> = [];

  for (let i = 0; i < prefix; i++) ops.push({ type: "same", aIdx: i, bIdx: i });

  if (aMid === 0) {
    for (let j = 0; j < bMid; j++) ops.push({ type: "add", bIdx: prefix + j });
  } else if (bMid === 0) {
    for (let i = 0; i < aMid; i++) ops.push({ type: "del", aIdx: prefix + i });
  } else {
    const dp = new Int32Array((aMid + 1) * (bMid + 1));
    const stride = bMid + 1;
    for (let i = aMid - 1; i >= 0; i--) {
      for (let j = bMid - 1; j >= 0; j--) {
        if (aKeys[prefix + i] === bKeys[prefix + j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
        } else {
          const down = dp[(i + 1) * stride + j];
          const right = dp[i * stride + (j + 1)];
          dp[i * stride + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < aMid && j < bMid) {
      if (aKeys[prefix + i] === bKeys[prefix + j]) {
        ops.push({ type: "same", aIdx: prefix + i, bIdx: prefix + j });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        ops.push({ type: "del", aIdx: prefix + i });
        i++;
      } else {
        ops.push({ type: "add", bIdx: prefix + j });
        j++;
      }
    }
    while (i < aMid) {
      ops.push({ type: "del", aIdx: prefix + i });
      i++;
    }
    while (j < bMid) {
      ops.push({ type: "add", bIdx: prefix + j });
      j++;
    }
  }

  for (let i = 0; i < suffix; i++) {
    ops.push({ type: "same", aIdx: n - suffix + i, bIdx: m - suffix + i });
  }

  return ops;
}

let nodeCounter = 0;
function nextNodeId(): string {
  nodeCounter += 1;
  return `n_${nodeCounter}`;
}

function buildDiffNode(
  key: string,
  path: string,
  pointer: string,
  a: unknown,
  b: unknown,
  hasA: boolean,
  hasB: boolean,
  stats: StructuralDiffStats,
  changes: StructuralChange[],
): StructuralDiffNode {
  if (!hasA && hasB) {
    const newType = getValueType(b);
    stats.added += 1;
    changes.push({ kind: "added", path, pointer, newValue: b, newType });
    return {
      id: nextNodeId(),
      key,
      path,
      pointer,
      kind: "added",
      newValue: b,
      newType,
      changeCount: 1,
    };
  }

  if (hasA && !hasB) {
    const oldType = getValueType(a);
    stats.removed += 1;
    changes.push({ kind: "removed", path, pointer, oldValue: a, oldType });
    return {
      id: nextNodeId(),
      key,
      path,
      pointer,
      kind: "removed",
      oldValue: a,
      oldType,
      changeCount: 1,
    };
  }

  const oldType = getValueType(a);
  const newType = getValueType(b);

  // Both plain objects -> compare by union of sorted keys
  if (oldType === "object" && newType === "object") {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keySet = new Set<string>([...Object.keys(objA), ...Object.keys(objB)]);
    const sortedKeys = Array.from(keySet).sort((x, y) => x.localeCompare(y));
    const children: StructuralDiffNode[] = [];
    let changeCount = 0;

    for (const k of sortedKeys) {
      const inA = Object.prototype.hasOwnProperty.call(objA, k);
      const inB = Object.prototype.hasOwnProperty.call(objB, k);
      const child = buildDiffNode(
        k,
        appendPath(path, k, false),
        appendPointer(pointer, k),
        objA[k],
        objB[k],
        inA,
        inB,
        stats,
        changes,
      );
      children.push(child);
      changeCount += child.changeCount;
    }

    return {
      id: nextNodeId(),
      key,
      path,
      pointer,
      kind: changeCount > 0 ? "nested" : "unchanged",
      oldValue: a,
      newValue: b,
      oldType,
      newType,
      children,
      changeCount,
    };
  }

  // Both arrays -> LCS diff with adjacent del/add pairing for nested diffs
  if (oldType === "array" && newType === "array") {
    const arrA = a as unknown[];
    const arrB = b as unknown[];
    const ops = lcsArrayOps(arrA, arrB);
    const children: StructuralDiffNode[] = [];
    let changeCount = 0;

    let i = 0;
    while (i < ops.length) {
      const op = ops[i];
      if (op.type === "same" && op.aIdx !== undefined && op.bIdx !== undefined) {
        const idxStr = String(op.bIdx);
        const child = buildDiffNode(
          `[${idxStr}]`,
          appendPath(path, idxStr, true),
          appendPointer(pointer, idxStr),
          arrA[op.aIdx],
          arrB[op.bIdx],
          true,
          true,
          stats,
          changes,
        );
        children.push(child);
        changeCount += child.changeCount;
        i++;
        continue;
      }

      // Collect contiguous del/add block and pair them positionally
      const dels: number[] = [];
      const adds: number[] = [];
      while (i < ops.length && ops[i].type === "del") {
        if (ops[i].aIdx !== undefined) dels.push(ops[i].aIdx!);
        i++;
      }
      while (i < ops.length && ops[i].type === "add") {
        if (ops[i].bIdx !== undefined) adds.push(ops[i].bIdx!);
        i++;
      }

      const pairCount = Math.min(dels.length, adds.length);
      for (let p = 0; p < pairCount; p++) {
        const aIdx = dels[p];
        const bIdx = adds[p];
        const idxStr = String(bIdx);
        const child = buildDiffNode(
          `[${idxStr}]`,
          appendPath(path, idxStr, true),
          appendPointer(pointer, idxStr),
          arrA[aIdx],
          arrB[bIdx],
          true,
          true,
          stats,
          changes,
        );
        children.push(child);
        changeCount += child.changeCount;
      }
      for (let p = pairCount; p < dels.length; p++) {
        const aIdx = dels[p];
        const idxStr = String(aIdx);
        const child = buildDiffNode(
          `[${idxStr}]`,
          appendPath(path, idxStr, true),
          appendPointer(pointer, idxStr),
          arrA[aIdx],
          undefined,
          true,
          false,
          stats,
          changes,
        );
        children.push(child);
        changeCount += child.changeCount;
      }
      for (let p = pairCount; p < adds.length; p++) {
        const bIdx = adds[p];
        const idxStr = String(bIdx);
        const child = buildDiffNode(
          `[${idxStr}]`,
          appendPath(path, idxStr, true),
          appendPointer(pointer, idxStr),
          undefined,
          arrB[bIdx],
          false,
          true,
          stats,
          changes,
        );
        children.push(child);
        changeCount += child.changeCount;
      }
    }

    return {
      id: nextNodeId(),
      key,
      path,
      pointer,
      kind: changeCount > 0 ? "nested" : "unchanged",
      oldValue: a,
      newValue: b,
      oldType,
      newType,
      children,
      changeCount,
    };
  }

  // Primitives or mismatched types
  if (deepEqual(a, b)) {
    stats.unchanged += 1;
    return {
      id: nextNodeId(),
      key,
      path,
      pointer,
      kind: "unchanged",
      oldValue: a,
      newValue: b,
      oldType,
      newType,
      changeCount: 0,
    };
  }

  stats.modified += 1;
  changes.push({
    kind: "modified",
    path,
    pointer,
    oldValue: a,
    newValue: b,
    oldType,
    newType,
  });
  return {
    id: nextNodeId(),
    key,
    path,
    pointer,
    kind: "modified",
    oldValue: a,
    newValue: b,
    oldType,
    newType,
    changeCount: 1,
  };
}

/**
 * Generate RFC 6902 JSON Patch operations that transform `a` into `b`.
 */
export function generateJsonPatch(a: unknown, b: unknown, pointer = ""): JsonPatchOp[] {
  if (deepEqual(a, b)) return [];

  if (isPlainObject(a) && isPlainObject(b)) {
    const ops: JsonPatchOp[] = [];
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();

    for (const k of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) {
        ops.push({ op: "remove", path: appendPointer(pointer, k) });
      }
    }
    for (const k of bKeys) {
      const childPtr = appendPointer(pointer, k);
      if (!Object.prototype.hasOwnProperty.call(a, k)) {
        ops.push({ op: "add", path: childPtr, value: b[k] });
      } else {
        ops.push(...generateJsonPatch(a[k], b[k], childPtr));
      }
    }
    return ops;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    const ops: JsonPatchOp[] = [];
    const lcs = lcsArrayOps(a, b);
    // Track current index in the mutated array as operations are applied sequentially
    let curIdx = 0;
    let i = 0;
    while (i < lcs.length) {
      const op = lcs[i];
      if (op.type === "same") {
        curIdx++;
        i++;
        continue;
      }

      const dels: number[] = [];
      const adds: number[] = [];
      while (i < lcs.length && lcs[i].type === "del") {
        if (lcs[i].aIdx !== undefined) dels.push(lcs[i].aIdx!);
        i++;
      }
      while (i < lcs.length && lcs[i].type === "add") {
        if (lcs[i].bIdx !== undefined) adds.push(lcs[i].bIdx!);
        i++;
      }

      const pairCount = Math.min(dels.length, adds.length);
      for (let p = 0; p < pairCount; p++) {
        ops.push(...generateJsonPatch(a[dels[p]], b[adds[p]], appendPointer(pointer, String(curIdx))));
        curIdx++;
      }
      for (let p = pairCount; p < dels.length; p++) {
        ops.push({ op: "remove", path: appendPointer(pointer, String(curIdx)) });
        // curIdx stays the same because element was removed
      }
      for (let p = pairCount; p < adds.length; p++) {
        ops.push({ op: "add", path: appendPointer(pointer, String(curIdx)), value: b[adds[p]] });
        curIdx++;
      }
    }
    return ops;
  }

  return [{ op: "replace", path: pointer || "/", value: b }];
}

export function formatInlineValue(value: unknown, maxLen = 100): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") {
    const quoted = JSON.stringify(value);
    return quoted.length > maxLen ? `${quoted.slice(0, maxLen - 1)}…"` : quoted;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    const str = JSON.stringify(value);
    if (str.length <= maxLen) return str;
    return `${str.slice(0, maxLen - 1)}…`;
  } catch {
    return String(value);
  }
}

export function computeStructuralDiff(
  srcText: string,
  dstText: string,
  options: StructuralDiffOptions = {},
): StructuralDiffResult {
  const formatOpt = options.format ?? "auto";
  const ignoreArrayOrder = options.ignoreArrayOrder ?? false;

  if (!srcText.trim() && !dstText.trim()) {
    return {
      ok: true,
      srcFormat: null,
      dstFormat: null,
      changes: [],
      stats: { added: 0, removed: 0, modified: 0, unchanged: 0 },
      jsonPatch: [],
      unifiedPatch: "",
      canonicalSrc: "",
      canonicalDst: "",
    };
  }

  const srcFormat = srcText.trim() ? resolveFormat(srcText, formatOpt, options.srcFileName) : null;
  const dstFormat = dstText.trim() ? resolveFormat(dstText, formatOpt, options.dstFileName) : null;

  let srcData: unknown = undefined;
  let dstData: unknown = undefined;
  let hasSrc = false;
  let hasDst = false;

  if (srcText.trim() && srcFormat) {
    const parsed = parseByFormat(srcText, srcFormat);
    if (!parsed.ok) {
      return {
        ok: false,
        srcFormat,
        dstFormat,
        error: {
          side: "src",
          format: srcFormat,
          message: parsed.error || "Parse error",
          line: parsed.line,
          column: parsed.column,
        },
        changes: [],
        stats: { added: 0, removed: 0, modified: 0, unchanged: 0 },
        jsonPatch: [],
        unifiedPatch: "",
        canonicalSrc: "",
        canonicalDst: "",
      };
    }
    srcData = parsed.data;
    hasSrc = true;
  }

  if (dstText.trim() && dstFormat) {
    const parsed = parseByFormat(dstText, dstFormat);
    if (!parsed.ok) {
      return {
        ok: false,
        srcFormat,
        dstFormat,
        error: {
          side: "dst",
          format: dstFormat,
          message: parsed.error || "Parse error",
          line: parsed.line,
          column: parsed.column,
        },
        changes: [],
        stats: { added: 0, removed: 0, modified: 0, unchanged: 0 },
        jsonPatch: [],
        unifiedPatch: "",
        canonicalSrc: "",
        canonicalDst: "",
      };
    }
    dstData = parsed.data;
    hasDst = true;
  }

  const normSrc = hasSrc ? normalizeForComparison(srcData, ignoreArrayOrder) : undefined;
  const normDst = hasDst ? normalizeForComparison(dstData, ignoreArrayOrder) : undefined;

  nodeCounter = 0;
  const stats: StructuralDiffStats = { added: 0, removed: 0, modified: 0, unchanged: 0 };
  const changes: StructuralChange[] = [];

  const root = buildDiffNode("$", "$", "", normSrc, normDst, hasSrc, hasDst, stats, changes);
  const jsonPatch = hasSrc && hasDst ? generateJsonPatch(normSrc, normDst) : [];

  // Canonical formatted output for unified patch generation
  const targetFormat: DataFormat =
    srcFormat === dstFormat && srcFormat && (srcFormat === "json" || srcFormat === "yaml" || srcFormat === "toml" || srcFormat === "xml")
      ? srcFormat
      : "json";

  let canonicalSrc = "";
  let canonicalDst = "";
  try {
    canonicalSrc = hasSrc
      ? stringifyByFormat(sortObjectDeep(normSrc), targetFormat, { mode: "format", indent: "2", sortKeys: true }).output
      : "";
    canonicalDst = hasDst
      ? stringifyByFormat(sortObjectDeep(normDst), targetFormat, { mode: "format", indent: "2", sortKeys: true }).output
      : "";
  } catch {
    canonicalSrc = hasSrc ? JSON.stringify(sortObjectDeep(normSrc), null, 2) : "";
    canonicalDst = hasDst ? JSON.stringify(sortObjectDeep(normDst), null, 2) : "";
  }

  const unifiedPatch = generateUnifiedPatch(canonicalSrc, canonicalDst, {
    oldFileName: options.srcFileName || `original.${targetFormat}`,
    newFileName: options.dstFileName || `modified.${targetFormat}`,
    contextLines: options.contextLines ?? 3,
  });

  return {
    ok: true,
    srcFormat,
    dstFormat,
    root,
    changes,
    stats,
    jsonPatch,
    unifiedPatch,
    canonicalSrc,
    canonicalDst,
  };
}

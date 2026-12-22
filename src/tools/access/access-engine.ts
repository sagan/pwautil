import { Buffer } from "./buffer-polyfill";
import type MDBReader from "mdb-reader/browser";
import type { Column, Attachment } from "mdb-reader/browser";

let mdbReaderPromise: Promise<typeof MDBReader> | null = null;

function loadMDBReader(): Promise<typeof MDBReader> {
  if (!mdbReaderPromise) {
    mdbReaderPromise = import("mdb-reader/browser").then((mod) => mod.default);
  }
  return mdbReaderPromise;
}
import type {
  AccessAttachmentItem,
  AccessColumnInfo,
  AccessDatabaseInfo,
  AccessTableData,
  AccessTableKind,
  AccessTableSummary,
  FormattedCell,
} from "./types";

function mapColumn(col: Column): AccessColumnInfo {
  return {
    name: col.name,
    type: col.type,
    size: col.size,
    fixedLength: col.fixedLength,
    nullable: col.nullable,
    autoLong: col.autoLong,
    autoUUID: col.autoUUID,
    precision: col.precision,
    scale: col.scale,
  };
}

export function isPasswordError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return lower.includes("wrong password") || lower.includes("password");
}

function isUint8ArrayLike(v: unknown): v is Uint8Array {
  return v instanceof Uint8Array || Buffer.isBuffer(v);
}

export function isAttachmentArray(v: unknown): v is AccessAttachmentItem[] {
  if (!Array.isArray(v) || v.length === 0) return false;
  const first = v[0] as Record<string, unknown> | null;
  return (
    typeof first === "object" &&
    first !== null &&
    typeof first.name === "string" &&
    isUint8ArrayLike(first.data)
  );
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatDateValue(d: Date): string {
  if (Number.isNaN(d.getTime())) return String(d);
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());
  const ss = pad2(d.getSeconds());
  if (hh === "00" && mm === "00" && ss === "00") {
    return `${y}-${m}-${day}`;
  }
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

export function formatBytesPreview(bytes: Uint8Array, maxBytes = 16): string {
  const slice = bytes.subarray(0, maxBytes);
  const hex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join(" ");
  const suffix = bytes.byteLength > maxBytes ? " …" : "";
  return `[BLOB ${bytes.byteLength} B] ${hex}${suffix}`;
}

export function formatCellValue(value: unknown): FormattedCell {
  if (value === null || value === undefined) {
    return { text: "NULL", kind: "null" };
  }
  if (typeof value === "boolean") {
    return { text: value ? "TRUE" : "FALSE", kind: "bool" };
  }
  if (typeof value === "number" || typeof value === "bigint") {
    return { text: String(value), kind: "number" };
  }
  if (value instanceof Date) {
    return { text: formatDateValue(value), kind: "date" };
  }
  if (isUint8ArrayLike(value)) {
    return {
      text: formatBytesPreview(value, 12),
      kind: "binary",
      rawLength: value.byteLength,
    };
  }
  if (isAttachmentArray(value)) {
    const names = value.map((a) => a.name).join(", ");
    return {
      text: `[${value.length}] ${names}`,
      kind: "attachment",
      rawLength: value.length,
    };
  }
  if (Array.isArray(value)) {
    return { text: value.length === 0 ? "[]" : JSON.stringify(value), kind: "text" };
  }
  if (typeof value === "string") {
    return { text: value, kind: "text", rawLength: value.length };
  }
  return { text: String(value), kind: "text" };
}

export function formatCellForCsv(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (value instanceof Date) return formatDateValue(value);
  if (isUint8ArrayLike(value)) {
    return Array.from(value)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  if (isAttachmentArray(value)) {
    return value.map((a) => a.name).join("; ");
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? "" : JSON.stringify(value);
  }
  return String(value);
}

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replaceAll('"', '""')}"`;
  }
  return val;
}

export function exportRowsToCsv(
  columns: AccessColumnInfo[],
  rows: Record<string, unknown>[],
  includeBom = true,
): string {
  const header = columns.map((c) => escapeCsvCell(c.name)).join(",");
  const lines = new Array<string>(rows.length + 1);
  lines[0] = header;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const cells = new Array<string>(columns.length);
    for (let j = 0; j < columns.length; j++) {
      cells[j] = escapeCsvCell(formatCellForCsv(row[columns[j].name]));
    }
    lines[i + 1] = cells.join(",");
  }
  const csv = lines.join("\r\n");
  return includeBom ? `\uFEFF${csv}` : csv;
}

export function triggerFileDownload(
  content: BlobPart,
  fileName: string,
  mimeType = "text/csv;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function compareCellValues(a: unknown, b: unknown): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;

  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  if (typeof a === "bigint" && typeof b === "bigint") {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return Number(a) - Number(b);
  }
  if (a instanceof Date && b instanceof Date) {
    return a.getTime() - b.getTime();
  }
  if (isUint8ArrayLike(a) && isUint8ArrayLike(b)) {
    return a.byteLength - b.byteLength;
  }
  return formatCellForCsv(a).localeCompare(formatCellForCsv(b), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

export function extractAttachments(value: unknown): AccessAttachmentItem[] {
  if (!isAttachmentArray(value)) return [];
  return (value as Attachment[]).map((att) => ({
    name: att.name,
    type: att.type,
    data: new Uint8Array(att.data.buffer, att.data.byteOffset, att.data.byteLength),
    url: att.url,
    timestamp: att.timestamp,
  }));
}

export class AccessSession {
  private reader: MDBReader | null;
  private tableCache = new Map<string, AccessTableData>();
  readonly info: AccessDatabaseInfo;

  private constructor(reader: MDBReader, info: AccessDatabaseInfo) {
    this.reader = reader;
    this.info = info;
  }

  static async open(fileName: string, data: ArrayBuffer, password?: string): Promise<AccessSession> {
    const MDBReaderCtor = await loadMDBReader();
    const buffer = Buffer.from(new Uint8Array(data));
    const reader = new MDBReaderCtor(buffer, password !== undefined ? { password } : undefined);

    const buildSummaries = (names: string[], kind: AccessTableKind): AccessTableSummary[] =>
      names.map((name) => {
        try {
          const table = reader.getTable(name);
          const columns = table.getColumns().map(mapColumn);
          return {
            name,
            kind,
            rowCount: table.rowCount,
            columnCount: table.columnCount,
            columns,
          };
        } catch (err) {
          return {
            name,
            kind,
            rowCount: 0,
            columnCount: 0,
            columns: [],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      });

    const normalNames = reader.getTableNames({
      normalTables: true,
      systemTables: false,
      linkedTables: false,
    });
    const linkedNames = reader.getTableNames({
      normalTables: false,
      systemTables: false,
      linkedTables: true,
    });
    const systemNames = reader.getTableNames({
      normalTables: false,
      systemTables: true,
      linkedTables: false,
    });

    let creationDate: Date | null = null;
    try {
      creationDate = reader.getCreationDate();
    } catch {
      creationDate = null;
    }

    let sortOrder: { value: number; version: number } | null = null;
    try {
      const so = reader.getDefaultSortOrder();
      sortOrder = { value: so.value, version: so.version };
    } catch {
      sortOrder = null;
    }

    let hasPassword = Boolean(password);
    if (!hasPassword) {
      try {
        hasPassword = Boolean(reader.getPassword());
      } catch {
        hasPassword = false;
      }
    }

    const info: AccessDatabaseInfo = {
      fileName,
      fileSize: data.byteLength,
      creationDate,
      sortOrder,
      hasPassword,
      normalTables: buildSummaries(normalNames, "normal"),
      linkedTables: buildSummaries(linkedNames, "linked"),
      systemTables: buildSummaries(systemNames, "system"),
    };

    return new AccessSession(reader, info);
  }

  getTableData(tableName: string): AccessTableData {
    const cached = this.tableCache.get(tableName);
    if (cached) return cached;
    if (!this.reader) {
      throw new Error("Database session closed");
    }

    const table = this.reader.getTable(tableName);
    const columns = table.getColumns().map(mapColumn);

    let rows: Record<string, unknown>[];
    let usedCorruptFallback = false;
    try {
      rows = table.getData() as Record<string, unknown>[];
    } catch {
      rows = table.getData({ ignoreCorruptValues: true }) as Record<string, unknown>[];
      usedCorruptFallback = true;
    }

    const result: AccessTableData = {
      columns,
      rows,
      usedCorruptFallback,
    };
    this.tableCache.set(tableName, result);
    return result;
  }

  dispose(): void {
    this.tableCache.clear();
    this.reader = null;
  }
}

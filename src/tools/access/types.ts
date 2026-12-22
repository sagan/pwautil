import type { ColumnType } from "mdb-reader/browser";

export type AccessTableKind = "normal" | "system" | "linked";

export interface AccessColumnInfo {
  name: string;
  type: ColumnType;
  size: number;
  fixedLength: boolean;
  nullable: boolean;
  autoLong: boolean;
  autoUUID: boolean;
  precision?: number;
  scale?: number;
}

export interface AccessTableSummary {
  name: string;
  kind: AccessTableKind;
  rowCount: number;
  columnCount: number;
  columns: AccessColumnInfo[];
  error?: string;
}

export interface AccessDatabaseInfo {
  fileName: string;
  fileSize: number;
  creationDate: Date | null;
  sortOrder: { value: number; version: number } | null;
  hasPassword: boolean;
  normalTables: AccessTableSummary[];
  linkedTables: AccessTableSummary[];
  systemTables: AccessTableSummary[];
}

export interface AccessTableData {
  columns: AccessColumnInfo[];
  rows: Record<string, unknown>[];
  usedCorruptFallback: boolean;
}

export interface AccessAttachmentItem {
  name: string;
  type: string;
  data: Uint8Array;
  url?: string;
  timestamp?: Date;
}

export interface FormattedCell {
  text: string;
  kind: "null" | "bool" | "number" | "date" | "binary" | "attachment" | "text";
  rawLength?: number;
}

export type AccessStorageMode = "fsa" | "memory";

export interface AccessFileRecord {
  id: string;
  name: string;
  size: number;
  storageMode: AccessStorageMode;
  fileHandle?: FileSystemFileHandle;
  tableCount: number;
  lastTable?: string;
  createdAt: number;
  lastOpenedAt: number;
}

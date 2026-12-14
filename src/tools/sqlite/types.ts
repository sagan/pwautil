export type StorageMode = "opfs" | "memory";

export type CellValue =
  | null
  | number
  | string
  | { __type: "blob"; byteLength: number; hexPreview: string; base64?: string }
  | { __type: "bigint"; value: string };

export interface ColumnInfo {
  cid: number;
  name: string;
  type: string;
  notnull: boolean;
  defaultValue: string | null;
  pk: number;
  hidden?: number;
}

export interface ForeignKeyInfo {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string;
  onUpdate: string;
  onDelete: string;
}

export interface IndexInfo {
  name: string;
  tableName: string;
  unique: boolean;
  origin: string;
  partial: boolean;
  columns: string[];
  sql: string | null;
}

export interface TriggerInfo {
  name: string;
  tableName: string;
  sql: string | null;
}

export interface TableInfo {
  name: string;
  type: "table" | "view";
  sql: string | null;
  rowCount: number | null;
  withoutRowid: boolean;
  columns: ColumnInfo[];
  foreignKeys: ForeignKeyInfo[];
  indexes: IndexInfo[];
  triggers: TriggerInfo[];
}

export interface DatabaseInfo {
  name: string;
  opfsPath: string | null;
  storageMode: StorageMode;
  sqliteVersion: string;
  pageSize: number;
  pageCount: number;
  sizeBytes: number;
  encoding: string;
  journalMode: string;
  foreignKeysEnabled: boolean;
}

export interface DatabaseSchema {
  info: DatabaseInfo;
  tables: TableInfo[];
  views: TableInfo[];
  indexes: IndexInfo[];
  triggers: TriggerInfo[];
}

export interface OpfsDbEntry {
  opfsPath: string;
  name: string;
  sizeBytes: number;
  active: boolean;
}

export interface StatementResult {
  sql: string;
  columns: string[];
  rows: CellValue[][];
  rowCount: number;
  truncated: boolean;
  changes: number;
  lastInsertRowid: number | string | null;
  durationMs: number;
  hasResultSet: boolean;
}

export interface QueryExecutionResult {
  results: StatementResult[];
  totalDurationMs: number;
  schemaChanged: boolean;
}

export interface TableDataPage {
  tableName: string;
  columns: string[];
  hasRowid: boolean;
  rowids: (number | string | null)[];
  rows: CellValue[][];
  totalRows: number;
  page: number;
  pageSize: number;
  sortColumn: string | null;
  sortDir: "asc" | "desc";
  whereClause: string;
  durationMs: number;
}

export interface WorkerInitInfo {
  sqliteVersion: string;
  opfsAvailable: boolean;
  opfsError?: string;
  savedDatabases: OpfsDbEntry[];
}

export interface ImportRowsResult {
  insertedRows: number;
  skippedRows: number;
  durationMs: number;
}

export interface QueryHistoryItem {
  id: string;
  sql: string;
  timestamp: number;
  durationMs: number;
  ok: boolean;
  summary: string;
  error?: string;
}

export type WorkerRequest =
  | { id: number; type: "init" }
  | { id: number; type: "listOpfs" }
  | { id: number; type: "openFile"; name: string; data: ArrayBuffer; persistToOpfs?: boolean }
  | { id: number; type: "openOpfs"; opfsPath: string }
  | { id: number; type: "createMemory"; name: string; sample?: boolean }
  | { id: number; type: "createOpfs"; name: string; sample?: boolean }
  | { id: number; type: "saveMemoryToOpfs"; name: string }
  | { id: number; type: "deleteOpfs"; opfsPath: string }
  | { id: number; type: "closeDb" }
  | { id: number; type: "getSchema" }
  | { id: number; type: "execSql"; sql: string; maxRows?: number }
  | {
      id: number;
      type: "getTableData";
      tableName: string;
      page: number;
      pageSize: number;
      sortColumn?: string | null;
      sortDir?: "asc" | "desc";
      whereClause?: string;
    }
  | {
      id: number;
      type: "updateCell";
      tableName: string;
      rowid: number | string;
      columnName: string;
      value: string | number | null;
    }
  | {
      id: number;
      type: "insertRow";
      tableName: string;
      values: Record<string, string | number | null>;
    }
  | {
      id: number;
      type: "deleteRow";
      tableName: string;
      rowid: number | string;
    }
  | {
      id: number;
      type: "importRows";
      tableName: string;
      columns: string[];
      rows: (string | number | null)[][];
      createTableSql?: string;
      truncateBefore?: boolean;
      conflictAction?: "ABORT" | "IGNORE" | "REPLACE";
    }
  | { id: number; type: "exportDb" };

export type WorkerResponse =
  | { id: number; ok: true; data: unknown }
  | { id: number; ok: false; error: string };

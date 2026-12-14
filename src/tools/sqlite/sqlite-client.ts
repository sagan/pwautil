import type {
  CellValue,
  DatabaseSchema,
  ImportRowsResult,
  OpfsDbEntry,
  QueryExecutionResult,
  TableDataPage,
  WorkerInitInfo,
  WorkerRequest,
  WorkerResponse,
} from "./types";

const LAST_OPFS_KEY = "pwautil:sqlite:last_opfs";

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

export class SqliteClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private disposed = false;

  constructor() {
    this.worker = new Worker(new URL("./sqlite.worker.ts", import.meta.url), {
      type: "module",
    });

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const call = this.pending.get(msg.id);
      if (!call) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        call.resolve(msg.data);
      } else {
        call.reject(new Error(msg.error));
      }
    };

    this.worker.onerror = (event) => {
      const err = new Error(event.message || "SQLite worker crashed.");
      for (const [, call] of this.pending) {
        call.reject(err);
      }
      this.pending.clear();
    };
  }

  private request<T>(payload: Omit<WorkerRequest, "id">, transfer: Transferable[] = []): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error("SQLite worker has been disposed."));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.worker.postMessage({ ...payload, id }, transfer);
    });
  }

  init(): Promise<WorkerInitInfo> {
    return this.request<WorkerInitInfo>({ type: "init" });
  }

  listOpfs(): Promise<OpfsDbEntry[]> {
    return this.request<OpfsDbEntry[]>({ type: "listOpfs" });
  }

  openFile(name: string, data: ArrayBuffer, persistToOpfs = true): Promise<DatabaseSchema> {
    return this.request<DatabaseSchema>(
      { type: "openFile", name, data, persistToOpfs } as Omit<WorkerRequest, "id">,
      [data],
    );
  }

  openOpfs(opfsPath: string): Promise<DatabaseSchema> {
    return this.request<DatabaseSchema>({ type: "openOpfs", opfsPath } as Omit<WorkerRequest, "id">);
  }

  createMemory(name: string, sample = false): Promise<DatabaseSchema> {
    return this.request<DatabaseSchema>({
      type: "createMemory",
      name,
      sample,
    } as Omit<WorkerRequest, "id">);
  }

  createOpfs(name: string, sample = false): Promise<DatabaseSchema> {
    return this.request<DatabaseSchema>({
      type: "createOpfs",
      name,
      sample,
    } as Omit<WorkerRequest, "id">);
  }

  saveMemoryToOpfs(name: string): Promise<DatabaseSchema> {
    return this.request<DatabaseSchema>({
      type: "saveMemoryToOpfs",
      name,
    } as Omit<WorkerRequest, "id">);
  }

  deleteOpfs(opfsPath: string): Promise<OpfsDbEntry[]> {
    return this.request<OpfsDbEntry[]>({
      type: "deleteOpfs",
      opfsPath,
    } as Omit<WorkerRequest, "id">);
  }

  closeDb(): Promise<{ closed: boolean }> {
    return this.request<{ closed: boolean }>({ type: "closeDb" });
  }

  getSchema(): Promise<DatabaseSchema> {
    return this.request<DatabaseSchema>({ type: "getSchema" });
  }

  execSql(sql: string, maxRows = 5000): Promise<QueryExecutionResult> {
    return this.request<QueryExecutionResult>({
      type: "execSql",
      sql,
      maxRows,
    } as Omit<WorkerRequest, "id">);
  }

  getTableData(params: {
    tableName: string;
    page: number;
    pageSize: number;
    sortColumn?: string | null;
    sortDir?: "asc" | "desc";
    whereClause?: string;
  }): Promise<TableDataPage> {
    return this.request<TableDataPage>({
      type: "getTableData",
      ...params,
    } as Omit<WorkerRequest, "id">);
  }

  updateCell(
    tableName: string,
    rowid: number | string,
    columnName: string,
    value: string | number | null,
  ): Promise<{ changes: number }> {
    return this.request<{ changes: number }>({
      type: "updateCell",
      tableName,
      rowid,
      columnName,
      value,
    } as Omit<WorkerRequest, "id">);
  }

  insertRow(
    tableName: string,
    values: Record<string, string | number | null>,
  ): Promise<{ changes: number }> {
    return this.request<{ changes: number }>({
      type: "insertRow",
      tableName,
      values,
    } as Omit<WorkerRequest, "id">);
  }

  deleteRow(tableName: string, rowid: number | string): Promise<{ changes: number }> {
    return this.request<{ changes: number }>({
      type: "deleteRow",
      tableName,
      rowid,
    } as Omit<WorkerRequest, "id">);
  }

  importRows(params: {
    tableName: string;
    columns: string[];
    rows: (string | number | null)[][];
    createTableSql?: string;
    truncateBefore?: boolean;
    conflictAction?: "ABORT" | "IGNORE" | "REPLACE";
  }): Promise<ImportRowsResult> {
    return this.request<ImportRowsResult>({
      type: "importRows",
      ...params,
    } as Omit<WorkerRequest, "id">);
  }

  exportDb(): Promise<{ name: string; buffer: ArrayBuffer }> {
    return this.request<{ name: string; buffer: ArrayBuffer }>({ type: "exportDb" });
  }

  dispose(): void {
    this.disposed = true;
    for (const [, call] of this.pending) {
      call.reject(new Error("SQLite worker disposed."));
    }
    this.pending.clear();
    this.worker.terminate();
  }
}

export function getLastOpfsPath(): string | null {
  try {
    return localStorage.getItem(LAST_OPFS_KEY);
  } catch {
    return null;
  }
}

export function setLastOpfsPath(path: string | null): void {
  try {
    if (path) {
      localStorage.setItem(LAST_OPFS_KEY, path);
    } else {
      localStorage.removeItem(LAST_OPFS_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function formatCellDisplay(val: CellValue): string {
  if (val === null) return "NULL";
  if (typeof val === "object") {
    if (val.__type === "blob") {
      return `[BLOB ${val.byteLength} B] ${val.hexPreview}`;
    }
    if (val.__type === "bigint") {
      return val.value;
    }
  }
  return String(val);
}

export function cellToPlainValue(val: CellValue): string | number | null {
  if (val === null) return null;
  if (typeof val === "object") {
    if (val.__type === "blob") return `[BLOB ${val.byteLength} B]`;
    if (val.__type === "bigint") return val.value;
  }
  return val;
}

export function exportRowsToCsv(columns: string[], rows: CellValue[][]): string {
  const escapeCsv = (s: string) => {
    if (/[",\r\n]/.test(s)) {
      return `"${s.replaceAll('"', '""')}"`;
    }
    return s;
  };
  const lines: string[] = [columns.map(escapeCsv).join(",")];
  for (const row of rows) {
    lines.push(
      row
        .map((cell) => {
          if (cell === null) return "";
          return escapeCsv(formatCellDisplay(cell));
        })
        .join(","),
    );
  }
  return lines.join("\r\n");
}

export function exportRowsToJson(columns: string[], rows: CellValue[][]): string {
  const objs = rows.map((row) => {
    const obj: Record<string, string | number | null> = {};
    for (let i = 0; i < columns.length; i++) {
      obj[columns[i]] = cellToPlainValue(row[i] ?? null);
    }
    return obj;
  });
  return JSON.stringify(objs, null, 2);
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

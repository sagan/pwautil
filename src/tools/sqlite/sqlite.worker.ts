/// <reference lib="webworker" />

import sqlite3InitModule, {
  type Database,
  type SAHPoolUtil,
  type Sqlite3Static,
  type WasmPointer,
} from "@sqlite.org/sqlite-wasm";
import { SAMPLE_DB_SQL } from "./sample-db";
import type {
  CellValue,
  ColumnInfo,
  DatabaseInfo,
  DatabaseSchema,
  ForeignKeyInfo,
  ImportRowsResult,
  IndexInfo,
  OpfsDbEntry,
  QueryExecutionResult,
  StatementResult,
  StorageMode,
  TableDataPage,
  TableInfo,
  TriggerInfo,
  WorkerInitInfo,
  WorkerRequest,
  WorkerResponse,
} from "./types";

const OPFS_DIR = "/pwautil-sqlite-v1";
const SQLITE_MAGIC = "SQLite format 3\0";

let sqlite3: Sqlite3Static | null = null;
let poolUtil: SAHPoolUtil | null = null;
let opfsAvailable = false;
let opfsError: string | undefined;

let currentDb: Database | null = null;
let currentName = "";
let currentOpfsPath: string | null = null;
let currentStorageMode: StorageMode = "memory";

const opfsSizeCache = new Map<string, number>();

function quoteIdent(ident: string): string {
  return `"${ident.replaceAll('"', '""')}"`;
}

function sanitizeFileName(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+/, "");
  const cleaned = trimmed.replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_") || "database.db";
  if (/\.(db|sqlite|sqlite3|s3db|sl3)$/i.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned}.db`;
}

function toOpfsPath(name: string): string {
  return `/${sanitizeFileName(name)}`;
}

function displayNameFromPath(opfsPath: string): string {
  return opfsPath.replace(/^\/+/, "");
}

function isValidSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return true;
  if (bytes.byteLength < 16) return false;
  for (let i = 0; i < 16; i++) {
    if (bytes[i] !== SQLITE_MAGIC.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function bytesToHexPreview(bytes: Uint8Array, maxBytes = 24): string {
  const len = Math.min(bytes.byteLength, maxBytes);
  let out = "";
  for (let i = 0; i < len; i++) {
    if (i > 0) out += " ";
    out += bytes[i].toString(16).padStart(2, "0").toUpperCase();
  }
  if (bytes.byteLength > maxBytes) {
    out += " …";
  }
  return out;
}

function convertRawValue(raw: unknown): CellValue {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") return raw;
  if (typeof raw === "bigint") {
    if (raw >= BigInt(Number.MIN_SAFE_INTEGER) && raw <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(raw);
    }
    return { __type: "bigint", value: raw.toString() };
  }
  if (raw instanceof Uint8Array) {
    return {
      __type: "blob",
      byteLength: raw.byteLength,
      hexPreview: bytesToHexPreview(raw),
    };
  }
  if (raw instanceof ArrayBuffer) {
    const view = new Uint8Array(raw);
    return {
      __type: "blob",
      byteLength: view.byteLength,
      hexPreview: bytesToHexPreview(view),
    };
  }
  return String(raw);
}

function requireDb(): Database {
  if (!currentDb) {
    throw new Error("No database is currently open.");
  }
  return currentDb;
}

function closeCurrentDb(): void {
  if (currentDb) {
    try {
      if (currentOpfsPath && currentStorageMode === "opfs") {
        const size = queryDbSizeBytes(currentDb);
        opfsSizeCache.set(currentOpfsPath, size);
      }
      currentDb.close();
    } catch {
      // ignore close errors
    }
    currentDb = null;
  }
  currentName = "";
  currentOpfsPath = null;
  currentStorageMode = "memory";
}

function queryScalar(db: Database, sql: string): unknown {
  const stmt = db.prepare(sql);
  try {
    if (stmt.step()) {
      return stmt.get(0);
    }
    return null;
  } finally {
    stmt.finalize();
  }
}

function queryDbSizeBytes(db: Database): number {
  try {
    const pageSize = Number(queryScalar(db, "PRAGMA page_size;") ?? 0);
    const pageCount = Number(queryScalar(db, "PRAGMA page_count;") ?? 0);
    return pageSize * pageCount;
  } catch {
    return 0;
  }
}

function getSchemaVersion(db: Database): number {
  try {
    return Number(queryScalar(db, "PRAGMA schema_version;") ?? 0);
  } catch {
    return 0;
  }
}

async function ensureOpfsCapacity(): Promise<void> {
  if (!poolUtil) return;
  const used = Number(poolUtil.getFileCount());
  const cap = Number(poolUtil.getCapacity());
  const needed = Math.max(used + 6, 12);
  if (cap < needed) {
    await poolUtil.reserveMinimumCapacity(needed);
  }
}

function listOpfsDatabases(): OpfsDbEntry[] {
  if (!poolUtil) return [];
  const names = poolUtil.getFileNames().filter((f) => !f.endsWith("-journal") && !f.endsWith("-wal") && !f.endsWith("-shm"));
  names.sort((a, b) => a.localeCompare(b));
  return names.map((opfsPath) => {
    const active = currentStorageMode === "opfs" && currentOpfsPath === opfsPath;
    let sizeBytes = opfsSizeCache.get(opfsPath) ?? 0;
    if (active && currentDb) {
      sizeBytes = queryDbSizeBytes(currentDb);
      opfsSizeCache.set(opfsPath, sizeBytes);
    } else if (!opfsSizeCache.has(opfsPath)) {
      try {
        const exported = poolUtil!.exportFile(opfsPath);
        sizeBytes = exported.byteLength;
        opfsSizeCache.set(opfsPath, sizeBytes);
      } catch {
        sizeBytes = 0;
      }
    }
    return {
      opfsPath,
      name: displayNameFromPath(opfsPath),
      sizeBytes,
      active,
    };
  });
}

async function initEngine(): Promise<WorkerInitInfo> {
  if (!sqlite3) {
    sqlite3 = await sqlite3InitModule();
  }

  if (!poolUtil && !opfsError) {
    try {
      poolUtil = await sqlite3.installOpfsSAHPoolVfs({
        directory: OPFS_DIR,
        initialCapacity: 24,
        name: "opfs-sahpool",
      });
      opfsAvailable = true;
    } catch (err) {
      opfsAvailable = false;
      opfsError = err instanceof Error ? err.message : String(err);
      console.warn("[sqlite-wasm] OPFS SAHPool unavailable, falling back to memory:", opfsError);
    }
  }

  return {
    sqliteVersion: sqlite3.version.libVersion,
    opfsAvailable,
    opfsError,
    savedDatabases: listOpfsDatabases(),
  };
}

function loadBytesIntoMemoryDb(bytes: Uint8Array, name: string): void {
  if (!sqlite3) throw new Error("SQLite engine not initialized.");
  closeCurrentDb();
  const db = new sqlite3.oo1.DB(":memory:");
  if (bytes.byteLength > 0) {
    const ptr = sqlite3.wasm.allocFromTypedArray(bytes);
    const flags =
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
    const rc = sqlite3.capi.sqlite3_deserialize(
      db.pointer!,
      "main",
      ptr,
      bytes.byteLength,
      bytes.byteLength,
      flags,
    );
    if (rc !== sqlite3.capi.SQLITE_OK) {
      db.close();
      throw new Error(`Failed to deserialize SQLite file (code ${rc}).`);
    }
  }
  currentDb = db;
  currentName = sanitizeFileName(name);
  currentOpfsPath = null;
  currentStorageMode = "memory";
}

async function openFile(
  name: string,
  data: ArrayBuffer,
  persistToOpfs = true,
): Promise<DatabaseSchema> {
  if (!sqlite3) await initEngine();
  const bytes = new Uint8Array(data);
  if (!isValidSqliteHeader(bytes)) {
    throw new Error("Invalid SQLite database file (missing 'SQLite format 3' header).");
  }

  const cleanName = sanitizeFileName(name);
  if (persistToOpfs && poolUtil && opfsAvailable) {
    closeCurrentDb();
    await ensureOpfsCapacity();
    const opfsPath = toOpfsPath(cleanName);
    if (bytes.byteLength > 0) {
      await poolUtil.importDb(opfsPath, bytes);
    } else {
      try {
        poolUtil.unlink(opfsPath);
      } catch {
        // ignore if not present
      }
    }
    const db = new poolUtil.OpfsSAHPoolDb(opfsPath);
    currentDb = db;
    currentName = cleanName;
    currentOpfsPath = opfsPath;
    currentStorageMode = "opfs";
    opfsSizeCache.set(opfsPath, queryDbSizeBytes(db) || bytes.byteLength);
  } else {
    loadBytesIntoMemoryDb(bytes, cleanName);
  }

  return getSchema();
}

async function openOpfs(opfsPath: string): Promise<DatabaseSchema> {
  if (!sqlite3) await initEngine();
  if (!poolUtil || !opfsAvailable) {
    throw new Error("Origin Private File System (OPFS) is not available in this browser context.");
  }
  closeCurrentDb();
  const db = new poolUtil.OpfsSAHPoolDb(opfsPath);
  currentDb = db;
  currentName = displayNameFromPath(opfsPath);
  currentOpfsPath = opfsPath;
  currentStorageMode = "opfs";
  opfsSizeCache.set(opfsPath, queryDbSizeBytes(db));
  return getSchema();
}

async function createMemoryDb(name: string, sample = false): Promise<DatabaseSchema> {
  if (!sqlite3) await initEngine();
  closeCurrentDb();
  const db = new sqlite3!.oo1.DB(":memory:");
  currentDb = db;
  currentName = sanitizeFileName(name || (sample ? "sample.db" : "memory.db"));
  currentOpfsPath = null;
  currentStorageMode = "memory";
  if (sample) {
    db.exec(SAMPLE_DB_SQL);
  }
  return getSchema();
}

async function createOpfsDb(name: string, sample = false): Promise<DatabaseSchema> {
  if (!sqlite3) await initEngine();
  if (!poolUtil || !opfsAvailable) {
    return createMemoryDb(name, sample);
  }
  closeCurrentDb();
  await ensureOpfsCapacity();
  const cleanName = sanitizeFileName(name || (sample ? "sample.db" : "database.db"));
  const opfsPath = toOpfsPath(cleanName);
  try {
    poolUtil.unlink(opfsPath);
  } catch {
    // ignore if doesn't exist
  }
  const db = new poolUtil.OpfsSAHPoolDb(opfsPath);
  currentDb = db;
  currentName = cleanName;
  currentOpfsPath = opfsPath;
  currentStorageMode = "opfs";
  if (sample) {
    db.exec(SAMPLE_DB_SQL);
  }
  opfsSizeCache.set(opfsPath, queryDbSizeBytes(db));
  return getSchema();
}

async function saveMemoryToOpfs(name: string): Promise<DatabaseSchema> {
  if (!sqlite3) await initEngine();
  const db = requireDb();
  if (!poolUtil || !opfsAvailable) {
    throw new Error("Origin Private File System (OPFS) is not available in this browser context.");
  }
  const exported = sqlite3!.capi.sqlite3_js_db_export(db.pointer!);
  const cleanName = sanitizeFileName(name || currentName || "database.db");
  const opfsPath = toOpfsPath(cleanName);
  closeCurrentDb();
  await ensureOpfsCapacity();
  await poolUtil.importDb(opfsPath, exported);
  const nextDb = new poolUtil.OpfsSAHPoolDb(opfsPath);
  currentDb = nextDb;
  currentName = cleanName;
  currentOpfsPath = opfsPath;
  currentStorageMode = "opfs";
  opfsSizeCache.set(opfsPath, queryDbSizeBytes(nextDb) || exported.byteLength);
  return getSchema();
}

async function deleteOpfsDb(opfsPath: string): Promise<OpfsDbEntry[]> {
  if (!poolUtil || !opfsAvailable) return [];
  if (currentStorageMode === "opfs" && currentOpfsPath === opfsPath) {
    closeCurrentDb();
  }
  try {
    poolUtil.unlink(opfsPath);
  } catch {
    // ignore
  }
  opfsSizeCache.delete(opfsPath);
  return listOpfsDatabases();
}

function getSchema(): DatabaseSchema {
  const db = requireDb();
  const pageSize = Number(queryScalar(db, "PRAGMA page_size;") ?? 4096);
  const pageCount = Number(queryScalar(db, "PRAGMA page_count;") ?? 0);
  const sizeBytes = pageSize * pageCount;
  const encoding = String(queryScalar(db, "PRAGMA encoding;") ?? "UTF-8");
  const journalMode = String(queryScalar(db, "PRAGMA journal_mode;") ?? "delete");
  const foreignKeysEnabled = Number(queryScalar(db, "PRAGMA foreign_keys;") ?? 0) === 1;

  if (currentStorageMode === "opfs" && currentOpfsPath) {
    opfsSizeCache.set(currentOpfsPath, sizeBytes);
  }

  const info: DatabaseInfo = {
    name: currentName,
    opfsPath: currentOpfsPath,
    storageMode: currentStorageMode,
    sqliteVersion: sqlite3?.version.libVersion ?? "",
    pageSize,
    pageCount,
    sizeBytes,
    encoding,
    journalMode,
    foreignKeysEnabled,
  };

  interface MasterRow {
    type: string;
    name: string;
    tbl_name: string;
    sql: string | null;
  }

  const masterRows: MasterRow[] = [];
  const masterStmt = db.prepare(
    `SELECT type, name, tbl_name, sql
     FROM sqlite_master
     WHERE name NOT LIKE 'sqlite_%'
     ORDER BY name COLLATE NOCASE ASC;`,
  );
  try {
    while (masterStmt.step()) {
      masterRows.push({
        type: String(masterStmt.get(0)),
        name: String(masterStmt.get(1)),
        tbl_name: String(masterStmt.get(2)),
        sql: masterStmt.get(3) === null ? null : String(masterStmt.get(3)),
      });
    }
  } finally {
    masterStmt.finalize();
  }

  const indexSqlMap = new Map<string, string | null>();
  const allTriggers: TriggerInfo[] = [];
  const triggersByTable = new Map<string, TriggerInfo[]>();

  for (const row of masterRows) {
    if (row.type === "index") {
      indexSqlMap.set(row.name, row.sql);
    } else if (row.type === "trigger") {
      const trig: TriggerInfo = {
        name: row.name,
        tableName: row.tbl_name,
        sql: row.sql,
      };
      allTriggers.push(trig);
      const list = triggersByTable.get(row.tbl_name) ?? [];
      list.push(trig);
      triggersByTable.set(row.tbl_name, list);
    }
  }

  const tables: TableInfo[] = [];
  const views: TableInfo[] = [];
  const allIndexes: IndexInfo[] = [];

  for (const row of masterRows) {
    if (row.type !== "table" && row.type !== "view") continue;
    const qName = quoteIdent(row.name);

    // Columns via PRAGMA table_xinfo (falls back to table_info)
    const columns: ColumnInfo[] = [];
    try {
      const colStmt = db.prepare(`PRAGMA table_info(${qName});`);
      try {
        while (colStmt.step()) {
          columns.push({
            cid: Number(colStmt.get(0)),
            name: String(colStmt.get(1)),
            type: String(colStmt.get(2) ?? ""),
            notnull: Number(colStmt.get(3)) !== 0,
            defaultValue: colStmt.get(4) === null ? null : String(colStmt.get(4)),
            pk: Number(colStmt.get(5)),
          });
        }
      } finally {
        colStmt.finalize();
      }
    } catch {
      // ignore broken view/virtual table
    }

    // Foreign keys (tables only)
    const foreignKeys: ForeignKeyInfo[] = [];
    if (row.type === "table") {
      try {
        const fkStmt = db.prepare(`PRAGMA foreign_key_list(${qName});`);
        try {
          while (fkStmt.step()) {
            foreignKeys.push({
              id: Number(fkStmt.get(0)),
              seq: Number(fkStmt.get(1)),
              table: String(fkStmt.get(2)),
              from: String(fkStmt.get(3)),
              to: String(fkStmt.get(4) ?? ""),
              onUpdate: String(fkStmt.get(5) ?? ""),
              onDelete: String(fkStmt.get(6) ?? ""),
            });
          }
        } finally {
          fkStmt.finalize();
        }
      } catch {
        // ignore
      }
    }

    // Indexes (tables only)
    const tableIndexes: IndexInfo[] = [];
    if (row.type === "table") {
      try {
        const idxListStmt = db.prepare(`PRAGMA index_list(${qName});`);
        const rawIndexes: { name: string; unique: boolean; origin: string; partial: boolean }[] = [];
        try {
          while (idxListStmt.step()) {
            rawIndexes.push({
              name: String(idxListStmt.get(1)),
              unique: Number(idxListStmt.get(2)) !== 0,
              origin: String(idxListStmt.get(3) ?? "c"),
              partial: Number(idxListStmt.get(4)) !== 0,
            });
          }
        } finally {
          idxListStmt.finalize();
        }

        for (const idx of rawIndexes) {
          const idxCols: string[] = [];
          try {
            const iiStmt = db.prepare(`PRAGMA index_info(${quoteIdent(idx.name)});`);
            try {
              while (iiStmt.step()) {
                const colName = iiStmt.get(2);
                idxCols.push(colName === null ? "<expr>" : String(colName));
              }
            } finally {
              iiStmt.finalize();
            }
          } catch {
            // ignore
          }
          const idxInfo: IndexInfo = {
            name: idx.name,
            tableName: row.name,
            unique: idx.unique,
            origin: idx.origin,
            partial: idx.partial,
            columns: idxCols,
            sql: indexSqlMap.get(idx.name) ?? null,
          };
          tableIndexes.push(idxInfo);
          if (!idx.name.startsWith("sqlite_autoindex_")) {
            allIndexes.push(idxInfo);
          }
        }
      } catch {
        // ignore
      }
    }

    // Row count (tables only — avoid running potentially expensive views during schema refresh)
    let rowCount: number | null = null;
    if (row.type === "table") {
      try {
        rowCount = Number(queryScalar(db, `SELECT COUNT(*) FROM ${qName};`) ?? 0);
      } catch {
        rowCount = null;
      }
    }

    const withoutRowid =
      row.type === "table" && !!row.sql && /\bWITHOUT\s+ROWID\b/i.test(row.sql);

    const tableObj: TableInfo = {
      name: row.name,
      type: row.type,
      sql: row.sql,
      rowCount,
      withoutRowid,
      columns,
      foreignKeys,
      indexes: tableIndexes,
      triggers: triggersByTable.get(row.name) ?? [],
    };

    if (row.type === "table") {
      tables.push(tableObj);
    } else {
      views.push(tableObj);
    }
  }

  return {
    info,
    tables,
    views,
    indexes: allIndexes,
    triggers: allTriggers,
  };
}

function readColumnValueCapi(stmtPtr: WasmPointer, colIdx: number): CellValue {
  const capi = sqlite3!.capi;
  const colType = capi.sqlite3_column_type(stmtPtr, colIdx);
  switch (colType) {
    case capi.SQLITE_NULL:
      return null;
    case capi.SQLITE_INTEGER: {
      const val = capi.sqlite3_column_int64(stmtPtr, colIdx);
      return convertRawValue(val);
    }
    case capi.SQLITE_FLOAT:
      return capi.sqlite3_column_double(stmtPtr, colIdx);
    case capi.SQLITE_TEXT:
      return capi.sqlite3_column_text(stmtPtr, colIdx) ?? "";
    case capi.SQLITE_BLOB: {
      const byteLength = capi.sqlite3_column_bytes(stmtPtr, colIdx);
      const blobPtr = capi.sqlite3_column_blob(stmtPtr, colIdx);
      let hexPreview = "";
      if (byteLength > 0 && blobPtr) {
        const previewLen = Math.min(byteLength, 24);
        const view = sqlite3!.wasm.heap8u().subarray(blobPtr, blobPtr + previewLen);
        hexPreview = bytesToHexPreview(view, 24);
        if (byteLength > 24 && !hexPreview.endsWith("…")) {
          hexPreview += " …";
        }
      }
      return {
        __type: "blob",
        byteLength,
        hexPreview,
      };
    }
    default:
      return capi.sqlite3_column_text(stmtPtr, colIdx) ?? null;
  }
}

function execSql(sql: string, maxRows = 5000): QueryExecutionResult {
  const db = requireDb();
  const capi = sqlite3!.capi;
  const wasm = sqlite3!.wasm;
  const dbPtr = db.pointer!;

  const totalStart = performance.now();
  const schemaBefore = getSchemaVersion(db);
  const results: StatementResult[] = [];

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const sqlBytes = encoder.encode(sql);

  wasm.scopedAllocCall(() => {
    const bufPtr = wasm.scopedAlloc(sqlBytes.byteLength + 1);
    wasm.heap8u().set(sqlBytes, bufPtr);
    wasm.heap8u()[bufPtr + sqlBytes.byteLength] = 0;

    const ppStmt = wasm.scopedAlloc(4);
    const pzTail = wasm.scopedAlloc(4);

    let offset = 0;
    const totalLen = sqlBytes.byteLength;

    while (offset < totalLen) {
      const stmtStart = performance.now();
      const remaining = totalLen - offset;
      wasm.poke(ppStmt, 0, "i32");
      wasm.poke(pzTail, 0, "i32");

      const rc = capi.sqlite3_prepare_v2(dbPtr, bufPtr + offset, remaining, ppStmt, pzTail);
      if (rc !== capi.SQLITE_OK) {
        const msg = capi.sqlite3_errmsg(dbPtr) || `SQLite error (code ${rc})`;
        throw new Error(msg);
      }

      const stmtPtr = wasm.peek(ppStmt, "i32") as WasmPointer;
      const tailPtr = wasm.peek(pzTail, "i32") as number;
      const nextOffset = tailPtr > bufPtr ? tailPtr - bufPtr : totalLen;
      const stmtSql = decoder.decode(sqlBytes.subarray(offset, nextOffset)).trim();
      offset = nextOffset;

      if (!stmtPtr) {
        // Empty statement / comment only
        continue;
      }

      try {
        const colCount = capi.sqlite3_column_count(stmtPtr);
        const columns: string[] = [];
        for (let i = 0; i < colCount; i++) {
          columns.push(capi.sqlite3_column_name(stmtPtr, i) ?? `col_${i + 1}`);
        }

        const rows: CellValue[][] = [];
        let truncated = false;

        let stepRc = capi.sqlite3_step(stmtPtr);
        while (stepRc === capi.SQLITE_ROW) {
          if (rows.length < maxRows) {
            const row: CellValue[] = new Array(colCount);
            for (let i = 0; i < colCount; i++) {
              row[i] = readColumnValueCapi(stmtPtr, i);
            }
            rows.push(row);
          } else {
            truncated = true;
            break;
          }
          stepRc = capi.sqlite3_step(stmtPtr);
        }

        if (stepRc !== capi.SQLITE_DONE && stepRc !== capi.SQLITE_ROW) {
          const msg = capi.sqlite3_errmsg(dbPtr) || `SQLite execution error (code ${stepRc})`;
          throw new Error(msg);
        }

        const changes = colCount === 0 ? capi.sqlite3_changes(dbPtr) : 0;
        const rawRowid = colCount === 0 ? capi.sqlite3_last_insert_rowid(dbPtr) : null;
        let lastInsertRowid: number | string | null = null;
        if (rawRowid !== null && rawRowid !== undefined) {
          if (typeof rawRowid === "bigint") {
            lastInsertRowid =
              rawRowid <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rawRowid) : rawRowid.toString();
          } else {
            lastInsertRowid = Number(rawRowid);
          }
        }

        results.push({
          sql: stmtSql,
          columns,
          rows,
          rowCount: rows.length,
          truncated,
          changes,
          lastInsertRowid,
          durationMs: Math.round((performance.now() - stmtStart) * 100) / 100,
          hasResultSet: colCount > 0,
        });
      } finally {
        capi.sqlite3_finalize(stmtPtr);
      }
    }
  });

  const schemaAfter = getSchemaVersion(db);
  if (currentStorageMode === "opfs" && currentOpfsPath) {
    opfsSizeCache.set(currentOpfsPath, queryDbSizeBytes(db));
  }

  return {
    results,
    totalDurationMs: Math.round((performance.now() - totalStart) * 100) / 100,
    schemaChanged: schemaBefore !== schemaAfter,
  };
}

function tableSupportsRowid(db: Database, tableName: string): boolean {
  try {
    const stmt = db.prepare(`SELECT rowid FROM ${quoteIdent(tableName)} LIMIT 0;`);
    stmt.finalize();
    return true;
  } catch {
    return false;
  }
}

function getTableData(
  tableName: string,
  page: number,
  pageSize: number,
  sortColumn?: string | null,
  sortDir: "asc" | "desc" = "asc",
  whereClause = "",
): TableDataPage {
  const db = requireDb();
  const start = performance.now();
  const qTable = quoteIdent(tableName);
  const trimmedWhere = whereClause.trim();
  const whereSql = trimmedWhere ? ` WHERE ${trimmedWhere}` : "";

  const totalRows = Number(queryScalar(db, `SELECT COUNT(*) FROM ${qTable}${whereSql};`) ?? 0);
  const safePageSize = Math.max(1, Math.min(pageSize, 2000));
  const maxPage = Math.max(1, Math.ceil(totalRows / safePageSize));
  const safePage = Math.max(1, Math.min(page, maxPage));
  const offset = (safePage - 1) * safePageSize;

  const hasRowid = tableSupportsRowid(db, tableName);
  const orderSql = sortColumn
    ? ` ORDER BY ${quoteIdent(sortColumn)} ${sortDir === "desc" ? "DESC" : "ASC"}`
    : "";

  const selectSql = hasRowid
    ? `SELECT rowid AS __pwautil_rowid__, * FROM ${qTable}${whereSql}${orderSql} LIMIT ${safePageSize} OFFSET ${offset};`
    : `SELECT * FROM ${qTable}${whereSql}${orderSql} LIMIT ${safePageSize} OFFSET ${offset};`;

  const stmt = db.prepare(selectSql);
  const columns: string[] = [];
  const rowids: (number | string | null)[] = [];
  const rows: CellValue[][] = [];

  try {
    const totalCols = stmt.columnCount;
    const startCol = hasRowid ? 1 : 0;
    for (let i = startCol; i < totalCols; i++) {
      columns.push(stmt.getColumnName(i));
    }

    while (stmt.step()) {
      if (hasRowid) {
        const rid = stmt.get(0);
        if (typeof rid === "bigint") {
          rowids.push(rid <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rid) : rid.toString());
        } else if (typeof rid === "number" || typeof rid === "string") {
          rowids.push(rid);
        } else {
          rowids.push(null);
        }
      } else {
        rowids.push(null);
      }

      const row: CellValue[] = new Array(totalCols - startCol);
      for (let i = startCol; i < totalCols; i++) {
        row[i - startCol] = convertRawValue(stmt.get(i));
      }
      rows.push(row);
    }
  } finally {
    stmt.finalize();
  }

  return {
    tableName,
    columns,
    hasRowid,
    rowids,
    rows,
    totalRows,
    page: safePage,
    pageSize: safePageSize,
    sortColumn: sortColumn ?? null,
    sortDir,
    whereClause: trimmedWhere,
    durationMs: Math.round((performance.now() - start) * 100) / 100,
  };
}

function updateCell(
  tableName: string,
  rowid: number | string,
  columnName: string,
  value: string | number | null,
): { changes: number } {
  const db = requireDb();
  const sql = `UPDATE ${quoteIdent(tableName)} SET ${quoteIdent(columnName)} = ? WHERE rowid = ?;`;
  const stmt = db.prepare(sql);
  try {
    stmt.bind([value, rowid]);
    stmt.step();
    const changes = db.changes();
    if (currentStorageMode === "opfs" && currentOpfsPath) {
      opfsSizeCache.set(currentOpfsPath, queryDbSizeBytes(db));
    }
    return { changes };
  } finally {
    stmt.finalize();
  }
}

function insertRow(
  tableName: string,
  values: Record<string, string | number | null>,
): { changes: number } {
  const db = requireDb();
  const entries = Object.entries(values);
  let sql: string;
  if (entries.length === 0) {
    sql = `INSERT INTO ${quoteIdent(tableName)} DEFAULT VALUES;`;
  } else {
    const cols = entries.map(([k]) => quoteIdent(k)).join(", ");
    const placeholders = entries.map(() => "?").join(", ");
    sql = `INSERT INTO ${quoteIdent(tableName)} (${cols}) VALUES (${placeholders});`;
  }
  const stmt = db.prepare(sql);
  try {
    if (entries.length > 0) {
      stmt.bind(entries.map(([, v]) => v));
    }
    stmt.step();
    const changes = db.changes();
    if (currentStorageMode === "opfs" && currentOpfsPath) {
      opfsSizeCache.set(currentOpfsPath, queryDbSizeBytes(db));
    }
    return { changes };
  } finally {
    stmt.finalize();
  }
}

function deleteRow(tableName: string, rowid: number | string): { changes: number } {
  const db = requireDb();
  const sql = `DELETE FROM ${quoteIdent(tableName)} WHERE rowid = ?;`;
  const stmt = db.prepare(sql);
  try {
    stmt.bind([rowid]);
    stmt.step();
    const changes = db.changes();
    if (currentStorageMode === "opfs" && currentOpfsPath) {
      opfsSizeCache.set(currentOpfsPath, queryDbSizeBytes(db));
    }
    return { changes };
  } finally {
    stmt.finalize();
  }
}

function importRows(params: {
  tableName: string;
  columns: string[];
  rows: (string | number | null)[][];
  createTableSql?: string;
  truncateBefore?: boolean;
  conflictAction?: "ABORT" | "IGNORE" | "REPLACE";
}): ImportRowsResult {
  const db = requireDb();
  const started = performance.now();
  const { tableName, columns, rows, createTableSql, truncateBefore, conflictAction = "ABORT" } = params;

  if (columns.length === 0) {
    throw new Error("No columns selected for CSV import.");
  }

  const qTable = quoteIdent(tableName);
  const colsSql = columns.map((c) => quoteIdent(c)).join(", ");
  const placeholders = columns.map(() => "?").join(", ");
  const verb =
    conflictAction === "IGNORE"
      ? "INSERT OR IGNORE"
      : conflictAction === "REPLACE"
        ? "INSERT OR REPLACE"
        : "INSERT";
  const insertSql = `${verb} INTO ${qTable} (${colsSql}) VALUES (${placeholders});`;

  let insertedRows = 0;
  let skippedRows = 0;

  db.exec("BEGIN TRANSACTION;");
  try {
    if (createTableSql) {
      db.exec(createTableSql);
    } else if (truncateBefore) {
      db.exec(`DELETE FROM ${qTable};`);
    }

    const stmt = db.prepare(insertSql);
    try {
      for (const row of rows) {
        stmt.bind(row);
        stmt.step();
        const ch = db.changes();
        if (ch > 0) {
          insertedRows += 1;
        } else {
          skippedRows += 1;
        }
        stmt.reset(true);
      }
    } finally {
      stmt.finalize();
    }

    db.exec("COMMIT;");
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore rollback errors
    }
    throw err;
  }

  if (currentStorageMode === "opfs" && currentOpfsPath) {
    opfsSizeCache.set(currentOpfsPath, queryDbSizeBytes(db));
  }

  return {
    insertedRows,
    skippedRows,
    durationMs: Math.round((performance.now() - started) * 100) / 100,
  };
}

function exportDb(): { name: string; buffer: ArrayBuffer } {
  const db = requireDb();
  const bytes = sqlite3!.capi.sqlite3_js_db_export(db.pointer!);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return {
    name: currentName || "database.db",
    buffer: copy.buffer,
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    let data: unknown;
    let transfer: Transferable[] = [];

    switch (req.type) {
      case "init":
        data = await initEngine();
        break;
      case "listOpfs":
        data = listOpfsDatabases();
        break;
      case "openFile":
        data = await openFile(req.name, req.data, req.persistToOpfs);
        break;
      case "openOpfs":
        data = await openOpfs(req.opfsPath);
        break;
      case "createMemory":
        data = await createMemoryDb(req.name, req.sample);
        break;
      case "createOpfs":
        data = await createOpfsDb(req.name, req.sample);
        break;
      case "saveMemoryToOpfs":
        data = await saveMemoryToOpfs(req.name);
        break;
      case "deleteOpfs":
        data = await deleteOpfsDb(req.opfsPath);
        break;
      case "closeDb":
        closeCurrentDb();
        data = { closed: true };
        break;
      case "getSchema":
        data = getSchema();
        break;
      case "execSql":
        data = execSql(req.sql, req.maxRows);
        break;
      case "getTableData":
        data = getTableData(
          req.tableName,
          req.page,
          req.pageSize,
          req.sortColumn,
          req.sortDir,
          req.whereClause,
        );
        break;
      case "updateCell":
        data = updateCell(req.tableName, req.rowid, req.columnName, req.value);
        break;
      case "insertRow":
        data = insertRow(req.tableName, req.values);
        break;
      case "deleteRow":
        data = deleteRow(req.tableName, req.rowid);
        break;
      case "importRows":
        data = importRows(req);
        break;
      case "exportDb": {
        const exported = exportDb();
        data = exported;
        transfer = [exported.buffer];
        break;
      }
    }

    const res: WorkerResponse = { id: req.id, ok: true, data };
    self.postMessage(res, transfer);
  } catch (err) {
    const res: WorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(res);
  }
};

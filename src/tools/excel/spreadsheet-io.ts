import type jspreadsheet from "jspreadsheet-ce";
import tabularjs from "tabularjs";
import * as XLSX from "xlsx";
import type { Locale } from "../../lib/i18n/translations";

export type JssWorksheetOptions = jspreadsheet.WorksheetOptions;
export type JssWorksheetInstance = jspreadsheet.WorksheetInstance;
export type JssCellValue = jspreadsheet.CellValue;

export interface SerializedWorksheet {
  worksheetName: string;
  data: JssCellValue[][];
  colWidths: number[];
  style?: Record<string, string>;
  mergeCells?: Record<string, [number, number]>;
  comments?: Record<string, string>;
  minDimensions: [number, number];
}

export interface SerializedWorkbook {
  version: 1;
  activeSheetIndex: number;
  sheets: SerializedWorksheet[];
}

export interface WorkbookPreviewMeta {
  sheetCount: number;
  rows: number;
  cols: number;
  previewText: string;
  approxBytes: number;
}

export const DEFAULT_COLS = 12;
export const DEFAULT_ROWS = 30;
export const DEFAULT_COL_WIDTH = 110;

export function columnIndexToLetter(colIndex: number): string {
  let n = colIndex + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

export function coordsToCellName(x: number, y: number): string {
  return `${columnIndexToLetter(x)}${y + 1}`;
}

export function stripExtension(filename: string): string {
  return filename.replace(/\.(xlsx|xls|csv|tsv|ods|xlsm|xlsb)$/i, "") || "Workbook";
}

export function createBlankWorksheets(): JssWorksheetOptions[] {
  return [
    {
      worksheetName: "Sheet1",
      minDimensions: [DEFAULT_COLS, DEFAULT_ROWS],
      defaultColWidth: DEFAULT_COL_WIDTH,
      defaultColAlign: "left",
      columnSorting: true,
      columnResize: true,
      rowResize: true,
      columnDrag: true,
      rowDrag: true,
      tableOverflow: true,
      tableWidth: "100%",
      tableHeight: "100%",
      search: false,
    },
  ];
}

export function createSampleWorksheets(locale: Locale): JssWorksheetOptions[] {
  if (locale === "zh-CN") {
    return [
      {
        worksheetName: "销售明细",
        data: [
          ["商品名称", "分类", "单价 (¥)", "数量", "小计 (¥)"],
          ["机械键盘", "外设", 399, 4, "=C2*D2"],
          ["无线鼠标", "外设", 189, 6, "=C3*D3"],
          ["27寸 4K 显示器", "显示器", 1899, 2, "=C4*D4"],
          ["USB-C 扩展坞", "配件", 159, 5, "=C5*D5"],
          ["降噪耳机", "音频", 899, 3, "=C6*D6"],
          ["合计", "", "", "=SUM(D2:D6)", "=SUM(E2:E6)"],
          ["平均单价 / 均值", "", "=AVERAGE(C2:C6)", "", "=AVERAGE(E2:E6)"],
        ],
        columns: [
          { title: "A", width: 160, type: "text" },
          { title: "B", width: 100, type: "text" },
          { title: "C", width: 110, type: "text" },
          { title: "D", width: 90, type: "text" },
          { title: "E", width: 120, type: "text" },
        ],
        style: {
          A1: "font-weight: bold;",
          B1: "font-weight: bold;",
          C1: "font-weight: bold;",
          D1: "font-weight: bold;",
          E1: "font-weight: bold;",
          A7: "font-weight: bold;",
          D7: "font-weight: bold;",
          E7: "font-weight: bold;",
        },
        minDimensions: [DEFAULT_COLS, DEFAULT_ROWS],
        defaultColWidth: DEFAULT_COL_WIDTH,
        defaultColAlign: "left",
        columnSorting: true,
        columnResize: true,
        rowResize: true,
        columnDrag: true,
        rowDrag: true,
        tableOverflow: true,
        tableWidth: "100%",
        tableHeight: "100%",
      },
      {
        worksheetName: "月度预算",
        data: [
          ["项目", "预算 (¥)", "实际支出 (¥)", "结余 (¥)"],
          ["云服务与域名", 500, 420, "=B2-C2"],
          ["软件订阅", 800, 760, "=B3-C3"],
          ["办公耗材", 300, 215, "=B4-C4"],
          ["总计", "=SUM(B2:B4)", "=SUM(C2:C4)", "=SUM(D2:D4)"],
        ],
        columns: [
          { title: "A", width: 160, type: "text" },
          { title: "B", width: 120, type: "text" },
          { title: "C", width: 120, type: "text" },
          { title: "D", width: 120, type: "text" },
        ],
        style: {
          A1: "font-weight: bold;",
          B1: "font-weight: bold;",
          C1: "font-weight: bold;",
          D1: "font-weight: bold;",
          A5: "font-weight: bold;",
          B5: "font-weight: bold;",
          C5: "font-weight: bold;",
          D5: "font-weight: bold;",
        },
        minDimensions: [DEFAULT_COLS, DEFAULT_ROWS],
        defaultColWidth: DEFAULT_COL_WIDTH,
        defaultColAlign: "left",
        columnSorting: true,
        columnResize: true,
        rowResize: true,
        columnDrag: true,
        rowDrag: true,
        tableOverflow: true,
        tableWidth: "100%",
        tableHeight: "100%",
      },
    ];
  }

  return [
    {
      worksheetName: "Sales",
      data: [
        ["Item", "Category", "Unit Price", "Qty", "Subtotal"],
        ["Mechanical Keyboard", "Peripherals", 129, 4, "=C2*D2"],
        ["Wireless Mouse", "Peripherals", 59, 6, "=C3*D3"],
        ["27-inch 4K Monitor", "Displays", 399, 2, "=C4*D4"],
        ["USB-C Dock", "Accessories", 49, 5, "=C5*D5"],
        ["ANC Headphones", "Audio", 249, 3, "=C6*D6"],
        ["Total", "", "", "=SUM(D2:D6)", "=SUM(E2:E6)"],
        ["Average", "", "=AVERAGE(C2:C6)", "", "=AVERAGE(E2:E6)"],
      ],
      columns: [
        { title: "A", width: 180, type: "text" },
        { title: "B", width: 120, type: "text" },
        { title: "C", width: 110, type: "text" },
        { title: "D", width: 80, type: "text" },
        { title: "E", width: 110, type: "text" },
      ],
      style: {
        A1: "font-weight: bold;",
        B1: "font-weight: bold;",
        C1: "font-weight: bold;",
        D1: "font-weight: bold;",
        E1: "font-weight: bold;",
        A7: "font-weight: bold;",
        D7: "font-weight: bold;",
        E7: "font-weight: bold;",
      },
      minDimensions: [DEFAULT_COLS, DEFAULT_ROWS],
      defaultColWidth: DEFAULT_COL_WIDTH,
      defaultColAlign: "left",
      columnSorting: true,
      columnResize: true,
      rowResize: true,
      columnDrag: true,
      rowDrag: true,
      tableOverflow: true,
      tableWidth: "100%",
      tableHeight: "100%",
    },
    {
      worksheetName: "Budget",
      data: [
        ["Category", "Budget", "Actual", "Remaining"],
        ["Cloud & Hosting", 500, 420, "=B2-C2"],
        ["Software Licenses", 800, 760, "=B3-C3"],
        ["Office Supplies", 300, 215, "=B4-C4"],
        ["Total", "=SUM(B2:B4)", "=SUM(C2:C4)", "=SUM(D2:D4)"],
      ],
      columns: [
        { title: "A", width: 160, type: "text" },
        { title: "B", width: 110, type: "text" },
        { title: "C", width: 110, type: "text" },
        { title: "D", width: 110, type: "text" },
      ],
      style: {
        A1: "font-weight: bold;",
        B1: "font-weight: bold;",
        C1: "font-weight: bold;",
        D1: "font-weight: bold;",
        A5: "font-weight: bold;",
        B5: "font-weight: bold;",
        C5: "font-weight: bold;",
        D5: "font-weight: bold;",
      },
      minDimensions: [DEFAULT_COLS, DEFAULT_ROWS],
      defaultColWidth: DEFAULT_COL_WIDTH,
      defaultColAlign: "left",
      columnSorting: true,
      columnResize: true,
      rowResize: true,
      columnDrag: true,
      rowDrag: true,
      tableOverflow: true,
      tableWidth: "100%",
      tableHeight: "100%",
    },
  ];
}

function normalizeCellValue(val: unknown): JssCellValue {
  if (val === null || val === undefined) return "";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return val;
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  return String(val);
}

function normalizeTabularStyle(
  wsStyle: Record<string, string | number> | undefined,
  globalStyles: string[] | undefined,
): Record<string, string> | undefined {
  if (!wsStyle) return undefined;
  const result: Record<string, string> = {};
  let hasAny = false;
  for (const [cell, styleVal] of Object.entries(wsStyle)) {
    if (typeof styleVal === "string" && styleVal.trim()) {
      result[cell] = styleVal;
      hasAny = true;
    } else if (typeof styleVal === "number" && globalStyles && globalStyles[styleVal]) {
      result[cell] = globalStyles[styleVal];
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
}

function normalizeMergeCells(
  mergeCells: Record<string, [number, number]> | undefined,
): Record<string, [number, number]> | undefined {
  if (!mergeCells) return undefined;
  const result: Record<string, [number, number]> = {};
  let hasAny = false;
  for (const [cell, span] of Object.entries(mergeCells)) {
    if (Array.isArray(span) && span.length >= 2 && (span[0] > 1 || span[1] > 1)) {
      result[cell] = [Number(span[0]), Number(span[1])];
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
}

function parseWithSheetJsFallback(bytes: Uint8Array): JssWorksheetOptions[] {
  const wb = XLSX.read(bytes, { type: "array", cellFormula: true, cellDates: true });
  const sheets: JssWorksheetOptions[] = [];

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const ref = sheet["!ref"];
    const data: JssCellValue[][] = [];
    let maxCols = 0;

    if (ref) {
      const range = XLSX.utils.decode_range(ref);
      maxCols = range.e.c + 1;
      for (let r = range.s.r; r <= range.e.r; r++) {
        const row: JssCellValue[] = [];
        for (let c = range.s.c; c <= range.e.c; c++) {
          const addr = XLSX.utils.encode_cell({ r, c });
          const cell = sheet[addr];
          if (!cell) {
            row.push("");
          } else if (cell.f) {
            row.push(`=${cell.f}`);
          } else {
            row.push(normalizeCellValue(cell.v));
          }
        }
        data.push(row);
      }
    }

    const mergeCells: Record<string, [number, number]> = {};
    if (sheet["!merges"]) {
      for (const m of sheet["!merges"]) {
        const colspan = m.e.c - m.s.c + 1;
        const rowspan = m.e.r - m.s.r + 1;
        if (colspan > 1 || rowspan > 1) {
          mergeCells[coordsToCellName(m.s.c, m.s.r)] = [colspan, rowspan];
        }
      }
    }

    const colCount = Math.max(maxCols, DEFAULT_COLS);
    const rowCount = Math.max(data.length + 5, DEFAULT_ROWS);
    const columns: jspreadsheet.Column[] = [];
    const sheetCols = sheet["!cols"] ?? [];
    for (let c = 0; c < colCount; c++) {
      const wpx = sheetCols[c]?.wpx;
      const wch = sheetCols[c]?.wch;
      const width = wpx ? Math.min(Math.max(Math.round(wpx), 50), 450) : wch ? Math.min(Math.max(Math.round(wch * 8.5), 50), 450) : DEFAULT_COL_WIDTH;
      columns.push({ title: columnIndexToLetter(c), width, type: "text" });
    }

    sheets.push({
      worksheetName: sheetName || `Sheet${sheets.length + 1}`,
      data,
      columns,
      mergeCells: Object.keys(mergeCells).length > 0 ? mergeCells : undefined,
      minDimensions: [colCount, rowCount],
      defaultColWidth: DEFAULT_COL_WIDTH,
      defaultColAlign: "left",
      columnSorting: true,
      columnResize: true,
      rowResize: true,
      columnDrag: true,
      rowDrag: true,
      tableOverflow: true,
      tableWidth: "100%",
      tableHeight: "100%",
    });
  }

  return sheets.length > 0 ? sheets : createBlankWorksheets();
}

export async function parseSpreadsheetFile(file: File): Promise<JssWorksheetOptions[]> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const extMatch = file.name.toLowerCase().match(/\.([a-z0-9]+)$/);
  const extension = extMatch ? extMatch[1] : undefined;

  try {
    // Use tabularjs as the primary parser to convert .xlsx/.xls/.csv/.tsv/.ods into Jspreadsheet worksheets
    const parsed = await tabularjs(bytes as unknown as Blob, extension ? { extension } : undefined);

    if (parsed && Array.isArray(parsed.worksheets) && parsed.worksheets.length > 0) {
      return parsed.worksheets.map((ws, idx) => {
        const rawData = Array.isArray(ws.data)
          ? ws.data.map((row) => (Array.isArray(row) ? row.map(normalizeCellValue) : []))
          : [];
        const maxDataCols = rawData.reduce((max, row) => Math.max(max, row.length), 0);
        const colCount = Math.max(ws.columns?.length ?? 0, maxDataCols, DEFAULT_COLS);
        const rowCount = Math.max(rawData.length + 5, DEFAULT_ROWS);

        const columns: jspreadsheet.Column[] = [];
        for (let c = 0; c < colCount; c++) {
          const srcCol = ws.columns?.[c];
          const rawWidth = typeof srcCol?.width === "number" && srcCol.width > 0 ? srcCol.width : DEFAULT_COL_WIDTH;
          columns.push({
            title: columnIndexToLetter(c),
            width: Math.min(Math.max(Math.round(rawWidth), 50), 450),
            type: "text",
          });
        }

        const style = normalizeTabularStyle(ws.style, parsed.style);
        const mergeCells = normalizeMergeCells(ws.mergeCells);

        return {
          worksheetName: ws.worksheetName || (extension === "csv" || extension === "tsv" ? stripExtension(file.name).slice(0, 31) : `Sheet${idx + 1}`),
          data: rawData,
          columns,
          rows: ws.rows,
          style,
          mergeCells,
          comments: ws.comments && Object.keys(ws.comments).length > 0 ? ws.comments : undefined,
          minDimensions: [colCount, rowCount],
          defaultColWidth: DEFAULT_COL_WIDTH,
          defaultColAlign: "left",
          columnSorting: true,
          columnResize: true,
          rowResize: true,
          columnDrag: true,
          rowDrag: true,
          tableOverflow: true,
          tableWidth: "100%",
          tableHeight: "100%",
        } satisfies JssWorksheetOptions;
      });
    }
  } catch (err) {
    console.warn("tabularjs parse failed, falling back to SheetJS:", err);
  }

  // Fallback to SheetJS
  return parseWithSheetJsFallback(bytes);
}

function isEmptyCell(val: unknown): boolean {
  return val === "" || val === null || val === undefined;
}

function trimGridBounds(raw: JssCellValue[][], processed: JssCellValue[][]): { maxRow: number; maxCol: number } {
  let maxRow = -1;
  let maxCol = -1;
  const rows = Math.max(raw.length, processed.length);
  for (let r = 0; r < rows; r++) {
    const rawRow = raw[r] ?? [];
    const procRow = processed[r] ?? [];
    const cols = Math.max(rawRow.length, procRow.length);
    for (let c = 0; c < cols; c++) {
      if (!isEmptyCell(rawRow[c]) || !isEmptyCell(procRow[c])) {
        if (r > maxRow) maxRow = r;
        if (c > maxCol) maxCol = c;
      }
    }
  }
  return { maxRow: Math.max(maxRow, 0), maxCol: Math.max(maxCol, 0) };
}

function parseNumericString(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  // Avoid converting leading-zero identifiers like "00123" into numbers
  if (/^0\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return num;
}

function sanitizeSheetName(name: string, usedNames: Set<string>, fallbackIndex: number): string {
  // Excel forbids : \ / ? * [ ] and limits sheet names to 31 characters
  let clean = (name || `Sheet${fallbackIndex + 1}`).replace(/[:\\/?*[\]]/g, "_").trim();
  if (!clean) clean = `Sheet${fallbackIndex + 1}`;
  clean = clean.slice(0, 31);
  let candidate = clean;
  let suffix = 1;
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = `_${suffix++}`;
    candidate = clean.slice(0, 31 - tag.length) + tag;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function worksheetToSheetJs(ws: JssWorksheetInstance): XLSX.WorkSheet {
  const raw = ws.getData(false, false) ?? [];
  const processed = ws.getData(false, true) ?? [];
  const { maxRow, maxCol } = trimGridBounds(raw, processed);

  const sheet: XLSX.WorkSheet = {};
  for (let r = 0; r <= maxRow; r++) {
    const rawRow = raw[r] ?? [];
    const procRow = processed[r] ?? [];
    for (let c = 0; c <= maxCol; c++) {
      const rv = rawRow[c];
      const pv = procRow[c];
      if (isEmptyCell(rv) && isEmptyCell(pv)) continue;

      const addr = XLSX.utils.encode_cell({ r, c });
      if (typeof rv === "string" && rv.startsWith("=")) {
        const formula = rv.slice(1);
        const cellObj: XLSX.CellObject = { t: "s", f: formula };
        if (typeof pv === "number") {
          cellObj.t = "n";
          cellObj.v = pv;
        } else if (typeof pv === "boolean") {
          cellObj.t = "b";
          cellObj.v = pv;
        } else if (typeof pv === "string" && pv !== "") {
          const num = parseNumericString(pv);
          if (num !== null) {
            cellObj.t = "n";
            cellObj.v = num;
          } else {
            cellObj.t = "s";
            cellObj.v = pv;
          }
        }
        sheet[addr] = cellObj;
      } else if (typeof rv === "number") {
        sheet[addr] = { t: "n", v: rv };
      } else if (typeof rv === "boolean") {
        sheet[addr] = { t: "b", v: rv };
      } else if (typeof rv === "string") {
        const num = parseNumericString(rv);
        if (num !== null) {
          sheet[addr] = { t: "n", v: num };
        } else {
          sheet[addr] = { t: "s", v: rv };
        }
      }
    }
  }

  sheet["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxRow, c: maxCol } });

  // Export column widths
  const cols: XLSX.ColInfo[] = [];
  for (let c = 0; c <= maxCol; c++) {
    const w = ws.getWidth(c);
    const px = typeof w === "number" && w > 0 ? w : DEFAULT_COL_WIDTH;
    cols.push({ wpx: px });
  }
  sheet["!cols"] = cols;

  // Export merged cells
  const mergeConfig = (ws.options?.mergeCells ?? {}) as Record<string, [number, number]>;
  const merges: XLSX.Range[] = [];
  for (const [cellName, span] of Object.entries(mergeConfig)) {
    if (!Array.isArray(span) || span.length < 2) continue;
    const [colspan, rowspan] = span;
    if (colspan <= 1 && rowspan <= 1) continue;
    try {
      const start = XLSX.utils.decode_cell(cellName);
      merges.push({
        s: { r: start.r, c: start.c },
        e: { r: start.r + rowspan - 1, c: start.c + colspan - 1 },
      });
    } catch {
      // Ignore malformed cell addresses
    }
  }
  if (merges.length > 0) {
    sheet["!merges"] = merges;
  }

  return sheet;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportWorkbookToXlsx(worksheets: JssWorksheetInstance[], baseName: string): void {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  worksheets.forEach((ws, idx) => {
    const rawName = ws.options?.worksheetName || `Sheet${idx + 1}`;
    const sheetName = sanitizeSheetName(rawName, usedNames, idx);
    const sheet = worksheetToSheetJs(ws);
    XLSX.utils.book_append_sheet(wb, sheet, sheetName);
  });

  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const blob = new Blob([new Uint8Array(out)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const safeBase = stripExtension(baseName.trim() || "Workbook");
  triggerDownload(blob, `${safeBase}.xlsx`);
}

export function exportWorksheetToCsv(ws: JssWorksheetInstance, baseName: string): void {
  const processed = ws.getData(false, true) ?? [];
  const raw = ws.getData(false, false) ?? [];
  const { maxRow, maxCol } = trimGridBounds(raw, processed);

  const aoa: JssCellValue[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const row: JssCellValue[] = [];
    const procRow = processed[r] ?? [];
    for (let c = 0; c <= maxCol; c++) {
      const val = procRow[c];
      row.push(val === null || val === undefined ? "" : val);
    }
    aoa.push(row);
  }

  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  const csv = XLSX.utils.sheet_to_csv(sheet);
  // Prepend UTF-8 BOM so Microsoft Excel detects UTF-8 (including CJK characters) automatically
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const safeBase = stripExtension(baseName.trim() || "Workbook");
  triggerDownload(blob, `${safeBase}.csv`);
}

function compactGridData(raw: JssCellValue[][]): JssCellValue[][] {
  let maxRow = -1;
  for (let r = 0; r < raw.length; r++) {
    const row = raw[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < row.length; c++) {
      if (!isEmptyCell(row[c])) {
        maxRow = r;
        break;
      }
    }
  }
  if (maxRow < 0) return [];
  const result: JssCellValue[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const row = Array.isArray(raw[r]) ? raw[r] : [];
    let lastCol = -1;
    for (let c = row.length - 1; c >= 0; c--) {
      if (!isEmptyCell(row[c])) {
        lastCol = c;
        break;
      }
    }
    const cleanRow: JssCellValue[] = [];
    for (let c = 0; c <= lastCol; c++) {
      cleanRow.push(normalizeCellValue(row[c]));
    }
    result.push(cleanRow);
  }
  return result;
}

export function serializeWorkbook(
  worksheets: JssWorksheetInstance[],
  activeSheetIndex = 0,
): SerializedWorkbook {
  const sheets: SerializedWorksheet[] = worksheets.map((ws, idx) => {
    const raw = ws.getData(false, false) ?? [];
    const maxDataCols = raw.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0);
    const colCount = Math.max(ws.options?.columns?.length ?? 0, maxDataCols, DEFAULT_COLS);
    const rowCount = Math.max(raw.length, DEFAULT_ROWS);

    const colWidths: number[] = [];
    for (let c = 0; c < colCount; c++) {
      let w: unknown;
      try {
        w = ws.getWidth(c);
      } catch {
        w = undefined;
      }
      const num = typeof w === "number" && w > 0 ? Math.round(w) : DEFAULT_COL_WIDTH;
      colWidths.push(Math.min(Math.max(num, 40), 500));
    }

    let style: Record<string, string> | undefined;
    try {
      const rawStyle = ws.getStyle();
      if (rawStyle && typeof rawStyle === "object") {
        const clean: Record<string, string> = {};
        let hasAny = false;
        for (const [k, v] of Object.entries(rawStyle)) {
          if (typeof v === "string" && v.trim()) {
            clean[k] = v;
            hasAny = true;
          }
        }
        if (hasAny) style = clean;
      }
    } catch {
      // ignore
    }

    let mergeCells: Record<string, [number, number]> | undefined;
    try {
      const rawMerge = ws.getMerge() ?? (ws.options?.mergeCells as Record<string, [number, number]> | undefined);
      if (rawMerge && typeof rawMerge === "object" && !Array.isArray(rawMerge)) {
        mergeCells = normalizeMergeCells(rawMerge);
      }
    } catch {
      // ignore
    }

    let comments: Record<string, string> | undefined;
    try {
      const rawComments = ws.getComments();
      if (rawComments && typeof rawComments === "object") {
        const clean: Record<string, string> = {};
        let hasAny = false;
        for (const [k, v] of Object.entries(rawComments)) {
          if (typeof v === "string" && v.trim()) {
            clean[k] = v;
            hasAny = true;
          }
        }
        if (hasAny) comments = clean;
      }
    } catch {
      // ignore
    }

    return {
      worksheetName: ws.options?.worksheetName || `Sheet${idx + 1}`,
      data: compactGridData(raw),
      colWidths,
      style,
      mergeCells,
      comments,
      minDimensions: [colCount, rowCount],
    };
  });

  const safeIndex = Math.min(Math.max(activeSheetIndex, 0), Math.max(sheets.length - 1, 0));
  return {
    version: 1,
    activeSheetIndex: safeIndex,
    sheets: sheets.length > 0 ? sheets : serializeWorksheetOptions(createBlankWorksheets()).sheets,
  };
}

export function serializeWorksheetOptions(
  configs: JssWorksheetOptions[],
  activeSheetIndex = 0,
): SerializedWorkbook {
  const sheets: SerializedWorksheet[] = configs.map((cfg, idx) => {
    const rawData = Array.isArray(cfg.data)
      ? (cfg.data as JssCellValue[][]).map((r) => (Array.isArray(r) ? r.map(normalizeCellValue) : []))
      : [];
    const maxDataCols = rawData.reduce((m, r) => Math.max(m, r.length), 0);
    const minCols = Array.isArray(cfg.minDimensions) ? Number(cfg.minDimensions[0]) || DEFAULT_COLS : DEFAULT_COLS;
    const minRows = Array.isArray(cfg.minDimensions) ? Number(cfg.minDimensions[1]) || DEFAULT_ROWS : DEFAULT_ROWS;
    const colCount = Math.max(cfg.columns?.length ?? 0, maxDataCols, minCols, DEFAULT_COLS);
    const rowCount = Math.max(rawData.length, minRows, DEFAULT_ROWS);

    const colWidths: number[] = [];
    for (let c = 0; c < colCount; c++) {
      const w = cfg.columns?.[c]?.width;
      const num = typeof w === "number" && w > 0 ? Math.round(w) : DEFAULT_COL_WIDTH;
      colWidths.push(Math.min(Math.max(num, 40), 500));
    }

    const style =
      cfg.style && typeof cfg.style === "object"
        ? (Object.fromEntries(
            Object.entries(cfg.style as Record<string, unknown>).filter(
              ([, v]) => typeof v === "string" && v.trim(),
            ),
          ) as Record<string, string>)
        : undefined;

    const mergeCells = normalizeMergeCells(cfg.mergeCells as Record<string, [number, number]> | undefined);
    const comments =
      cfg.comments && typeof cfg.comments === "object" && Object.keys(cfg.comments).length > 0
        ? (cfg.comments as Record<string, string>)
        : undefined;

    return {
      worksheetName: cfg.worksheetName || `Sheet${idx + 1}`,
      data: compactGridData(rawData),
      colWidths,
      style: style && Object.keys(style).length > 0 ? style : undefined,
      mergeCells,
      comments,
      minDimensions: [colCount, rowCount],
    };
  });

  return {
    version: 1,
    activeSheetIndex: Math.min(Math.max(activeSheetIndex, 0), Math.max(sheets.length - 1, 0)),
    sheets,
  };
}

export function deserializeWorkbook(workbook: SerializedWorkbook): JssWorksheetOptions[] {
  if (!workbook || !Array.isArray(workbook.sheets) || workbook.sheets.length === 0) {
    return createBlankWorksheets();
  }
  return workbook.sheets.map((sheet, idx) => {
    const colCount = Math.max(sheet.minDimensions?.[0] ?? DEFAULT_COLS, sheet.colWidths?.length ?? 0, DEFAULT_COLS);
    const rowCount = Math.max(sheet.minDimensions?.[1] ?? DEFAULT_ROWS, sheet.data?.length ?? 0, DEFAULT_ROWS);
    const columns: jspreadsheet.Column[] = [];
    for (let c = 0; c < colCount; c++) {
      const w = sheet.colWidths?.[c];
      columns.push({
        title: columnIndexToLetter(c),
        width: typeof w === "number" && w > 0 ? w : DEFAULT_COL_WIDTH,
        type: "text",
      });
    }
    return {
      worksheetName: sheet.worksheetName || `Sheet${idx + 1}`,
      data: Array.isArray(sheet.data) ? sheet.data.map((r) => [...r]) : [],
      columns,
      style: sheet.style ? { ...sheet.style } : undefined,
      mergeCells: sheet.mergeCells ? { ...sheet.mergeCells } : undefined,
      comments: sheet.comments ? { ...sheet.comments } : undefined,
      minDimensions: [colCount, rowCount],
      defaultColWidth: DEFAULT_COL_WIDTH,
      defaultColAlign: "left",
      columnSorting: true,
      columnResize: true,
      rowResize: true,
      columnDrag: true,
      rowDrag: true,
      tableOverflow: true,
      tableWidth: "100%",
      tableHeight: "100%",
    } satisfies JssWorksheetOptions;
  });
}

export function buildWorkbookPreview(workbook: SerializedWorkbook): WorkbookPreviewMeta {
  const first = workbook.sheets[0];
  const rows = first?.minDimensions?.[1] ?? DEFAULT_ROWS;
  const cols = first?.minDimensions?.[0] ?? DEFAULT_COLS;

  const samples: string[] = [];
  if (first?.data) {
    for (let r = 0; r < first.data.length && samples.length < 8; r++) {
      const row = first.data[r];
      if (!Array.isArray(row)) continue;
      for (let c = 0; c < row.length && samples.length < 8; c++) {
        const v = row[c];
        if (!isEmptyCell(v)) {
          samples.push(String(v).trim());
        }
      }
    }
  }

  let approxBytes = 0;
  try {
    approxBytes = new TextEncoder().encode(JSON.stringify(workbook)).length;
  } catch {
    approxBytes = 0;
  }

  return {
    sheetCount: workbook.sheets.length,
    rows,
    cols,
    previewText: samples.join(" · "),
    approxBytes,
  };
}

export function getJssDictionary(locale: Locale): Record<string, string> {
  if (locale === "zh-CN") {
    return {
      "Insert a new column before": "在左侧插入列",
      "Insert a new column after": "在右侧插入列",
      "Delete selected columns": "删除选中列",
      "Rename this column": "重命名列",
      "Order ascending": "升序排列",
      "Order descending": "降序排列",
      "Insert a new row before": "在上方插入行",
      "Insert a new row after": "在下方插入行",
      "Delete selected rows": "删除选中行",
      "Edit comments": "编辑批注",
      "Add comments": "添加批注",
      "Comments": "批注",
      "Clear comments": "清除批注",
      "Copy": "复制",
      "Paste": "粘贴",
      "Save as": "另存为 CSV",
      "About": "关于",
      "Are you sure?": "确定执行此操作吗？",
      "Rename this worksheet": "重命名工作表",
      "Delete this worksheet": "删除工作表",
      "Show": "显示",
      "Search": "搜索",
      "entries": "条",
      "Column name": "列名",
      "No records found": "未找到匹配记录",
      "Showing page {0} of {1} entries": "第 {0} / {1} 页",
    };
  }
  return {
    "Insert a new column before": "Insert a new column before",
    "Insert a new column after": "Insert a new column after",
    "Delete selected columns": "Delete selected columns",
    "Rename this column": "Rename this column",
    "Order ascending": "Order ascending",
    "Order descending": "Order descending",
    "Insert a new row before": "Insert a new row before",
    "Insert a new row after": "Insert a new row after",
    "Delete selected rows": "Delete selected rows",
    "Edit comments": "Edit comments",
    "Add comments": "Add comments",
    "Comments": "Comments",
    "Clear comments": "Clear comments",
    "Copy": "Copy",
    "Paste": "Paste",
    "Save as": "Save as CSV",
    "About": "About",
    "Are you sure?": "Are you sure?",
    "Rename this worksheet": "Rename this worksheet",
    "Delete this worksheet": "Delete this worksheet",
    "Show": "Show",
    "Search": "Search",
    "entries": "entries",
    "Column name": "Column name",
    "No records found": "No records found",
    "Showing page {0} of {1} entries": "Showing page {0} of {1} entries",
  };
}

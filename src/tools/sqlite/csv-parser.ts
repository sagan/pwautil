export type CsvDelimiter = "auto" | "," | ";" | "\t";

export interface ParsedCsv {
  delimiter: "," | ";" | "\t";
  rows: string[][];
}

export function detectDelimiter(sample: string): "," | ";" | "\t" {
  const firstLines = sample.split(/\r?\n/).slice(0, 5).filter((l) => l.trim().length > 0);
  const text = firstLines.join("\n");
  const counts: Record<"," | ";" | "\t", number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes && (ch === "," || ch === ";" || ch === "\t")) {
      counts[ch] += 1;
    }
  }
  if (counts["\t"] > counts[","] && counts["\t"] >= counts[";"]) return "\t";
  if (counts[";"] > counts[","]) return ";";
  return ",";
}

/**
 * RFC 4180 compliant CSV parser supporting quoted newlines, escaped quotes (""),
 * UTF-8 BOM, CRLF/LF, and configurable delimiters.
 */
export function parseCsv(rawText: string, delimiterOption: CsvDelimiter = "auto"): ParsedCsv {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const delimiter = delimiterOption === "auto" ? detectDelimiter(text) : delimiterOption;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const len = text.length;
  for (let i = 0; i < len; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && i + 1 < len && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      field = "";
      // Skip completely empty trailing/blank lines
      if (row.length > 1 || row[0] !== "") {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  // Push last field/row if non-empty
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") {
      rows.push(row);
    }
  }

  return { delimiter, rows };
}

export function sanitizeIdentifier(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  const cleaned = trimmed
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fff]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return fallback;
  return /^\d/.test(cleaned) ? `_${cleaned}` : cleaned;
}

export function sanitizeColumnName(raw: string, index: number): string {
  const trimmed = raw.trim();
  if (!trimmed) return `col_${index + 1}`;
  return trimmed;
}

export function inferColumnTypes(dataRows: string[][], colCount: number): string[] {
  const sample = dataRows.slice(0, 200);
  const types: string[] = [];

  for (let c = 0; c < colCount; c++) {
    let sawNonEmpty = false;
    let allInt = true;
    let allReal = true;

    for (const row of sample) {
      const val = (row[c] ?? "").trim();
      if (val === "") continue;
      sawNonEmpty = true;
      if (!/^[+-]?\d+$/.test(val)) {
        allInt = false;
      }
      if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(val)) {
        allReal = false;
        break;
      }
    }

    if (!sawNonEmpty) {
      types.push("TEXT");
    } else if (allInt) {
      types.push("INTEGER");
    } else if (allReal) {
      types.push("REAL");
    } else {
      types.push("TEXT");
    }
  }

  return types;
}

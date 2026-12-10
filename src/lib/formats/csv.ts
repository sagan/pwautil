import type { ParseResult, StringifyOptions, StringifyResult } from './types';

type CsvDelimiter = ',' | ';' | '\t';

export function detectCsvDelimiter(input: string): CsvDelimiter {
  const lines = input.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 5);
  if (lines.length === 0) return ',';

  const candidates: CsvDelimiter[] = [',', ';', '\t'];
  let best: CsvDelimiter = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = lines.map((line) => countDelimiterOutsideQuotes(line, delim));
    const first = counts[0];
    if (first === 0) continue;
    const consistent = counts.every((c) => c === first);
    const score = (consistent ? 100 : 0) + first;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

function countDelimiterOutsideQuotes(line: string, delim: string): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delim) {
      count++;
    }
  }
  return count;
}

function inferCsvScalar(raw: string, wasQuoted: boolean): unknown {
  if (wasQuoted) return raw;
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return raw;
}

interface RawCell {
  value: string;
  quoted: boolean;
}

export function parseCsv(input: string, explicitDelimiter?: CsvDelimiter): ParseResult {
  const clean = input.replace(/^\uFEFF/, '');
  if (!clean.trim()) {
    return { ok: false, error: 'Empty CSV input' };
  }

  const delimiter = explicitDelimiter ?? detectCsvDelimiter(clean);
  const rows: RawCell[][] = [];
  let currentRow: RawCell[] = [];
  let field = '';
  let inQuotes = false;
  let wasQuoted = false;
  let fieldStarted = false;
  let quoteStartLine = 1;
  let quoteStartCol = 1;
  let line = 1;
  let col = 1;

  const pushField = () => {
    currentRow.push({ value: field, quoted: wasQuoted });
    field = '';
    wasQuoted = false;
    fieldStarted = false;
  };

  const pushRow = () => {
    pushField();
    rows.push(currentRow);
    currentRow = [];
  };

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          field += '"';
          i++;
          col += 2;
        } else {
          inQuotes = false;
          col++;
          // Check that only delimiter, CR, LF, or EOF follows closing quote
          let j = i + 1;
          while (j < clean.length && (clean[j] === ' ' || clean[j] === '\t') && delimiter !== '\t') {
            j++;
          }
          if (
            j < clean.length &&
            clean[j] !== delimiter &&
            clean[j] !== '\n' &&
            clean[j] !== '\r'
          ) {
            return {
              ok: false,
              error: `Unexpected character '${clean[j]}' after closing quote`,
              line,
              column: col,
            };
          }
        }
      } else {
        field += ch;
        if (ch === '\n') {
          line++;
          col = 1;
        } else {
          col++;
        }
      }
      continue;
    }

    // Not inside quotes
    if (ch === '"') {
      if (fieldStarted && field.trim() !== '') {
        return {
          ok: false,
          error: 'Unexpected quote inside unquoted field',
          line,
          column: col,
        };
      }
      field = '';
      inQuotes = true;
      wasQuoted = true;
      fieldStarted = true;
      quoteStartLine = line;
      quoteStartCol = col;
      col++;
    } else if (ch === delimiter) {
      pushField();
      col++;
    } else if (ch === '\r') {
      if (next === '\n') {
        i++;
      }
      pushRow();
      line++;
      col = 1;
    } else if (ch === '\n') {
      pushRow();
      line++;
      col = 1;
    } else {
      field += ch;
      fieldStarted = true;
      col++;
    }
  }

  if (inQuotes) {
    return {
      ok: false,
      error: 'Unclosed quoted field',
      line: quoteStartLine,
      column: quoteStartCol,
    };
  }

  if (fieldStarted || currentRow.length > 0) {
    pushRow();
  }

  // Filter trailing completely empty row caused by final newline
  while (
    rows.length > 0 &&
    rows[rows.length - 1].length === 1 &&
    !rows[rows.length - 1][0].quoted &&
    rows[rows.length - 1][0].value.trim() === ''
  ) {
    rows.pop();
  }

  if (rows.length === 0) {
    return { ok: false, error: 'Empty CSV input' };
  }

  const warnings: string[] = [];
  const rawHeaders = rows[0];
  const seenHeaders = new Map<string, number>();
  const headers = rawHeaders.map((cell, idx) => {
    let h = cell.value.trim();
    if (!h) {
      h = `column_${idx + 1}`;
      warnings.push(`Empty header at column ${idx + 1} renamed to "${h}"`);
    }
    const count = seenHeaders.get(h) ?? 0;
    seenHeaders.set(h, count + 1);
    if (count > 0) {
      const unique = `${h}_${count + 1}`;
      warnings.push(`Duplicate header "${h}" renamed to "${unique}"`);
      return unique;
    }
    return h;
  });

  if (rows.length === 1) {
    warnings.push('CSV contains only a header row and no data rows');
    return { ok: true, data: [], warnings };
  }

  const result: Record<string, unknown>[] = [];
  let mismatchWarned = false;

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length !== headers.length && !mismatchWarned) {
      warnings.push(
        `Row ${r + 1} has ${row.length} columns (expected ${headers.length}); padded/extended best-effort`
      );
      mismatchWarned = true;
    }
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const cell = row[c];
      obj[headers[c]] = cell ? inferCsvScalar(cell.value, cell.quoted) : null;
    }
    for (let c = headers.length; c < row.length; c++) {
      obj[`extra_${c + 1}`] = inferCsvScalar(row[c].value, row[c].quoted);
    }
    result.push(obj);
  }

  return { ok: true, data: result, warnings };
}

function flattenObject(
  obj: Record<string, unknown>,
  prefix = '',
  out: Record<string, unknown> = {},
  stats = { flattened: false }
): { flat: Record<string, unknown>; flattened: boolean } {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      stats.flattened = true;
      flattenObject(v as Record<string, unknown>, key, out, stats);
    } else if (Array.isArray(v)) {
      stats.flattened = true;
      out[key] = JSON.stringify(v);
    } else if (v instanceof Date) {
      out[key] = v.toISOString();
    } else {
      out[key] = v;
    }
  }
  return { flat: out, flattened: stats.flattened };
}

function findBestArrayForCsv(data: unknown): { rows: unknown[]; unwrappedKey?: string } | null {
  if (Array.isArray(data)) {
    return { rows: data };
  }
  if (data !== null && typeof data === 'object') {
    const entries = Object.entries(data as Record<string, unknown>);
    if (entries.length === 1) {
      const [key, val] = entries[0];
      if (Array.isArray(val)) {
        return { rows: val, unwrappedKey: key };
      }
      if (val !== null && typeof val === 'object') {
        const inner = findBestArrayForCsv(val);
        if (inner) {
          return {
            rows: inner.rows,
            unwrappedKey: inner.unwrappedKey ? `${key}.${inner.unwrappedKey}` : key,
          };
        }
      }
    }
  }
  return null;
}

function escapeCsvCell(value: unknown, delimiter: string): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (
    str.includes(delimiter) ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r')
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function stringifyCsv(data: unknown, options: StringifyOptions): StringifyResult {
  const delimiter = options.csvDelimiter ?? ',';
  const warnings: string[] = [];

  let rows: Record<string, unknown>[] = [];
  const extracted = findBestArrayForCsv(data);

  if (extracted) {
    if (extracted.unwrappedKey) {
      warnings.push(`Unwrapped "${extracted.unwrappedKey}" array for CSV table`);
    }
    if (extracted.rows.length === 0) {
      return { output: '', warnings: [...warnings, 'Empty array produced empty CSV'] };
    }
    let anyFlattened = false;
    for (const item of extracted.rows) {
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        const { flat, flattened } = flattenObject(item as Record<string, unknown>);
        if (flattened) anyFlattened = true;
        rows.push(flat);
      } else {
        rows.push({ value: item });
      }
    }
    if (anyFlattened) {
      warnings.push('Nested objects/arrays were flattened or JSON-encoded for CSV');
    }
  } else if (data !== null && typeof data === 'object') {
    const { flat, flattened } = flattenObject(data as Record<string, unknown>);
    if (flattened) {
      warnings.push('Nested objects/arrays were flattened or JSON-encoded for CSV');
    }
    warnings.push('Single object converted to a 1-row CSV table');
    rows = [flat];
  } else {
    rows = [{ value: data }];
  }

  const headerSet = new Set<string>();
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      headerSet.add(k);
    }
  }
  const headers = Array.from(headerSet);
  if (options.sortKeys) {
    headers.sort((a, b) => a.localeCompare(b));
  }

  const lines: string[] = [];
  lines.push(headers.map((h) => escapeCsvCell(h, delimiter)).join(delimiter));
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h], delimiter)).join(delimiter));
  }

  return {
    output: lines.join('\n'),
    warnings,
  };
}

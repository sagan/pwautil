import { getLineColFromOffset, type ParseResult, type StringifyOptions, type StringifyResult } from './types';

export function parseJson(input: string): ParseResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty JSON input' };
  }
  try {
    const data = JSON.parse(trimmed);
    return { ok: true, data };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    let line: number | undefined;
    let column: number | undefined;

    const lineColMatch = message.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (lineColMatch) {
      line = Number(lineColMatch[1]);
      column = Number(lineColMatch[2]);
    } else {
      const posMatch = message.match(/position\s+(\d+)/i);
      if (posMatch) {
        const lc = getLineColFromOffset(trimmed, Number(posMatch[1]));
        line = lc.line;
        column = lc.column;
      }
    }
    return { ok: false, error: message, line, column };
  }
}

export function stringifyJson(data: unknown, options: StringifyOptions): StringifyResult {
  const space =
    options.mode === 'minify'
      ? undefined
      : options.indent === 'tab'
        ? '\t'
        : Number(options.indent) || 2;
  const output = JSON.stringify(data, null, space) ?? 'null';
  return { output, warnings: [] };
}

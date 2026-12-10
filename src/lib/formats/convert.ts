import { parseCsv, stringifyCsv } from './csv';
import { detectFormat } from './detect';
import { parseJson, stringifyJson } from './json';
import { parseToml, stringifyToml } from './toml';
import {
  sortObjectDeep,
  type DataFormat,
  type InputFormatOption,
  type ParseResult,
  type StringifyOptions,
  type StringifyResult,
} from './types';
import { parseXml, stringifyXml } from './xml';
import { parseYaml, stringifyYaml } from './yaml';

export function parseByFormat(input: string, format: DataFormat): ParseResult {
  switch (format) {
    case 'json':
      return parseJson(input);
    case 'yaml':
      return parseYaml(input);
    case 'toml':
      return parseToml(input);
    case 'xml':
      return parseXml(input);
    case 'csv':
      return parseCsv(input);
  }
}

export function stringifyByFormat(
  data: unknown,
  format: DataFormat,
  options: StringifyOptions
): StringifyResult {
  const prepared = options.sortKeys ? sortObjectDeep(data) : data;
  switch (format) {
    case 'json':
      return stringifyJson(prepared, options);
    case 'yaml':
      return stringifyYaml(prepared, options);
    case 'toml':
      return stringifyToml(prepared, options);
    case 'xml':
      return stringifyXml(prepared, options);
    case 'csv':
      return stringifyCsv(prepared, options);
  }
}

export interface DataStats {
  keys: number;
  maxDepth: number;
  rows?: number;
}

export function analyzeData(val: unknown, depth = 0): DataStats {
  if (Array.isArray(val)) {
    let keys = 0;
    let maxDepth = depth + 1;
    for (const item of val) {
      const sub = analyzeData(item, depth + 1);
      keys += sub.keys;
      if (sub.maxDepth > maxDepth) maxDepth = sub.maxDepth;
    }
    return {
      keys,
      maxDepth,
      rows: depth === 0 ? val.length : undefined,
    };
  }
  if (val !== null && typeof val === 'object' && !(val instanceof Date)) {
    const entries = Object.entries(val as Record<string, unknown>);
    let keys = entries.length;
    let maxDepth = depth + 1;
    for (const [, v] of entries) {
      const sub = analyzeData(v, depth + 1);
      keys += sub.keys;
      if (sub.maxDepth > maxDepth) maxDepth = sub.maxDepth;
    }
    return { keys, maxDepth };
  }
  return { keys: 0, maxDepth: depth };
}

export interface ConvertPipelineResult {
  detectedFormat: DataFormat | null;
  effectiveInputFormat: DataFormat | null;
  targetFormat: DataFormat;
  parsedData: unknown;
  output: string;
  error: string;
  errorLine?: number;
  errorColumn?: number;
  warnings: string[];
  stats: DataStats | null;
}

export function convertData(
  input: string,
  inputFormat: InputFormatOption,
  targetFormat: DataFormat,
  options: StringifyOptions
): ConvertPipelineResult {
  if (!input.trim()) {
    return {
      detectedFormat: null,
      effectiveInputFormat: null,
      targetFormat,
      parsedData: undefined,
      output: '',
      error: '',
      warnings: [],
      stats: null,
    };
  }

  const detected = inputFormat === 'auto' ? detectFormat(input) : null;
  const effectiveInputFormat = inputFormat === 'auto' ? (detected ?? 'json') : inputFormat;

  const parsed = parseByFormat(input, effectiveInputFormat);
  if (!parsed.ok) {
    return {
      detectedFormat: detected,
      effectiveInputFormat,
      targetFormat,
      parsedData: undefined,
      output: '',
      error: parsed.error || 'Syntax error',
      errorLine: parsed.line,
      errorColumn: parsed.column,
      warnings: parsed.warnings ?? [],
      stats: null,
    };
  }

  try {
    const serialized = stringifyByFormat(parsed.data, targetFormat, options);
    const warnings = [...(parsed.warnings ?? []), ...serialized.warnings];
    const stats = analyzeData(options.sortKeys ? sortObjectDeep(parsed.data) : parsed.data);

    return {
      detectedFormat: detected,
      effectiveInputFormat,
      targetFormat,
      parsedData: options.sortKeys ? sortObjectDeep(parsed.data) : parsed.data,
      output: serialized.output,
      error: '',
      warnings,
      stats,
    };
  } catch (e) {
    return {
      detectedFormat: detected,
      effectiveInputFormat,
      targetFormat,
      parsedData: undefined,
      output: '',
      error: e instanceof Error ? e.message : String(e),
      warnings: parsed.warnings ?? [],
      stats: null,
    };
  }
}

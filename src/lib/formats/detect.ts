import { parseCsv } from './csv';
import { parseJson } from './json';
import { parseToml } from './toml';
import type { DataFormat } from './types';
import { parseXml } from './xml';
import { parseYaml } from './yaml';

const TOML_HEADER_RE = /^\s*\[\[?[A-Za-z0-9_."'-]+(?:\s*\.\s*[A-Za-z0-9_."'-]+)*\]\]?\s*(?:#.*)?$/m;
const TOML_KV_RE = /^\s*(?:[A-Za-z0-9_-]+|"[^"]+"|'[^']+')\s*=\s*.+$/m;
const YAML_KV_RE = /^\s*(?:[A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:(?:\s|$)/m;
const YAML_LIST_RE = /^\s*-\s+.+$/m;

export function detectFormat(input: string): DataFormat {
  const trimmed = input.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return 'json';

  // 1. XML
  if (trimmed.startsWith('<')) {
    if (
      /^<\?xml\b/i.test(trimmed) ||
      /^<!DOCTYPE\b/i.test(trimmed) ||
      /^<!--/.test(trimmed) ||
      /^<[A-Za-z_:]/.test(trimmed)
    ) {
      return 'xml';
    }
    if (parseXml(trimmed).ok) return 'xml';
  }

  // 2. TOML table header at start or anywhere (check before JSON `[`)
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  if (/^\s*\[\[?[^,\]]+\]\]?\s*(?:#.*)?$/.test(firstLine) && TOML_KV_RE.test(trimmed)) {
    return 'toml';
  }

  // 3. JSON (starts with { or [)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    if (parseJson(trimmed).ok) return 'json';
    // Check if it looks like JSON (quoted keys or JSON-like syntax) vs YAML flow
    if (/"[^"]*"\s*:/.test(trimmed) || trimmed.startsWith('{') || trimmed.startsWith('[')) {
      // Could be broken JSON or YAML flow; if YAML flow parses without quotes, prefer YAML
      if (!/"/.test(trimmed) && parseYaml(trimmed).ok) {
        return 'yaml';
      }
      return 'json';
    }
  }

  // 4. YAML explicit document marker
  if (/^---\s*(?:#.*)?$/m.test(firstLine)) {
    return 'yaml';
  }

  // 5. TOML key = value or [section]
  if (TOML_HEADER_RE.test(trimmed) || (TOML_KV_RE.test(trimmed) && !YAML_KV_RE.test(trimmed))) {
    if (parseToml(trimmed).ok) return 'toml';
    if (TOML_KV_RE.test(trimmed)) return 'toml';
  }

  // 6. YAML key: value or - list
  if (YAML_KV_RE.test(trimmed) || YAML_LIST_RE.test(trimmed)) {
    return 'yaml';
  }

  // 7. CSV (consistent delimiter across lines, or header + rows)
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length >= 2) {
    for (const delim of [',', ';', '\t'] as const) {
      if (lines[0].includes(delim) && lines[1].includes(delim)) {
        if (parseCsv(trimmed, delim).ok) return 'csv';
      }
    }
  } else if (lines.length === 1 && (lines[0].includes(',') || lines[0].includes(';'))) {
    if (parseCsv(trimmed).ok) return 'csv';
  }

  // 8. Final fallback checks
  if (parseJson(trimmed).ok) return 'json';
  if (parseToml(trimmed).ok) return 'toml';
  if (parseYaml(trimmed).ok) return 'yaml';

  return 'json';
}

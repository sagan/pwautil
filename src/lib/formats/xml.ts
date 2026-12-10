import { getIndentString, getLineColFromOffset, type ParseResult, type StringifyOptions, type StringifyResult } from './types';

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  textParts: string[];
}

class XmlParseError extends Error {
  line: number;
  column: number;
  constructor(message: string, line: number, column: number) {
    super(message);
    this.line = line;
    this.column = column;
  }
}

function decodeXmlEntities(str: string): string {
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        if (entity.startsWith('#x')) {
          const cp = parseInt(entity.slice(2), 16);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
        }
        if (entity.startsWith('#')) {
          const cp = parseInt(entity.slice(1), 10);
          return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
        }
        return full;
    }
  });
}

function inferXmlTextScalar(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return raw;
}

function xmlNodeToJs(node: XmlNode): unknown {
  const hasAttrs = Object.keys(node.attrs).length > 0;
  const text = node.textParts.join('').trim();

  if (node.children.length === 0) {
    if (!hasAttrs) {
      return text === '' ? null : inferXmlTextScalar(text);
    }
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node.attrs)) {
      obj[`@_${k}`] = v;
    }
    if (text !== '') {
      obj['#text'] = inferXmlTextScalar(text);
    }
    return obj;
  }

  const obj: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node.attrs)) {
    obj[`@_${k}`] = v;
  }
  if (text !== '') {
    obj['#text'] = inferXmlTextScalar(text);
  }

  const grouped = new Map<string, unknown[]>();
  for (const child of node.children) {
    const val = xmlNodeToJs(child);
    const arr = grouped.get(child.tag);
    if (arr) {
      arr.push(val);
    } else {
      grouped.set(child.tag, [val]);
    }
  }

  for (const [tag, arr] of grouped.entries()) {
    obj[tag] = arr.length === 1 ? arr[0] : arr;
  }
  return obj;
}

export function parseXml(input: string): ParseResult {
  const src = input.replace(/^\uFEFF/, '');
  if (!src.trim()) {
    return { ok: false, error: 'Empty XML input' };
  }

  let pos = 0;
  const len = src.length;

  const fail = (msg: string, offset = pos): never => {
    const lc = getLineColFromOffset(src, offset);
    throw new XmlParseError(msg, lc.line, lc.column);
  };

  const skipWs = () => {
    while (pos < len && /\s/.test(src[pos])) pos++;
  };

  const readName = (): string => {
    const start = pos;
    if (pos >= len || !/[A-Za-z_:]/.test(src[pos])) {
      fail('Expected valid XML name', pos);
    }
    pos++;
    while (pos < len && /[A-Za-z0-9._:-]/.test(src[pos])) {
      pos++;
    }
    return src.slice(start, pos);
  };

  const skipMisc = () => {
    while (pos < len) {
      skipWs();
      if (src.startsWith('<!--', pos)) {
        const end = src.indexOf('-->', pos + 4);
        if (end === -1) fail('Unclosed XML comment', pos);
        pos = end + 3;
      } else if (src.startsWith('<?', pos)) {
        const end = src.indexOf('?>', pos + 2);
        if (end === -1) fail('Unclosed processing instruction', pos);
        pos = end + 2;
      } else if (src.startsWith('<!DOCTYPE', pos)) {
        pos += 9;
        let depth = 1;
        let quote: string | null = null;
        while (pos < len && depth > 0) {
          const ch = src[pos++];
          if (quote) {
            if (ch === quote) quote = null;
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === '<' || ch === '[') {
            depth++;
          } else if (ch === '>' || ch === ']') {
            depth--;
          }
        }
        if (depth > 0) fail('Unclosed DOCTYPE declaration', pos);
      } else {
        break;
      }
    }
  };

  const parseElement = (): XmlNode => {
    const openOffset = pos;
    pos++; // skip '<'
    const tag = readName();
    const attrs: Record<string, string> = {};

    while (pos < len) {
      const beforeWs = pos;
      skipWs();
      if (src.startsWith('/>', pos)) {
        pos += 2;
        return { tag, attrs, children: [], textParts: [] };
      }
      if (src[pos] === '>') {
        pos++;
        break;
      }
      if (pos === beforeWs) {
        fail(`Unexpected character '${src[pos]}' in tag <${tag}>`, pos);
      }
      const attrName = readName();
      skipWs();
      if (src[pos] !== '=') {
        fail(`Expected '=' after attribute "${attrName}"`, pos);
      }
      pos++;
      skipWs();
      const quote = src[pos];
      if (quote !== '"' && quote !== "'") {
        fail(`Expected quote for attribute "${attrName}" value`, pos);
      }
      const valStart = pos;
      pos++;
      const closeQuote = src.indexOf(quote, pos);
      if (closeQuote === -1) {
        fail(`Unclosed attribute "${attrName}"`, valStart);
      }
      const rawVal = src.slice(pos, closeQuote);
      if (rawVal.includes('<')) {
        fail(`Unescaped '<' in attribute "${attrName}"`, pos + rawVal.indexOf('<'));
      }
      if (Object.prototype.hasOwnProperty.call(attrs, attrName)) {
        fail(`Duplicate attribute "${attrName}" on <${tag}>`, valStart);
      }
      attrs[attrName] = decodeXmlEntities(rawVal);
      pos = closeQuote + 1;
    }

    if (pos > len) {
      fail(`Unclosed start tag <${tag}>`, openOffset);
    }

    const children: XmlNode[] = [];
    const textParts: string[] = [];

    while (pos < len) {
      if (src.startsWith('</', pos)) {
        const closePos = pos;
        pos += 2;
        const closeTag = readName();
        skipWs();
        if (src[pos] !== '>') {
          fail(`Expected '>' after closing tag </${closeTag}`, pos);
        }
        pos++;
        if (closeTag !== tag) {
          fail(`Mismatched closing tag </${closeTag}>, expected </${tag}>`, closePos);
        }
        return { tag, attrs, children, textParts };
      } else if (src.startsWith('<!--', pos)) {
        const end = src.indexOf('-->', pos + 4);
        if (end === -1) fail('Unclosed XML comment', pos);
        pos = end + 3;
      } else if (src.startsWith('<![CDATA[', pos)) {
        const end = src.indexOf(']]>', pos + 9);
        if (end === -1) fail('Unclosed CDATA section', pos);
        textParts.push(src.slice(pos + 9, end));
        pos = end + 3;
      } else if (src.startsWith('<?', pos)) {
        const end = src.indexOf('?>', pos + 2);
        if (end === -1) fail('Unclosed processing instruction', pos);
        pos = end + 2;
      } else if (src[pos] === '<') {
        children.push(parseElement());
      } else {
        const nextLt = src.indexOf('<', pos);
        const chunk = nextLt === -1 ? src.slice(pos) : src.slice(pos, nextLt);
        textParts.push(decodeXmlEntities(chunk));
        pos = nextLt === -1 ? len : nextLt;
      }
    }

    return fail(`Unclosed tag <${tag}>`, openOffset);
  };

  try {
    skipMisc();
    if (pos >= len || src[pos] !== '<') {
      fail('Expected root XML element', pos);
    }
    const root = parseElement();
    skipMisc();
    if (pos < len) {
      fail('Unexpected content after root XML element (multiple roots not allowed)', pos);
    }
    return {
      ok: true,
      data: { [root.tag]: xmlNodeToJs(root) },
    };
  } catch (e) {
    if (e instanceof XmlParseError) {
      return { ok: false, error: e.message, line: e.line, column: e.column };
    }
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function escapeXmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(str: string): string {
  return escapeXmlText(str)
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeTagName(name: string, state: { sanitized: boolean }): string {
  let clean = name.replace(/[^A-Za-z0-9._:-]/g, '_');
  if (!clean || !/^[A-Za-z_:]/.test(clean)) {
    clean = `_${clean}`;
  }
  if (clean !== name) {
    state.sanitized = true;
  }
  return clean;
}

function renderXmlElement(
  tagName: string,
  value: unknown,
  depth: number,
  indentStr: string,
  minify: boolean,
  state: { sanitized: boolean }
): string {
  const tag = sanitizeTagName(tagName, state);
  const pad = minify ? '' : indentStr.repeat(depth);
  const nl = minify ? '' : '\n';

  if (value === null || value === undefined) {
    return `${pad}<${tag} />`;
  }

  if (typeof value !== 'object' || value instanceof Date) {
    const text = value instanceof Date ? value.toISOString() : String(value);
    if (text === '') {
      return `${pad}<${tag} />`;
    }
    return `${pad}<${tag}>${escapeXmlText(text)}</${tag}>`;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return `${pad}<${tag} />`;
    }
    const inner = value
      .map((item) => renderXmlElement('item', item, depth + 1, indentStr, minify, state))
      .join(nl);
    return `${pad}<${tag}>${nl}${inner}${nl}${pad}</${tag}>`;
  }

  const obj = value as Record<string, unknown>;
  const attrs: string[] = [];
  const childEntries: [string, unknown][] = [];
  let textContent: unknown = undefined;

  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('@_') && k.length > 2) {
      const attrName = sanitizeTagName(k.slice(2), state);
      attrs.push(`${attrName}="${escapeXmlAttr(String(v ?? ''))}"`);
    } else if (k === '#text') {
      textContent = v;
    } else {
      childEntries.push([k, v]);
    }
  }

  const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';

  if (childEntries.length === 0) {
    if (textContent === undefined || textContent === null || textContent === '') {
      return `${pad}<${tag}${attrStr} />`;
    }
    return `${pad}<${tag}${attrStr}>${escapeXmlText(String(textContent))}</${tag}>`;
  }

  const childBlocks: string[] = [];
  if (textContent !== undefined && textContent !== null && String(textContent) !== '') {
    childBlocks.push(`${minify ? '' : indentStr.repeat(depth + 1)}${escapeXmlText(String(textContent))}`);
  }

  for (const [k, v] of childEntries) {
    if (Array.isArray(v)) {
      if (v.length === 0) {
        childBlocks.push(`${minify ? '' : indentStr.repeat(depth + 1)}<${sanitizeTagName(k, state)} />`);
      } else {
        for (const item of v) {
          childBlocks.push(renderXmlElement(k, item, depth + 1, indentStr, minify, state));
        }
      }
    } else {
      childBlocks.push(renderXmlElement(k, v, depth + 1, indentStr, minify, state));
    }
  }

  return `${pad}<${tag}${attrStr}>${nl}${childBlocks.join(nl)}${nl}${pad}</${tag}>`;
}

export function stringifyXml(data: unknown, options: StringifyOptions): StringifyResult {
  const minify = options.mode === 'minify';
  const indentStr = getIndentString(options.indent);
  const warnings: string[] = [];
  const state = { sanitized: false };

  let rootTag = options.xmlRootName || 'root';
  let rootValue: unknown = data;

  if (
    data !== null &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    !(data instanceof Date)
  ) {
    const keys = Object.keys(data as Record<string, unknown>).filter((k) => !k.startsWith('@_') && k !== '#text');
    if (keys.length === 1 && !Array.isArray((data as Record<string, unknown>)[keys[0]])) {
      rootTag = keys[0];
      rootValue = (data as Record<string, unknown>)[rootTag];
    } else {
      warnings.push(`Wrapped object in <${rootTag}> root element for valid XML`);
    }
  } else {
    warnings.push(`Wrapped ${Array.isArray(data) ? 'array' : 'value'} in <${rootTag}> root element for valid XML`);
  }

  const body = renderXmlElement(rootTag, rootValue, 0, indentStr, minify, state);
  if (state.sanitized) {
    warnings.push('Invalid XML tag/attribute characters were replaced with "_"');
  }

  const decl = minify ? '<?xml version="1.0" encoding="UTF-8"?>' : '<?xml version="1.0" encoding="UTF-8"?>\n';
  return {
    output: decl + body,
    warnings,
  };
}

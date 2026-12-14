import type { HttpMethod, HttpRequestSpec, KeyValueItem, OutputFormat } from "./types";
import { createDefaultSpec, createEmptyItem } from "./types";

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

/**
 * Build the full URL including enabled query parameters and API Key (if in query).
 */
export function buildFinalUrl(spec: HttpRequestSpec): string {
  const raw = spec.url.trim();
  if (!raw) return "";

  const extraParams: [string, string][] = [];
  for (const item of spec.queryParams) {
    if (item.enabled && item.key.trim() !== "") {
      extraParams.push([item.key.trim(), item.value]);
    }
  }
  if (spec.auth.type === "apikey" && spec.auth.apiKeyIn === "query" && spec.auth.apiKeyName.trim()) {
    extraParams.push([spec.auth.apiKeyName.trim(), spec.auth.apiKeyValue]);
  }

  if (extraParams.length === 0) return raw;

  try {
    const parsed = new URL(raw);
    for (const [k, v] of extraParams) {
      parsed.searchParams.append(k, v);
    }
    return parsed.toString();
  } catch {
    // Fallback for partial/template URLs (e.g. localhost:3000/api or {{host}}/users)
    const hashIdx = raw.indexOf("#");
    const basePart = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    const hashPart = hashIdx >= 0 ? raw.slice(hashIdx) : "";
    const qs = extraParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const sep = !basePart.includes("?") ? "?" : basePart.endsWith("?") || basePart.endsWith("&") ? "" : "&";
    return `${basePart}${sep}${qs}${hashPart}`;
  }
}

/**
 * Extract inline ?query=params from URL string into structured KeyValueItems.
 */
export function extractQueryFromUrl(rawUrl: string): { baseUrl: string; params: KeyValueItem[] } | null {
  const trimmed = rawUrl.trim();
  const qIdx = trimmed.indexOf("?");
  if (qIdx < 0) return null;

  const hashIdx = trimmed.indexOf("#", qIdx);
  const base = trimmed.slice(0, qIdx) + (hashIdx >= 0 ? trimmed.slice(hashIdx) : "");
  const queryStr = hashIdx >= 0 ? trimmed.slice(qIdx + 1, hashIdx) : trimmed.slice(qIdx + 1);
  if (!queryStr) return { baseUrl: base, params: [] };

  const sp = new URLSearchParams(queryStr);
  const params: KeyValueItem[] = [];
  sp.forEach((value, key) => {
    const item = createEmptyItem();
    item.key = key;
    item.value = value;
    params.push(item);
  });
  return { baseUrl: base, params };
}

interface ResolvedRequest {
  url: string;
  method: HttpMethod;
  headers: { key: string; value: string }[];
  cookies: { name: string; value: string }[];
  cookieHeader: string;
  contentType: string | null;
}

export function resolveRequest(spec: HttpRequestSpec): ResolvedRequest {
  const url = buildFinalUrl(spec);
  const headers: { key: string; value: string }[] = [];
  const hasHeader = (name: string) =>
    headers.some((h) => h.key.toLowerCase() === name.toLowerCase());

  for (const h of spec.headers) {
    if (h.enabled && h.key.trim() !== "") {
      headers.push({ key: h.key.trim(), value: h.value });
    }
  }

  // Auth header injection (if not manually overridden)
  if (spec.auth.type === "bearer" && spec.auth.bearerToken.trim()) {
    if (!hasHeader("authorization")) {
      headers.push({ key: "Authorization", value: `Bearer ${spec.auth.bearerToken.trim()}` });
    }
  } else if (spec.auth.type === "basic" && (spec.auth.basicUsername || spec.auth.basicPassword)) {
    if (!hasHeader("authorization")) {
      const encoded = toBase64Utf8(`${spec.auth.basicUsername}:${spec.auth.basicPassword}`);
      headers.push({ key: "Authorization", value: `Basic ${encoded}` });
    }
  } else if (spec.auth.type === "apikey" && spec.auth.apiKeyIn === "header" && spec.auth.apiKeyName.trim()) {
    const keyName = spec.auth.apiKeyName.trim();
    if (!hasHeader(keyName)) {
      headers.push({ key: keyName, value: spec.auth.apiKeyValue });
    }
  }

  // Auto Content-Type when body is active and Content-Type is not manually set
  if (spec.bodyType === "json" && !hasHeader("content-type")) {
    headers.push({ key: "Content-Type", value: "application/json" });
  } else if (spec.bodyType === "form-urlencoded" && !hasHeader("content-type")) {
    headers.push({ key: "Content-Type", value: "application/x-www-form-urlencoded" });
  } else if (spec.bodyType === "raw" && spec.rawContentType && !hasHeader("content-type")) {
    headers.push({ key: "Content-Type", value: spec.rawContentType });
  }

  // Cookies
  const cookies: { name: string; value: string }[] = [];
  for (const c of spec.cookies) {
    if (c.enabled && c.key.trim() !== "") {
      cookies.push({ name: c.key.trim(), value: c.value });
    }
  }
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const ctHeader = headers.find((h) => h.key.toLowerCase() === "content-type");

  return {
    url,
    method: spec.method,
    headers,
    cookies,
    cookieHeader,
    contentType: ctHeader ? ctHeader.value : null,
  };
}

/**
 * Escape a string for wrapping in "" double quotes so it works in both
 * Linux/macOS bash/zsh and Windows cmd.exe / PowerShell.
 */
function escapeCurlDoubleQuoted(str: string): string {
  return str.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function quoteCurl(str: string): string {
  return `"${escapeCurlDoubleQuoted(str)}"`;
}

function compactSingleLineBody(raw: string, isJson: boolean): string {
  if (isJson) {
    try {
      return JSON.stringify(JSON.parse(raw));
    } catch {
      // Fallback if user is mid-edit or has invalid JSON
    }
  }
  return raw.replace(/\r?\n/g, " ");
}

/**
 * Generate a single-line cross-platform (Linux + Windows) curl command using "" quotes.
 */
export function generateCurl(spec: HttpRequestSpec): string {
  const res = resolveRequest(spec);
  if (!res.url) return "";

  const parts: string[] = ["curl"];

  if (spec.options.followRedirects) parts.push("-L");
  if (spec.options.insecure) parts.push("-k");
  if (spec.options.compressed) parts.push("--compressed");
  if (spec.options.timeout > 0) parts.push(`--max-time ${Math.floor(spec.options.timeout)}`);

  const hasBody = spec.bodyType !== "none";
  if (res.method !== "GET" || hasBody) {
    parts.push(`-X ${res.method}`);
  }

  parts.push(quoteCurl(res.url));

  for (const h of res.headers) {
    parts.push(`-H ${quoteCurl(`${h.key}: ${h.value}`)}`);
  }

  if (res.cookieHeader) {
    parts.push(`-H ${quoteCurl(`Cookie: ${res.cookieHeader}`)}`);
  }

  if (spec.bodyType === "json" && spec.jsonBody.trim() !== "") {
    const body = compactSingleLineBody(spec.jsonBody, true);
    parts.push(`--data-raw ${quoteCurl(body)}`);
  } else if (spec.bodyType === "raw" && spec.rawBody !== "") {
    const body = compactSingleLineBody(spec.rawBody, false);
    parts.push(`--data-raw ${quoteCurl(body)}`);
  } else if (spec.bodyType === "form-urlencoded") {
    for (const f of spec.formParams) {
      if (f.enabled && f.key.trim() !== "") {
        parts.push(`--data-urlencode ${quoteCurl(`${f.key.trim()}=${f.value}`)}`);
      }
    }
  } else if (spec.bodyType === "multipart") {
    for (const f of spec.multipartParams) {
      if (f.enabled && f.key.trim() !== "") {
        if (f.fieldType === "file") {
          const filePath = f.value.trim() || "path/to/file";
          parts.push(`-F ${quoteCurl(`${f.key.trim()}=@${filePath}`)}`);
        } else {
          parts.push(`-F ${quoteCurl(`${f.key.trim()}=${f.value}`)}`);
        }
      }
    }
  }

  return parts.join(" ");
}

function escapePsDouble(str: string): string {
  return str.replace(/`/g, "``").replace(/"/g, '`"').replace(/\$/g, "`$");
}

function quotePsDouble(str: string): string {
  return `"${escapePsDouble(str)}"`;
}

function formatPsBody(str: string): string {
  if (str.includes("\n") || str.includes("\r")) {
    const normalized = str.replace(/\r\n/g, "\n");
    // Here-string is safe unless a line is literally "'@"
    if (!/^\s*'@/m.test(normalized)) {
      return `@'\n${normalized}\n'@`;
    }
  }
  return `'${str.replace(/'/g, "''")}'`;
}

/**
 * Generate PowerShell Invoke-WebRequest command (Chrome DevTools style).
 */
export function generatePowerShell(spec: HttpRequestSpec): string {
  const res = resolveRequest(spec);
  if (!res.url) return "";

  const lines: string[] = [];
  let useWebSession = false;

  if (res.cookies.length > 0) {
    let cookieHost = "";
    try {
      cookieHost = new URL(res.url).hostname;
    } catch {
      cookieHost = "";
    }
    if (cookieHost) {
      useWebSession = true;
      lines.push("$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession");
      for (const c of res.cookies) {
        lines.push(
          `$session.Cookies.Add((New-Object System.Net.Cookie(${quotePsDouble(c.name)}, ${quotePsDouble(c.value)}, "/", ${quotePsDouble(cookieHost)})))`,
        );
      }
    }
  }

  const cmdArgs: string[] = [`Invoke-WebRequest -UseBasicParsing -Uri ${quotePsDouble(res.url)}`];

  if (res.method !== "GET") {
    cmdArgs.push(`-Method ${quotePsDouble(res.method)}`);
  }

  if (useWebSession) {
    cmdArgs.push("-WebSession $session");
  }

  if (!spec.options.followRedirects) {
    cmdArgs.push("-MaximumRedirection 0");
  }
  if (spec.options.insecure) {
    cmdArgs.push("-SkipCertificateCheck");
  }
  if (spec.options.timeout > 0) {
    cmdArgs.push(`-TimeoutSec ${Math.floor(spec.options.timeout)}`);
  }

  const psHeaders = res.headers.filter((h) => h.key.toLowerCase() !== "content-type");
  if (!useWebSession && res.cookieHeader) {
    psHeaders.push({ key: "Cookie", value: res.cookieHeader });
  }

  if (psHeaders.length > 0) {
    const headerLines = psHeaders.map((h) => `  ${quotePsDouble(h.key)} = ${quotePsDouble(h.value)}`);
    cmdArgs.push(`-Headers @{\n${headerLines.join("\n")}\n}`);
  }

  if (res.contentType && spec.bodyType !== "multipart") {
    cmdArgs.push(`-ContentType ${quotePsDouble(res.contentType)}`);
  }

  if (spec.bodyType === "json" && spec.jsonBody.trim() !== "") {
    cmdArgs.push(`-Body ${formatPsBody(spec.jsonBody)}`);
  } else if (spec.bodyType === "raw" && spec.rawBody !== "") {
    cmdArgs.push(`-Body ${formatPsBody(spec.rawBody)}`);
  } else if (spec.bodyType === "form-urlencoded") {
    const active = spec.formParams.filter((f) => f.enabled && f.key.trim() !== "");
    if (active.length > 0) {
      const formLines = active.map((f) => `  ${quotePsDouble(f.key.trim())} = ${quotePsDouble(f.value)}`);
      cmdArgs.push(`-Body @{\n${formLines.join("\n")}\n}`);
    }
  } else if (spec.bodyType === "multipart") {
    const active = spec.multipartParams.filter((f) => f.enabled && f.key.trim() !== "");
    if (active.length > 0) {
      const formLines = active.map((f) => {
        if (f.fieldType === "file") {
          const filePath = f.value.trim() || "path/to/file";
          return `  ${quotePsDouble(f.key.trim())} = Get-Item -Path ${quotePsDouble(filePath)}`;
        }
        return `  ${quotePsDouble(f.key.trim())} = ${quotePsDouble(f.value)}`;
      });
      cmdArgs.push(`-Form @{\n${formLines.join("\n")}\n}`);
    }
  }

  lines.push(cmdArgs.join(" `\n"));
  return lines.join("\n");
}

/**
 * Generate JavaScript fetch() call (Chrome DevTools style).
 */
export function generateFetch(spec: HttpRequestSpec): string {
  const res = resolveRequest(spec);
  if (!res.url) return "";

  const preLines: string[] = [];
  const initProps: string[] = [];

  initProps.push(`  method: ${JSON.stringify(res.method)}`);

  const headersObj: Record<string, string> = {};
  for (const h of res.headers) {
    // Let browser/fetch set multipart boundary automatically
    if (spec.bodyType === "multipart" && h.key.toLowerCase() === "content-type") continue;
    headersObj[h.key] = h.value;
  }
  if (res.cookieHeader) {
    headersObj["Cookie"] = headersObj["Cookie"] ? `${headersObj["Cookie"]}; ${res.cookieHeader}` : res.cookieHeader;
  }

  if (Object.keys(headersObj).length > 0) {
    const formattedHeaders = JSON.stringify(headersObj, null, 2)
      .split("\n")
      .map((line, i) => (i === 0 ? line : `  ${line}`))
      .join("\n");
    initProps.push(`  headers: ${formattedHeaders}`);
  }

  if (spec.bodyType === "json" && spec.jsonBody.trim() !== "") {
    try {
      const parsed = JSON.parse(spec.jsonBody);
      const formatted = JSON.stringify(parsed, null, 2)
        .split("\n")
        .map((line, i) => (i === 0 ? line : `  ${line}`))
        .join("\n");
      initProps.push(`  body: JSON.stringify(${formatted})`);
    } catch {
      initProps.push(`  body: ${JSON.stringify(spec.jsonBody)}`);
    }
  } else if (spec.bodyType === "raw" && spec.rawBody !== "") {
    initProps.push(`  body: ${JSON.stringify(spec.rawBody)}`);
  } else if (spec.bodyType === "form-urlencoded") {
    const active = spec.formParams.filter((f) => f.enabled && f.key.trim() !== "");
    if (active.length > 0) {
      const entries = active.map((f) => `    [${JSON.stringify(f.key.trim())}, ${JSON.stringify(f.value)}]`);
      initProps.push(`  body: new URLSearchParams([\n${entries.join(",\n")}\n  ])`);
    }
  } else if (spec.bodyType === "multipart") {
    const active = spec.multipartParams.filter((f) => f.enabled && f.key.trim() !== "");
    if (active.length > 0) {
      preLines.push("const formData = new FormData();");
      for (const f of active) {
        if (f.fieldType === "file") {
          preLines.push(
            `// formData.append(${JSON.stringify(f.key.trim())}, fileInput.files[0]); // ${f.value.trim() || "path/to/file"}`,
          );
        } else {
          preLines.push(`formData.append(${JSON.stringify(f.key.trim())}, ${JSON.stringify(f.value)});`);
        }
      }
      preLines.push("");
      initProps.push("  body: formData");
    }
  }

  if (!spec.options.followRedirects) {
    initProps.push('  redirect: "manual"');
  }

  const fetchCall = `fetch(${JSON.stringify(res.url)}, {\n${initProps.join(",\n")}\n});`;
  return preLines.length > 0 ? `${preLines.join("\n")}${fetchCall}` : fetchCall;
}

export function generateOutput(spec: HttpRequestSpec, format: OutputFormat): string {
  switch (format) {
    case "curl":
      return generateCurl(spec);
    case "powershell":
      return generatePowerShell(spec);
    case "fetch":
      return generateFetch(spec);
  }
}

/**
 * Tokenize a shell command string (supports single quotes, double quotes, backslash escapes,
 * and line continuations \ or ^).
 */
function tokenizeShell(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, " ").replace(/\^\r?\n/g, " ");
  const tokens: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  let hasToken = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (inDouble) {
      if (ch === "\\" && i + 1 < normalized.length) {
        const next = normalized[i + 1];
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
          i++;
          hasToken = true;
          continue;
        }
      }
      if (ch === '"') {
        inDouble = false;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      hasToken = true;
    } else if (ch === '"') {
      inDouble = true;
      hasToken = true;
    } else if (ch === "\\" && i + 1 < normalized.length) {
      current += normalized[++i];
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
    } else {
      current += ch;
      hasToken = true;
    }
  }

  if (hasToken) tokens.push(current);
  return tokens;
}

const VALID_METHODS = new Set<HttpMethod>(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

/**
 * Parse a cURL command into an HttpRequestSpec.
 */
export function parseCurlCommand(raw: string): { ok: true; spec: HttpRequestSpec } | { ok: false; error: string } {
  const tokens = tokenizeShell(raw.trim());
  if (tokens.length === 0) {
    return { ok: false, error: "Empty command" };
  }

  let idx = 0;
  if (tokens[0].toLowerCase() === "curl" || tokens[0].toLowerCase() === "curl.exe") {
    idx = 1;
  }

  const spec = createDefaultSpec();
  spec.url = "";
  spec.queryParams = [];
  spec.headers = [];
  spec.cookies = [];
  spec.formParams = [];
  spec.multipartParams = [];
  spec.jsonBody = "";
  spec.rawBody = "";
  spec.bodyType = "none";
  spec.options.followRedirects = false;

  let explicitMethod: HttpMethod | null = null;
  const dataChunks: string[] = [];
  const urlencodedChunks: string[] = [];

  while (idx < tokens.length) {
    const tok = tokens[idx];

    if (tok === "-X" || tok === "--request") {
      const m = (tokens[++idx] || "").toUpperCase() as HttpMethod;
      if (VALID_METHODS.has(m)) explicitMethod = m;
    } else if (tok.startsWith("-X") && tok.length > 2) {
      const m = tok.slice(2).toUpperCase() as HttpMethod;
      if (VALID_METHODS.has(m)) explicitMethod = m;
    } else if (tok === "-H" || tok === "--header") {
      const header = tokens[++idx] || "";
      const colonIdx = header.indexOf(":");
      if (colonIdx > 0) {
        const key = header.slice(0, colonIdx).trim();
        const value = header.slice(colonIdx + 1).trim();
        if (key.toLowerCase() === "cookie") {
          for (const pair of value.split(";")) {
            const eq = pair.indexOf("=");
            if (eq > 0) {
              const item = createEmptyItem();
              item.key = pair.slice(0, eq).trim();
              item.value = pair.slice(eq + 1).trim();
              spec.cookies.push(item);
            }
          }
        } else if (key.toLowerCase() === "authorization" && value.toLowerCase().startsWith("bearer ")) {
          spec.auth.type = "bearer";
          spec.auth.bearerToken = value.slice(7).trim();
        } else {
          const item = createEmptyItem();
          item.key = key;
          item.value = value;
          spec.headers.push(item);
        }
      }
    } else if (tok === "-b" || tok === "--cookie") {
      const cookieStr = tokens[++idx] || "";
      for (const pair of cookieStr.split(";")) {
        const eq = pair.indexOf("=");
        if (eq > 0) {
          const item = createEmptyItem();
          item.key = pair.slice(0, eq).trim();
          item.value = pair.slice(eq + 1).trim();
          spec.cookies.push(item);
        }
      }
    } else if (tok === "-u" || tok === "--user") {
      const creds = tokens[++idx] || "";
      const colon = creds.indexOf(":");
      spec.auth.type = "basic";
      if (colon >= 0) {
        spec.auth.basicUsername = creds.slice(0, colon);
        spec.auth.basicPassword = creds.slice(colon + 1);
      } else {
        spec.auth.basicUsername = creds;
      }
    } else if (tok === "-A" || tok === "--user-agent") {
      const ua = tokens[++idx] || "";
      const item = createEmptyItem();
      item.key = "User-Agent";
      item.value = ua;
      spec.headers.push(item);
    } else if (tok === "-d" || tok === "--data" || tok === "--data-raw" || tok === "--data-binary") {
      dataChunks.push(tokens[++idx] || "");
    } else if (tok === "--data-urlencode") {
      urlencodedChunks.push(tokens[++idx] || "");
    } else if (tok === "-F" || tok === "--form") {
      const formStr = tokens[++idx] || "";
      const eq = formStr.indexOf("=");
      if (eq > 0) {
        const key = formStr.slice(0, eq).trim();
        const val = formStr.slice(eq + 1);
        if (val.startsWith("@")) {
          const item = createEmptyItem("file");
          item.key = key;
          item.value = val.slice(1);
          spec.multipartParams.push(item);
        } else {
          const item = createEmptyItem("text");
          item.key = key;
          item.value = val;
          spec.multipartParams.push(item);
        }
      }
    } else if (tok === "-L" || tok === "--location") {
      spec.options.followRedirects = true;
    } else if (tok === "-k" || tok === "--insecure") {
      spec.options.insecure = true;
    } else if (tok === "--compressed") {
      spec.options.compressed = true;
    } else if (tok === "--max-time" || tok === "-m") {
      const n = Number(tokens[++idx]);
      if (Number.isFinite(n) && n > 0) spec.options.timeout = n;
    } else if (tok === "--url") {
      spec.url = tokens[++idx] || "";
    } else if (!tok.startsWith("-") && !spec.url) {
      spec.url = tok;
    }

    idx++;
  }

  if (!spec.url) {
    return { ok: false, error: "No URL found in cURL command" };
  }

  // Extract query params from URL if present
  const extracted = extractQueryFromUrl(spec.url);
  if (extracted && extracted.params.length > 0) {
    spec.url = extracted.baseUrl;
    spec.queryParams = extracted.params;
  }

  // Resolve body
  if (spec.multipartParams.length > 0) {
    spec.bodyType = "multipart";
  } else if (urlencodedChunks.length > 0) {
    spec.bodyType = "form-urlencoded";
    for (const chunk of urlencodedChunks) {
      const eq = chunk.indexOf("=");
      const item = createEmptyItem();
      if (eq >= 0) {
        item.key = chunk.slice(0, eq);
        item.value = chunk.slice(eq + 1);
      } else {
        item.key = chunk;
      }
      spec.formParams.push(item);
    }
  } else if (dataChunks.length > 0) {
    const joined = dataChunks.join("&");
    const ct = spec.headers.find((h) => h.key.toLowerCase() === "content-type")?.value.toLowerCase() || "";
    if (ct.includes("application/x-www-form-urlencoded")) {
      spec.bodyType = "form-urlencoded";
      const sp = new URLSearchParams(joined);
      sp.forEach((v, k) => {
        const item = createEmptyItem();
        item.key = k;
        item.value = v;
        spec.formParams.push(item);
      });
    } else {
      let parsedJson: unknown = null;
      let isJson = false;
      try {
        parsedJson = JSON.parse(joined);
        isJson = typeof parsedJson === "object" && parsedJson !== null;
      } catch {
        isJson = false;
      }
      if (ct.includes("json") || isJson) {
        spec.bodyType = "json";
        spec.jsonBody = isJson ? JSON.stringify(parsedJson, null, 2) : joined;
      } else {
        spec.bodyType = "raw";
        spec.rawBody = joined;
        if (ct) spec.rawContentType = ct.split(";")[0].trim();
      }
    }
  }

  spec.method = explicitMethod ?? (spec.bodyType !== "none" ? "POST" : "GET");
  return { ok: true, spec };
}

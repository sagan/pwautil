export type JsonSchemaDraft = "2020-12" | "2019-09" | "draft-07" | "draft-04";

export type RequiredMode = "all" | "non-null" | "none";

export type AdditionalPropertiesMode = "unset" | "false" | "true";

export type ArrayItemsMode = "merge" | "tuple" | "first";

export interface SchemaGeneratorOptions {
  draft: JsonSchemaDraft;
  title?: string;
  description?: string;
  requiredMode: RequiredMode;
  additionalProperties: AdditionalPropertiesMode;
  arrayItemsMode: ArrayItemsMode;
  detectFormat: boolean;
  inferInteger: boolean;
  includeExamples: boolean;
  includeDefault: boolean;
}

export interface SchemaStats {
  properties: number;
  maxDepth: number;
  detectedFormats: string[];
}

export type JsonSchemaNode = Record<string, unknown>;

export const DRAFT_URIS: Record<JsonSchemaDraft, string> = {
  "2020-12": "https://json-schema.org/draft/2020-12/schema",
  "2019-09": "https://json-schema.org/draft/2019-09/schema",
  "draft-07": "http://json-schema.org/draft-07/schema#",
  "draft-04": "http://json-schema.org/draft-04/schema#",
};

export const DEFAULT_SCHEMA_OPTIONS: SchemaGeneratorOptions = {
  draft: "2020-12",
  title: "",
  description: "",
  requiredMode: "all",
  additionalProperties: "unset",
  arrayItemsMode: "merge",
  detectFormat: true,
  inferInteger: true,
  includeExamples: false,
  includeDefault: false,
};

const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ISO_TIME_RE =
  /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]([01]\d|2[0-3]):?[0-5]\d)?$/i;
const ISO_DATETIME_RE =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[T ]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]([01]\d|2[0-3]):?[0-5]\d)$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_RE =
  /^(([0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|([0-9a-f]{1,4}:){1,7}:|([0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|([0-9a-f]{1,4}:){1,5}(:[0-9a-f]{1,4}){1,2}|([0-9a-f]{1,4}:){1,4}(:[0-9a-f]{1,4}){1,3}|([0-9a-f]{1,4}:){1,3}(:[0-9a-f]{1,4}){1,4}|([0-9a-f]{1,4}:){1,2}(:[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:((:[0-9a-f]{1,4}){1,6})|:((:[0-9a-f]{1,4}){1,7}|:))$/i;

function isValidCalendarDate(dateStr: string): boolean {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function detectStringFormat(value: string, draft: JsonSchemaDraft): string | undefined {
  if (!value || value.length > 512) return undefined;

  if (ISO_DATETIME_RE.test(value)) {
    const datePart = value.slice(0, 10);
    if (isValidCalendarDate(datePart)) return "date-time";
  }

  if (ISO_DATE_RE.test(value) && isValidCalendarDate(value)) {
    return draft === "draft-04" ? undefined : "date";
  }

  if (ISO_TIME_RE.test(value)) {
    return draft === "draft-04" ? undefined : "time";
  }

  if (UUID_RE.test(value)) {
    return draft === "draft-04" ? undefined : "uuid";
  }

  if (EMAIL_RE.test(value) && !value.includes("..")) {
    return "email";
  }

  const ipv4Match = IPV4_RE.exec(value);
  if (ipv4Match) {
    const valid = ipv4Match.slice(1).every((oct) => {
      const n = Number(oct);
      return n >= 0 && n <= 255 && String(n) === oct;
    });
    if (valid) return "ipv4";
  }

  if (value.includes(":") && IPV6_RE.test(value)) {
    return "ipv6";
  }

  if (/^(https?|ftp|wss?):\/\/[^\s/$.?#].[^\s]*$/i.test(value)) {
    try {
      new URL(value);
      return "uri";
    } catch {
      // not a valid URL
    }
  }

  return undefined;
}

function getTypeList(schema: JsonSchemaNode): string[] {
  const t = schema.type;
  if (typeof t === "string") return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === "string");
  return [];
}

function isSimplePrimitiveSchema(schema: JsonSchemaNode): boolean {
  if ("anyOf" in schema || "oneOf" in schema || "allOf" in schema) return false;
  const types = getTypeList(schema);
  if (types.length === 0) return false;
  return types.every((t) => t === "string" || t === "number" || t === "integer" || t === "boolean" || t === "null");
}

function normalizeTypes(types: Set<string>): string | string[] {
  if (types.has("number") && types.has("integer")) {
    types.delete("integer");
  }
  const order = ["string", "number", "integer", "boolean", "object", "array", "null"];
  const sorted = [...types].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  return sorted.length === 1 ? sorted[0] : sorted;
}

function mergeSchemas(schemas: JsonSchemaNode[], options: SchemaGeneratorOptions): JsonSchemaNode {
  if (schemas.length === 0) return {};
  if (schemas.length === 1) return schemas[0];

  // Expand any existing anyOf branches
  const flat: JsonSchemaNode[] = [];
  for (const s of schemas) {
    if (Array.isArray(s.anyOf)) {
      for (const sub of s.anyOf) {
        if (sub && typeof sub === "object") flat.push(sub as JsonSchemaNode);
      }
    } else {
      flat.push(s);
    }
  }

  // Case 1: All are objects
  if (flat.every((s) => s.type === "object" && !("anyOf" in s))) {
    return mergeObjectSchemas(flat, options);
  }

  // Case 2: All are arrays
  if (flat.every((s) => s.type === "array" && !("anyOf" in s))) {
    return mergeArraySchemas(flat, options);
  }

  // Case 3: All are simple primitives (including null)
  if (flat.every((s) => isSimplePrimitiveSchema(s))) {
    const types = new Set<string>();
    const stringFormats = new Set<string | undefined>();
    const examples: unknown[] = [];

    for (const s of flat) {
      for (const t of getTypeList(s)) {
        types.add(t);
        if (t === "string") {
          stringFormats.add(typeof s.format === "string" ? s.format : undefined);
        }
      }
      if (Array.isArray(s.examples)) {
        for (const ex of s.examples) {
          if (examples.length < 3 && !examples.some((e) => Object.is(e, ex))) {
            examples.push(ex);
          }
        }
      }
    }

    const merged: JsonSchemaNode = { type: normalizeTypes(types) };
    if (types.size === 1 && types.has("string") && stringFormats.size === 1) {
      const onlyFmt = [...stringFormats][0];
      if (onlyFmt) merged.format = onlyFmt;
    }
    if (options.includeExamples && options.draft !== "draft-04" && examples.length > 0) {
      merged.examples = examples;
    }
    return merged;
  }

  // Case 4: Mixed types — group objects together, arrays together, primitives together
  const objectGroup: JsonSchemaNode[] = [];
  const arrayGroup: JsonSchemaNode[] = [];
  const primitiveGroup: JsonSchemaNode[] = [];
  const otherGroup: JsonSchemaNode[] = [];

  for (const s of flat) {
    if (s.type === "object") objectGroup.push(s);
    else if (s.type === "array") arrayGroup.push(s);
    else if (isSimplePrimitiveSchema(s)) primitiveGroup.push(s);
    else otherGroup.push(s);
  }

  const branches: JsonSchemaNode[] = [];
  if (objectGroup.length > 0) branches.push(mergeObjectSchemas(objectGroup, options));
  if (arrayGroup.length > 0) branches.push(mergeArraySchemas(arrayGroup, options));
  if (primitiveGroup.length > 0) branches.push(mergeSchemas(primitiveGroup, options));
  for (const o of otherGroup) branches.push(o);

  // Deduplicate identical serialized branches
  const seen = new Set<string>();
  const uniqueBranches: JsonSchemaNode[] = [];
  for (const b of branches) {
    const key = JSON.stringify(b);
    if (!seen.has(key)) {
      seen.add(key);
      uniqueBranches.push(b);
    }
  }

  if (uniqueBranches.length === 1) return uniqueBranches[0];
  return { anyOf: uniqueBranches };
}

function mergeObjectSchemas(schemas: JsonSchemaNode[], options: SchemaGeneratorOptions): JsonSchemaNode {
  const propMap = new Map<string, JsonSchemaNode[]>();
  const keyPresence = new Map<string, number>();
  const requiredPresence = new Map<string, number>();
  const keyOrder: string[] = [];

  for (const s of schemas) {
    const props = (s.properties ?? {}) as Record<string, JsonSchemaNode>;
    const reqSet = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);

    for (const [k, v] of Object.entries(props)) {
      if (!propMap.has(k)) {
        propMap.set(k, []);
        keyOrder.push(k);
      }
      propMap.get(k)!.push(v);
      keyPresence.set(k, (keyPresence.get(k) ?? 0) + 1);
      if (reqSet.has(k)) {
        requiredPresence.set(k, (requiredPresence.get(k) ?? 0) + 1);
      }
    }
  }

  const mergedProps: Record<string, JsonSchemaNode> = {};
  const required: string[] = [];

  for (const k of keyOrder) {
    const variants = propMap.get(k)!;
    mergedProps[k] = mergeSchemas(variants, options);

    if (options.requiredMode !== "none") {
      const presentInAll = (keyPresence.get(k) ?? 0) === schemas.length;
      const reqInAll = (requiredPresence.get(k) ?? 0) === schemas.length;
      if (presentInAll && reqInAll) {
        required.push(k);
      }
    }
  }

  const result: JsonSchemaNode = { type: "object" };
  if (keyOrder.length > 0) {
    result.properties = mergedProps;
  }
  if (required.length > 0) {
    result.required = required;
  }
  if (options.additionalProperties === "false") {
    result.additionalProperties = false;
  } else if (options.additionalProperties === "true") {
    result.additionalProperties = true;
  }
  return result;
}

function mergeArraySchemas(schemas: JsonSchemaNode[], options: SchemaGeneratorOptions): JsonSchemaNode {
  const itemSchemas: JsonSchemaNode[] = [];
  for (const s of schemas) {
    if (s.items && typeof s.items === "object" && !Array.isArray(s.items)) {
      itemSchemas.push(s.items as JsonSchemaNode);
    } else if (Array.isArray(s.items)) {
      for (const sub of s.items) {
        if (sub && typeof sub === "object") itemSchemas.push(sub as JsonSchemaNode);
      }
    } else if (Array.isArray(s.prefixItems)) {
      for (const sub of s.prefixItems) {
        if (sub && typeof sub === "object") itemSchemas.push(sub as JsonSchemaNode);
      }
    }
  }

  const result: JsonSchemaNode = { type: "array" };
  if (itemSchemas.length > 0) {
    result.items = mergeSchemas(itemSchemas, options);
  }
  return result;
}

function inferNode(value: unknown, options: SchemaGeneratorOptions): JsonSchemaNode {
  if (value === null) {
    const node: JsonSchemaNode = { type: "null" };
    if (options.includeDefault) node.default = null;
    return node;
  }

  if (Array.isArray(value)) {
    const node: JsonSchemaNode = { type: "array" };
    if (value.length === 0) {
      return node;
    }

    if (options.arrayItemsMode === "tuple") {
      const itemNodes = value.map((item) => inferNode(item, options));
      if (options.draft === "2020-12") {
        node.prefixItems = itemNodes;
      } else {
        node.items = itemNodes;
      }
      return node;
    }

    if (options.arrayItemsMode === "first") {
      node.items = inferNode(value[0], options);
      return node;
    }

    // Default: merge all elements
    const itemNodes = value.map((item) => inferNode(item, options));
    node.items = mergeSchemas(itemNodes, options);
    return node;
  }

  switch (typeof value) {
    case "string": {
      const node: JsonSchemaNode = { type: "string" };
      if (options.detectFormat) {
        const fmt = detectStringFormat(value, options.draft);
        if (fmt) node.format = fmt;
      }
      if (options.includeDefault) node.default = value;
      if (options.includeExamples && options.draft !== "draft-04") node.examples = [value];
      return node;
    }

    case "number": {
      const numType = options.inferInteger && Number.isInteger(value) ? "integer" : "number";
      const node: JsonSchemaNode = { type: numType };
      if (options.includeDefault) node.default = value;
      if (options.includeExamples && options.draft !== "draft-04") node.examples = [value];
      return node;
    }

    case "boolean": {
      const node: JsonSchemaNode = { type: "boolean" };
      if (options.includeDefault) node.default = value;
      if (options.includeExamples && options.draft !== "draft-04") node.examples = [value];
      return node;
    }

    case "object": {
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj);
      const properties: Record<string, JsonSchemaNode> = {};
      const required: string[] = [];

      for (const k of keys) {
        const v = obj[k];
        properties[k] = inferNode(v, options);
        if (options.requiredMode === "all") {
          required.push(k);
        } else if (options.requiredMode === "non-null" && v !== null && v !== undefined) {
          required.push(k);
        }
      }

      const node: JsonSchemaNode = { type: "object" };
      if (keys.length > 0) {
        node.properties = properties;
      }
      if (required.length > 0) {
        node.required = required;
      }
      if (options.additionalProperties === "false") {
        node.additionalProperties = false;
      } else if (options.additionalProperties === "true") {
        node.additionalProperties = true;
      }
      return node;
    }

    default:
      return {};
  }
}

export function computeSchemaStats(schema: JsonSchemaNode): SchemaStats {
  let properties = 0;
  let maxDepth = 0;
  const formats = new Set<string>();

  function walk(node: unknown, depth: number) {
    if (!node || typeof node !== "object") return;
    if (depth > maxDepth) maxDepth = depth;

    const rec = node as Record<string, unknown>;
    if (typeof rec.format === "string") {
      formats.add(rec.format);
    }

    if (rec.properties && typeof rec.properties === "object" && !Array.isArray(rec.properties)) {
      const entries = Object.entries(rec.properties as Record<string, unknown>);
      properties += entries.length;
      for (const [, child] of entries) {
        walk(child, depth + 1);
      }
    }

    if (rec.items) {
      if (Array.isArray(rec.items)) {
        for (const item of rec.items) walk(item, depth + 1);
      } else {
        walk(rec.items, depth + 1);
      }
    }

    if (Array.isArray(rec.prefixItems)) {
      for (const item of rec.prefixItems) walk(item, depth + 1);
    }

    for (const key of ["anyOf", "oneOf", "allOf"]) {
      if (Array.isArray(rec[key])) {
        for (const branch of rec[key] as unknown[]) walk(branch, depth + 1);
      }
    }
  }

  walk(schema, 1);

  return {
    properties,
    maxDepth,
    detectedFormats: [...formats].sort(),
  };
}

export function generateJsonSchema(
  data: unknown,
  partialOptions?: Partial<SchemaGeneratorOptions>,
): { schema: JsonSchemaNode; stats: SchemaStats } {
  const options: SchemaGeneratorOptions = {
    ...DEFAULT_SCHEMA_OPTIONS,
    ...partialOptions,
  };

  const body = inferNode(data, options);
  const root: JsonSchemaNode = {
    $schema: DRAFT_URIS[options.draft],
  };

  const trimmedTitle = options.title?.trim();
  if (trimmedTitle) {
    root.title = trimmedTitle;
  }

  const trimmedDesc = options.description?.trim();
  if (trimmedDesc) {
    root.description = trimmedDesc;
  }

  Object.assign(root, body);

  return {
    schema: root,
    stats: computeSchemaStats(root),
  };
}

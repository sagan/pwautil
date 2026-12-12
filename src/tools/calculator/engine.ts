export interface CalcVariable {
  name: string;
  expr: string;
}

export type EvalStatus = "ok" | "empty" | "incomplete" | "error";

export type EvalErrorCode =
  | "empty"
  | "waiting_operand"
  | "unclosed_paren"
  | "waiting_member"
  | "empty_paren"
  | "syntax"
  | "unknown_var"
  | "unknown_fn"
  | "circular_ref"
  | "invalid_result"
  | "invalid_args";

export interface EvalResult {
  ok: boolean;
  status: EvalStatus;
  value?: number;
  formatted?: string;
  errorCode?: EvalErrorCode;
  errorDetail?: string;
}

export type ExprNode =
  | { kind: "number"; value: number }
  | { kind: "ident"; name: string }
  | { kind: "unary"; op: "+" | "-" | "~"; operand: ExprNode }
  | {
      kind: "binary";
      op: "+" | "-" | "*" | "/" | "%" | "**" | "<<" | ">>" | ">>>" | "&" | "^" | "|";
      left: ExprNode;
      right: ExprNode;
    }
  | { kind: "call"; callee: string; args: ExprNode[] }
  | { kind: "group"; inner: ExprNode };

export interface RadixRepresentations {
  bin: string;
  oct: string;
  hex: string;
  truncated: boolean;
}

export function formatRadix(value: number): RadixRepresentations | null {
  if (!Number.isFinite(value)) return null;
  const truncated = !Number.isInteger(value);
  const intVal = Math.trunc(value);
  const normalized = Object.is(intVal, -0) ? 0 : intVal;
  const sign = normalized < 0 ? "-" : "";
  const abs = Math.abs(normalized);

  if (abs <= Number.MAX_SAFE_INTEGER) {
    return {
      bin: `${sign}0b${abs.toString(2)}`,
      oct: `${sign}0o${abs.toString(8)}`,
      hex: `${sign}0x${abs.toString(16)}`,
      truncated,
    };
  }

  try {
    const big = BigInt(abs);
    const binStr = big.toString(2);
    if (binStr.length > 64) {
      return null;
    }
    return {
      bin: `${sign}0b${binStr}`,
      oct: `${sign}0o${big.toString(8)}`,
      hex: `${sign}0x${big.toString(16)}`,
      truncated,
    };
  } catch {
    return null;
  }
}

const VALID_VAR_NAME = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/;

const RESERVED_NAMES = new Set(["Math", "NaN", "Infinity"]);

const BUILTIN_CONSTANTS: Record<string, number> = {
  PI: Math.PI,
  pi: Math.PI,
  E: Math.E,
  LN2: Math.LN2,
  LN10: Math.LN10,
  SQRT2: Math.SQRT2,
};

const BUILTIN_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  abs: Math.abs,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  trunc: Math.trunc,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  log: Math.log,
  ln: Math.log,
  log10: Math.log10,
  log2: Math.log2,
  exp: Math.exp,
  pow: Math.pow,
  min: Math.min,
  max: Math.max,
  sign: Math.sign,
  hypot: Math.hypot,
};

export function isValidVarName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (RESERVED_NAMES.has(trimmed)) return false;
  return VALID_VAR_NAME.test(trimmed);
}

export function getNextVarName(existingNames: Iterable<string>): string {
  const used = new Set(existingNames);
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  for (let i = 0; i < alphabet.length; i++) {
    const candidate = alphabet[i];
    if (!used.has(candidate)) return candidate;
  }
  for (let suffix = 1; suffix < 1000; suffix++) {
    for (let i = 0; i < alphabet.length; i++) {
      const candidate = `${alphabet[i]}${suffix}`;
      if (!used.has(candidate)) return candidate;
    }
  }
  return `v${used.size + 1}`;
}

export function formatCalcNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const normalized = Object.is(value, -0) || value === 0 ? 0 : value;
  const abs = Math.abs(normalized);

  if (abs !== 0 && (abs >= 1e15 || abs < 1e-9)) {
    return Number(normalized.toPrecision(10)).toExponential().replace(/\.?0+e/, "e");
  }

  // Eliminate classic IEEE-754 noise like 0.1 + 0.2 = 0.30000000000000004
  const rounded = Number(normalized.toPrecision(12));
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

type TokenType = "number" | "ident" | "op" | "lparen" | "rparen" | "comma" | "eof";

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

class EvalError extends Error {
  code: EvalErrorCode;
  status: "incomplete" | "error";
  detail?: string;

  constructor(code: EvalErrorCode, detail?: string, status: "incomplete" | "error" = "error") {
    super(detail || code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

function normalizeExpression(raw: string): string {
  return raw
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/，/g, ",");
}

function tokenize(input: string): Token[] {
  const src = normalizeExpression(input);
  const tokens: Token[] = [];
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Radix integer literals: 0x..., 0b..., 0o...
    if (ch === "0" && i + 1 < src.length && /[xXbBoO]/.test(src[i + 1])) {
      const start = i;
      const prefix = src[i + 1].toLowerCase();
      i += 2;
      const digitsStart = i;
      const digitRe = prefix === "x" ? /[0-9a-fA-F]/ : prefix === "b" ? /[01]/ : /[0-7]/;
      while (i < src.length && digitRe.test(src[i])) {
        i++;
      }
      if (i === digitsStart) {
        if (i === src.length) {
          throw new EvalError("waiting_operand", undefined, "incomplete");
        }
        throw new EvalError("syntax", src.slice(start, i + 1));
      }
      tokens.push({ type: "number", value: src.slice(start, i), pos: start });
      continue;
    }

    // Number literal: 123, 12.34, .5, 1e5, 1.2e-3
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < src.length && /[0-9]/.test(src[i + 1]))) {
      const start = i;
      let hasDot = false;
      while (i < src.length && (/[0-9]/.test(src[i]) || (src[i] === "." && !hasDot))) {
        if (src[i] === ".") hasDot = true;
        i++;
      }
      if (i < src.length && (src[i] === "e" || src[i] === "E")) {
        const expStart = i;
        i++;
        if (i < src.length && (src[i] === "+" || src[i] === "-")) i++;
        const digitsStart = i;
        while (i < src.length && /[0-9]/.test(src[i])) i++;
        if (i === digitsStart) {
          // If the user is mid-way typing scientific notation like "1e" or "1e+"
          if (i === src.length) {
            throw new EvalError("waiting_operand", undefined, "incomplete");
          }
          i = expStart;
        }
      }
      tokens.push({ type: "number", value: src.slice(start, i), pos: start });
      continue;
    }

    // Identifier (supports Math.sqrt / Math.PI style dot access)
    if (/[a-zA-Z_$]/.test(ch)) {
      const start = i;
      i++;
      while (i < src.length && /[a-zA-Z0-9_$.]/.test(src[i])) {
        i++;
      }
      const ident = src.slice(start, i);
      if (ident.endsWith(".") && i === src.length) {
        throw new EvalError("waiting_member", ident, "incomplete");
      }
      tokens.push({ type: "ident", value: ident, pos: start });
      continue;
    }

    // Shift operators: <<, >>, >>>
    if (ch === "<") {
      if (src[i + 1] === "<") {
        tokens.push({ type: "op", value: "<<", pos: i });
        i += 2;
        continue;
      }
      if (i + 1 === src.length) {
        throw new EvalError("waiting_operand", undefined, "incomplete");
      }
      throw new EvalError("syntax", ch);
    }

    if (ch === ">") {
      if (src[i + 1] === ">" && src[i + 2] === ">") {
        tokens.push({ type: "op", value: ">>>", pos: i });
        i += 3;
        continue;
      }
      if (src[i + 1] === ">") {
        tokens.push({ type: "op", value: ">>", pos: i });
        i += 2;
        continue;
      }
      if (i + 1 === src.length) {
        throw new EvalError("waiting_operand", undefined, "incomplete");
      }
      throw new EvalError("syntax", ch);
    }

    // Two-char operator **
    if (ch === "*" && src[i + 1] === "*") {
      tokens.push({ type: "op", value: "**", pos: i });
      i += 2;
      continue;
    }

    if (
      ch === "+" ||
      ch === "-" ||
      ch === "*" ||
      ch === "/" ||
      ch === "%" ||
      ch === "^" ||
      ch === "&" ||
      ch === "|" ||
      ch === "~"
    ) {
      tokens.push({ type: "op", value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === "(") {
      tokens.push({ type: "lparen", value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === ")") {
      tokens.push({ type: "rparen", value: ch, pos: i });
      i++;
      continue;
    }

    if (ch === ",") {
      tokens.push({ type: "comma", value: ch, pos: i });
      i++;
      continue;
    }

    throw new EvalError("syntax", ch);
  }

  tokens.push({ type: "eof", value: "", pos: src.length });
  return tokens;
}

export function parseAst(expr: string): ExprNode {
  const tokens = tokenize(expr);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): ExprNode {
    return parseBitOr();
  }

  function parseBitOr(): ExprNode {
    let left = parseBitXor();
    while (peek().type === "op" && peek().value === "|") {
      consume();
      const right = parseBitXor();
      left = { kind: "binary", op: "|", left, right };
    }
    return left;
  }

  function parseBitXor(): ExprNode {
    let left = parseBitAnd();
    while (peek().type === "op" && peek().value === "^") {
      consume();
      const right = parseBitAnd();
      left = { kind: "binary", op: "^", left, right };
    }
    return left;
  }

  function parseBitAnd(): ExprNode {
    let left = parseShift();
    while (peek().type === "op" && peek().value === "&") {
      consume();
      const right = parseShift();
      left = { kind: "binary", op: "&", left, right };
    }
    return left;
  }

  function parseShift(): ExprNode {
    let left = parseAddSub();
    while (peek().type === "op" && (peek().value === "<<" || peek().value === ">>" || peek().value === ">>>")) {
      const op = consume().value as "<<" | ">>" | ">>>";
      const right = parseAddSub();
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  function parseAddSub(): ExprNode {
    let left = parseMulDiv();
    while (peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
      const op = consume().value as "+" | "-";
      const right = parseMulDiv();
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  function parseMulDiv(): ExprNode {
    let left = parseUnary();
    while (peek().type === "op" && (peek().value === "*" || peek().value === "/" || peek().value === "%")) {
      const op = consume().value as "*" | "/" | "%";
      const right = parseUnary();
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  function parseUnary(): ExprNode {
    if (peek().type === "op" && (peek().value === "+" || peek().value === "-" || peek().value === "~")) {
      const op = consume().value as "+" | "-" | "~";
      const operand = parseUnary();
      return { kind: "unary", op, operand };
    }
    return parsePower();
  }

  function parsePower(): ExprNode {
    const base = parsePrimary();
    if (peek().type === "op" && peek().value === "**") {
      consume();
      const exponent = parseUnary();
      return { kind: "binary", op: "**", left: base, right: exponent };
    }
    return base;
  }

  function parsePrimary(): ExprNode {
    const tok = peek();

    if (tok.type === "eof") {
      throw new EvalError("waiting_operand", undefined, "incomplete");
    }

    if (tok.type === "number") {
      consume();
      const num = Number(tok.value);
      if (!Number.isFinite(num)) throw new EvalError("invalid_result");
      return { kind: "number", value: num };
    }

    if (tok.type === "lparen") {
      consume();
      if (peek().type === "eof") {
        throw new EvalError("waiting_operand", undefined, "incomplete");
      }
      if (peek().type === "rparen") {
        throw new EvalError("empty_paren");
      }
      const inner = parseExpression();
      if (peek().type === "eof") {
        throw new EvalError("unclosed_paren", undefined, "incomplete");
      }
      if (peek().type !== "rparen") {
        throw new EvalError("syntax", peek().value);
      }
      consume();
      return { kind: "group", inner };
    }

    if (tok.type === "ident") {
      consume();
      const rawName = tok.value;

      // Function call: fn(arg1, arg2, ...)
      if (peek().type === "lparen") {
        consume();
        if (peek().type === "eof") {
          throw new EvalError("waiting_operand", undefined, "incomplete");
        }
        const args: ExprNode[] = [];
        if (peek().type !== "rparen") {
          args.push(parseExpression());
          while (peek().type === "comma") {
            consume();
            args.push(parseExpression());
          }
        }
        if (peek().type === "eof") {
          throw new EvalError("unclosed_paren", undefined, "incomplete");
        }
        if (peek().type !== "rparen") {
          throw new EvalError("syntax", peek().value);
        }
        consume();
        return { kind: "call", callee: rawName, args };
      }

      return { kind: "ident", name: rawName };
    }

    throw new EvalError("syntax", tok.value);
  }

  const ast = parseExpression();
  if (peek().type !== "eof") {
    throw new EvalError("syntax", peek().value);
  }
  return ast;
}

function evalAst(node: ExprNode, resolveVar: (name: string) => number): number {
  switch (node.kind) {
    case "number":
      return node.value;

    case "group":
      return evalAst(node.inner, resolveVar);

    case "unary": {
      const v = evalAst(node.operand, resolveVar);
      if (node.op === "-") return -v;
      if (node.op === "~") return ~v;
      return v;
    }

    case "binary": {
      const l = evalAst(node.left, resolveVar);
      const r = evalAst(node.right, resolveVar);
      switch (node.op) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return l / r;
        case "%":
          return l % r;
        case "**":
          return Math.pow(l, r);
        case "<<":
          return l << r;
        case ">>":
          return l >> r;
        case ">>>":
          return l >>> r;
        case "&":
          return l & r;
        case "^":
          return l ^ r;
        case "|":
          return l | r;
      }
      break;
    }

    case "ident": {
      if (node.name.startsWith("Math.")) {
        const constName = node.name.slice(5);
        if (constName in BUILTIN_CONSTANTS) {
          return BUILTIN_CONSTANTS[constName];
        }
        throw new EvalError("unknown_var", node.name);
      }
      return resolveVar(node.name);
    }

    case "call": {
      const fnName = node.callee.startsWith("Math.") ? node.callee.slice(5) : node.callee;
      const fn = BUILTIN_FUNCTIONS[fnName];
      if (!fn) {
        throw new EvalError("unknown_fn", node.callee);
      }
      if (node.args.length === 0) {
        throw new EvalError("invalid_args", node.callee);
      }
      const evaluatedArgs = node.args.map((arg) => evalAst(arg, resolveVar));
      return fn(...evaluatedArgs);
    }
  }
}

export interface EvaluatedState {
  varResults: Record<string, EvalResult>;
  mainResult: EvalResult;
}

export function evaluateAll(mainExpr: string, variables: CalcVariable[]): EvaluatedState {
  const varMap = new Map<string, string>();
  for (const v of variables) {
    varMap.set(v.name, v.expr);
  }

  const cache = new Map<string, EvalResult>();
  const evaluating = new Set<string>();

  function evalSingleExpr(expr: string, stack: Set<string>): EvalResult {
    const trimmed = expr.trim();
    if (!trimmed) {
      return { ok: false, status: "empty", errorCode: "empty" };
    }
    try {
      const ast = parseAst(trimmed);
      const val = evalAst(ast, (name: string) => {
        if (varMap.has(name)) {
          const res = evalVar(name, stack);
          if (!res.ok || res.value === undefined) {
            throw new EvalError(
              res.errorCode ?? "unknown_var",
              res.errorDetail ?? name,
              res.status === "incomplete" ? "incomplete" : "error",
            );
          }
          return res.value;
        }
        if (name in BUILTIN_CONSTANTS) {
          return BUILTIN_CONSTANTS[name];
        }
        throw new EvalError("unknown_var", name);
      });
      if (!Number.isFinite(val)) {
        throw new EvalError("invalid_result");
      }
      return {
        ok: true,
        status: "ok",
        value: val,
        formatted: formatCalcNumber(val),
      };
    } catch (err) {
      if (err instanceof EvalError) {
        return { ok: false, status: err.status, errorCode: err.code, errorDetail: err.detail };
      }
      return {
        ok: false,
        status: "error",
        errorCode: "syntax",
        errorDetail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  function evalVar(name: string, stack: Set<string>): EvalResult {
    const cached = cache.get(name);
    if (cached) return cached;

    if (stack.has(name)) {
      const chain = [...stack, name].join(" → ");
      return { ok: false, status: "error", errorCode: "circular_ref", errorDetail: chain };
    }

    const expr = varMap.get(name) ?? "";
    const nextStack = new Set(stack);
    nextStack.add(name);
    const res = evalSingleExpr(expr, nextStack);
    cache.set(name, res);
    return res;
  }

  const varResults: Record<string, EvalResult> = {};
  for (const v of variables) {
    varResults[v.name] = evalVar(v.name, evaluating);
  }

  const mainResult = evalSingleExpr(mainExpr, new Set());
  return { varResults, mainResult };
}

export function serializeVariables(variables: CalcVariable[]): string {
  if (variables.length === 0) return "";
  const obj: Record<string, string> = {};
  for (const v of variables) {
    if (v.name) {
      obj[v.name] = v.expr;
    }
  }
  const keys = Object.keys(obj);
  if (keys.length === 0) return "";
  return JSON.stringify(obj);
}

export function deserializeVariables(raw: string): CalcVariable[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return [];
    }
    const result: CalcVariable[] = [];
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidVarName(key) && (typeof val === "string" || typeof val === "number")) {
        result.push({ name: key, expr: String(val) });
      }
    }
    return result;
  } catch {
    return [];
  }
}

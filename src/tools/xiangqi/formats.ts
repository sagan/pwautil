import iconv from "iconv-lite";
import {
  cloneXiangqiSnapshot,
  createInitialXiangqiSnapshot,
  createXiangqiFromSnapshot,
  evaluateXiangqiSnapshotStatus,
  formatXiangqiMove,
  getLegalXiangqiMoves,
  isValidXiangqiState,
  makeXiangqiMove,
  type XiangqiDifficulty,
  type XiangqiGameMeta,
  type XiangqiMode,
  type XiangqiMove,
  type XiangqiPiece,
  type XiangqiSide,
  type XiangqiSnapshot,
  type XiangqiState,
  type XiangqiType,
} from "./engine";

export const STANDARD_XIANGQI_FEN =
  "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1";

export type XiangqiImportFormat = "xqf" | "pgn" | "fen" | "ucci" | "json";

export interface XiangqiImportOptions {
  mode?: XiangqiMode;
  difficulty?: XiangqiDifficulty;
  playerSide?: XiangqiSide;
}

export interface XiangqiImportResult {
  state: XiangqiState;
  format: XiangqiImportFormat;
  appliedMoves: number;
  hasCustomStart: boolean;
  warnings: string[];
}

const UCCI_FILES = "abcdefghi";

// ==================== Encoding Helpers (GBK / GB18030 / UTF-8) ====================

function decodeGbk(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  try {
    return new TextDecoder("gb18030").decode(bytes);
  } catch {
    try {
      return iconv.decode(bytes as unknown as Parameters<typeof iconv.decode>[0], "gbk");
    } catch {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
  }
}

function encodeGbk(str: string): Uint8Array {
  if (!str) return new Uint8Array(0);
  try {
    const buf = iconv.encode(str, "gbk");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch {
    return new TextEncoder().encode(str);
  }
}

function decodeTextAuto(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeGbk(bytes);
  }
}

// ==================== FEN Export & Import ====================

const TYPE_TO_FEN: Record<XiangqiType, string> = {
  k: "k",
  a: "a",
  e: "b",
  h: "n",
  r: "r",
  c: "c",
  p: "p",
};

const FEN_TO_TYPE: Record<string, XiangqiType> = {
  k: "k",
  a: "a",
  b: "e",
  e: "e",
  n: "h",
  h: "h",
  r: "r",
  c: "c",
  p: "p",
};

export function snapshotToXiangqiFen(snap: XiangqiSnapshot): string {
  const rows: string[] = [];
  for (let r = 0; r < 10; r++) {
    let rowStr = "";
    let empty = 0;
    for (let c = 0; c < 9; c++) {
      const p = snap.board[r][c];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        const ch = TYPE_TO_FEN[p.type];
        rowStr += p.side === "r" ? ch.toUpperCase() : ch;
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }

  const turn = snap.turn === "r" ? "w" : "b";
  const halfmove = Math.max(0, Math.floor(snap.halfmoveClock ?? 0));
  const fullmove = Math.max(1, Math.floor(snap.fullmoveNumber ?? 1));
  return `${rows.join("/")} ${turn} - - ${halfmove} ${fullmove}`;
}

export function parseXiangqiFen(raw: string): XiangqiSnapshot {
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    throw new Error("Empty FEN string");
  }

  const tokens = cleaned.split(/\s+/);
  const placement = tokens[0];
  const ranks = placement.split("/");
  if (ranks.length !== 10) {
    throw new Error("Xiangqi FEN board placement must have 10 ranks");
  }

  const board: (XiangqiPiece | null)[][] = Array.from({ length: 10 }, () => Array(9).fill(null));
  let redKings = 0;
  let blackKings = 0;

  for (let r = 0; r < 10; r++) {
    let c = 0;
    for (const ch of ranks[r]) {
      if (ch >= "1" && ch <= "9") {
        c += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        const type = FEN_TO_TYPE[lower];
        if (!type) {
          throw new Error(`Invalid Xiangqi FEN piece '${ch}' at rank ${10 - r}`);
        }
        if (c >= 9) {
          throw new Error(`Too many files in FEN rank ${10 - r}`);
        }
        const side: XiangqiSide = ch === ch.toUpperCase() ? "r" : "b";
        if (type === "k") {
          if (side === "r") redKings++;
          else blackKings++;
        }
        board[r][c] = { side, type };
        c++;
      }
    }
    if (c !== 9) {
      throw new Error(`Invalid file count (${c}) in FEN rank ${10 - r}`);
    }
  }

  if (redKings !== 1 || blackKings !== 1) {
    throw new Error("Xiangqi FEN must contain exactly one Red general and one Black general");
  }

  let turn: XiangqiSide = "r";
  if (tokens.length >= 2) {
    const t = tokens[1].toLowerCase();
    if (t === "w" || t === "r") turn = "r";
    else if (t === "b") turn = "b";
    else throw new Error(`Invalid active side '${tokens[1]}' in FEN`);
  }

  let halfmoveClock = 0;
  let fullmoveNumber = 1;
  if (tokens.length >= 6 && /^\d+$/.test(tokens[4]) && /^\d+$/.test(tokens[5])) {
    halfmoveClock = Math.max(0, Number(tokens[4]));
    fullmoveNumber = Math.max(1, Number(tokens[5]));
  } else if (tokens.length >= 4 && /^\d+$/.test(tokens[2]) && /^\d+$/.test(tokens[3])) {
    halfmoveClock = Math.max(0, Number(tokens[2]));
    fullmoveNumber = Math.max(1, Number(tokens[3]));
  }

  return evaluateXiangqiSnapshotStatus({
    board,
    turn,
    halfmoveClock,
    fullmoveNumber,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
  });
}

function isSameBoard(a: (XiangqiPiece | null)[][], b: (XiangqiPiece | null)[][]): boolean {
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const pa = a[r][c];
      const pb = b[r][c];
      if (!pa && !pb) continue;
      if (!pa || !pb || pa.side !== pb.side || pa.type !== pb.type) return false;
    }
  }
  return true;
}

// ==================== Coordinate & Notation Move Parsing ====================

export function moveToUcci(move: XiangqiMove): string {
  const fc = UCCI_FILES[move.from[1]];
  const fr = 9 - move.from[0];
  const tc = UCCI_FILES[move.to[1]];
  const tr = 9 - move.to[0];
  return `${fc}${fr}${tc}${tr}`;
}

function parseUcciOrIccsToken(token: string, legalMoves: XiangqiMove[]): XiangqiMove | null {
  const cleaned = token.replace(/[-x:]/g, "").toLowerCase();
  if (!/^[a-i][0-9][a-i][0-9]$/.test(cleaned)) return null;
  const fc = UCCI_FILES.indexOf(cleaned[0]);
  const fr = 9 - Number(cleaned[1]);
  const tc = UCCI_FILES.indexOf(cleaned[2]);
  const tr = 9 - Number(cleaned[3]);
  return (
    legalMoves.find(
      (m) => m.from[0] === fr && m.from[1] === fc && m.to[0] === tr && m.to[1] === tc,
    ) ?? null
  );
}

const CN_PIECE_MAP: Record<string, XiangqiType> = {
  帅: "k",
  帥: "k",
  将: "k",
  將: "k",
  仕: "a",
  士: "a",
  相: "e",
  象: "e",
  马: "h",
  馬: "h",
  傌: "h",
  车: "r",
  車: "r",
  俥: "r",
  炮: "c",
  砲: "c",
  包: "c",
  兵: "p",
  卒: "p",
};

const CN_DIGIT_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  "1": 1,
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  "１": 1,
  "２": 2,
  "３": 3,
  "４": 4,
  "５": 5,
  "６": 6,
  "７": 7,
  "８": 8,
  "９": 9,
};

const WXF_PIECE_MAP: Record<string, XiangqiType> = {
  K: "k",
  A: "a",
  E: "e",
  B: "e",
  H: "h",
  N: "h",
  R: "r",
  C: "c",
  P: "p",
};

function normalizeChineseMoveToken(raw: string): string {
  return raw
    .trim()
    .replace(/[+#!?！？]+$/g, "")
    .replace(/後/g, "后")
    .replace(/進/g, "进")
    .replace(/帥/g, "帅")
    .replace(/將/g, "将")
    .replace(/傌/g, "马")
    .replace(/俥/g, "车")
    .replace(/包/g, "炮");
}

function parseChineseOrWxfMove(
  board: (XiangqiPiece | null)[][],
  side: XiangqiSide,
  token: string,
  legalMoves: XiangqiMove[],
): XiangqiMove | null {
  const norm = normalizeChineseMoveToken(token);
  if (norm.length < 4) return null;

  // Fast exact match against formatted Chinese move
  for (const m of legalMoves) {
    if (normalizeChineseMoveToken(formatXiangqiMove(board, m)) === norm) {
      return m;
    }
  }

  // Parse structured Chinese notation (4 chars):
  // Pattern 1: [Piece][File][Dir][Dest/Step]  e.g. 炮二平五, 马8进7
  // Pattern 2: [前|中|后|一..五][Piece][Dir][Dest/Step]  e.g. 前车进二, 后马退三
  // Pattern 3: WXF notation [Piece|+|-][File|Piece][+|-|=|.][Dest/Step] e.g. C2=5, H8+7, +P+1
  let pieceType: XiangqiType | undefined;
  let fromFile: number | null = null; // 1..9 from side's perspective
  let disambigPos: "front" | "mid" | "back" | number | null = null;
  let dir: "adv" | "ret" | "hor" | null = null;
  let targetNum: number | null = null;

  const chars = Array.from(norm);
  if (chars.length === 4) {
    const [c0, c1, c2, c3] = chars;

    // Check WXF format (ASCII letters/symbols)
    const u0 = c0.toUpperCase();
    const u1 = c1.toUpperCase();
    if (
      (WXF_PIECE_MAP[u0] || c0 === "+" || c0 === "-") &&
      (c2 === "+" || c2 === "-" || c2 === "=" || c2 === ".") &&
      /[1-9]/.test(c3)
    ) {
      if (c0 === "+" || c0 === "-") {
        disambigPos = c0 === "+" ? "front" : "back";
        pieceType = WXF_PIECE_MAP[u1];
      } else {
        pieceType = WXF_PIECE_MAP[u0];
        if (/[1-9]/.test(c1)) {
          fromFile = Number(c1);
        } else if (c1 === "+") {
          disambigPos = "front";
        } else if (c1 === "-") {
          disambigPos = "back";
        }
      }
      dir = c2 === "+" ? "adv" : c2 === "-" ? "ret" : "hor";
      targetNum = Number(c3);
    } else if (CN_PIECE_MAP[c0] && CN_DIGIT_MAP[c1] && CN_DIGIT_MAP[c3]) {
      // Standard Chinese: 炮二平五
      pieceType = CN_PIECE_MAP[c0];
      fromFile = CN_DIGIT_MAP[c1];
      dir = c2 === "进" ? "adv" : c2 === "退" ? "ret" : c2 === "平" ? "hor" : null;
      targetNum = CN_DIGIT_MAP[c3];
    } else if (
      (c0 === "前" || c0 === "中" || c0 === "后" || CN_DIGIT_MAP[c0]) &&
      CN_PIECE_MAP[c1] &&
      CN_DIGIT_MAP[c3]
    ) {
      // Disambiguated Chinese: 前车进二 / 中兵平五 / 一兵进一
      pieceType = CN_PIECE_MAP[c1];
      if (c0 === "前") disambigPos = "front";
      else if (c0 === "中") disambigPos = "mid";
      else if (c0 === "后") disambigPos = "back";
      else disambigPos = CN_DIGIT_MAP[c0];
      dir = c2 === "进" ? "adv" : c2 === "退" ? "ret" : c2 === "平" ? "hor" : null;
      targetNum = CN_DIGIT_MAP[c3];
    }
  }

  if (!pieceType || !dir || !targetNum) return null;

  const linear = pieceType === "r" || pieceType === "c" || pieceType === "p" || pieceType === "k";
  const expectedCol = (fileNum: number) => (side === "r" ? 9 - fileNum : fileNum - 1);

  const candidates = legalMoves.filter((m) => {
    const p = board[m.from[0]][m.from[1]];
    if (!p || p.side !== side || p.type !== pieceType) return false;

    if (fromFile !== null && m.from[1] !== expectedCol(fromFile)) return false;

    if (dir === "hor") {
      if (m.from[0] !== m.to[0]) return false;
      if (m.to[1] !== expectedCol(targetNum!)) return false;
    } else {
      const advancing = side === "r" ? m.to[0] < m.from[0] : m.to[0] > m.from[0];
      const retreating = side === "r" ? m.to[0] > m.from[0] : m.to[0] < m.from[0];
      if (dir === "adv" && !advancing) return false;
      if (dir === "ret" && !retreating) return false;
      if (linear) {
        if (m.from[1] !== m.to[1]) return false;
        if (Math.abs(m.to[0] - m.from[0]) !== targetNum) return false;
      } else {
        if (m.to[1] !== expectedCol(targetNum!)) return false;
      }
    }
    return true;
  });

  if (candidates.length === 1) return candidates[0];
  if (candidates.length === 0) return null;

  if (disambigPos !== null) {
    // Group pieces of this type on files that have >=2 pieces of same type
    const byCol = new Map<number, number[]>();
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        const p = board[r][c];
        if (p && p.side === side && p.type === pieceType) {
          const arr = byCol.get(c) ?? [];
          arr.push(r);
          byCol.set(c, arr);
        }
      }
    }

    const filtered = candidates.filter((m) => {
      const rows = byCol.get(m.from[1]) ?? [];
      if (rows.length < 2) return false;
      const sorted = [...rows].sort((a, b) => (side === "r" ? a - b : b - a));
      const idx = sorted.indexOf(m.from[0]);
      if (disambigPos === "front") return idx === 0;
      if (disambigPos === "back") return idx === sorted.length - 1;
      if (disambigPos === "mid") return sorted.length === 3 && idx === 1;
      if (typeof disambigPos === "number") return idx === disambigPos - 1;
      return false;
    });
    if (filtered.length >= 1) return filtered[0];
  }

  return candidates[0];
}

function resolveMoveToken(
  board: (XiangqiPiece | null)[][],
  side: XiangqiSide,
  token: string,
): XiangqiMove | null {
  const legal = getLegalXiangqiMoves(board, side);
  return (
    parseUcciOrIccsToken(token, legal) ??
    parseChineseOrWxfMove(board, side, token, legal)
  );
}

// ==================== PGN Export & Import ====================

function escapePgnTagValue(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function getAllMovesForExport(state: XiangqiState): {
  initial: XiangqiSnapshot;
  moves: XiangqiMove[];
} {
  const initial = state.initialSnapshot
    ? cloneXiangqiSnapshot(state.initialSnapshot)
    : state.history.length > 0
      ? cloneXiangqiSnapshot(state.history[0])
      : createInitialXiangqiSnapshot();
  const moves = [...(state.moveHistory ?? []), ...(state.futureMoves ?? [])];
  return { initial, moves };
}

function determinePgnResult(state: XiangqiState, finalState: XiangqiState): string {
  if (finalState.status === "win") {
    return finalState.winner === "r" ? "1-0" : "0-1";
  }
  if (finalState.status === "draw") {
    return "1/2-1/2";
  }
  return state.meta?.result || "*";
}

export function exportXiangqiToPgn(state: XiangqiState): string {
  const { initial, moves } = getAllMovesForExport(state);
  let cur = createXiangqiFromSnapshot(
    initial,
    state.mode,
    state.difficulty,
    state.playerSide,
    state.meta,
  );
  const notations: string[] = [];
  for (const m of moves) {
    cur = makeXiangqiMove(cur, m);
    notations.push(cur.moveLog[cur.moveLog.length - 1]);
  }

  const today = new Date();
  const defaultDate = `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, "0")}.${String(today.getDate()).padStart(2, "0")}`;
  const defaultRed =
    state.mode === "ai" ? (state.playerSide === "r" ? "Player" : `AI (${state.difficulty})`) : "Red";
  const defaultBlack =
    state.mode === "ai" ? (state.playerSide === "b" ? "Player" : `AI (${state.difficulty})`) : "Black";
  const result = determinePgnResult(state, cur);

  const tags: [string, string][] = [
    ["Game", "Chinese Chess"],
    ["Event", state.meta?.event || state.meta?.title || "Casual Xiangqi Game"],
    ["Site", state.meta?.site || "PWA Util"],
    ["Date", state.meta?.date || defaultDate],
    ["Round", state.meta?.round || "1"],
    ["Red", state.meta?.red || defaultRed],
    ["Black", state.meta?.black || defaultBlack],
    ["Result", result],
    ["Format", "Chinese"],
  ];

  if (state.meta?.opening) {
    tags.push(["Opening", state.meta.opening]);
  }

  const initFen = snapshotToXiangqiFen(initial);
  const stdBoard = createInitialXiangqiSnapshot().board;
  if (!isSameBoard(initial.board, stdBoard) || initial.turn !== "r") {
    tags.push(["SetUp", "1"]);
    tags.push(["FEN", initFen]);
  }

  const headerLines = tags.map(([k, v]) => `[${k} "${escapePgnTagValue(v)}"]`);
  const comments = state.moveComments ?? {};
  const parts: string[] = [];

  if (comments[0]) {
    parts.push(`{${comments[0].replace(/[{}]/g, "")}}`);
  }

  let moveNum = Math.max(1, initial.fullmoveNumber ?? 1);
  let turn: XiangqiSide = initial.turn;

  for (let i = 0; i < notations.length; i++) {
    const ply = i + 1;
    if (turn === "r") {
      parts.push(`${moveNum}. ${notations[i]}`);
      turn = "b";
    } else {
      if (i === 0) {
        parts.push(`${moveNum}... ${notations[i]}`);
      } else {
        parts.push(notations[i]);
      }
      turn = "r";
      moveNum++;
    }
    if (comments[ply]) {
      parts.push(`{${comments[ply].replace(/[{}]/g, "")}}`);
    }
  }
  parts.push(result);

  // Wrap move text nicely around ~80 chars per line
  const bodyLines: string[] = [];
  let line = "";
  for (const part of parts) {
    if (line && line.length + 1 + part.length > 80) {
      bodyLines.push(line);
      line = part;
    } else {
      line = line ? `${line} ${part}` : part;
    }
  }
  if (line) bodyLines.push(line);

  return `${headerLines.join("\n")}\n\n${bodyLines.join("\n")}\n`;
}

interface PgnToken {
  type: "move" | "comment" | "result";
  value: string;
}

function tokenizePgnMoveText(body: string): PgnToken[] {
  const tokens: PgnToken[] = [];
  let i = 0;
  let variationDepth = 0;

  while (i < body.length) {
    const ch = body[i];

    // Line comment ; ...
    if (ch === ";") {
      let end = body.indexOf("\n", i);
      if (end < 0) end = body.length;
      if (variationDepth === 0) {
        const text = body.slice(i + 1, end).trim();
        if (text) tokens.push({ type: "comment", value: text });
      }
      i = end + 1;
      continue;
    }

    // Brace comment { ... }
    if (ch === "{") {
      const end = body.indexOf("}", i + 1);
      const text = (end < 0 ? body.slice(i + 1) : body.slice(i + 1, end)).trim();
      if (variationDepth === 0 && text) {
        tokens.push({ type: "comment", value: text });
      }
      i = end < 0 ? body.length : end + 1;
      continue;
    }

    // Variations ( ... )
    if (ch === "(") {
      variationDepth++;
      i++;
      continue;
    }
    if (ch === ")") {
      variationDepth = Math.max(0, variationDepth - 1);
      i++;
      continue;
    }

    if (variationDepth > 0) {
      i++;
      continue;
    }

    // Whitespace
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Read word token
    let j = i;
    while (j < body.length && !/[\s{}();]/.test(body[j])) {
      j++;
    }
    const word = body.slice(i, j);
    i = j;

    if (!word) continue;
    // Skip NAGs ($1, $2)
    if (/^\$\d+$/.test(word)) continue;
    // Result tokens
    if (word === "1-0" || word === "0-1" || word === "1/2-1/2" || word === "*") {
      tokens.push({ type: "result", value: word });
      continue;
    }
    // Pure move number like "1." or "12..."
    if (/^\d+\.+$/.test(word)) continue;
    // Attached move number like "1.炮二平五" or "1...马8进7"
    const stripped = word.replace(/^\d+\.+/, "");
    if (!stripped) continue;
    if (stripped === "1-0" || stripped === "0-1" || stripped === "1/2-1/2" || stripped === "*") {
      tokens.push({ type: "result", value: stripped });
      continue;
    }
    tokens.push({ type: "move", value: stripped });
  }

  return tokens;
}

export function parseXiangqiPgn(raw: string, opts: XiangqiImportOptions = {}): XiangqiImportResult {
  const cleaned = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!cleaned) {
    throw new Error("Empty PGN content");
  }

  const tags: Record<string, string> = {};
  const tagRegex = /^\s*\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]\s*$/gm;
  let lastTagEnd = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(cleaned)) !== null) {
    tags[match[1]] = match[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    lastTagEnd = match.index + match[0].length;
  }

  const body = cleaned.slice(lastTagEnd).trim();
  const meta: XiangqiGameMeta = {
    title: tags.Title || undefined,
    event: tags.Event || undefined,
    site: tags.Site || undefined,
    date: tags.Date || undefined,
    round: tags.Round || undefined,
    red: tags.Red || tags.White || undefined,
    black: tags.Black || undefined,
    result: tags.Result || undefined,
    opening: tags.Opening || tags.ECCO || undefined,
  };

  let startSnap = createInitialXiangqiSnapshot();
  let hasCustomStart = false;
  if (tags.FEN) {
    startSnap = parseXiangqiFen(tags.FEN);
    hasCustomStart = true;
  }

  let state = createXiangqiFromSnapshot(
    startSnap,
    opts.mode ?? "ai",
    opts.difficulty ?? "medium",
    opts.playerSide ?? "r",
    Object.values(meta).some(Boolean) ? meta : undefined,
  );

  const tokens = tokenizePgnMoveText(body);
  const warnings: string[] = [];
  const moveComments: Record<number, string> = {};
  let appliedMoves = 0;

  for (const tok of tokens) {
    if (tok.type === "comment") {
      const existing = moveComments[appliedMoves];
      moveComments[appliedMoves] = existing ? `${existing}\n${tok.value}` : tok.value;
      continue;
    }
    if (tok.type === "result") {
      if (!meta.result) meta.result = tok.value;
      break;
    }
    const resolved = resolveMoveToken(state.board, state.turn, tok.value);
    if (!resolved) {
      throw new Error(`Invalid or illegal Xiangqi move '${tok.value}' at ply ${appliedMoves + 1}`);
    }
    state = makeXiangqiMove(state, resolved);
    appliedMoves++;
  }

  if (Object.keys(moveComments).length > 0) {
    state = { ...state, moveComments };
  }
  if (Object.values(meta).some(Boolean)) {
    state = { ...state, meta };
  }

  if (appliedMoves === 0 && !hasCustomStart && Object.keys(tags).length === 0) {
    throw new Error("No valid Xiangqi moves or headers found");
  }

  return {
    state,
    format: "pgn",
    appliedMoves,
    hasCustomStart,
    warnings,
  };
}

// ==================== XQF Binary Format Import & Export ====================

// Standard XQF 32-piece slot order (0..15 Red, 16..31 Black)
const XQF_PIECE_SLOTS: { side: XiangqiSide; type: XiangqiType }[] = [
  // Red (0..15)
  { side: "r", type: "r" },
  { side: "r", type: "h" },
  { side: "r", type: "e" },
  { side: "r", type: "a" },
  { side: "r", type: "k" },
  { side: "r", type: "a" },
  { side: "r", type: "e" },
  { side: "r", type: "h" },
  { side: "r", type: "r" },
  { side: "r", type: "c" },
  { side: "r", type: "c" },
  { side: "r", type: "p" },
  { side: "r", type: "p" },
  { side: "r", type: "p" },
  { side: "r", type: "p" },
  { side: "r", type: "p" },
  // Black (16..31)
  { side: "b", type: "r" },
  { side: "b", type: "h" },
  { side: "b", type: "e" },
  { side: "b", type: "a" },
  { side: "b", type: "k" },
  { side: "b", type: "a" },
  { side: "b", type: "e" },
  { side: "b", type: "h" },
  { side: "b", type: "r" },
  { side: "b", type: "c" },
  { side: "b", type: "c" },
  { side: "b", type: "p" },
  { side: "b", type: "p" },
  { side: "b", type: "p" },
  { side: "b", type: "p" },
  { side: "b", type: "p" },
];

const XQF_COPYRIGHT = "[(C) Copyright Mr. Dong Shiwei.]";

function readPascalGbk(bytes: Uint8Array, offset: number, maxLen: number): string {
  const len = Math.min(bytes[offset] ?? 0, maxLen);
  if (len <= 0) return "";
  return decodeGbk(bytes.subarray(offset + 1, offset + 1 + len)).replace(/\0+$/g, "").trim();
}

function writePascalGbk(buf: Uint8Array, offset: number, maxLen: number, text?: string): void {
  if (!text) return;
  const encoded = encodeGbk(text);
  const len = Math.min(encoded.length, maxLen);
  buf[offset] = len;
  buf.set(encoded.subarray(0, len), offset + 1);
}

function xqfPoly(b: number): number {
  return (((((b * b * 3 + 9) * 3 + 8) * 2 + 1) * 3 + 8) & 0xff);
}

export function isXqfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 1024 && bytes[0] === 0x58 && bytes[1] === 0x51;
}

export function parseXqf(bytes: Uint8Array, opts: XiangqiImportOptions = {}): XiangqiImportResult {
  if (bytes.length < 1024 || bytes[0] !== 0x58 || bytes[1] !== 0x51) {
    throw new Error("Invalid XQF file (missing 'XQ' header or file too short)");
  }

  const version = bytes[0x02];
  let keyXYp = 0;
  let keyXYf = 0;
  let keyXYt = 0;
  let keyRMKSize = 0;
  const f32Keys = new Uint8Array(32);

  if (version >= 11) {
    const keyMask = bytes[0x03];
    const keyOrA = bytes[0x08];
    const keyOrB = bytes[0x09];
    const keyOrC = bytes[0x0a];
    const keyOrD = bytes[0x0b];
    const keysSum = bytes[0x0c];
    const keyXY = bytes[0x0d];
    const keyXYfRaw = bytes[0x0e];
    const keyXYtRaw = bytes[0x0f];

    keyXYp = (xqfPoly(keyXY) * keyXY) & 0xff;
    keyXYf = (xqfPoly(keyXYfRaw) * keyXYp) & 0xff;
    keyXYt = (xqfPoly(keyXYtRaw) * keyXYf) & 0xff;

    const wKey = keysSum * 256 + keyXY;
    keyRMKSize = (wKey % 32000) + 767;

    const fKeyBytes = [
      (keysSum & keyMask) | keyOrA,
      (keyXY & keyMask) | keyOrB,
      (keyXYfRaw & keyMask) | keyOrC,
      (keyXYtRaw & keyMask) | keyOrD,
    ];
    for (let i = 0; i < 32; i++) {
      f32Keys[i] = XQF_COPYRIGHT.charCodeAt(i) & fKeyBytes[i % 4];
    }
  }

  // Decode 32 initial piece positions (0x10..0x2F)
  const rawQizi = bytes.subarray(0x10, 0x30);
  const qiziXY = new Uint8Array(32);
  if (version >= 12) {
    for (let i = 0; i < 32; i++) {
      qiziXY[(keyXYp + 1 + i) % 32] = (rawQizi[i] - keyXYp) & 0xff;
    }
  } else {
    for (let i = 0; i < 32; i++) {
      qiziXY[i] = (rawQizi[i] - keyXYp) & 0xff;
    }
  }

  const board: (XiangqiPiece | null)[][] = Array.from({ length: 10 }, () => Array(9).fill(null));
  for (let i = 0; i < 32; i++) {
    const xy = qiziXY[i];
    if (xy < 90) {
      const col = Math.floor(xy / 10);
      const rowFromBottom = xy % 10;
      const r = 9 - rowFromBottom;
      if (r >= 0 && r < 10 && col >= 0 && col < 9) {
        board[r][col] = { ...XQF_PIECE_SLOTS[i] };
      }
    }
  }

  // Validate both generals exist; fallback to standard board if corrupt/blank
  let hasRedK = false;
  let hasBlackK = false;
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (p?.type === "k") {
        if (p.side === "r") hasRedK = true;
        else hasBlackK = true;
      }
    }
  }
  if (!hasRedK || !hasBlackK) {
    throw new Error("Invalid XQF board position (missing general)");
  }

  const whoPlay: XiangqiSide = bytes[0x32] === 1 ? "b" : "r";
  const resultByte = bytes[0x33];
  const resultStr =
    resultByte === 1 ? "1-0" : resultByte === 2 ? "0-1" : resultByte === 3 ? "1/2-1/2" : "*";

  const titleA = readPascalGbk(bytes, 0x50, 63);
  const titleB = readPascalGbk(bytes, 0x90, 63);
  const matchName = readPascalGbk(bytes, 0xd0, 63);
  const matchTime = readPascalGbk(bytes, 0x110, 15);
  const matchAddr = readPascalGbk(bytes, 0x120, 15);
  const redPlayer = readPascalGbk(bytes, 0x130, 15);
  const blkPlayer = readPascalGbk(bytes, 0x140, 15);

  const meta: XiangqiGameMeta = {
    title: titleA || titleB || undefined,
    event: matchName || titleA || undefined,
    date: matchTime || undefined,
    site: matchAddr || undefined,
    red: redPlayer || undefined,
    black: blkPlayer || undefined,
    result: resultStr !== "*" ? resultStr : undefined,
  };

  // Decrypt payload stream from offset 0x400
  const payload = new Uint8Array(Math.max(0, bytes.length - 1024));
  if (version >= 11) {
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (bytes[1024 + i] - f32Keys[i % 32]) & 0xff;
    }
  } else {
    payload.set(bytes.subarray(1024));
  }

  let cursor = 0;
  function readBytes(n: number): Uint8Array | null {
    if (cursor + n > payload.length) return null;
    const slice = payload.subarray(cursor, cursor + n);
    cursor += n;
    return slice;
  }

  function readUint32LE(): number | null {
    const b = readBytes(4);
    if (!b) return null;
    return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  }

  interface XqfNode {
    from: [number, number] | null;
    to: [number, number] | null;
    comment?: string;
    child?: XqfNode;
  }

  function readNode(isRoot: boolean, keep: boolean, depth = 0): XqfNode | null {
    if (depth > 2000) return null;
    const info = readBytes(4);
    if (!info) return null;

    let hasChild = false;
    let hasSibling = false;
    let commentLen = 0;

    if (version <= 10) {
      hasChild = (info[2] & 0xf0) !== 0;
      hasSibling = (info[2] & 0x0f) !== 0;
      const rawLen = readUint32LE();
      if (rawLen === null) return null;
      commentLen = rawLen;
    } else {
      const flags = info[2] & 0xe0;
      hasChild = (flags & 0x80) !== 0;
      hasSibling = (flags & 0x40) !== 0;
      if ((flags & 0x20) !== 0) {
        const rawLen = readUint32LE();
        if (rawLen === null) return null;
        commentLen = Math.max(0, rawLen - keyRMKSize);
      }
    }

    let comment: string | undefined;
    if (commentLen > 0) {
      const cBytes = readBytes(commentLen);
      if (cBytes && keep) {
        comment = decodeGbk(cBytes).replace(/\0+$/g, "").trim() || undefined;
      }
    }

    let from: [number, number] | null = null;
    let to: [number, number] | null = null;
    if (!isRoot && keep) {
      const src = (info[0] - 24 - keyXYf) & 0xff;
      const dst = (info[1] - 32 - keyXYt) & 0xff;
      if (src < 90 && dst < 90) {
        from = [9 - (src % 10), Math.floor(src / 10)];
        to = [9 - (dst % 10), Math.floor(dst / 10)];
      }
    }

    const node: XqfNode = { from, to, comment };
    if (hasChild) {
      const child = readNode(false, keep, depth + 1);
      if (keep && child) node.child = child;
    }
    if (hasSibling) {
      // Skip variation siblings while preserving stream alignment
      readNode(false, false, depth + 1);
    }
    return keep ? node : null;
  }

  const root = payload.length >= 4 ? readNode(true, true) : null;

  // Infer starting turn from first move if board has standard piece on from-square
  let initialTurn: XiangqiSide = whoPlay;
  if (root?.child?.from) {
    const firstPiece = board[root.child.from[0]]?.[root.child.from[1]];
    if (firstPiece) {
      initialTurn = firstPiece.side;
    }
  }

  const startSnap = evaluateXiangqiSnapshotStatus({
    board,
    turn: initialTurn,
    halfmoveClock: 0,
    fullmoveNumber: 1,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
  });

  const stdBoard = createInitialXiangqiSnapshot().board;
  const hasCustomStart = !isSameBoard(board, stdBoard) || initialTurn !== "r";

  let state = createXiangqiFromSnapshot(
    startSnap,
    opts.mode ?? "ai",
    opts.difficulty ?? "medium",
    opts.playerSide ?? "r",
    Object.values(meta).some(Boolean) ? meta : undefined,
  );

  const warnings: string[] = [];
  const moveComments: Record<number, string> = {};
  if (root?.comment) {
    moveComments[0] = root.comment;
  }

  let appliedMoves = 0;
  let curr = root?.child;
  while (curr) {
    if (!curr.from || !curr.to) {
      warnings.push(`Stopped at invalid XQF move coordinate at ply ${appliedMoves + 1}`);
      break;
    }
    const legal = getLegalXiangqiMoves(state.board, state.turn);
    const matched = legal.find(
      (m) =>
        m.from[0] === curr!.from![0] &&
        m.from[1] === curr!.from![1] &&
        m.to[0] === curr!.to![0] &&
        m.to[1] === curr!.to![1],
    );
    if (!matched) {
      warnings.push(`Stopped at illegal XQF move at ply ${appliedMoves + 1}`);
      break;
    }
    state = makeXiangqiMove(state, matched);
    appliedMoves++;
    if (curr.comment) {
      moveComments[appliedMoves] = curr.comment;
    }
    curr = curr.child;
  }

  if (Object.keys(moveComments).length > 0) {
    state = { ...state, moveComments };
  }

  return {
    state,
    format: "xqf",
    appliedMoves,
    hasCustomStart,
    warnings,
  };
}

export function exportXiangqiToXqf(state: XiangqiState): Uint8Array {
  const { initial, moves } = getAllMovesForExport(state);
  const comments = state.moveComments ?? {};

  // Build 1024-byte header (XQF v1.0, unencrypted, universally compatible)
  const header = new Uint8Array(1024);
  header[0x00] = 0x58; // 'X'
  header[0x01] = 0x51; // 'Q'
  header[0x02] = 0x0a; // Version 1.0 (10)

  // Map initial board pieces into the 32 XQF piece slots
  const qiziXY = new Uint8Array(32).fill(0xff);
  const usedSlots = new Array<boolean>(32).fill(false);
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = initial.board[r][c];
      if (!p) continue;
      for (let i = 0; i < 32; i++) {
        if (!usedSlots[i] && XQF_PIECE_SLOTS[i].side === p.side && XQF_PIECE_SLOTS[i].type === p.type) {
          usedSlots[i] = true;
          qiziXY[i] = c * 10 + (9 - r);
          break;
        }
      }
    }
  }
  header.set(qiziXY, 0x10);

  // WhoPlay & Result
  header[0x32] = initial.turn === "b" ? 1 : 0;

  let finalState = createXiangqiFromSnapshot(initial, state.mode, state.difficulty, state.playerSide, state.meta);
  for (const m of moves) {
    finalState = makeXiangqiMove(finalState, m);
  }
  const result = determinePgnResult(state, finalState);
  header[0x33] = result === "1-0" ? 1 : result === "0-1" ? 2 : result === "1/2-1/2" ? 3 : 0;

  const stdBoard = createInitialXiangqiSnapshot().board;
  header[0x40] = isSameBoard(initial.board, stdBoard) ? 0 : 2; // 0 = full game, 2 = endgame/custom

  const today = new Date();
  const defaultDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const defaultRed =
    state.mode === "ai" ? (state.playerSide === "r" ? "Player" : `AI`) : "Red";
  const defaultBlack =
    state.mode === "ai" ? (state.playerSide === "b" ? "Player" : `AI`) : "Black";

  writePascalGbk(header, 0x50, 63, state.meta?.title || state.meta?.event || "中国象棋对局");
  writePascalGbk(header, 0xd0, 63, state.meta?.event || "PWA Util");
  writePascalGbk(header, 0x110, 15, state.meta?.date || defaultDate);
  writePascalGbk(header, 0x120, 15, state.meta?.site || "PWA Util");
  writePascalGbk(header, 0x130, 15, state.meta?.red || defaultRed);
  writePascalGbk(header, 0x140, 15, state.meta?.black || defaultBlack);

  // Encode move tree nodes (v1.0: 4-byte header + 4-byte uint32 LE commentLen + comment bytes)
  const chunks: Uint8Array[] = [header];

  function pushNode(fromByte: number, toByte: number, hasChild: boolean, commentText?: string) {
    const commentBytes = commentText ? encodeGbk(commentText) : new Uint8Array(0);
    const nodeBuf = new Uint8Array(8 + commentBytes.length);
    nodeBuf[0] = fromByte & 0xff;
    nodeBuf[1] = toByte & 0xff;
    nodeBuf[2] = hasChild ? 0xf0 : 0x00;
    nodeBuf[3] = 0x00;
    const len = commentBytes.length;
    nodeBuf[4] = len & 0xff;
    nodeBuf[5] = (len >>> 8) & 0xff;
    nodeBuf[6] = (len >>> 16) & 0xff;
    nodeBuf[7] = (len >>> 24) & 0xff;
    if (len > 0) {
      nodeBuf.set(commentBytes, 8);
    }
    chunks.push(nodeBuf);
  }

  // Root node
  pushNode(0, 0, moves.length > 0, comments[0]);

  // Main line move nodes
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const src = m.from[1] * 10 + (9 - m.from[0]);
    const dst = m.to[1] * 10 + (9 - m.to[0]);
    pushNode(src + 24, dst + 32, i < moves.length - 1, comments[i + 1]);
  }

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

// ==================== Unified Auto-Detect Importers ====================

function looksLikeFen(text: string): boolean {
  const firstLine = text.trim().split(/\r?\n/)[0]?.trim() ?? "";
  const firstToken = firstLine.split(/\s+/)[0] ?? "";
  return firstToken.split("/").length === 10 && /^[rnbakcpheRNBAKCPHE1-9/]+$/.test(firstToken);
}

export function importXiangqiText(
  raw: string,
  filename?: string,
  opts: XiangqiImportOptions = {},
): XiangqiImportResult {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) {
    throw new Error("Input is empty");
  }

  const lowerName = (filename ?? "").toLowerCase();

  // 1. JSON snapshot
  if (lowerName.endsWith(".json") || text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (isValidXiangqiState(parsed)) {
        return {
          state: parsed,
          format: "json",
          appliedMoves: (parsed.moveHistory?.length ?? parsed.moveLog.length) + (parsed.futureMoves?.length ?? 0),
          hasCustomStart: Boolean(parsed.initialSnapshot),
          warnings: [],
        };
      }
    } catch {
      if (lowerName.endsWith(".json")) {
        throw new Error("Invalid Xiangqi JSON file");
      }
    }
  }

  // 2. FEN (single line or .fen file without PGN tags)
  if (
    (lowerName.endsWith(".fen") || looksLikeFen(text)) &&
    !text.includes("[") &&
    !text.includes("\n")
  ) {
    const snap = parseXiangqiFen(text);
    const state = createXiangqiFromSnapshot(
      snap,
      opts.mode ?? "ai",
      opts.difficulty ?? "medium",
      opts.playerSide ?? "r",
    );
    return {
      state,
      format: "fen",
      appliedMoves: 0,
      hasCustomStart: true,
      warnings: [],
    };
  }

  // 3. UCCI / ICCS plain move sequence (e.g. "h2e2 h9g7 ...")
  const plainTokens = text.split(/\s+/).filter(Boolean);
  if (
    !text.includes("[") &&
    plainTokens.length > 0 &&
    plainTokens.every((tok) => /^[a-iA-I][0-9][-x:]?[a-iA-I][0-9]$/.test(tok))
  ) {
    let state = createXiangqiFromSnapshot(
      createInitialXiangqiSnapshot(),
      opts.mode ?? "ai",
      opts.difficulty ?? "medium",
      opts.playerSide ?? "r",
    );
    for (let i = 0; i < plainTokens.length; i++) {
      const move = resolveMoveToken(state.board, state.turn, plainTokens[i]);
      if (!move) {
        throw new Error(`Illegal UCCI/ICCS move '${plainTokens[i]}' at ply ${i + 1}`);
      }
      state = makeXiangqiMove(state, move);
    }
    return {
      state,
      format: "ucci",
      appliedMoves: plainTokens.length,
      hasCustomStart: false,
      warnings: [],
    };
  }

  // 4. PGN (or Chinese / WXF move list)
  return parseXiangqiPgn(text, opts);
}

export function importXiangqiBinary(
  bytes: Uint8Array,
  filename?: string,
  opts: XiangqiImportOptions = {},
): XiangqiImportResult {
  const lowerName = (filename ?? "").toLowerCase();
  if (lowerName.endsWith(".xqf") || isXqfBytes(bytes)) {
    return parseXqf(bytes, opts);
  }
  const text = decodeTextAuto(bytes);
  return importXiangqiText(text, filename, opts);
}

export function downloadXiangqiFile(
  content: string | Uint8Array,
  filename: string,
  mime = "application/octet-stream",
): void {
  const part: BlobPart =
    typeof content === "string" ? content : new Uint8Array(content);
  const blob = new Blob([part], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

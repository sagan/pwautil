import {
  cloneChessSnapshot,
  createChessFromSnapshot,
  createInitialSnapshot,
  evaluateSnapshotStatus,
  getLegalMoves,
  isValidChessState,
  makeChessMove,
  type CastlingRights,
  type ChessColor,
  type ChessDifficulty,
  type ChessGameMeta,
  type ChessMode,
  type ChessMove,
  type ChessPiece,
  type ChessPieceType,
  type ChessSnapshot,
  type ChessState,
} from "./engine";

export const STANDARD_START_FEN =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

const FILES = "abcdefgh";

const FIGURINE_MAP: Record<string, string> = {
  "♔": "K",
  "♕": "Q",
  "♖": "R",
  "♗": "B",
  "♘": "N",
  "♙": "",
  "♚": "K",
  "♛": "Q",
  "♜": "R",
  "♝": "B",
  "♞": "N",
  "♟": "",
};

export type ChessImportFormat = "pgn" | "fen" | "epd" | "uci" | "json";

export interface ChessImportOptions {
  mode?: ChessMode;
  difficulty?: ChessDifficulty;
  playerColor?: ChessColor;
}

export interface ChessImportResult {
  state: ChessState;
  format: ChessImportFormat;
  appliedMoves: number;
  hasCustomStart: boolean;
  warnings: string[];
}

export function squareToAlgebraic(r: number, c: number): string {
  return `${FILES[c]}${8 - r}`;
}

export function algebraicToSquare(sq: string): [number, number] | null {
  if (sq.length !== 2) return null;
  const c = FILES.indexOf(sq[0].toLowerCase());
  const rank = Number(sq[1]);
  if (c < 0 || !Number.isInteger(rank) || rank < 1 || rank > 8) return null;
  return [8 - rank, c];
}

// ==================== FEN Export & Import ====================

export function snapshotToFen(snap: ChessSnapshot): string {
  const rows: string[] = [];
  for (let r = 0; r < 8; r++) {
    let rowStr = "";
    let empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = snap.board[r][c];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          rowStr += String(empty);
          empty = 0;
        }
        rowStr += p.color === "w" ? p.type.toUpperCase() : p.type;
      }
    }
    if (empty > 0) rowStr += String(empty);
    rows.push(rowStr);
  }

  let castling = "";
  if (snap.castling.wK) castling += "K";
  if (snap.castling.wQ) castling += "Q";
  if (snap.castling.bK) castling += "k";
  if (snap.castling.bQ) castling += "q";
  if (!castling) castling = "-";

  const ep = snap.enPassant ? squareToAlgebraic(snap.enPassant[0], snap.enPassant[1]) : "-";
  const halfmove = Math.max(0, Math.floor(snap.halfmoveClock || 0));
  const fullmove = Math.max(1, Math.floor(snap.fullmoveNumber || 1));

  return `${rows.join("/")} ${snap.turn} ${castling} ${ep} ${halfmove} ${fullmove}`;
}

export function parseFen(raw: string): { snapshot: ChessSnapshot; isEpd: boolean } {
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  if (!cleaned) {
    throw new Error("Empty FEN string");
  }

  const tokens = cleaned.split(/\s+/);
  if (tokens.length < 4) {
    throw new Error("FEN must contain at least 4 space-separated fields");
  }

  const [placement, turnToken, castlingToken, epToken] = tokens;
  const ranks = placement.split("/");
  if (ranks.length !== 8) {
    throw new Error("FEN board placement must have 8 ranks");
  }

  const board: (ChessPiece | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  let whiteKings = 0;
  let blackKings = 0;

  for (let r = 0; r < 8; r++) {
    let c = 0;
    for (const ch of ranks[r]) {
      if (ch >= "1" && ch <= "8") {
        c += Number(ch);
      } else {
        const lower = ch.toLowerCase();
        if (!"pnbrqk".includes(lower)) {
          throw new Error(`Invalid FEN piece '${ch}' at rank ${8 - r}`);
        }
        if (c >= 8) {
          throw new Error(`Too many squares in FEN rank ${8 - r}`);
        }
        const color: ChessColor = ch === ch.toUpperCase() ? "w" : "b";
        const type = lower as ChessPieceType;
        if (type === "k") {
          if (color === "w") whiteKings++;
          else blackKings++;
        }
        board[r][c] = { color, type };
        c++;
      }
    }
    if (c !== 8) {
      throw new Error(`Invalid file count (${c}) in FEN rank ${8 - r}`);
    }
  }

  if (whiteKings !== 1 || blackKings !== 1) {
    throw new Error("FEN position must have exactly one white king and one black king");
  }

  if (turnToken !== "w" && turnToken !== "b") {
    throw new Error(`Invalid active color '${turnToken}' in FEN`);
  }
  const turn: ChessColor = turnToken;

  const castling: CastlingRights = { wK: false, wQ: false, bK: false, bQ: false };
  if (castlingToken !== "-") {
    for (const ch of castlingToken) {
      if (ch === "K") castling.wK = true;
      else if (ch === "Q") castling.wQ = true;
      else if (ch === "k") castling.bK = true;
      else if (ch === "q") castling.bQ = true;
      else throw new Error(`Invalid castling flag '${ch}' in FEN`);
    }
  }

  let enPassant: [number, number] | null = null;
  if (epToken !== "-") {
    const sq = algebraicToSquare(epToken);
    if (!sq || (sq[0] !== 2 && sq[0] !== 5)) {
      throw new Error(`Invalid en passant square '${epToken}' in FEN`);
    }
    enPassant = sq;
  }

  let halfmoveClock = 0;
  let fullmoveNumber = 1;
  let isEpd = false;

  if (tokens.length >= 6 && /^\d+$/.test(tokens[4]) && /^\d+$/.test(tokens[5])) {
    halfmoveClock = Math.max(0, Number(tokens[4]));
    fullmoveNumber = Math.max(1, Number(tokens[5]));
  } else {
    isEpd = tokens.length === 4 || !/^\d+$/.test(tokens[4] ?? "");
    // Check EPD opcodes like hmvc / fmvn if present
    const rest = tokens.slice(4).join(" ");
    const hmvcMatch = rest.match(/\bhmvc\s+(\d+)/);
    const fmvnMatch = rest.match(/\bfmvn\s+(\d+)/);
    if (hmvcMatch) halfmoveClock = Math.max(0, Number(hmvcMatch[1]));
    if (fmvnMatch) fullmoveNumber = Math.max(1, Number(fmvnMatch[1]));
  }

  const base: ChessSnapshot = {
    board,
    turn,
    castling,
    enPassant,
    halfmoveClock,
    fullmoveNumber,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
  };

  return {
    snapshot: evaluateSnapshotStatus(base),
    isEpd,
  };
}

// ==================== PGN Export ====================

function escapePgnTagValue(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ");
}

function getGameResultString(state: ChessState): string {
  // Determine result from the end of the game (including futureMoves if currently reviewing)
  let endStatus = state.status;
  let endWinner = state.winner;
  if (state.futureMoves && state.futureMoves.length > 0) {
    let cur = state;
    for (const m of state.futureMoves) {
      cur = makeChessMove(cur, m);
    }
    endStatus = cur.status;
    endWinner = cur.winner;
  }

  if (endStatus === "checkmate") {
    return endWinner === "w" ? "1-0" : "0-1";
  }
  if (endStatus === "stalemate" || endStatus === "draw") {
    return "1/2-1/2";
  }
  return state.meta?.result && ["1-0", "0-1", "1/2-1/2", "*"].includes(state.meta.result)
    ? state.meta.result
    : "*";
}

function formatTodayPgnDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}.${m}.${day}`;
}

export function exportGameToPgn(state: ChessState): string {
  const initSnap = state.initialSnapshot ?? createInitialSnapshot();
  const initFen = snapshotToFen(initSnap);
  const isCustomStart = initFen !== STANDARD_START_FEN;

  const allLogs = [...state.moveLog, ...(state.futureMoveLog ?? [])];
  const result = getGameResultString(state);

  const defaultWhite =
    state.mode === "ai"
      ? state.playerColor === "w"
        ? "Player"
        : `AI (${state.difficulty})`
      : "White";
  const defaultBlack =
    state.mode === "ai"
      ? state.playerColor === "b"
        ? "Player"
        : `AI (${state.difficulty})`
      : "Black";

  const headers: [string, string][] = [
    ["Event", state.meta?.event || "Casual Game"],
    ["Site", state.meta?.site || "pwautil"],
    ["Date", state.meta?.date || formatTodayPgnDate()],
    ["Round", state.meta?.round || "?"],
    ["White", state.meta?.white || defaultWhite],
    ["Black", state.meta?.black || defaultBlack],
    ["Result", result],
  ];

  if (state.meta?.opening) {
    headers.push(["Opening", state.meta.opening]);
  }
  if (isCustomStart) {
    headers.push(["SetUp", "1"]);
    headers.push(["FEN", initFen]);
  }

  const headerText = headers
    .map(([k, v]) => `[${k} "${escapePgnTagValue(v)}"]`)
    .join("\n");

  const tokens: string[] = [];
  let moveNum = Math.max(1, initSnap.fullmoveNumber || 1);
  let turn: ChessColor = initSnap.turn;

  for (let i = 0; i < allLogs.length; i++) {
    const san = allLogs[i];
    if (turn === "w") {
      tokens.push(`${moveNum}.`);
      tokens.push(san);
      turn = "b";
    } else {
      if (i === 0) {
        tokens.push(`${moveNum}...`);
      }
      tokens.push(san);
      turn = "w";
      moveNum++;
    }
  }
  tokens.push(result);

  // Wrap movetext cleanly at ~80 chars per line
  const lines: string[] = [];
  let line = "";
  for (const tok of tokens) {
    if (!line) {
      line = tok;
    } else if (line.length + 1 + tok.length <= 80) {
      line += " " + tok;
    } else {
      lines.push(line);
      line = tok;
    }
  }
  if (line) lines.push(line);

  return `${headerText}\n\n${lines.join("\n")}\n`;
}

// ==================== PGN / SAN / LAN / UCI Parsing ====================

function normalizeMoveToken(raw: string): string {
  let s = raw.trim();
  // Replace figurine unicode symbols
  s = s.replace(/[♔♕♖♗♘♙♚♛♜♝♞♟]/g, (m) => FIGURINE_MAP[m] ?? m);
  // Strip trailing check/mate/annotation glyphs
  s = s.replace(/[+#!?‼⁉⁈⁇]+$/g, "");
  // Strip e.p. suffix
  s = s.replace(/e\.p\.$/i, "");
  return s.trim();
}

export function resolveMoveToken(snap: ChessSnapshot, rawToken: string): ChessMove | null {
  const token = normalizeMoveToken(rawToken);
  if (!token) return null;

  const legal = getLegalMoves(snap, snap.turn);
  if (legal.length === 0) return null;

  // 1. Castling (O-O, 0-0, O-O-O, 0-0-0)
  const upperCastle = token.toUpperCase().replace(/0/g, "O");
  if (upperCastle === "O-O" || upperCastle === "OO") {
    return legal.find((m) => m.isCastle === "K") ?? null;
  }
  if (upperCastle === "O-O-O" || upperCastle === "OOO") {
    return legal.find((m) => m.isCastle === "Q") ?? null;
  }

  // 2. UCI / Long Algebraic Notation: e.g. e2e4, e2-e4, e2xe4, e7e8q, Ng1-f3, Nb1xc3, e7-e8=Q
  const lanMatch = token.match(
    /^([KQRBN])?([a-h][1-8])[-x:]?([a-h][1-8])(?:=?([QRBNqrbn]))?$/,
  );
  if (lanMatch) {
    const [, pieceHint, fromStr, toStr, promoStr] = lanMatch;
    const fromSq = algebraicToSquare(fromStr);
    const toSq = algebraicToSquare(toStr);
    if (fromSq && toSq) {
      const promo = promoStr ? (promoStr.toLowerCase() as ChessPieceType) : undefined;
      const pieceType = pieceHint ? (pieceHint.toLowerCase() as ChessPieceType) : undefined;
      const found = legal.find(
        (m) =>
          m.from[0] === fromSq[0] &&
          m.from[1] === fromSq[1] &&
          m.to[0] === toSq[0] &&
          m.to[1] === toSq[1] &&
          (promo ? m.promotion === promo : !m.promotion) &&
          (!pieceType || snap.board[m.from[0]][m.from[1]]?.type === pieceType),
      );
      if (found) return found;
    }
  }

  // 3. Standard Algebraic Notation (SAN): e.g. e4, exd5, Nf3, Nbd2, R1e2, Qh4e1, e8=Q, exd8=N
  const sanMatch = token.match(
    /^([KQRBN])?([a-h])?([1-8])?[x:]?([a-h][1-8])(?:=?([QRBNqrbn]))?$/,
  );
  if (!sanMatch) return null;

  const [, pieceLetter, fromFileChar, fromRankChar, toStr, promoStr] = sanMatch;
  const toSq = algebraicToSquare(toStr);
  if (!toSq) return null;

  const targetPiece: ChessPieceType = pieceLetter
    ? (pieceLetter.toLowerCase() as ChessPieceType)
    : "p";
  const fromFile = fromFileChar ? FILES.indexOf(fromFileChar) : -1;
  const fromRank = fromRankChar ? 8 - Number(fromRankChar) : -1;
  const promo = promoStr ? (promoStr.toLowerCase() as ChessPieceType) : undefined;

  const matches = legal.filter((m) => {
    if (m.to[0] !== toSq[0] || m.to[1] !== toSq[1]) return false;
    const p = snap.board[m.from[0]][m.from[1]];
    if (!p || p.type !== targetPiece) return false;
    if (fromFile >= 0 && m.from[1] !== fromFile) return false;
    if (fromRank >= 0 && m.from[0] !== fromRank) return false;
    if (promo) {
      if (m.promotion !== promo) return false;
    } else if (m.promotion) {
      return false;
    }
    return true;
  });

  if (matches.length === 1) return matches[0];
  return null;
}

function tokenizePgnMovetext(movetext: string): {
  tokens: string[];
  resultToken?: string;
} {
  // Strip comments and nested variations character by character
  let stripped = "";
  let inBrace = false;
  let inLineComment = false;
  let parenDepth = 0;

  for (let i = 0; i < movetext.length; i++) {
    const ch = movetext[i];
    if (inLineComment) {
      if (ch === "\n" || ch === "\r") {
        inLineComment = false;
        stripped += " ";
      }
      continue;
    }
    if (inBrace) {
      if (ch === "}") {
        inBrace = false;
        stripped += " ";
      }
      continue;
    }
    if (ch === ";") {
      inLineComment = true;
      continue;
    }
    if (ch === "{") {
      inBrace = true;
      continue;
    }
    if (ch === "(") {
      parenDepth++;
      stripped += " ";
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth--;
      stripped += " ";
      continue;
    }
    if (parenDepth > 0) continue;

    stripped += ch;
  }

  const rawTokens = stripped
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const tokens: string[] = [];
  let resultToken: string | undefined;

  for (let tok of rawTokens) {
    // Result markers
    if (tok === "1-0" || tok === "0-1" || tok === "1/2-1/2" || tok === "*") {
      resultToken = tok;
      break;
    }
    // Numeric Annotation Glyphs ($1, $14, etc.)
    if (/^\$\d+$/.test(tok)) continue;
    // Standalone move numbers like "1.", "12...", "..."
    if (/^\d+\.+$/.test(tok) || /^\.+$/.test(tok)) continue;
    // Move number glued to move like "1.e4" or "12...Nf6"
    tok = tok.replace(/^\d+\.+/, "").replace(/^\.+/, "");
    if (!tok) continue;
    if (tok === "1-0" || tok === "0-1" || tok === "1/2-1/2" || tok === "*") {
      resultToken = tok;
      break;
    }
    tokens.push(tok);
  }

  return { tokens, resultToken };
}

export function parsePgnToState(
  rawText: string,
  options: ChessImportOptions = {},
): ChessImportResult {
  const text = rawText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!text) {
    throw new Error("Empty PGN input");
  }

  const lines = text.split("\n");
  const tags: Record<string, string> = {};
  const movetextLines: string[] = [];
  let inMovetext = false;
  let hasHeaders = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (hasHeaders && !inMovetext) {
        inMovetext = true;
      }
      continue;
    }

    const tagMatch = trimmed.match(/^\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]$/);
    if (tagMatch) {
      // If we already collected movetext, a new tag block indicates the start of a 2nd game in a multi-game PGN
      if (inMovetext && movetextLines.length > 0) {
        break;
      }
      hasHeaders = true;
      const key = tagMatch[1];
      const val = tagMatch[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      tags[key] = val;
    } else {
      inMovetext = true;
      movetextLines.push(trimmed);
    }
  }

  const meta: ChessGameMeta | undefined = hasHeaders
    ? {
        event: tags.Event && tags.Event !== "?" ? tags.Event : undefined,
        site: tags.Site && tags.Site !== "?" ? tags.Site : undefined,
        date: tags.Date && tags.Date !== "????.??.??" ? tags.Date : undefined,
        round: tags.Round && tags.Round !== "?" ? tags.Round : undefined,
        white: tags.White && tags.White !== "?" ? tags.White : undefined,
        black: tags.Black && tags.Black !== "?" ? tags.Black : undefined,
        result: tags.Result,
        opening: tags.Opening || tags.ECO,
      }
    : undefined;

  let startSnap = createInitialSnapshot();
  let hasCustomStart = false;
  if (tags.FEN) {
    startSnap = parseFen(tags.FEN).snapshot;
    hasCustomStart = snapshotToFen(startSnap) !== STANDARD_START_FEN;
  }

  const { tokens, resultToken } = tokenizePgnMovetext(movetextLines.join("\n"));
  if (meta && !meta.result && resultToken) {
    meta.result = resultToken;
  }

  let state = createChessFromSnapshot(
    startSnap,
    options.mode ?? "ai",
    options.difficulty ?? "medium",
    options.playerColor ?? "w",
    meta,
  );

  const warnings: string[] = [];
  let appliedMoves = 0;
  let uciLikeCount = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(tok)) {
      uciLikeCount++;
    }
    const move = resolveMoveToken(state, tok);
    if (!move) {
      throw new Error(`Illegal or unrecognized move #${i + 1}: "${tok}"`);
    }
    state = makeChessMove(state, move);
    appliedMoves++;
  }

  if (appliedMoves === 0 && !hasCustomStart && !hasHeaders) {
    throw new Error("No valid chess moves or FEN found");
  }

  const format: ChessImportFormat =
    !hasHeaders && appliedMoves > 0 && uciLikeCount === appliedMoves ? "uci" : "pgn";

  return {
    state,
    format,
    appliedMoves,
    hasCustomStart,
    warnings,
  };
}

// ==================== Auto-Detect Importer ====================

function looksLikeFenLine(line: string): boolean {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 4) return false;
  const ranks = parts[0].split("/");
  if (ranks.length !== 8) return false;
  if (!/^[pnbrqkPNBRQK1-8/]+$/.test(parts[0])) return false;
  if (parts[1] !== "w" && parts[1] !== "b") return false;
  return true;
}

export function importChessText(
  rawText: string,
  filename?: string,
  options: ChessImportOptions = {},
): ChessImportResult {
  const text = rawText.replace(/^\uFEFF/, "").trim();
  if (!text) {
    throw new Error("Empty input");
  }

  const ext = filename?.split(".").pop()?.toLowerCase() ?? "";

  // 1. JSON saved state
  if (ext === "json" || text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (isValidChessState(parsed)) {
        const snap = cloneChessSnapshot(parsed);
        const state: ChessState = {
          ...parsed,
          ...snap,
          mode: options.mode ?? parsed.mode ?? "ai",
          difficulty: options.difficulty ?? parsed.difficulty ?? "medium",
          playerColor: options.playerColor ?? parsed.playerColor ?? "w",
        };
        return {
          state,
          format: "json",
          appliedMoves: state.moveLog.length,
          hasCustomStart: Boolean(state.initialSnapshot),
          warnings: [],
        };
      }
    } catch {
      // Fall through to FEN/PGN detection
    }
  }

  // 2. FEN / EPD detection
  const nonEmptyLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith(";"));

  const hasPgnHeaders = nonEmptyLines.some((l) => /^\[[A-Za-z0-9_]+\s+"/.test(l));
  if (!hasPgnHeaders && nonEmptyLines.length >= 1 && looksLikeFenLine(nonEmptyLines[0])) {
    const { snapshot, isEpd } = parseFen(nonEmptyLines[0]);
    const state = createChessFromSnapshot(
      snapshot,
      options.mode ?? "ai",
      options.difficulty ?? "medium",
      options.playerColor ?? snapshot.turn,
    );
    return {
      state,
      format: ext === "epd" || isEpd ? "epd" : "fen",
      appliedMoves: 0,
      hasCustomStart: true,
      warnings: [],
    };
  }

  // 3. PGN / SAN / UCI move list
  return parsePgnToState(text, options);
}

// ==================== File Download Helper ====================

export function downloadChessFile(
  content: string,
  filename: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

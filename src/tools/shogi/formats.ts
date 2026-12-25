import {
  HAND_ORDER,
  createEmptyHand,
  createInitialShogiBoard,
  createInitialShogiSnapshot,
  createShogiFromSnapshot,
  evaluateShogiSnapshotStatus,
  getLegalShogiMoves,
  isValidShogiState,
  makeShogiMove,
  positionKey,
  type ShogiBaseType,
  type ShogiDifficulty,
  type ShogiGameMeta,
  type ShogiHand,
  type ShogiHandType,
  type ShogiMode,
  type ShogiMove,
  type ShogiPiece,
  type ShogiSide,
  type ShogiSnapshot,
  type ShogiState,
} from "./engine";

export type ShogiImportFormat = "kif" | "kifu" | "csa" | "ki2" | "sfen" | "json";

export interface ShogiImportOptions {
  mode?: ShogiMode;
  difficulty?: ShogiDifficulty;
  playerSide?: ShogiSide;
}

export interface ShogiImportResult {
  state: ShogiState;
  format: ShogiImportFormat;
  appliedMoves: number;
  hasCustomStart: boolean;
  warnings: string[];
}

export const STANDARD_START_SFEN =
  "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

const FULLWIDTH_DIGITS = ["", "１", "２", "３", "４", "５", "６", "７", "８", "９"];
const RANK_KANJI = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

const UNPROMOTED_KANJI: Record<ShogiBaseType, string> = {
  K: "玉",
  R: "飛",
  B: "角",
  G: "金",
  S: "銀",
  N: "桂",
  L: "香",
  P: "歩",
};

const KIF_PROMOTED_KANJI: Record<ShogiBaseType, string> = {
  K: "玉",
  R: "龍",
  B: "馬",
  G: "金",
  S: "成銀",
  N: "成桂",
  L: "成香",
  P: "と",
};

const BOD_PROMOTED_KANJI: Record<ShogiBaseType, string> = {
  K: "玉",
  R: "龍",
  B: "馬",
  G: "金",
  S: "全",
  N: "圭",
  L: "杏",
  P: "と",
};

const CSA_UNPROMOTED: Record<ShogiBaseType, string> = {
  K: "OU",
  R: "HI",
  B: "KA",
  G: "KI",
  S: "GI",
  N: "KE",
  L: "KY",
  P: "FU",
};

const CSA_PROMOTED: Partial<Record<ShogiBaseType, string>> = {
  R: "RY",
  B: "UM",
  S: "NG",
  N: "NK",
  L: "NY",
  P: "TO",
};

const CSA_TO_PIECE: Record<string, { type: ShogiBaseType; promoted: boolean }> = {
  OU: { type: "K", promoted: false },
  HI: { type: "R", promoted: false },
  KA: { type: "B", promoted: false },
  KI: { type: "G", promoted: false },
  GI: { type: "S", promoted: false },
  KE: { type: "N", promoted: false },
  KY: { type: "L", promoted: false },
  FU: { type: "P", promoted: false },
  RY: { type: "R", promoted: true },
  UM: { type: "B", promoted: true },
  NG: { type: "S", promoted: true },
  NK: { type: "N", promoted: true },
  NY: { type: "L", promoted: true },
  TO: { type: "P", promoted: true },
};

const KANJI_TO_PIECE: Record<string, { type: ShogiBaseType; promoted: boolean }> = {
  玉: { type: "K", promoted: false },
  王: { type: "K", promoted: false },
  飛: { type: "R", promoted: false },
  角: { type: "B", promoted: false },
  金: { type: "G", promoted: false },
  銀: { type: "S", promoted: false },
  桂: { type: "N", promoted: false },
  香: { type: "L", promoted: false },
  歩: { type: "P", promoted: false },
  龍: { type: "R", promoted: true },
  竜: { type: "R", promoted: true },
  馬: { type: "B", promoted: true },
  成銀: { type: "S", promoted: true },
  全: { type: "S", promoted: true },
  成桂: { type: "N", promoted: true },
  圭: { type: "N", promoted: true },
  今: { type: "N", promoted: true },
  成香: { type: "L", promoted: true },
  杏: { type: "L", promoted: true },
  仝: { type: "L", promoted: true },
  と: { type: "P", promoted: true },
  と金: { type: "P", promoted: true },
};

const HAND_TOTAL_MAX: Record<ShogiHandType, number> = {
  R: 2,
  B: 2,
  G: 4,
  S: 4,
  N: 4,
  L: 4,
  P: 18,
};

const KANJI_NUM: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

function toFullwidthFile(c: number): string {
  return FULLWIDTH_DIGITS[9 - c];
}

function toRankKanji(r: number): string {
  return RANK_KANJI[r + 1];
}

function toAsciiSquare(r: number, c: number): string {
  return `${9 - c}${r + 1}`;
}

function parseFileChar(ch: string): number | null {
  if (ch >= "1" && ch <= "9") return Number(ch);
  const fw = FULLWIDTH_DIGITS.indexOf(ch);
  if (fw >= 1) return fw;
  return null;
}

function parseRankChar(ch: string): number | null {
  if (ch >= "1" && ch <= "9") return Number(ch);
  const rk = RANK_KANJI.indexOf(ch);
  if (rk >= 1) return rk;
  const fw = FULLWIDTH_DIGITS.indexOf(ch);
  if (fw >= 1) return fw;
  return null;
}

function fileRankToRC(file: number, rank: number): [number, number] | null {
  if (file < 1 || file > 9 || rank < 1 || rank > 9) return null;
  return [rank - 1, 9 - file];
}

function parseKanjiCount(str: string): number {
  const s = str.trim();
  if (!s) return 1;
  if (/^\d+$/.test(s)) return Number(s);
  if (s === "十") return 10;
  if (s.startsWith("十")) {
    return 10 + (KANJI_NUM[s.slice(1)] ?? 0);
  }
  return KANJI_NUM[s] ?? 1;
}

function formatKanjiCount(n: number): string {
  if (n <= 1) return "";
  if (n < 10) return RANK_KANJI[n];
  if (n === 10) return "十";
  if (n < 20) return `十${RANK_KANJI[n - 10]}`;
  return String(n);
}

function getAllMoves(state: ShogiState): ShogiMove[] {
  return [...(state.moveHistory ?? []), ...(state.futureMoves ?? [])];
}

function getInitialSnapshotForExport(state: ShogiState): ShogiSnapshot {
  return state.initialSnapshot ?? createInitialShogiSnapshot();
}

function isStandardStart(snap: ShogiSnapshot): boolean {
  return snapshotToSfen(snap) === STANDARD_START_SFEN;
}

function formatDateYMDHMS(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${y}/${m}/${day} ${hh}:${mm}:${ss}`;
}

function defaultPlayerNames(state: ShogiState): { sente: string; gote: string } {
  const defSente =
    state.mode === "ai"
      ? state.playerSide === "s"
        ? "先手"
        : `AI (${state.difficulty})`
      : "先手";
  const defGote =
    state.mode === "ai"
      ? state.playerSide === "g"
        ? "後手"
        : `AI (${state.difficulty})`
      : "後手";
  return {
    sente: state.meta?.sente || defSente,
    gote: state.meta?.gote || defGote,
  };
}

function getFinalStatus(state: ShogiState): { status: ShogiSnapshot["status"]; winner: ShogiSide | null } {
  if (!state.futureMoves || state.futureMoves.length === 0) {
    return { status: state.status, winner: state.winner };
  }
  let cur = state;
  for (const m of state.futureMoves) {
    cur = makeShogiMove(cur, m);
  }
  return { status: cur.status, winner: cur.winner };
}

// ==================== Encoding Helper (UTF-8 / Shift-JIS) ====================

/**
 * Decode a File/ArrayBuffer as UTF-8 if valid, otherwise fall back to Shift-JIS
 * (standard encoding for legacy .kif / .ki2 / .csa files).
 */
export function decodeShogiFileBuffer(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("shift-jis").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

// ==================== SFEN / USI Export & Import ====================

const USI_RANK_LETTERS = "abcdefghi";

export function snapshotToSfen(snap: ShogiSnapshot, moveNum = 1): string {
  const rows: string[] = [];
  for (let r = 0; r < 9; r++) {
    let row = "";
    let empty = 0;
    for (let c = 0; c < 9; c++) {
      const p = snap.board[r][c];
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        const ch = p.side === "s" ? p.type : p.type.toLowerCase();
        row += p.promoted ? `+${ch}` : ch;
      }
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }

  let handStr = "";
  for (const side of ["s", "g"] as const) {
    for (const t of HAND_ORDER) {
      const cnt = snap.hands[side][t];
      if (cnt > 0) {
        const ch = side === "s" ? t : t.toLowerCase();
        handStr += cnt > 1 ? `${cnt}${ch}` : ch;
      }
    }
  }
  if (!handStr) handStr = "-";

  const turnCh = snap.turn === "s" ? "b" : "w";
  return `${rows.join("/")} ${turnCh} ${handStr} ${Math.max(1, moveNum)}`;
}

export function parseSfen(raw: string): ShogiSnapshot {
  const cleaned = raw.replace(/^\uFEFF/, "").trim();
  const tokens = cleaned.split(/\s+/);
  if (tokens.length < 3) {
    throw new Error("SFEN requires at least board, turn, and hand fields");
  }

  const [placement, turnTok, handTok] = tokens;
  const ranks = placement.split("/");
  if (ranks.length !== 9) {
    throw new Error("SFEN board must have 9 ranks");
  }

  const board: (ShogiPiece | null)[][] = Array.from({ length: 9 }, () => Array(9).fill(null));
  for (let r = 0; r < 9; r++) {
    let c = 0;
    let promoted = false;
    for (const ch of ranks[r]) {
      if (ch === "+") {
        promoted = true;
        continue;
      }
      if (ch >= "1" && ch <= "9") {
        c += Number(ch);
        promoted = false;
        continue;
      }
      const upper = ch.toUpperCase();
      if (!"KRBGSNLP".includes(upper)) {
        throw new Error(`Invalid SFEN piece '${ch}'`);
      }
      if (c >= 9) {
        throw new Error(`Too many squares in SFEN rank ${r + 1}`);
      }
      const side: ShogiSide = ch === upper ? "s" : "g";
      board[r][c] = { side, type: upper as ShogiBaseType, promoted };
      promoted = false;
      c++;
    }
    if (c !== 9) {
      throw new Error(`Invalid file count (${c}) in SFEN rank ${r + 1}`);
    }
  }

  if (turnTok !== "b" && turnTok !== "w") {
    throw new Error(`Invalid SFEN turn '${turnTok}'`);
  }
  const turn: ShogiSide = turnTok === "b" ? "s" : "g";

  const hands: Record<ShogiSide, ShogiHand> = {
    s: createEmptyHand(),
    g: createEmptyHand(),
  };
  if (handTok !== "-") {
    const re = /(\d*)([RBGSNLPrbgsnlp])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(handTok)) !== null) {
      const cnt = m[1] ? Number(m[1]) : 1;
      const ch = m[2];
      const upper = ch.toUpperCase() as ShogiHandType;
      const side: ShogiSide = ch === upper ? "s" : "g";
      hands[side][upper] += cnt;
    }
  }

  const key = positionKey(board, hands, turn);
  return evaluateShogiSnapshotStatus({
    board,
    hands,
    turn,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
    positionCounts: { [key]: 1 },
  });
}

function resolveUsiMove(snap: ShogiSnapshot, tok: string): ShogiMove | null {
  const s = tok.trim();
  const legal = getLegalShogiMoves(snap.board, snap.hands, snap.turn);

  // Drop: e.g. P*5e
  const dropMatch = s.match(/^([RBGSNLP])\*([1-9])([a-i])$/);
  if (dropMatch) {
    const dropType = dropMatch[1] as ShogiHandType;
    const file = Number(dropMatch[2]);
    const rank = USI_RANK_LETTERS.indexOf(dropMatch[3]) + 1;
    const to = fileRankToRC(file, rank);
    if (!to) return null;
    return legal.find((m) => m.from === null && m.dropType === dropType && m.to[0] === to[0] && m.to[1] === to[1]) ?? null;
  }

  // Board move: e.g. 7g7f or 2b3c+
  const moveMatch = s.match(/^([1-9])([a-i])([1-9])([a-i])(\+)?$/);
  if (moveMatch) {
    const from = fileRankToRC(Number(moveMatch[1]), USI_RANK_LETTERS.indexOf(moveMatch[2]) + 1);
    const to = fileRankToRC(Number(moveMatch[3]), USI_RANK_LETTERS.indexOf(moveMatch[4]) + 1);
    const promote = Boolean(moveMatch[5]);
    if (!from || !to) return null;
    return (
      legal.find(
        (m) =>
          m.from !== null &&
          m.from[0] === from[0] &&
          m.from[1] === from[1] &&
          m.to[0] === to[0] &&
          m.to[1] === to[1] &&
          Boolean(m.promote) === promote,
      ) ?? null
    );
  }
  return null;
}

// ==================== BOD Diagram & Handicaps (for KIF / KI2) ====================

function formatHandKanji(hand: ShogiHand): string {
  const parts: string[] = [];
  for (const t of HAND_ORDER) {
    const cnt = hand[t];
    if (cnt > 0) {
      parts.push(`${UNPROMOTED_KANJI[t]}${formatKanjiCount(cnt)}`);
    }
  }
  return parts.length > 0 ? parts.join("　") : "なし";
}

function formatBodDiagram(snap: ShogiSnapshot): string[] {
  const lines: string[] = [];
  lines.push(`後手の持駒：${formatHandKanji(snap.hands.g)}`);
  lines.push("  ９ ８ ７ ６ ５ ４ ３ ２ １");
  lines.push("+---------------------------+");
  for (let r = 0; r < 9; r++) {
    let row = "|";
    for (let c = 0; c < 9; c++) {
      const p = snap.board[r][c];
      if (!p) {
        row += " ・";
      } else {
        const prefix = p.side === "g" ? "v" : " ";
        const ch = p.promoted ? BOD_PROMOTED_KANJI[p.type] : UNPROMOTED_KANJI[p.type];
        row += `${prefix}${ch}`;
      }
    }
    row += `|${toRankKanji(r)}`;
    lines.push(row);
  }
  lines.push("+---------------------------+");
  lines.push(`先手の持駒：${formatHandKanji(snap.hands.s)}`);
  if (snap.turn === "g") {
    lines.push("後手番");
  }
  return lines;
}

function parseBodHand(val: string): ShogiHand {
  const hand = createEmptyHand();
  const s = val.trim();
  if (!s || s === "なし" || s === "無し" || s === "-") return hand;
  const tokens = s.split(/[\s　,、]+/).filter(Boolean);
  for (const tok of tokens) {
    const pieceChar = tok[0];
    const info = KANJI_TO_PIECE[pieceChar];
    if (info && info.type !== "K") {
      const cnt = parseKanjiCount(tok.slice(1));
      hand[info.type as ShogiHandType] += cnt;
    }
  }
  return hand;
}

function createHandicapSnapshot(handicapName: string): ShogiSnapshot | null {
  const h = handicapName.replace(/[\s　]/g, "");
  if (!h || h === "平手") return createInitialShogiSnapshot();

  const board = createInitialShogiBoard();
  const remove = (file: number, rank: number) => {
    const rc = fileRankToRC(file, rank);
    if (rc) board[rc[0]][rc[1]] = null;
  };

  let turn: ShogiSide = "g"; // In Japanese Shogi handicaps, Uwate (Gote) moves first!
  if (h === "香落ち") {
    remove(1, 1);
  } else if (h === "右香落ち") {
    remove(9, 1);
  } else if (h === "角落ち") {
    remove(2, 2);
  } else if (h === "飛車落ち" || h === "飛落ち") {
    remove(8, 2);
  } else if (h === "飛香落ち") {
    remove(8, 2);
    remove(1, 1);
  } else if (h === "二枚落ち") {
    remove(8, 2);
    remove(2, 2);
  } else if (h === "四枚落ち") {
    remove(8, 2);
    remove(2, 2);
    remove(1, 1);
    remove(9, 1);
  } else if (h === "六枚落ち") {
    remove(8, 2);
    remove(2, 2);
    remove(1, 1);
    remove(9, 1);
    remove(2, 1);
    remove(8, 1);
  } else if (h === "八枚落ち") {
    remove(8, 2);
    remove(2, 2);
    remove(1, 1);
    remove(9, 1);
    remove(2, 1);
    remove(8, 1);
    remove(3, 1);
    remove(7, 1);
  } else if (h === "十枚落ち") {
    remove(8, 2);
    remove(2, 2);
    remove(1, 1);
    remove(9, 1);
    remove(2, 1);
    remove(8, 1);
    remove(3, 1);
    remove(7, 1);
    remove(4, 1);
    remove(6, 1);
  } else {
    return null;
  }

  const hands: Record<ShogiSide, ShogiHand> = { s: createEmptyHand(), g: createEmptyHand() };
  const key = positionKey(board, hands, turn);
  return evaluateShogiSnapshotStatus({
    board,
    hands,
    turn,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
    positionCounts: { [key]: 1 },
  });
}

function parseKifHeadersAndBod(lines: string[]): {
  snapshot: ShogiSnapshot;
  meta: ShogiGameMeta;
  hasCustomStart: boolean;
} {
  const meta: ShogiGameMeta = {};
  let hasBod = false;
  const bodRows: (ShogiPiece | null)[][] = [];
  const hands: Record<ShogiSide, ShogiHand> = { s: createEmptyHand(), g: createEmptyHand() };
  let turnOverride: ShogiSide | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith("#") || line.startsWith("*")) continue;
    if (line.startsWith("変化：") || line.startsWith("変化:")) break;

    // BOD board row: |v香v桂v銀v金v玉v金v銀v桂v香|一
    const bodMatch = line.match(/^\|(.+)\|[一二三四五六七八九]$/);
    if (bodMatch && bodRows.length < 9) {
      hasBod = true;
      const content = bodMatch[1];
      const row: (ShogiPiece | null)[] = [];
      let idx = 0;
      while (idx < content.length && row.length < 9) {
        const prefix = content[idx];
        const ch = content[idx + 1];
        if (!ch) break;
        if (ch === "・" || ch === " " || ch === "　") {
          row.push(null);
        } else {
          const info = KANJI_TO_PIECE[ch];
          if (info) {
            const side: ShogiSide = prefix === "v" || prefix === "V" ? "g" : "s";
            row.push({ side, type: info.type, promoted: info.promoted });
          } else {
            row.push(null);
          }
        }
        idx += 2;
      }
      while (row.length < 9) row.push(null);
      bodRows.push(row);
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === "後手番" || trimmed === "上手番") {
      turnOverride = "g";
      continue;
    }
    if (trimmed === "先手番" || trimmed === "下手番") {
      turnOverride = "s";
      continue;
    }

    const kv = trimmed.match(/^([^：:]+)[：:](.*)$/);
    if (kv) {
      const key = kv[1].trim();
      const val = kv[2].trim();
      if (key === "先手" || key === "下手") meta.sente = val;
      else if (key === "後手" || key === "上手") meta.gote = val;
      else if (key === "棋戦") meta.event = val;
      else if (key === "場所") meta.site = val;
      else if (key === "開始日時") meta.date = val;
      else if (key === "手合割") meta.handicap = val;
      else if (key === "先手の持駒" || key === "下手の持駒") hands.s = parseBodHand(val);
      else if (key === "後手の持駒" || key === "上手の持駒") hands.g = parseBodHand(val);
    }
  }

  if (hasBod && bodRows.length === 9) {
    const turn: ShogiSide = turnOverride ?? "s";
    const key = positionKey(bodRows, hands, turn);
    const snap = evaluateShogiSnapshotStatus({
      board: bodRows,
      hands,
      turn,
      lastMove: null,
      moveLog: [],
      status: "playing",
      winner: null,
      inCheck: false,
      positionCounts: { [key]: 1 },
    });
    return { snapshot: snap, meta, hasCustomStart: !isStandardStart(snap) };
  }

  if (meta.handicap && meta.handicap !== "平手" && meta.handicap !== "その他") {
    const hSnap = createHandicapSnapshot(meta.handicap);
    if (hSnap) {
      return { snapshot: hSnap, meta, hasCustomStart: !isStandardStart(hSnap) };
    }
  }

  return { snapshot: createInitialShogiSnapshot(), meta, hasCustomStart: false };
}

// ==================== KIF / KIFU Export ====================

function pieceKifName(piece: ShogiPiece): string {
  return piece.promoted ? KIF_PROMOTED_KANJI[piece.type] : UNPROMOTED_KANJI[piece.type];
}

export function exportGameToKifu(state: ShogiState): string {
  const initSnap = getInitialSnapshotForExport(state);
  const customStart = !isStandardStart(initSnap);
  const { sente, gote } = defaultPlayerNames(state);
  const allMoves = getAllMoves(state);

  const lines: string[] = [];
  lines.push("#KIF version=2.0 encoding=UTF-8");
  lines.push(`開始日時：${state.meta?.date || formatDateYMDHMS()}`);
  if (state.meta?.event) lines.push(`棋戦：${state.meta.event}`);
  if (state.meta?.site) lines.push(`場所：${state.meta.site}`);
  lines.push(`手合割：${customStart ? state.meta?.handicap || "その他" : "平手"}`);
  if (customStart) {
    lines.push(...formatBodDiagram(initSnap));
  }
  lines.push(`先手：${sente}`);
  lines.push(`後手：${gote}`);
  lines.push("手数----指手---------消費時間--");

  let cur = createShogiFromSnapshot(initSnap, state.mode, state.difficulty, state.playerSide, state.meta);
  let prevTo: [number, number] | null = null;

  for (let i = 0; i < allMoves.length; i++) {
    const m = allMoves[i];
    const numStr = String(i + 1).padStart(4, " ");
    const sameDest = prevTo !== null && prevTo[0] === m.to[0] && prevTo[1] === m.to[1];
    const destStr = sameDest ? "同　" : `${toFullwidthFile(m.to[1])}${toRankKanji(m.to[0])}`;

    let moveText = "";
    if (m.from === null) {
      moveText = `${destStr}${UNPROMOTED_KANJI[m.dropType!]}打`;
    } else {
      const piece = cur.board[m.from[0]][m.from[1]];
      const pName = piece ? pieceKifName(piece) : "歩";
      const promo = m.promote ? "成" : "";
      moveText = `${destStr}${pName}${promo}(${toAsciiSquare(m.from[0], m.from[1])})`;
    }

    lines.push(`${numStr} ${moveText}`);
    prevTo = m.to;
    cur = makeShogiMove(cur, m);
  }

  const final = getFinalStatus(state);
  if (final.status === "win") {
    lines.push(`${String(allMoves.length + 1).padStart(4, " ")} 詰み`);
  } else if (final.status === "draw") {
    lines.push(`${String(allMoves.length + 1).padStart(4, " ")} 千日手`);
  } else if (state.meta?.result) {
    lines.push(`${String(allMoves.length + 1).padStart(4, " ")} ${state.meta.result}`);
  }

  return `${lines.join("\n")}\n`;
}

// ==================== KIF / KIFU Import ====================

const KIF_RESULT_WORDS = [
  "投了",
  "中断",
  "持将棋",
  "千日手",
  "切れ負け",
  "反則勝ち",
  "反則負け",
  "入玉勝ち",
  "不戦勝",
  "不戦敗",
  "詰み",
  "不詰",
  "引き分け",
];

function parseKifMoveLine(
  line: string,
  cur: ShogiState,
  prevTo: [number, number] | null,
): { move?: ShogiMove; result?: string } | null {
  const m = line.match(/^\s*(\d+)\s+(.+?)\s*(?:\([^)]*\/[^)]*\))?\s*$/);
  if (!m) return null;

  const body = m[2].trim();
  for (const rw of KIF_RESULT_WORDS) {
    if (body.startsWith(rw)) {
      return { result: rw };
    }
  }

  // Strip trailing time/comment if any: e.g. "７六歩(77)   ( 0:01/00:00:01)"
  const moveToken = body.split(/\s+\(/)[0].trim();

  let to: [number, number] | null = null;
  let rest = "";

  if (moveToken.startsWith("同")) {
    if (!prevTo) return null;
    to = prevTo;
    rest = moveToken.slice(1).replace(/^[\s　]+/, "");
  } else {
    const file = parseFileChar(moveToken[0] ?? "");
    const rank = parseRankChar(moveToken[1] ?? "");
    if (file === null || rank === null) return null;
    to = fileRankToRC(file, rank);
    rest = moveToken.slice(2);
  }
  if (!to) return null;

  // Parse piece name (2-char promoted names first: 成銀, 成桂, 成香, と金)
  let pieceInfo: { type: ShogiBaseType; promoted: boolean } | undefined;
  let afterPiece = "";
  const twoChar = rest.slice(0, 2);
  if (KANJI_TO_PIECE[twoChar]) {
    pieceInfo = KANJI_TO_PIECE[twoChar];
    afterPiece = rest.slice(2);
  } else {
    const oneChar = rest.slice(0, 1);
    if (KANJI_TO_PIECE[oneChar]) {
      pieceInfo = KANJI_TO_PIECE[oneChar];
      afterPiece = rest.slice(1);
    }
  }
  if (!pieceInfo) return null;

  const legal = getLegalShogiMoves(cur.board, cur.hands, cur.turn);

  // Drop: contains 打 or no (xy)
  const fromMatch = afterPiece.match(/\((\d)(\d)\)/);
  if (afterPiece.includes("打") || !fromMatch) {
    if (pieceInfo.type === "K" || pieceInfo.promoted) return null;
    const drop = legal.find(
      (mv) =>
        mv.from === null &&
        mv.dropType === pieceInfo!.type &&
        mv.to[0] === to![0] &&
        mv.to[1] === to![1],
    );
    if (drop) return { move: drop };
    if (!fromMatch) return null;
  }

  if (!fromMatch) return null;
  const from = fileRankToRC(Number(fromMatch[1]), Number(fromMatch[2]));
  if (!from) return null;

  const promote = afterPiece.includes("成") && !afterPiece.includes("不成");

  const found = legal.find(
    (mv) =>
      mv.from !== null &&
      mv.from[0] === from[0] &&
      mv.from[1] === from[1] &&
      mv.to[0] === to![0] &&
      mv.to[1] === to![1] &&
      Boolean(mv.promote) === promote,
  );
  return found ? { move: found } : null;
}

function importKif(
  text: string,
  format: "kif" | "kifu",
  opts: ShogiImportOptions,
): ShogiImportResult {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const { snapshot, meta, hasCustomStart } = parseKifHeadersAndBod(lines);

  let state = createShogiFromSnapshot(
    snapshot,
    opts.mode ?? "ai",
    opts.difficulty ?? "medium",
    opts.playerSide ?? "s",
    meta,
  );

  let appliedMoves = 0;
  let prevTo: [number, number] | null = null;
  const warnings: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("*")) continue;
    if (line.startsWith("変化：") || line.startsWith("変化:")) break;
    if (!/^\d+\s+/.test(line)) continue;

    const parsed = parseKifMoveLine(line, state, prevTo);
    if (!parsed) {
      warnings.push(`Could not parse KIF line: ${line}`);
      break;
    }
    if (parsed.result) {
      state = { ...state, meta: { ...state.meta, result: parsed.result } };
      break;
    }
    if (parsed.move) {
      prevTo = parsed.move.to;
      state = makeShogiMove(state, parsed.move);
      appliedMoves++;
    }
  }

  return { state, format, appliedMoves, hasCustomStart, warnings };
}

// ==================== CSA Export ====================

function pieceToCsaCode(type: ShogiBaseType, promoted: boolean): string {
  return promoted ? (CSA_PROMOTED[type] ?? CSA_UNPROMOTED[type]) : CSA_UNPROMOTED[type];
}

export function exportGameToCsa(state: ShogiState): string {
  const initSnap = getInitialSnapshotForExport(state);
  const customStart = !isStandardStart(initSnap);
  const { sente, gote } = defaultPlayerNames(state);
  const allMoves = getAllMoves(state);

  const lines: string[] = [];
  lines.push("V2.2");
  lines.push(`N+${sente}`);
  lines.push(`N-${gote}`);
  if (state.meta?.event) lines.push(`$EVENT:${state.meta.event}`);
  if (state.meta?.site) lines.push(`$SITE:${state.meta.site}`);
  lines.push(`$START_TIME:${state.meta?.date || formatDateYMDHMS()}`);

  if (!customStart) {
    lines.push("PI");
  } else {
    for (let r = 0; r < 9; r++) {
      let row = `P${r + 1}`;
      for (let c = 0; c < 9; c++) {
        const p = initSnap.board[r][c];
        if (!p) {
          row += " * ";
        } else {
          const sign = p.side === "s" ? "+" : "-";
          row += `${sign}${pieceToCsaCode(p.type, p.promoted)}`;
        }
      }
      lines.push(row);
    }
    for (const side of ["s", "g"] as const) {
      let hStr = "";
      for (const t of HAND_ORDER) {
        const cnt = initSnap.hands[side][t];
        for (let k = 0; k < cnt; k++) {
          hStr += `00${CSA_UNPROMOTED[t]}`;
        }
      }
      if (hStr) {
        lines.push(`P${side === "s" ? "+" : "-"}${hStr}`);
      }
    }
  }

  lines.push(initSnap.turn === "s" ? "+" : "-");

  let cur = createShogiFromSnapshot(initSnap, state.mode, state.difficulty, state.playerSide, state.meta);
  for (const m of allMoves) {
    const sign = cur.turn === "s" ? "+" : "-";
    const fromStr = m.from ? toAsciiSquare(m.from[0], m.from[1]) : "00";
    const toStr = toAsciiSquare(m.to[0], m.to[1]);
    let code: string;
    if (m.from === null) {
      code = CSA_UNPROMOTED[m.dropType!];
    } else {
      const piece = cur.board[m.from[0]][m.from[1]]!;
      code = pieceToCsaCode(piece.type, piece.promoted || Boolean(m.promote));
    }
    lines.push(`${sign}${fromStr}${toStr}${code}`);
    cur = makeShogiMove(cur, m);
  }

  const final = getFinalStatus(state);
  if (final.status === "win") {
    lines.push("%TSUMI");
  } else if (final.status === "draw") {
    lines.push("%SENNICHITE");
  }

  return `${lines.join("\n")}\n`;
}

// ==================== CSA Import ====================

const CSA_RESULT_MAP: Record<string, string> = {
  "%TORYO": "投了",
  "%CHUDAN": "中断",
  "%SENNICHITE": "千日手",
  "%TIME_UP": "切れ負け",
  "%ILLEGAL_MOVE": "反則負け",
  "%+ILLEGAL_ACTION": "反則負け",
  "%-ILLEGAL_ACTION": "反則負け",
  "%JISHOGI": "持将棋",
  "%KACHI": "入玉勝ち",
  "%HIKIWAKE": "引き分け",
  "%TSUMI": "詰み",
  "%FUZUMI": "不詰",
};

function importCsa(text: string, opts: ShogiImportOptions): ShogiImportResult {
  const rawLines = text.replace(/\r\n?/g, "\n").split("\n");
  // Split comma-separated CSA commands on non-comment lines
  const commands: string[] = [];
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("'")) continue;
    if (trimmed.startsWith("N+") || trimmed.startsWith("N-") || trimmed.startsWith("$")) {
      commands.push(trimmed);
      continue;
    }
    for (const part of trimmed.split(",")) {
      const p = part.trim();
      if (p) commands.push(p);
    }
  }

  const meta: ShogiGameMeta = {};
  let board: (ShogiPiece | null)[][] = createInitialShogiBoard();
  const hands: Record<ShogiSide, ShogiHand> = { s: createEmptyHand(), g: createEmptyHand() };
  let turn: ShogiSide = "s";
  let hasP1toP9 = false;
  let customPositionSpecified = false;
  let pendingAllHand: ShogiSide | null = null;
  const moveCommands: string[] = [];

  for (const cmd of commands) {
    if (cmd.startsWith("V")) continue;
    if (cmd.startsWith("N+")) {
      meta.sente = cmd.slice(2).trim();
      continue;
    }
    if (cmd.startsWith("N-")) {
      meta.gote = cmd.slice(2).trim();
      continue;
    }
    if (cmd.startsWith("$EVENT:")) {
      meta.event = cmd.slice(7).trim();
      continue;
    }
    if (cmd.startsWith("$SITE:")) {
      meta.site = cmd.slice(6).trim();
      continue;
    }
    if (cmd.startsWith("$START_TIME:")) {
      meta.date = cmd.slice(12).trim();
      continue;
    }
    if (cmd.startsWith("$")) continue;

    if (cmd.startsWith("PI")) {
      board = createInitialShogiBoard();
      const rest = cmd.slice(2);
      for (let i = 0; i + 4 <= rest.length; i += 4) {
        const file = Number(rest[i]);
        const rank = Number(rest[i + 1]);
        const rc = fileRankToRC(file, rank);
        if (rc) {
          board[rc[0]][rc[1]] = null;
          customPositionSpecified = true;
        }
      }
      continue;
    }

    if (/^P[1-9]/.test(cmd)) {
      if (!hasP1toP9) {
        board = Array.from({ length: 9 }, () => Array(9).fill(null));
        hasP1toP9 = true;
        customPositionSpecified = true;
      }
      const r = Number(cmd[1]) - 1;
      const body = cmd.slice(2);
      for (let c = 0; c < 9; c++) {
        const cell = body.slice(c * 3, c * 3 + 3);
        if (cell.length < 3 || cell[0] === " ") {
          board[r][c] = null;
        } else {
          const side: ShogiSide = cell[0] === "+" ? "s" : "g";
          const info = CSA_TO_PIECE[cell.slice(1, 3)];
          board[r][c] = info ? { side, type: info.type, promoted: info.promoted } : null;
        }
      }
      continue;
    }

    if (cmd.startsWith("P+") || cmd.startsWith("P-")) {
      const side: ShogiSide = cmd[1] === "+" ? "s" : "g";
      const body = cmd.slice(2);
      customPositionSpecified = true;
      for (let i = 0; i + 4 <= body.length; i += 4) {
        const f = Number(body[i]);
        const rk = Number(body[i + 1]);
        const code = body.slice(i + 2, i + 4);
        if (f === 0 && rk === 0) {
          if (code === "AL") {
            pendingAllHand = side;
          } else {
            const info = CSA_TO_PIECE[code];
            if (info && info.type !== "K") {
              hands[side][info.type as ShogiHandType] += 1;
            }
          }
        } else {
          const rc = fileRankToRC(f, rk);
          const info = CSA_TO_PIECE[code];
          if (rc && info) {
            board[rc[0]][rc[1]] = { side, type: info.type, promoted: info.promoted };
          }
        }
      }
      continue;
    }

    if (cmd === "+" || cmd === "-") {
      turn = cmd === "+" ? "s" : "g";
      continue;
    }

    if (/^[+-]\d{4}[A-Z]{2}$/.test(cmd) || cmd.startsWith("%")) {
      moveCommands.push(cmd);
    }
  }

  if (pendingAllHand) {
    const used: Record<ShogiHandType, number> = createEmptyHand();
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const p = board[r][c];
        if (p && p.type !== "K") used[p.type as ShogiHandType] += 1;
      }
    }
    for (const s of ["s", "g"] as const) {
      for (const t of HAND_ORDER) used[t] += hands[s][t];
    }
    for (const t of HAND_ORDER) {
      const rem = Math.max(0, HAND_TOTAL_MAX[t] - used[t]);
      hands[pendingAllHand][t] += rem;
    }
  }

  const key = positionKey(board, hands, turn);
  const initSnap = evaluateShogiSnapshotStatus({
    board,
    hands,
    turn,
    lastMove: null,
    moveLog: [],
    status: "playing",
    winner: null,
    inCheck: false,
    positionCounts: { [key]: 1 },
  });

  let state = createShogiFromSnapshot(
    initSnap,
    opts.mode ?? "ai",
    opts.difficulty ?? "medium",
    opts.playerSide ?? "s",
    meta,
  );

  let appliedMoves = 0;
  const warnings: string[] = [];

  for (const cmd of moveCommands) {
    if (cmd.startsWith("%")) {
      const resLabel = CSA_RESULT_MAP[cmd] ?? cmd.slice(1);
      state = { ...state, meta: { ...state.meta, result: resLabel } };
      break;
    }

    const side: ShogiSide = cmd[0] === "+" ? "s" : "g";
    if (side !== state.turn) {
      warnings.push(`Turn mismatch at CSA move ${cmd}`);
      break;
    }
    const fromF = Number(cmd[1]);
    const fromR = Number(cmd[2]);
    const toF = Number(cmd[3]);
    const toR = Number(cmd[4]);
    const code = cmd.slice(5, 7);
    const pieceInfo = CSA_TO_PIECE[code];
    const to = fileRankToRC(toF, toR);
    if (!pieceInfo || !to) {
      warnings.push(`Invalid CSA move: ${cmd}`);
      break;
    }

    const legal = getLegalShogiMoves(state.board, state.hands, state.turn);
    let found: ShogiMove | undefined;

    if (fromF === 0 && fromR === 0) {
      found = legal.find(
        (mv) =>
          mv.from === null &&
          mv.dropType === pieceInfo.type &&
          mv.to[0] === to[0] &&
          mv.to[1] === to[1],
      );
    } else {
      const from = fileRankToRC(fromF, fromR);
      if (!from) {
        warnings.push(`Invalid CSA origin: ${cmd}`);
        break;
      }
      const moving = state.board[from[0]][from[1]];
      if (!moving) {
        warnings.push(`No piece at origin for CSA move: ${cmd}`);
        break;
      }
      const promote = !moving.promoted && pieceInfo.promoted;
      found = legal.find(
        (mv) =>
          mv.from !== null &&
          mv.from[0] === from[0] &&
          mv.from[1] === from[1] &&
          mv.to[0] === to[0] &&
          mv.to[1] === to[1] &&
          Boolean(mv.promote) === promote,
      );
    }

    if (!found) {
      warnings.push(`Illegal CSA move: ${cmd}`);
      break;
    }
    state = makeShogiMove(state, found);
    appliedMoves++;
  }

  return {
    state,
    format: "csa",
    appliedMoves,
    hasCustomStart: customPositionSpecified || !isStandardStart(initSnap),
    warnings,
  };
}

// ==================== KI2 / KI2U Export ====================

function moveDirection(from: [number, number], to: [number, number], side: ShogiSide): "up" | "side" | "down" {
  const fwdDelta = side === "s" ? from[0] - to[0] : to[0] - from[0];
  if (fwdDelta > 0) return "up";
  if (fwdDelta === 0) return "side";
  return "down";
}

function rightness(col: number, side: ShogiSide): number {
  // Higher value = further to the moving player's right
  return side === "s" ? col : -col;
}

function computeKi2Disambiguation(
  board: (ShogiPiece | null)[][],
  side: ShogiSide,
  move: ShogiMove,
  legalMoves: ShogiMove[],
): string {
  if (move.from === null) {
    // Drop: add 打 if any board piece of the same unpromoted type can also reach `to`
    const hasBoardSame = legalMoves.some((m) => {
      if (m.from === null || m.to[0] !== move.to[0] || m.to[1] !== move.to[1]) return false;
      const p = board[m.from[0]][m.from[1]];
      return p && p.type === move.dropType && !p.promoted;
    });
    return hasBoardSame ? "打" : "";
  }

  const movingPiece = board[move.from[0]][move.from[1]]!;
  // Deduplicate board origins that share the same piece type & promoted state reaching `to`
  const originMap = new Map<string, [number, number]>();
  for (const m of legalMoves) {
    if (!m.from || m.to[0] !== move.to[0] || m.to[1] !== move.to[1]) continue;
    const p = board[m.from[0]][m.from[1]];
    if (p && p.type === movingPiece.type && p.promoted === movingPiece.promoted) {
      originMap.set(`${m.from[0]},${m.from[1]}`, m.from);
    }
  }
  const origins = [...originMap.values()];
  if (origins.length <= 1) return "";

  const myDir = moveDirection(move.from, move.to, side);
  const dirLabel = myDir === "up" ? "上" : myDir === "side" ? "寄" : "引";
  const sameDir = origins.filter((o) => moveDirection(o, move.to, side) === myDir);
  if (sameDir.length === 1) return dirLabel;

  // Check horizontal disambiguation (右 / 左 / 直)
  const myRight = rightness(move.from[1], side);
  const canUseSugu =
    movingPiece.type === "G" ||
    movingPiece.type === "S" ||
    (movingPiece.promoted && (movingPiece.type === "N" || movingPiece.type === "L" || movingPiece.type === "P"));

  const isSugu = canUseSugu && myDir === "up" && move.from[1] === move.to[1];
  if (isSugu) return "直";

  const otherCols = origins.filter((o) => o[0] !== move.from![0] || o[1] !== move.from![1]);
  const isUniqueRightmost = otherCols.every((o) => rightness(o[1], side) < myRight);
  const isUniqueLeftmost = otherCols.every((o) => rightness(o[1], side) > myRight);
  if (isUniqueRightmost) return "右";
  if (isUniqueLeftmost) return "左";

  // Combine horizontal + vertical
  const sameDirOthers = sameDir.filter((o) => o[0] !== move.from![0] || o[1] !== move.from![1]);
  if (sameDirOthers.every((o) => rightness(o[1], side) < myRight)) return `右${dirLabel}`;
  if (sameDirOthers.every((o) => rightness(o[1], side) > myRight)) return `左${dirLabel}`;

  return dirLabel;
}

export function exportGameToKi2(state: ShogiState): string {
  const initSnap = getInitialSnapshotForExport(state);
  const customStart = !isStandardStart(initSnap);
  const { sente, gote } = defaultPlayerNames(state);
  const allMoves = getAllMoves(state);

  const lines: string[] = [];
  lines.push("#KI2 version=2.0 encoding=UTF-8");
  lines.push(`開始日時：${state.meta?.date || formatDateYMDHMS()}`);
  if (state.meta?.event) lines.push(`棋戦：${state.meta.event}`);
  if (state.meta?.site) lines.push(`場所：${state.meta.site}`);
  lines.push(`手合割：${customStart ? state.meta?.handicap || "その他" : "平手"}`);
  if (customStart) {
    lines.push(...formatBodDiagram(initSnap));
  }
  lines.push(`先手：${sente}`);
  lines.push(`後手：${gote}`);
  lines.push("");

  let cur = createShogiFromSnapshot(initSnap, state.mode, state.difficulty, state.playerSide, state.meta);
  let prevTo: [number, number] | null = null;
  const moveTokens: string[] = [];

  for (const m of allMoves) {
    const legal = getLegalShogiMoves(cur.board, cur.hands, cur.turn);
    const prefix = cur.turn === "s" ? "▲" : "△";
    const sameDest = prevTo !== null && prevTo[0] === m.to[0] && prevTo[1] === m.to[1];
    const destStr = sameDest ? "同　" : `${toFullwidthFile(m.to[1])}${toRankKanji(m.to[0])}`;
    const disambig = computeKi2Disambiguation(cur.board, cur.turn, m, legal);

    let pName: string;
    let promoStr = "";
    if (m.from === null) {
      pName = UNPROMOTED_KANJI[m.dropType!];
    } else {
      const piece = cur.board[m.from[0]][m.from[1]]!;
      pName = pieceKifName(piece);
      if (m.promote) {
        promoStr = "成";
      } else {
        // Check if promotion was optional
        const couldPromote = legal.some(
          (lm) =>
            lm.from !== null &&
            lm.from[0] === m.from![0] &&
            lm.from[1] === m.from![1] &&
            lm.to[0] === m.to[0] &&
            lm.to[1] === m.to[1] &&
            lm.promote,
        );
        if (couldPromote) promoStr = "不成";
      }
    }

    moveTokens.push(`${prefix}${destStr}${pName}${disambig}${promoStr}`);
    prevTo = m.to;
    cur = makeShogiMove(cur, m);
  }

  for (let i = 0; i < moveTokens.length; i += 6) {
    lines.push(moveTokens.slice(i, i + 6).join(" "));
  }

  return `${lines.join("\n")}\n`;
}

// ==================== KI2 / KI2U Import ====================

function resolveKi2Token(
  token: string,
  cur: ShogiState,
  prevTo: [number, number] | null,
): ShogiMove | null {
  const s = token.trim();
  const mark = s[0];
  const side: ShogiSide = mark === "▲" || mark === "☗" ? "s" : "g";
  if (side !== cur.turn) return null;

  let rest = s.slice(1).trim();
  let to: [number, number] | null = null;
  if (rest.startsWith("同")) {
    if (!prevTo) return null;
    to = prevTo;
    rest = rest.slice(1).replace(/^[\s　]+/, "");
  } else {
    const file = parseFileChar(rest[0] ?? "");
    const rank = parseRankChar(rest[1] ?? "");
    if (file === null || rank === null) return null;
    to = fileRankToRC(file, rank);
    rest = rest.slice(2);
  }
  if (!to) return null;

  // Parse piece name
  let pieceInfo: { type: ShogiBaseType; promoted: boolean } | undefined;
  let mods = "";
  if (KANJI_TO_PIECE[rest.slice(0, 2)]) {
    pieceInfo = KANJI_TO_PIECE[rest.slice(0, 2)];
    mods = rest.slice(2);
  } else if (KANJI_TO_PIECE[rest.slice(0, 1)]) {
    pieceInfo = KANJI_TO_PIECE[rest.slice(0, 1)];
    mods = rest.slice(1);
  }
  if (!pieceInfo) return null;

  const isDropExplicit = mods.includes("打");
  const isNoPromote = mods.includes("不成");
  const isPromote = !isNoPromote && mods.includes("成");
  const hasRight = mods.includes("右");
  const hasLeft = mods.includes("左");
  const hasSugu = mods.includes("直");
  const hasUp = mods.includes("上") || mods.includes("行") || mods.includes("入");
  const hasDown = mods.includes("引");
  const hasSide = mods.includes("寄");

  const legal = getLegalShogiMoves(cur.board, cur.hands, cur.turn);

  // Filter by destination & piece
  let candidates = legal.filter((m) => {
    if (m.to[0] !== to![0] || m.to[1] !== to![1]) return false;
    if (m.from === null) {
      return !pieceInfo!.promoted && m.dropType === pieceInfo!.type && !isPromote;
    }
    const p = cur.board[m.from[0]][m.from[1]];
    if (!p || p.type !== pieceInfo!.type || p.promoted !== pieceInfo!.promoted) return false;
    if (isPromote) return Boolean(m.promote);
    if (isNoPromote) return !m.promote;
    return !m.promote;
  });

  if (isDropExplicit) {
    return candidates.find((m) => m.from === null) ?? null;
  }

  // If board modifiers are present, exclude drops
  if (hasRight || hasLeft || hasSugu || hasUp || hasDown || hasSide || isPromote || isNoPromote) {
    candidates = candidates.filter((m) => m.from !== null);
  }

  if (candidates.length === 1) return candidates[0];

  // Prefer board moves over drop if unspecified (standard KI2: drop gets 打 when a board move also exists)
  const boardCands = candidates.filter((m) => m.from !== null);
  if (boardCands.length === 0) return candidates[0] ?? null;
  candidates = boardCands;

  if (hasUp) {
    candidates = candidates.filter((m) => moveDirection(m.from!, to!, side) === "up");
  } else if (hasDown) {
    candidates = candidates.filter((m) => moveDirection(m.from!, to!, side) === "down");
  } else if (hasSide) {
    candidates = candidates.filter((m) => moveDirection(m.from!, to!, side) === "side");
  }

  if (candidates.length === 1) return candidates[0];

  if (hasSugu) {
    candidates = candidates.filter(
      (m) => moveDirection(m.from!, to!, side) === "up" && m.from![1] === to![1],
    );
  } else if (hasRight && candidates.length > 1) {
    const maxR = Math.max(...candidates.map((m) => rightness(m.from![1], side)));
    candidates = candidates.filter((m) => rightness(m.from![1], side) === maxR);
  } else if (hasLeft && candidates.length > 1) {
    const minR = Math.min(...candidates.map((m) => rightness(m.from![1], side)));
    candidates = candidates.filter((m) => rightness(m.from![1], side) === minR);
  }

  return candidates[0] ?? null;
}

function importKi2(text: string, opts: ShogiImportOptions): ShogiImportResult {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const { snapshot, meta, hasCustomStart } = parseKifHeadersAndBod(lines);

  let state = createShogiFromSnapshot(
    snapshot,
    opts.mode ?? "ai",
    opts.difficulty ?? "medium",
    opts.playerSide ?? "s",
    meta,
  );

  const moveLines: string[] = [];
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("*")) continue;
    if (trimmed.startsWith("変化：") || trimmed.startsWith("変化:")) break;
    if (/[▲△☗☖]/.test(trimmed)) {
      moveLines.push(trimmed);
    }
  }

  const joined = moveLines.join(" ");
  const tokenRe = /[▲△☗☖][^▲△☗☖\r\n]+/g;
  const rawTokens = joined.match(tokenRe) ?? [];

  let appliedMoves = 0;
  let prevTo: [number, number] | null = null;
  const warnings: string[] = [];

  for (const rawTok of rawTokens) {
    // Strip trailing comments or "まで..." summary
    const cleaned = rawTok.split(/まで/)[0].trim();
    if (!cleaned) continue;

    // Handle "▲同　銀" (keep single space after 同, strip anything after second space)
    const parts = cleaned.split(/[\s　]+/);
    let tok = parts[0];
    if ((tok === "▲同" || tok === "△同" || tok === "☗同" || tok === "☖同") && parts[1]) {
      tok = `${tok}　${parts[1]}`;
    }

    const mv = resolveKi2Token(tok, state, prevTo);
    if (!mv) {
      warnings.push(`Could not parse KI2 move: ${tok}`);
      break;
    }
    prevTo = mv.to;
    state = makeShogiMove(state, mv);
    appliedMoves++;
  }

  return { state, format: "ki2", appliedMoves, hasCustomStart, warnings };
}

// ==================== SFEN / USI Import ====================

function importSfenOrUsi(text: string, opts: ShogiImportOptions): ShogiImportResult {
  const cleaned = text.replace(/^\uFEFF/, "").trim();
  let initSnap: ShogiSnapshot = createInitialShogiSnapshot();
  let movesPart = "";

  if (/^position\s+/i.test(cleaned)) {
    const rest = cleaned.replace(/^position\s+/i, "").trim();
    const movesIdx = rest.search(/\bmoves\b/i);
    const posPart = movesIdx >= 0 ? rest.slice(0, movesIdx).trim() : rest;
    movesPart = movesIdx >= 0 ? rest.slice(movesIdx).replace(/^moves\s*/i, "").trim() : "";

    if (/^startpos$/i.test(posPart)) {
      initSnap = createInitialShogiSnapshot();
    } else if (/^sfen\s+/i.test(posPart)) {
      initSnap = parseSfen(posPart.replace(/^sfen\s+/i, ""));
    } else {
      initSnap = parseSfen(posPart);
    }
  } else {
    const movesIdx = cleaned.search(/\bmoves\b/i);
    const posPart = movesIdx >= 0 ? cleaned.slice(0, movesIdx).trim() : cleaned;
    movesPart = movesIdx >= 0 ? cleaned.slice(movesIdx).replace(/^moves\s*/i, "").trim() : "";
    initSnap = parseSfen(posPart.replace(/^sfen\s+/i, ""));
  }

  let state = createShogiFromSnapshot(
    initSnap,
    opts.mode ?? "ai",
    opts.difficulty ?? "medium",
    opts.playerSide ?? "s",
  );

  let appliedMoves = 0;
  const warnings: string[] = [];

  if (movesPart) {
    for (const tok of movesPart.split(/\s+/).filter(Boolean)) {
      const mv = resolveUsiMove(state, tok);
      if (!mv) {
        warnings.push(`Illegal USI move: ${tok}`);
        break;
      }
      state = makeShogiMove(state, mv);
      appliedMoves++;
    }
  }

  return {
    state,
    format: "sfen",
    appliedMoves,
    hasCustomStart: !isStandardStart(initSnap),
    warnings,
  };
}

// ==================== Auto-Detect & Unified Import ====================

export function importShogiText(
  rawText: string,
  filename?: string,
  opts: ShogiImportOptions = {},
): ShogiImportResult {
  const text = rawText.replace(/^\uFEFF/, "").trim();
  if (!text) {
    throw new Error("Empty input");
  }

  const ext = filename?.split(".").pop()?.toLowerCase() ?? "";

  // 1. JSON snapshot
  if (ext === "json" || (text.startsWith("{") && text.endsWith("}"))) {
    const parsed = JSON.parse(text);
    if (!isValidShogiState(parsed)) {
      throw new Error("Invalid Shogi JSON state");
    }
    const state: ShogiState = {
      ...parsed,
      mode: opts.mode ?? parsed.mode ?? "ai",
      difficulty: opts.difficulty ?? parsed.difficulty ?? "medium",
      playerSide: opts.playerSide ?? parsed.playerSide ?? "s",
    };
    return {
      state,
      format: "json",
      appliedMoves: state.moveLog.length + (state.futureMoveLog?.length ?? 0),
      hasCustomStart: false,
      warnings: [],
    };
  }

  // 2. CSA detection
  const looksLikeCsa =
    ext === "csa" ||
    /^V2(\.\d+)?$/m.test(text) ||
    /^PI/m.test(text) ||
    /^P1[+\- ]/m.test(text) ||
    /^[+-]\d{4}[A-Z]{2}$/m.test(text);
  if (looksLikeCsa) {
    return importCsa(text, opts);
  }

  // 3. SFEN / USI detection
  const looksLikeSfen =
    ext === "sfen" ||
    ext === "usi" ||
    /^position\s+(startpos|sfen)\b/i.test(text) ||
    /^(?:sfen\s+)?[1-9+krbgsnlpKRBGSNLP]+(?:\/[1-9+krbgsnlpKRBGSNLP]+){8}\s+[bw]\s+/i.test(text);
  if (looksLikeSfen) {
    return importSfenOrUsi(text, opts);
  }

  // 4. KI2 detection (has ▲/△/☗/☖ moves and no numbered KIF move lines)
  const hasNumberedKifMoves = /^\s*\d+\s+(?:同|[1-9１-９][一二三四五六七八九1-9１-９])/m.test(text);
  const hasKi2Marks = /[▲△☗☖]\s*(?:同|[1-9１-９][一二三四五六七八九1-9１-９])/.test(text);

  if (ext === "ki2" || ext === "ki2u" || (hasKi2Marks && !hasNumberedKifMoves)) {
    return importKi2(text, opts);
  }

  // 5. KIF / KIFU
  const fmt: "kif" | "kifu" = ext === "kif" ? "kif" : "kifu";
  const res = importKif(text, fmt, opts);
  if (res.appliedMoves === 0 && !res.hasCustomStart && !hasNumberedKifMoves) {
    throw new Error("Unrecognized Shogi file format (expected KIF/KIFU, CSA, KI2, or SFEN)");
  }
  return res;
}

// ==================== File Download Helper ====================

export function downloadShogiFile(
  content: string,
  filename: string,
  mime = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

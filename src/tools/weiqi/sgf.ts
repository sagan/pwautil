import {
  createGoGameFromSetup,
  defaultKomiForSize,
  passGoTurn,
  placeGoStone,
  type GoBoardSize,
  type GoDifficulty,
  type GoMeta,
  type GoMode,
  type GoSetupStones,
  type GoState,
} from "./engine";

const SGF_LETTERS = "abcdefghijklmnopqrs";

export interface ParsedGoFile {
  format: "sgf" | "ngf" | "gib";
  size: GoBoardSize;
  komi: number;
  setupStones: GoSetupStones;
  initialTurn: 1 | 2;
  moves: Array<{ stone: 1 | 2; r: number; c: number; isPass: boolean }>;
  meta: GoMeta;
}

export interface ImportGoResult {
  state: GoState;
  format: "sgf" | "ngf" | "gib";
  setupCount: number;
  appliedMoves: number;
  skippedMoves: number;
}

function escapeSgfText(str: string): string {
  return str.replace(/\\/g, "\\\\").replace(/\]/g, "\\]");
}

function unescapeSgfText(str: string): string {
  let out = "";
  for (let i = 0; i < str.length; i++) {
    if (str[i] === "\\" && i + 1 < str.length) {
      const next = str[i + 1];
      if (next === "\n") {
        i++;
        continue;
      }
      if (next === "\r" && str[i + 2] === "\n") {
        i += 2;
        continue;
      }
      out += next;
      i++;
    } else {
      out += str[i];
    }
  }
  return out;
}

function coordToSgf(r: number, c: number): string {
  if (r < 0 || c < 0) return "";
  return `${SGF_LETTERS[c] ?? ""}${SGF_LETTERS[r] ?? ""}`;
}

function sgfToCoord(val: string, size: number): [number, number] | null {
  const s = val.trim();
  if (s.length !== 2) return null;
  const c = s.charCodeAt(0) - 97; // 'a' = 97
  const r = s.charCodeAt(1) - 97;
  // In SGF, 'tt' on <= 19x19 is a legacy pass move
  if (c === 19 && r === 19 && size <= 19) return null;
  if (r < 0 || r >= size || c < 0 || c >= size) return null;
  return [r, c];
}

/**
 * Expand SGF point or compressed rectangle (e.g. "dd" or "aa:cc")
 */
function expandSgfPoints(val: string, size: number): [number, number][] {
  const s = val.trim();
  if (s.includes(":")) {
    const [p1, p2] = s.split(":");
    const a = sgfToCoord(p1 ?? "", size);
    const b = sgfToCoord(p2 ?? "", size);
    if (!a || !b) return [];
    const rMin = Math.min(a[0], b[0]);
    const rMax = Math.max(a[0], b[0]);
    const cMin = Math.min(a[1], b[1]);
    const cMax = Math.max(a[1], b[1]);
    const pts: [number, number][] = [];
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        pts.push([r, c]);
      }
    }
    return pts;
  }
  const pt = sgfToCoord(s, size);
  return pt ? [pt] : [];
}

function normalizeBoardSize(raw: number): GoBoardSize {
  if (raw === 9 || raw === 13 || raw === 19) return raw;
  throw new Error(`Unsupported board size ${raw}×${raw} (supported: 9×9, 13×13, 19×19)`);
}

interface SgfNode {
  props: Map<string, string[]>;
}

/**
 * Parse the mainline (first variation branch) of an SGF FF[3]/FF[4] game tree.
 */
function parseSgfMainlineNodes(text: string): SgfNode[] {
  const len = text.length;
  let i = text.indexOf("(");
  if (i === -1) {
    throw new Error("Invalid SGF: missing '(' root collection");
  }

  const nodes: SgfNode[] = [];
  let depth = 0;
  let inMainline = true;
  let branchedAtDepth = -1;

  // We walk the tree, only recording nodes along the first branch at each level.
  // When a sibling '(' appears at a depth where we already finished a branch, we skip it.
  const finishedChildAtDepth = new Set<number>();

  while (i < len) {
    const ch = text[i];

    if (ch === "(") {
      if (inMainline && finishedChildAtDepth.has(depth)) {
        // Secondary variation branch — skip until matching ')'
        inMainline = false;
        branchedAtDepth = depth;
      }
      depth++;
      i++;
      continue;
    }

    if (ch === ")") {
      depth--;
      if (!inMainline && depth === branchedAtDepth) {
        inMainline = true;
        branchedAtDepth = -1;
      } else if (inMainline) {
        finishedChildAtDepth.add(depth);
      }
      if (depth <= 0) break;
      i++;
      continue;
    }

    if (ch === ";") {
      i++;
      const props = new Map<string, string[]>();

      while (i < len) {
        // Skip whitespace
        while (i < len && /\s/.test(text[i])) i++;
        if (i >= len || text[i] === ";" || text[i] === "(" || text[i] === ")") break;

        // Read property identifier (uppercase letters, tolerate lowercase)
        let key = "";
        while (i < len && /[A-Za-z0-9]/.test(text[i])) {
          key += text[i];
          i++;
        }
        key = key.toUpperCase();

        // Skip whitespace before '['
        while (i < len && /\s/.test(text[i])) i++;

        if (!key || text[i] !== "[") {
          // Skip unexpected token to prevent infinite loop
          i++;
          continue;
        }

        const values: string[] = [];
        while (i < len && text[i] === "[") {
          i++; // consume '['
          let val = "";
          while (i < len) {
            if (text[i] === "\\" && i + 1 < len) {
              val += text[i] + text[i + 1];
              i += 2;
            } else if (text[i] === "]") {
              i++; // consume ']'
              break;
            } else {
              val += text[i];
              i++;
            }
          }
          values.push(unescapeSgfText(val));
          while (i < len && /\s/.test(text[i])) i++;
        }

        if (inMainline) {
          const existing = props.get(key);
          if (existing) existing.push(...values);
          else props.set(key, values);
        }
      }

      if (inMainline) {
        nodes.push({ props });
      }
      continue;
    }

    i++;
  }

  if (nodes.length === 0) {
    throw new Error("Invalid SGF: no nodes found");
  }
  return nodes;
}

export function parseSgf(text: string): ParsedGoFile {
  const nodes = parseSgfMainlineNodes(text);
  const root = nodes[0].props;

  // Board size (default 19 per SGF spec)
  const szRaw = root.get("SZ")?.[0];
  let sizeNum = 19;
  if (szRaw) {
    const parts = szRaw.split(":");
    sizeNum = parseInt(parts[0], 10);
    if (parts.length > 1 && parseInt(parts[1], 10) !== sizeNum) {
      throw new Error(`Non-square board ${szRaw} is not supported`);
    }
  }
  const size = normalizeBoardSize(sizeNum);

  // Komi
  const kmRaw = root.get("KM")?.[0];
  const parsedKm = kmRaw !== undefined ? parseFloat(kmRaw) : NaN;
  const komi = Number.isFinite(parsedKm) ? parsedKm : defaultKomiForSize(size);

  // Metadata
  const meta: GoMeta = {
    gameName: root.get("GN")?.[0]?.trim() || undefined,
    blackName: root.get("PB")?.[0]?.trim() || undefined,
    whiteName: root.get("PW")?.[0]?.trim() || undefined,
    comment: root.get("C")?.[0]?.trim() || undefined,
  };

  // Setup stones (AB / AW / AE) on root node (and any initial setup nodes before first move)
  const setupBoard: number[][] = Array.from({ length: size }, () => Array<number>(size).fill(0));
  const moves: ParsedGoFile["moves"] = [];
  let explicitTurn: 1 | 2 | null = null;
  let seenMove = false;

  const plRoot = root.get("PL")?.[0]?.trim().toUpperCase();
  if (plRoot === "B" || plRoot === "1") explicitTurn = 1;
  else if (plRoot === "W" || plRoot === "2") explicitTurn = 2;

  for (const node of nodes) {
    const p = node.props;

    if (!seenMove) {
      const ab = p.get("AB");
      if (ab) {
        for (const v of ab) {
          for (const [r, c] of expandSgfPoints(v, size)) setupBoard[r][c] = 1;
        }
      }
      const aw = p.get("AW");
      if (aw) {
        for (const v of aw) {
          for (const [r, c] of expandSgfPoints(v, size)) setupBoard[r][c] = 2;
        }
      }
      const ae = p.get("AE");
      if (ae) {
        for (const v of ae) {
          for (const [r, c] of expandSgfPoints(v, size)) setupBoard[r][c] = 0;
        }
      }
      const pl = p.get("PL")?.[0]?.trim().toUpperCase();
      if (pl === "B" || pl === "1") explicitTurn = 1;
      else if (pl === "W" || pl === "2") explicitTurn = 2;
    }

    const bMove = p.get("B");
    if (bMove && bMove.length > 0) {
      seenMove = true;
      const pt = sgfToCoord(bMove[0], size);
      if (pt) moves.push({ stone: 1, r: pt[0], c: pt[1], isPass: false });
      else moves.push({ stone: 1, r: -1, c: -1, isPass: true });
    }

    const wMove = p.get("W");
    if (wMove && wMove.length > 0) {
      seenMove = true;
      const pt = sgfToCoord(wMove[0], size);
      if (pt) moves.push({ stone: 2, r: pt[0], c: pt[1], isPass: false });
      else moves.push({ stone: 2, r: -1, c: -1, isPass: true });
    }
  }

  const blackSetup: [number, number][] = [];
  const whiteSetup: [number, number][] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (setupBoard[r][c] === 1) blackSetup.push([r, c]);
      else if (setupBoard[r][c] === 2) whiteSetup.push([r, c]);
    }
  }

  // Determine initial turn:
  // 1. Explicit PL[B/W]
  // 2. First move's color if moves exist
  // 3. Handicap heuristic (only black setup stones => White moves first)
  // 4. Default Black
  const haNum = parseInt(root.get("HA")?.[0] ?? "0", 10);
  const initialTurn: 1 | 2 =
    explicitTurn ??
    (moves.length > 0
      ? moves[0].stone
      : haNum >= 2 || (blackSetup.length > 0 && whiteSetup.length === 0)
        ? 2
        : 1);

  return {
    format: "sgf",
    size,
    komi,
    setupStones: { black: blackSetup, white: whiteSetup },
    initialTurn,
    moves,
    meta,
  };
}

/**
 * Parse Fox Go / Sina (.ngf) text format
 */
export function parseNgf(text: string): ParsedGoFile {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const rawSize = parseInt(lines[1] ?? "19", 10);
  const size = normalizeBoardSize(Number.isFinite(rawSize) ? rawSize : 19);
  const whiteName = lines[2] || undefined;
  const blackName = lines[3] || undefined;
  const handicap = parseInt(lines[5] ?? "0", 10) || 0;
  const rawKomi = parseFloat(lines[7] ?? "");
  const komi = Number.isFinite(rawKomi) ? rawKomi + 0.5 : defaultKomiForSize(size);

  const moves: ParsedGoFile["moves"] = [];
  for (const line of lines) {
    if (!line.startsWith("PM")) continue;
    // Format: PM0001BDP (indices: 6=color 'B'/'W', 7=col 'B'..'T', 8=row 'B'..'T')
    if (line.length < 9) continue;
    const colorChar = line[6].toUpperCase();
    const stone: 1 | 2 = colorChar === "W" ? 2 : 1;
    const c = line.charCodeAt(7) - 66; // 'B' = 66 -> 0
    const r = line.charCodeAt(8) - 66;
    if (r >= 0 && r < size && c >= 0 && c < size) {
      moves.push({ stone, r, c, isPass: false });
    } else {
      moves.push({ stone, r: -1, c: -1, isPass: true });
    }
  }

  return {
    format: "ngf",
    size,
    komi,
    setupStones: { black: [], white: [] },
    initialTurn: moves[0]?.stone ?? (handicap >= 2 ? 2 : 1),
    moves,
    meta: { blackName, whiteName },
  };
}

/**
 * Parse Tygem (.gib) text format
 */
export function parseGib(text: string): ParsedGoFile {
  const lines = text.split(/\r?\n/);
  let sizeNum = 19;
  let komi = 6.5;
  let blackName: string | undefined;
  let whiteName: string | undefined;
  const moves: ParsedGoFile["moves"] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith("\\[GAMEBLACKNAME=")) {
      blackName = line.slice(16, line.lastIndexOf("\\]")).trim() || undefined;
    } else if (line.startsWith("\\[GAMEWHITENAME=")) {
      whiteName = line.slice(16, line.lastIndexOf("\\]")).trim() || undefined;
    } else if (line.startsWith("\\[GAMEGONGJE=")) {
      const val = parseFloat(line.slice(13, line.lastIndexOf("\\]")));
      if (Number.isFinite(val)) komi = val / 10;
    } else if (line.startsWith("STO ")) {
      // STO 0 <seq> <color: 1=B, 2=W> <x> <y>
      const parts = line.split(/\s+/);
      if (parts.length >= 6) {
        const stone: 1 | 2 = parts[3] === "2" ? 2 : 1;
        const c = parseInt(parts[4], 10);
        const r = parseInt(parts[5], 10);
        if (Number.isFinite(r) && Number.isFinite(c) && r >= 0 && r < sizeNum && c >= 0 && c < sizeNum) {
          moves.push({ stone, r, c, isPass: false });
        }
      }
    }
  }

  const size = normalizeBoardSize(sizeNum);
  return {
    format: "gib",
    size,
    komi,
    setupStones: { black: [], white: [] },
    initialTurn: moves[0]?.stone ?? 1,
    moves,
    meta: { blackName, whiteName },
  };
}

export function parseGoFileText(text: string, filename = ""): ParsedGoFile {
  const lower = filename.toLowerCase();
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("File is empty");
  }

  if (lower.endsWith(".gib") || trimmed.includes("\\[GAME") || /\bSTO\s+0\s+/.test(trimmed)) {
    return parseGib(trimmed);
  }
  if (lower.endsWith(".ngf") || /^PM\d{4}[BW]/m.test(trimmed)) {
    return parseNgf(trimmed);
  }
  return parseSgf(trimmed);
}

/**
 * Import parsed SGF / NGF / GIB file into a live GoState ready for playing or KataGo analysis.
 */
export function importGoFileToState(
  text: string,
  filename: string,
  options: {
    mode: GoMode;
    difficulty: GoDifficulty;
    playerStone: 1 | 2;
  },
): ImportGoResult {
  const parsed = parseGoFileText(text, filename);

  let state = createGoGameFromSetup({
    size: parsed.size,
    komi: parsed.komi,
    mode: options.mode,
    difficulty: options.difficulty,
    playerStone: options.playerStone,
    setupStones: parsed.setupStones,
    initialTurn: parsed.initialTurn,
    meta: parsed.meta,
  });

  let appliedMoves = 0;
  let skippedMoves = 0;

  for (const m of parsed.moves) {
    if (state.status !== "playing") break;
    // Align turn with SGF move color (handles handicap or consecutive moves by same color)
    if (state.turn !== m.stone) {
      state = { ...state, turn: m.stone };
    }
    if (m.isPass) {
      state = passGoTurn(state);
      appliedMoves++;
    } else {
      const next = placeGoStone(state, m.r, m.c);
      if (next) {
        state = next;
        appliedMoves++;
      } else {
        skippedMoves++;
      }
    }
  }

  return {
    state,
    format: parsed.format,
    setupCount: parsed.setupStones.black.length + parsed.setupStones.white.length,
    appliedMoves,
    skippedMoves,
  };
}

function buildSgfHeader(state: GoState): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  const result =
    state.status === "finished"
      ? state.endReason === "resign"
        ? `${state.winner === 1 ? "B" : "W"}+R`
        : state.finalScore
          ? `${state.finalScore.diff > 0 ? "B" : "W"}+${Math.abs(state.finalScore.diff).toFixed(1)}`
          : "?"
      : "?";

  let header = `(;GM[1]FF[4]CA[UTF-8]AP[pwautil:1]DT[${dateStr}]SZ[${state.size}]KM[${state.komi}]RU[Chinese]RE[${result}]`;
  if (state.meta?.gameName) header += `GN[${escapeSgfText(state.meta.gameName)}]`;
  if (state.meta?.blackName) header += `PB[${escapeSgfText(state.meta.blackName)}]`;
  if (state.meta?.whiteName) header += `PW[${escapeSgfText(state.meta.whiteName)}]`;
  if (state.meta?.comment) header += `C[${escapeSgfText(state.meta.comment)}]`;
  return header;
}

/**
 * Export full game record (preserving initial AB/AW setup stones + all moves) as standard SGF FF[4].
 */
export function serializeFullGameSgf(state: GoState): string {
  let sgf = buildSgfHeader(state);

  if (state.setupStones) {
    if (state.setupStones.black.length > 0) {
      sgf += "AB" + state.setupStones.black.map(([r, c]) => `[${coordToSgf(r, c)}]`).join("");
    }
    if (state.setupStones.white.length > 0) {
      sgf += "AW" + state.setupStones.white.map(([r, c]) => `[${coordToSgf(r, c)}]`).join("");
    }
    if (state.initialTurn === 2) {
      sgf += "PL[W]";
    } else if (state.setupStones.black.length > 0 || state.setupStones.white.length > 0) {
      sgf += "PL[B]";
    }
  }

  const allMoves = [...state.moveHistory, ...(state.futureMoves ?? [])];
  for (const m of allMoves) {
    const color = m.stone === 1 ? "B" : "W";
    const coord = m.isPass ? "" : coordToSgf(m.r, m.c);
    sgf += `;${color}[${coord}]`;
  }

  sgf += ")";
  return sgf;
}

/**
 * Export the CURRENT board snapshot as a standalone endgame/position SGF (AB/AW + PL),
 * ideal for saving tsumego / endgame puzzles or sharing mid-game positions.
 */
export function serializeEndgameSgf(state: GoState): string {
  let sgf = buildSgfHeader(state);
  const blacks: string[] = [];
  const whites: string[] = [];

  for (let r = 0; r < state.size; r++) {
    for (let c = 0; c < state.size; c++) {
      if (state.board[r][c] === 1) blacks.push(`[${coordToSgf(r, c)}]`);
      else if (state.board[r][c] === 2) whites.push(`[${coordToSgf(r, c)}]`);
    }
  }

  if (blacks.length > 0) sgf += `AB${blacks.join("")}`;
  if (whites.length > 0) sgf += `AW${whites.join("")}`;
  sgf += `PL[${state.turn === 1 ? "B" : "W"}]`;
  sgf += ")";
  return sgf;
}

export function downloadSgfFile(sgfContent: string, filename: string): void {
  const blob = new Blob([sgfContent], { type: "application/x-go-sgf;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

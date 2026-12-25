import {
  coordToGomokuNotation,
  createGomokuFromSetup,
  getAllGomokuMoves,
  GOMOKU_SIZE,
  gomokuNotationToCoord,
  placeGomokuStone,
  stoneAtMoveIndex,
  type GomokuDifficulty,
  type GomokuMeta,
  type GomokuMode,
  type GomokuSetupStones,
  type GomokuState,
} from "./engine";

export type GomokuFileFormat = "sgf" | "rif" | "rdf" | "pos" | "lib";

export interface ParsedGomokuFile {
  format: GomokuFileFormat;
  moves: [number, number][];
  setupStones?: GomokuSetupStones;
  initialTurn: 1 | 2;
  meta: GomokuMeta;
  moveComments: Record<number, string>;
}

export interface ImportGomokuOptions {
  mode?: GomokuMode;
  difficulty?: GomokuDifficulty;
  playerStone?: 1 | 2;
}

export interface ImportGomokuResult {
  state: GomokuState;
  format: GomokuFileFormat;
  appliedMoves: number;
  skippedMoves: number;
  setupCount: number;
}

const SGF_LETTERS = "abcdefghijklmno";
const RENLIB_MAGIC = [0xff, 0x52, 0x65, 0x6e, 0x4c, 0x69, 0x62, 0xff]; // \xFFRenLib\xFF

// RenLib .lib node property flags
const LIB_DOWN = 0x80;
const LIB_OLD_COMMENT = 0x20;
const LIB_NEW_COMMENT = 0x08;
const LIB_EXTENSION = 0x02;

// ==================== Shared Helpers ====================

function decodeBytesText(bytes: Uint8Array): string {
  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Fallback for legacy RenLib / Chinese / Windows-1252 files
    for (const enc of ["gb18030", "windows-1252", "iso-8859-1"]) {
      try {
        return new TextDecoder(enc).decode(bytes);
      } catch {
        // try next
      }
    }
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(str: string): string {
  return str
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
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
  return `${SGF_LETTERS[c] ?? ""}${SGF_LETTERS[r] ?? ""}`;
}

function sgfToCoord(val: string): [number, number] | null {
  const s = val.trim().toLowerCase();
  if (s.length !== 2) return null;
  const c = s.charCodeAt(0) - 97;
  const r = s.charCodeAt(1) - 97;
  if (r < 0 || r >= GOMOKU_SIZE || c < 0 || c >= GOMOKU_SIZE) return null;
  return [r, c];
}

function expandSgfPoints(val: string): [number, number][] {
  const s = val.trim();
  if (s.includes(":")) {
    const [p1, p2] = s.split(":");
    const a = sgfToCoord(p1 ?? "");
    const b = sgfToCoord(p2 ?? "");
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
  const pt = sgfToCoord(s);
  return pt ? [pt] : [];
}

/**
 * Extract algebraic Gomoku coordinates (e.g. "h8 i9 g8" or "h8i9g8" or "1. H8 I9")
 * and optional inline `{comment}` blocks from a move string.
 */
function parseAlgebraicMoveSequence(
  text: string,
): { moves: [number, number][]; comments: Record<number, string> } {
  const moves: [number, number][] = [];
  const comments: Record<number, string> = {};

  // Match either {comment} or coordinate token [a-oA-O](1[0-5]|[1-9])
  // Avoid matching words like "b1" inside identifiers by requiring non-letter before coordinate
  // unless tokens are tightly concatenated (e.g. "h8i9h9").
  const trimmed = text.trim();
  if (!trimmed) return { moves, comments };

  // Check if tightly concatenated algebraic sequence like "h8i9h9g10"
  const compactMatch = trimmed.replace(/\s+/g, "");
  if (/^([a-oA-O](?:1[0-5]|[1-9]))+$/.test(compactMatch)) {
    const re = /([a-oA-O])(1[0-5]|[1-9])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(compactMatch)) !== null) {
      const coord = gomokuNotationToCoord(m[0]);
      if (coord) moves.push(coord);
    }
    return { moves, comments };
  }

  const tokenRe = /\{([^}]*)\}|([A-Oa-o](?:1[0-5]|[1-9]))(?![A-Za-z0-9])/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(trimmed)) !== null) {
    if (m[1] !== undefined) {
      const comment = m[1].trim();
      if (comment) {
        const step = moves.length;
        comments[step] = comments[step] ? `${comments[step]}\n${comment}` : comment;
      }
    } else if (m[2]) {
      // Avoid lookbehind `(?<![A-Za-z])` for Safari < 16.4 compatibility
      const prevChar = m.index > 0 ? trimmed[m.index - 1] : "";
      if (prevChar && /[A-Za-z]/.test(prevChar)) continue;
      const coord = gomokuNotationToCoord(m[2]);
      if (coord) moves.push(coord);
    }
  }
  return { moves, comments };
}

function getGameResultString(state: GomokuState): string {
  if (state.status === "win") {
    return state.winner === 1 ? "B+" : "W+";
  }
  if (state.status === "draw") return "0";
  return state.meta?.result ?? "";
}

function formatDateIso(dateStr?: string): string {
  if (dateStr && dateStr.trim()) return dateStr.trim();
  return new Date().toISOString().slice(0, 10);
}

// ==================== 1. SGF (Smart Game Format, GM[4]) ====================

interface SgfNode {
  props: Map<string, string[]>;
}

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
  const finishedChildAtDepth = new Set<number>();

  while (i < len) {
    const ch = text[i];

    if (ch === "(") {
      if (inMainline && finishedChildAtDepth.has(depth)) {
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
        while (i < len && /\s/.test(text[i])) i++;
        if (i >= len || text[i] === ";" || text[i] === "(" || text[i] === ")") break;

        let key = "";
        while (i < len && /[A-Za-z0-9]/.test(text[i])) {
          key += text[i];
          i++;
        }
        key = key.toUpperCase();

        while (i < len && /\s/.test(text[i])) i++;
        if (!key || text[i] !== "[") {
          i++;
          continue;
        }

        const values: string[] = [];
        while (i < len && text[i] === "[") {
          i++;
          let val = "";
          while (i < len) {
            if (text[i] === "\\" && i + 1 < len) {
              val += text[i] + text[i + 1];
              i += 2;
            } else if (text[i] === "]") {
              i++;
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

export function parseGomokuSgf(text: string): ParsedGomokuFile {
  const nodes = parseSgfMainlineNodes(text);
  const root = nodes[0].props;

  const szRaw = root.get("SZ")?.[0];
  if (szRaw) {
    const parts = szRaw.split(":");
    const sz = parseInt(parts[0], 10);
    if (Number.isFinite(sz) && sz !== GOMOKU_SIZE) {
      throw new Error(`Unsupported board size ${szRaw} (expected 15×15)`);
    }
  }

  const meta: GomokuMeta = {
    title: root.get("GN")?.[0]?.trim() || undefined,
    event: root.get("EV")?.[0]?.trim() || undefined,
    black: root.get("PB")?.[0]?.trim() || undefined,
    white: root.get("PW")?.[0]?.trim() || undefined,
    date: root.get("DT")?.[0]?.trim() || undefined,
    result: root.get("RE")?.[0]?.trim() || undefined,
    rule: root.get("RU")?.[0]?.trim() || undefined,
    comment: root.get("C")?.[0]?.trim() || undefined,
  };

  const setupBoard: number[][] = Array.from({ length: GOMOKU_SIZE }, () =>
    Array<number>(GOMOKU_SIZE).fill(0),
  );
  const moves: [number, number][] = [];
  const moveComments: Record<number, string> = {};
  let explicitTurn: 1 | 2 | null = null;
  let firstMoveStone: 1 | 2 | null = null;
  let seenMove = false;

  if (meta.comment) {
    moveComments[0] = meta.comment;
  }

  for (let idx = 0; idx < nodes.length; idx++) {
    const p = nodes[idx].props;

    if (!seenMove) {
      const ab = p.get("AB");
      if (ab) {
        for (const v of ab) {
          for (const [r, c] of expandSgfPoints(v)) setupBoard[r][c] = 1;
        }
      }
      const aw = p.get("AW");
      if (aw) {
        for (const v of aw) {
          for (const [r, c] of expandSgfPoints(v)) setupBoard[r][c] = 2;
        }
      }
      const ae = p.get("AE");
      if (ae) {
        for (const v of ae) {
          for (const [r, c] of expandSgfPoints(v)) setupBoard[r][c] = 0;
        }
      }
      const pl = p.get("PL")?.[0]?.trim().toUpperCase();
      if (pl === "B" || pl === "1") explicitTurn = 1;
      else if (pl === "W" || pl === "2") explicitTurn = 2;
    }

    const bMove = p.get("B");
    const wMove = p.get("W");
    let addedMove = false;

    if (bMove && bMove.length > 0) {
      seenMove = true;
      const pt = sgfToCoord(bMove[0]);
      if (pt) {
        if (firstMoveStone === null) firstMoveStone = 1;
        moves.push(pt);
        addedMove = true;
      }
    } else if (wMove && wMove.length > 0) {
      seenMove = true;
      const pt = sgfToCoord(wMove[0]);
      if (pt) {
        if (firstMoveStone === null) firstMoveStone = 2;
        moves.push(pt);
        addedMove = true;
      }
    }

    if (idx > 0) {
      const comment = p.get("C")?.[0]?.trim();
      if (comment && addedMove) {
        moveComments[moves.length] = comment;
      }
    }
  }

  const setupStones: GomokuSetupStones = { black: [], white: [] };
  for (let r = 0; r < GOMOKU_SIZE; r++) {
    for (let c = 0; c < GOMOKU_SIZE; c++) {
      if (setupBoard[r][c] === 1) setupStones.black.push([r, c]);
      else if (setupBoard[r][c] === 2) setupStones.white.push([r, c]);
    }
  }

  const initialTurn: 1 | 2 = explicitTurn ?? firstMoveStone ?? 1;

  return {
    format: "sgf",
    moves,
    setupStones:
      setupStones.black.length > 0 || setupStones.white.length > 0 ? setupStones : undefined,
    initialTurn,
    meta,
    moveComments,
  };
}

export function exportGomokuToSgf(state: GomokuState): string {
  const allMoves = getAllGomokuMoves(state);
  const initialTurn = state.initialTurn ?? 1;
  const meta = state.meta ?? {};

  const parts: string[] = [
    "(;FF[4]GM[4]CA[UTF-8]SZ[15]AP[pwautil]",
  ];

  if (meta.title) parts.push(`GN[${escapeSgfText(meta.title)}]`);
  if (meta.event) parts.push(`EV[${escapeSgfText(meta.event)}]`);
  if (meta.black) parts.push(`PB[${escapeSgfText(meta.black)}]`);
  if (meta.white) parts.push(`PW[${escapeSgfText(meta.white)}]`);
  parts.push(`DT[${escapeSgfText(formatDateIso(meta.date))}]`);

  const re = getGameResultString(state);
  if (re) parts.push(`RE[${escapeSgfText(re)}]`);
  if (meta.rule) parts.push(`RU[${escapeSgfText(meta.rule)}]`);

  const rootComment = state.moveComments?.[0] ?? meta.comment;
  if (rootComment) parts.push(`C[${escapeSgfText(rootComment)}]`);

  if (state.setupStones) {
    if (state.setupStones.black.length > 0) {
      parts.push(
        `AB${state.setupStones.black.map(([r, c]) => `[${coordToSgf(r, c)}]`).join("")}`,
      );
    }
    if (state.setupStones.white.length > 0) {
      parts.push(
        `AW${state.setupStones.white.map(([r, c]) => `[${coordToSgf(r, c)}]`).join("")}`,
      );
    }
    if (initialTurn === 2) parts.push("PL[W]");
  } else if (initialTurn === 2) {
    parts.push("PL[W]");
  }

  for (let i = 0; i < allMoves.length; i++) {
    const [r, c] = allMoves[i];
    const stone = stoneAtMoveIndex(i, initialTurn);
    const prop = stone === 1 ? "B" : "W";
    let node = `;${prop}[${coordToSgf(r, c)}]`;
    const comment = state.moveComments?.[i + 1];
    if (comment) {
      node += `C[${escapeSgfText(comment)}]`;
    }
    parts.push(node);
  }

  parts.push(")\n");
  return parts.join("");
}

// ==================== 2. RIF (Renju International Federation XML) ====================

function parseXmlAttrs(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1].toLowerCase()] = unescapeXml(m[2] ?? m[3] ?? "");
  }
  return attrs;
}

function mapRifBResult(bresult?: string): string | undefined {
  if (!bresult) return undefined;
  const v = bresult.trim();
  if (v === "1" || v === "1.0") return "B+";
  if (v === "0" || v === "0.0") return "W+";
  if (v === "0.5") return "Draw";
  return v || undefined;
}

export function parseGomokuRif(text: string): ParsedGomokuFile {
  const players = new Map<string, string>();
  const tournaments = new Map<string, string>();

  // Collect <player id="..." name="..." surname="..." />
  const playerRe = /<player\b([^>]*)\/?>/gi;
  let pm: RegExpExecArray | null;
  while ((pm = playerRe.exec(text)) !== null) {
    const attrs = parseXmlAttrs(pm[1]);
    if (attrs.id) {
      const fullName = [attrs.name, attrs.surname].filter(Boolean).join(" ").trim();
      if (fullName) players.set(attrs.id, fullName);
    }
  }

  // Collect <tournament id="..." name="..." />
  const tournRe = /<tournament\b([^>]*)\/?>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tournRe.exec(text)) !== null) {
    const attrs = parseXmlAttrs(tm[1]);
    if (attrs.id && attrs.name) {
      tournaments.set(attrs.id, attrs.name.trim());
    }
  }

  // Find first <game ...>...</game> that has moves
  const gameRe = /<game\b([^>]*)>([\s\S]*?)<\/game>/gi;
  let gm: RegExpExecArray | null;
  let chosenAttrs: Record<string, string> = {};
  let chosenMoves: [number, number][] = [];
  let chosenComments: Record<number, string> = {};

  while ((gm = gameRe.exec(text)) !== null) {
    const attrs = parseXmlAttrs(gm[1]);
    const body = gm[2];

    const moveTags: string[] = [];
    const moveRe = /<moves?\b[^>]*>([\s\S]*?)<\/moves?>/gi;
    let mm: RegExpExecArray | null;
    while ((mm = moveRe.exec(body)) !== null) {
      moveTags.push(unescapeXml(mm[1]));
    }

    const combinedMovesText = moveTags.join(" ");
    const parsed = parseAlgebraicMoveSequence(combinedMovesText);

    if (parsed.moves.length > 0 || chosenMoves.length === 0) {
      chosenAttrs = attrs;
      chosenMoves = parsed.moves;
      chosenComments = parsed.comments;

      // Optional <comment> tag inside <game>
      const commentMatch = body.match(/<comment\b[^>]*>([\s\S]*?)<\/comment>/i);
      if (commentMatch) {
        const cText = unescapeXml(commentMatch[1]).trim();
        if (cText) chosenComments[0] = cText;
      }

      if (chosenMoves.length > 0) break;
    }
  }

  // Fallback: standalone <move>...</move> without <game> wrapper
  if (chosenMoves.length === 0) {
    const moveRe = /<moves?\b[^>]*>([\s\S]*?)<\/moves?>/gi;
    const chunks: string[] = [];
    let mm: RegExpExecArray | null;
    while ((mm = moveRe.exec(text)) !== null) {
      chunks.push(unescapeXml(mm[1]));
    }
    const parsed = parseAlgebraicMoveSequence(chunks.join(" "));
    chosenMoves = parsed.moves;
    chosenComments = parsed.comments;
  }

  if (chosenMoves.length === 0 && !/<(?:database|games|game|move)\b/i.test(text)) {
    throw new Error("Invalid RIF XML: no <game> or <move> elements found");
  }

  const blackRaw = chosenAttrs.black;
  const whiteRaw = chosenAttrs.white;
  const tournRaw = chosenAttrs.tournament;

  const meta: GomokuMeta = {
    title: chosenAttrs.title || undefined,
    event: (tournRaw && tournaments.get(tournRaw)) || chosenAttrs.event || undefined,
    black: (blackRaw && (players.get(blackRaw) ?? blackRaw)) || undefined,
    white: (whiteRaw && (players.get(whiteRaw) ?? whiteRaw)) || undefined,
    date: chosenAttrs.date || undefined,
    result: mapRifBResult(chosenAttrs.bresult) ?? (chosenAttrs.result || undefined),
    rule: chosenAttrs.rule || undefined,
    comment: chosenComments[0],
  };

  return {
    format: "rif",
    moves: chosenMoves,
    initialTurn: 1,
    meta,
    moveComments: chosenComments,
  };
}

export function exportGomokuToRif(state: GomokuState): string {
  const allMoves = getAllGomokuMoves(state);
  const meta = state.meta ?? {};
  const blackName = meta.black || "Black";
  const whiteName = meta.white || "White";
  const dateStr = formatDateIso(meta.date);

  let bresult = "";
  if (state.status === "win") {
    bresult = state.winner === 1 ? "1" : "0";
  } else if (state.status === "draw") {
    bresult = "0.5";
  }

  const moveStr = allMoves
    .map(([r, c]) => coordToGomokuNotation(r, c).toLowerCase())
    .join(" ");

  const gameAttrs: string[] = [
    `id="1"`,
    `black="1"`,
    `white="2"`,
    `date="${escapeXml(dateStr)}"`,
  ];
  if (bresult) gameAttrs.push(`bresult="${bresult}"`);
  if (meta.rule) gameAttrs.push(`rule="${escapeXml(meta.rule)}"`);
  if (meta.title) gameAttrs.push(`title="${escapeXml(meta.title)}"`);
  if (meta.event) gameAttrs.push(`event="${escapeXml(meta.event)}"`);

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<database>`,
    `  <players>`,
    `    <player id="1" name="${escapeXml(blackName)}" surname="" />`,
    `    <player id="2" name="${escapeXml(whiteName)}" surname="" />`,
    `  </players>`,
    `  <games>`,
    `    <game ${gameAttrs.join(" ")}>`,
    `      <move>${moveStr}</move>`,
  ];

  const rootComment = state.moveComments?.[0] ?? meta.comment;
  if (rootComment) {
    lines.push(`      <comment>${escapeXml(rootComment)}</comment>`);
  }

  lines.push(`    </game>`, `  </games>`, `</database>`, "");
  return lines.join("\n");
}

// ==================== 3. RDF (Renju Dynamic Figure / Data Format) ====================

export function parseGomokuRdf(text: string): ParsedGomokuFile {
  const meta: GomokuMeta = {};
  const moveComments: Record<number, string> = {};
  const moveLines: string[] = [];

  // Check for RenLib HTML applet <param name="moves" value="...">
  const paramMatch = text.match(/<param\b[^>]*name\s*=\s*["']moves?["'][^>]*value\s*=\s*["']([^"']+)["']/i);
  if (paramMatch) {
    moveLines.push(paramMatch[1]);
  }

  const lines = text.split(/\r?\n/);
  let inMoveSection = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//") || line.startsWith(";")) continue;

    // INI section headers like [RDF], [Move], [Moves], [Header]
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      const sec = secMatch[1].trim().toLowerCase();
      inMoveSection = sec === "move" || sec === "moves" || sec === "game" || sec === "record";
      continue;
    }

    // Key=Value or Key: Value lines
    const kvMatch = line.match(/^([A-Za-z][A-Za-z0-9._-]*)\s*[=:]\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1].toLowerCase();
      const val = kvMatch[2].trim();

      if (key === "boardsize" || key === "size") {
        const sz = parseInt(val, 10);
        if (Number.isFinite(sz) && sz !== GOMOKU_SIZE) {
          throw new Error(`Unsupported RDF board size ${sz} (expected 15)`);
        }
        continue;
      }
      if (key === "title" || key === "name" || key === "gamename") {
        if (val) meta.title = val;
        continue;
      }
      if (key === "event" || key === "tournament") {
        if (val) meta.event = val;
        continue;
      }
      if (key === "black" || key === "playerblack" || key === "pb") {
        if (val) meta.black = val;
        continue;
      }
      if (key === "white" || key === "playerwhite" || key === "pw") {
        if (val) meta.white = val;
        continue;
      }
      if (key === "date" || key === "dt") {
        if (val) meta.date = val;
        continue;
      }
      if (key === "result" || key === "re") {
        if (val) meta.result = val;
        continue;
      }
      if (key === "rule" || key === "rules" || key === "ru") {
        if (val) meta.rule = val;
        continue;
      }
      if (key === "comment" || key === "note") {
        if (val) {
          meta.comment = val;
          moveComments[0] = val;
        }
        continue;
      }
      const commentStepMatch = key.match(/^comment\.(\d+)$/);
      if (commentStepMatch) {
        const step = parseInt(commentStepMatch[1], 10);
        if (val && Number.isFinite(step) && step >= 0) {
          moveComments[step] = val.replace(/\\n/g, "\n");
        }
        continue;
      }
      if (key === "move" || key === "moves" || key === "pos" || key === "position" || key === "record") {
        if (val) moveLines.push(val);
        continue;
      }
      if (key === "version" || key === "format" || key === "app") {
        continue;
      }
    }

    // If inside [Moves] section or a standalone line of coordinates (e.g. "1. h8 i9" or "h8 i9 h9")
    if (inMoveSection || /(?:^|[\s.,;])([A-Oa-o](?:1[0-5]|[1-9]))(?=$|[\s.,;{}])/.test(line)) {
      moveLines.push(line);
    }
  }

  const parsed = parseAlgebraicMoveSequence(moveLines.join(" "));
  for (const [k, v] of Object.entries(parsed.comments)) {
    const step = Number(k);
    moveComments[step] = moveComments[step] ? `${moveComments[step]}\n${v}` : v;
  }

  if (parsed.moves.length === 0 && !/\[rdf\]/i.test(text) && !meta.title && !meta.black) {
    throw new Error("Invalid RDF: no valid moves found");
  }

  return {
    format: "rdf",
    moves: parsed.moves,
    initialTurn: 1,
    meta,
    moveComments,
  };
}

export function exportGomokuToRdf(state: GomokuState): string {
  const allMoves = getAllGomokuMoves(state);
  const meta = state.meta ?? {};
  const lines: string[] = [
    "[RDF]",
    "Version=1",
    `BoardSize=${GOMOKU_SIZE}`,
  ];

  if (meta.title) lines.push(`Title=${meta.title}`);
  if (meta.event) lines.push(`Event=${meta.event}`);
  if (meta.black) lines.push(`Black=${meta.black}`);
  if (meta.white) lines.push(`White=${meta.white}`);
  lines.push(`Date=${formatDateIso(meta.date)}`);

  const re = getGameResultString(state);
  if (re) lines.push(`Result=${re}`);
  if (meta.rule) lines.push(`Rule=${meta.rule}`);

  const moveStr = allMoves
    .map(([r, c]) => coordToGomokuNotation(r, c).toLowerCase())
    .join(" ");
  lines.push(`Moves=${moveStr}`);

  if (state.moveComments) {
    const steps = Object.keys(state.moveComments)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n >= 0)
      .sort((a, b) => a - b);
    for (const step of steps) {
      const c = state.moveComments[step]?.trim();
      if (!c) continue;
      if (step === 0) lines.push(`Comment=${c.replace(/\r?\n/g, "\\n")}`);
      else lines.push(`Comment.${step}=${c.replace(/\r?\n/g, "\\n")}`);
    }
  } else if (meta.comment) {
    lines.push(`Comment=${meta.comment.replace(/\r?\n/g, "\\n")}`);
  }

  lines.push("");
  return lines.join("\n");
}

// ==================== 4. POS (Renju Position Binary / Text Format) ====================

function isLikelyTextBytes(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let printable = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) return false;
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) {
      printable++;
    }
  }
  return printable / bytes.length > 0.92;
}

export function parseGomokuPosBinary(bytes: Uint8Array): ParsedGomokuFile {
  if (bytes.length === 0) {
    throw new Error("Invalid POS file: empty");
  }

  // Standard binary .pos: byte 0 = move count (0..225), bytes 1..count = move coordinates
  const count = bytes[0];
  const exactBinaryMatch =
    count <= GOMOKU_SIZE * GOMOKU_SIZE &&
    bytes.length >= 1 + count &&
    bytes.length <= 1 + count + 4;

  // If it's NOT an exact binary POS length and looks like plain text, parse as text POS
  if (!exactBinaryMatch && isLikelyTextBytes(bytes)) {
    const text = decodeBytesText(bytes);
    return parseGomokuPosText(text);
  }

  if (count > GOMOKU_SIZE * GOMOKU_SIZE || bytes.length < 1 + count) {
    throw new Error(`Invalid POS binary header: count=${count}, length=${bytes.length}`);
  }

  const rawBytes = bytes.subarray(1, 1 + count);

  // Detect 1-indexed nibble encoding ((row1..15 << 4) | col1..15) vs standard linear 0..224
  let hasOutOfLinear = false;
  let allValidNibbles = count > 0;
  for (let i = 0; i < rawBytes.length; i++) {
    const b = rawBytes[i];
    if (b >= GOMOKU_SIZE * GOMOKU_SIZE) hasOutOfLinear = true;
    const hi = (b >> 4) & 0x0f;
    const lo = b & 0x0f;
    if (hi < 1 || hi > GOMOKU_SIZE || lo < 1 || lo > GOMOKU_SIZE) {
      allValidNibbles = false;
    }
  }

  const useNibble = hasOutOfLinear && allValidNibbles;
  const moves: [number, number][] = [];

  for (let i = 0; i < rawBytes.length; i++) {
    const b = rawBytes[i];
    if (useNibble) {
      const hi = (b >> 4) & 0x0f;
      const lo = b & 0x0f;
      const r = GOMOKU_SIZE - hi;
      const c = lo - 1;
      if (r >= 0 && r < GOMOKU_SIZE && c >= 0 && c < GOMOKU_SIZE) {
        moves.push([r, c]);
      }
    } else {
      if (b < GOMOKU_SIZE * GOMOKU_SIZE) {
        const r = Math.floor(b / GOMOKU_SIZE);
        const c = b % GOMOKU_SIZE;
        moves.push([r, c]);
      }
    }
  }

  return {
    format: "pos",
    moves,
    initialTurn: 1,
    meta: {},
    moveComments: {},
  };
}

export function parseGomokuPosText(text: string): ParsedGomokuFile {
  // First try algebraic coordinates (e.g. "h8 i9 h9" or "h8i9h9")
  const alg = parseAlgebraicMoveSequence(text);
  if (alg.moves.length > 0) {
    return {
      format: "pos",
      moves: alg.moves,
      initialTurn: 1,
      meta: {},
      moveComments: alg.comments,
    };
  }

  // Fallback: numeric coordinate pairs like "7,7" or "8 8" per line
  const moves: [number, number][] = [];
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const m = rawLine.trim().match(/^(\d{1,2})\s*[,\s]\s*(\d{1,2})/);
    if (!m) continue;
    const a = parseInt(m[1], 10);
    const b = parseInt(m[2], 10);
    if (a >= 0 && a < GOMOKU_SIZE && b >= 0 && b < GOMOKU_SIZE) {
      moves.push([b, a]);
    }
  }

  if (moves.length === 0) {
    throw new Error("Invalid POS text: no valid coordinates found");
  }

  return {
    format: "pos",
    moves,
    initialTurn: 1,
    meta: {},
    moveComments: {},
  };
}

export function exportGomokuToPos(state: GomokuState): Uint8Array {
  const allMoves = getAllGomokuMoves(state);
  const count = Math.min(allMoves.length, GOMOKU_SIZE * GOMOKU_SIZE);
  const out = new Uint8Array(1 + count);
  out[0] = count;
  for (let i = 0; i < count; i++) {
    const [r, c] = allMoves[i];
    out[1 + i] = r * GOMOKU_SIZE + c;
  }
  return out;
}

// ==================== 5. LIB (RenLib Binary Opening / Game Library) ====================

export function isRenLibBinary(bytes: Uint8Array): boolean {
  if (bytes.length < RENLIB_MAGIC.length) return false;
  for (let i = 0; i < RENLIB_MAGIC.length; i++) {
    if (bytes[i] !== RENLIB_MAGIC[i]) return false;
  }
  return true;
}

export function parseGomokuLibBinary(bytes: Uint8Array): ParsedGomokuFile {
  if (bytes.length < 2) {
    throw new Error("Invalid LIB file: too short");
  }

  let offset = 0;
  if (isRenLibBinary(bytes)) {
    offset = 20;
    if (bytes.length < 20) {
      throw new Error("Invalid LIB file: truncated RenLib header");
    }
  }

  const moves: [number, number][] = [];
  const moveComments: Record<number, string> = {};
  const maxSteps = GOMOKU_SIZE * GOMOKU_SIZE + 8;

  // Walk mainline (following DOWN=0x80 at each node)
  for (let iter = 0; iter < maxSteps && offset + 1 < bytes.length; iter++) {
    const posByte = bytes[offset];
    const propByte = bytes[offset + 1];
    offset += 2;

    if ((propByte & LIB_EXTENSION) !== 0) {
      if (offset + 2 > bytes.length) break;
      offset += 2;
    }

    let commentText = "";
    if ((propByte & (LIB_OLD_COMMENT | LIB_NEW_COMMENT)) !== 0) {
      // RenLib comments are 2-byte-aligned null-terminated strings
      const start = offset;
      let end = offset;
      while (offset + 1 < bytes.length) {
        const b0 = bytes[offset];
        const b1 = bytes[offset + 1];
        offset += 2;
        if (b0 === 0) {
          end = offset - 2;
          break;
        }
        if (b1 === 0) {
          end = offset - 1;
          break;
        }
        end = offset;
      }
      if (end > start) {
        commentText = decodeBytesText(bytes.subarray(start, end))
          .replace(/\x08/g, "\n")
          .trim();
      }
    }

    if (posByte >= 1 && posByte <= GOMOKU_SIZE * GOMOKU_SIZE) {
      const idx = posByte - 1;
      const r = Math.floor(idx / GOMOKU_SIZE);
      const c = idx % GOMOKU_SIZE;
      moves.push([r, c]);
      if (commentText) {
        moveComments[moves.length] = commentText;
      }
    } else if (posByte === 0 && commentText && moves.length === 0) {
      moveComments[0] = commentText;
    }

    // Stop once mainline has no child (DOWN flag not set)
    if ((propByte & LIB_DOWN) === 0) {
      break;
    }
  }

  const meta: GomokuMeta = {
    comment: moveComments[0],
  };

  return {
    format: "lib",
    moves,
    initialTurn: 1,
    meta,
    moveComments,
  };
}

export function exportGomokuToLib(state: GomokuState): Uint8Array {
  const allMoves = getAllGomokuMoves(state);
  const encoder = new TextEncoder();

  // 20-byte RenLib v3.4 header
  const chunks: Uint8Array[] = [];
  const header = new Uint8Array(20);
  header.set(RENLIB_MAGIC, 0);
  header[8] = 0x03; // major version 3
  header[9] = 0x04; // minor version 4
  chunks.push(header);

  for (let i = 0; i < allMoves.length; i++) {
    const [r, c] = allMoves[i];
    const posByte = r * GOMOKU_SIZE + c + 1;
    const comment = state.moveComments?.[i + 1]?.trim();

    let propByte = i < allMoves.length - 1 ? LIB_DOWN : 0x00;
    if (comment) propByte |= LIB_NEW_COMMENT;

    chunks.push(new Uint8Array([posByte, propByte]));

    if (comment) {
      const raw = encoder.encode(comment);
      // Pad with 1 or 2 zero bytes so total length is even and null-terminated
      const paddedLen = raw.length % 2 === 0 ? raw.length + 2 : raw.length + 1;
      const buf = new Uint8Array(paddedLen);
      buf.set(raw, 0);
      chunks.push(buf);
    }
  }

  const totalLen = chunks.reduce((sum, ch) => sum + ch.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const ch of chunks) {
    out.set(ch, pos);
    pos += ch.length;
  }
  return out;
}

// ==================== Unified Auto-Detect Importer ====================

function buildGomokuStateFromParsed(
  parsed: ParsedGomokuFile,
  options: ImportGomokuOptions = {},
): ImportGomokuResult {
  let state = createGomokuFromSetup({
    mode: options.mode ?? "ai",
    difficulty: options.difficulty ?? "medium",
    playerStone: options.playerStone ?? parsed.initialTurn,
    setupStones: parsed.setupStones,
    initialTurn: parsed.initialTurn,
    meta: parsed.meta,
    moveComments:
      Object.keys(parsed.moveComments).length > 0 ? parsed.moveComments : undefined,
  });

  let appliedMoves = 0;
  let skippedMoves = 0;

  for (const [r, c] of parsed.moves) {
    if (state.status !== "playing") {
      // Allow recording remaining moves if game already won in record? No, stop at win/invalid.
      skippedMoves++;
      continue;
    }
    const next = placeGomokuStone(state, r, c);
    if (next) {
      state = next;
      appliedMoves++;
    } else {
      skippedMoves++;
    }
  }

  // Restore comments (placeGomokuStone prunes comments after move index during branching)
  if (Object.keys(parsed.moveComments).length > 0) {
    state = {
      ...state,
      moveComments: parsed.moveComments,
    };
  }

  const setupCount =
    (parsed.setupStones?.black.length ?? 0) + (parsed.setupStones?.white.length ?? 0);

  return {
    state,
    format: parsed.format,
    appliedMoves,
    skippedMoves,
    setupCount,
  };
}

export function detectGomokuTextFormat(text: string, filename?: string): GomokuFileFormat {
  const ext = filename?.split(".").pop()?.toLowerCase();
  if (ext === "sgf") return "sgf";
  if (ext === "rif" || ext === "xml") return "rif";
  if (ext === "rdf") return "rdf";
  if (ext === "pos") return "pos";

  const trimmed = text.trim();
  if (/^\s*\(\s*;/.test(trimmed) || (trimmed.includes("(;") && /;(?:B|W)\[[a-o]{2}\]/i.test(trimmed))) {
    return "sgf";
  }
  if (/<\?xml\b|<database\b|<games\b|<game\b|<moves?\b/i.test(trimmed)) {
    return "rif";
  }
  if (/\[rdf\]|^\s*(?:Title|Black|White|Moves|BoardSize)\s*=/im.test(trimmed)) {
    return "rdf";
  }
  return "rdf";
}

export function importGomokuText(
  text: string,
  filename?: string,
  options: ImportGomokuOptions = {},
): ImportGomokuResult {
  const fmt = detectGomokuTextFormat(text, filename);
  let parsed: ParsedGomokuFile;

  if (fmt === "sgf") {
    parsed = parseGomokuSgf(text);
  } else if (fmt === "rif") {
    parsed = parseGomokuRif(text);
  } else if (fmt === "pos") {
    parsed = parseGomokuPosText(text);
  } else {
    parsed = parseGomokuRdf(text);
  }

  return buildGomokuStateFromParsed(parsed, options);
}

export function importGomokuBinary(
  bytes: Uint8Array,
  filename?: string,
  options: ImportGomokuOptions = {},
): ImportGomokuResult {
  const ext = filename?.split(".").pop()?.toLowerCase();

  if (isRenLibBinary(bytes) || ext === "lib") {
    const parsed = parseGomokuLibBinary(bytes);
    return buildGomokuStateFromParsed(parsed, options);
  }

  if (ext === "pos") {
    const parsed = parseGomokuPosBinary(bytes);
    return buildGomokuStateFromParsed(parsed, options);
  }

  if (ext === "sgf" || ext === "rif" || ext === "xml" || ext === "rdf" || ext === "txt") {
    const text = decodeBytesText(bytes);
    return importGomokuText(text, filename, options);
  }

  const looksLikeBinaryPos =
    bytes.length >= 2 &&
    bytes[0] > 0 &&
    bytes[0] <= GOMOKU_SIZE * GOMOKU_SIZE &&
    bytes.length === 1 + bytes[0];

  if (!isLikelyTextBytes(bytes) && looksLikeBinaryPos) {
    const parsed = parseGomokuPosBinary(bytes);
    return buildGomokuStateFromParsed(parsed, options);
  }

  const text = decodeBytesText(bytes);
  try {
    return importGomokuText(text, filename, options);
  } catch (err) {
    if (looksLikeBinaryPos) {
      const parsed = parseGomokuPosBinary(bytes);
      return buildGomokuStateFromParsed(parsed, options);
    }
    throw err;
  }
}

export function downloadGomokuFile(
  content: string | Uint8Array,
  filename: string,
  mimeType = "application/octet-stream",
): void {
  const blobPart: BlobPart =
    typeof content === "string"
      ? content
      : new Uint8Array(content.buffer, content.byteOffset, content.byteLength) as unknown as BlobPart;
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

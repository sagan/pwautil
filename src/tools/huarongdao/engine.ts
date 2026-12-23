export const BOARD_COLS = 4;
export const BOARD_ROWS = 5;

export type PieceKind = "caocao" | "vertical" | "horizontal" | "soldier";

export interface HuarongPiece {
  id: string;
  kind: PieceKind;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HuarongStepCoord {
  x: number;
  y: number;
}

export interface HuarongMove {
  pieceId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  path: HuarongStepCoord[];
}

export type PresetDifficulty = "easy" | "medium" | "hard" | "master";

export interface HuarongPreset {
  id: string;
  nameKey: string;
  difficulty: PresetDifficulty;
  optimalSteps: number;
  pieces: HuarongPiece[];
}

export interface HuarongState {
  presetId: string;
  customMode: boolean;
  initialPieces: HuarongPiece[];
  pieces: HuarongPiece[];
  moves: number;
  elapsedSeconds: number;
  won: boolean;
  history: HuarongPiece[][];
}

export interface SolveResult {
  solvable: boolean;
  moves: HuarongMove[];
  visitedStates: number;
  limitReached: boolean;
}

export type LayoutValidationError =
  | "noCaocao"
  | "multiCaocao"
  | "overlap"
  | "outOfBounds"
  | "noEmpty";

export interface LayoutValidation {
  valid: boolean;
  error?: LayoutValidationError;
}

export function getPieceDimensions(kind: PieceKind): { w: number; h: number } {
  switch (kind) {
    case "caocao":
      return { w: 2, h: 2 };
    case "vertical":
      return { w: 1, h: 2 };
    case "horizontal":
      return { w: 2, h: 1 };
    case "soldier":
      return { w: 1, h: 1 };
  }
}

export function clonePieces(pieces: HuarongPiece[]): HuarongPiece[] {
  return pieces.map((p) => ({ ...p }));
}

export function isWinState(pieces: HuarongPiece[]): boolean {
  const cc = pieces.find((p) => p.kind === "caocao");
  return !!cc && cc.x === 1 && cc.y === 3;
}

export function buildOccupancyGrid(pieces: HuarongPiece[], ignoreId?: string): number[] {
  const grid = new Array<number>(BOARD_COLS * BOARD_ROWS).fill(-1);
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.id === ignoreId) continue;
    for (let dy = 0; dy < p.h; dy++) {
      for (let dx = 0; dx < p.w; dx++) {
        const cx = p.x + dx;
        const cy = p.y + dy;
        if (cx >= 0 && cx < BOARD_COLS && cy >= 0 && cy < BOARD_ROWS) {
          grid[cy * BOARD_COLS + cx] = i;
        }
      }
    }
  }
  return grid;
}

export function canPlacePiece(
  pieces: HuarongPiece[],
  x: number,
  y: number,
  w: number,
  h: number,
  ignoreId?: string,
): boolean {
  if (x < 0 || y < 0 || x + w > BOARD_COLS || y + h > BOARD_ROWS) return false;
  const grid = buildOccupancyGrid(pieces, ignoreId);
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      if (grid[(y + dy) * BOARD_COLS + (x + dx)] !== -1) return false;
    }
  }
  return true;
}

export function validateLayout(pieces: HuarongPiece[]): LayoutValidation {
  let caocaoCount = 0;
  let occupied = 0;
  const grid = new Array<number>(BOARD_COLS * BOARD_ROWS).fill(-1);

  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.kind === "caocao") caocaoCount++;
    if (p.x < 0 || p.y < 0 || p.x + p.w > BOARD_COLS || p.y + p.h > BOARD_ROWS) {
      return { valid: false, error: "outOfBounds" };
    }
    for (let dy = 0; dy < p.h; dy++) {
      for (let dx = 0; dx < p.w; dx++) {
        const idx = (p.y + dy) * BOARD_COLS + (p.x + dx);
        if (grid[idx] !== -1) {
          return { valid: false, error: "overlap" };
        }
        grid[idx] = i;
        occupied++;
      }
    }
  }

  if (caocaoCount === 0) return { valid: false, error: "noCaocao" };
  if (caocaoCount > 1) return { valid: false, error: "multiCaocao" };
  if (occupied >= BOARD_COLS * BOARD_ROWS) return { valid: false, error: "noEmpty" };
  return { valid: true };
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

/**
 * Returns all positions a single piece can reach in one continuous turn
 * (sliding orthogonally through empty cells without moving other pieces).
 */
export function getReachableTargets(pieces: HuarongPiece[], pieceId: string): HuarongMove[] {
  const piece = pieces.find((p) => p.id === pieceId);
  if (!piece) return [];

  const grid = buildOccupancyGrid(pieces, pieceId);
  const startKey = piece.y * BOARD_COLS + piece.x;
  const visited = new Set<number>([startKey]);
  const queue: Array<{ x: number; y: number; path: HuarongStepCoord[] }> = [
    { x: piece.x, y: piece.y, path: [] },
  ];
  const results: HuarongMove[] = [];

  const canFit = (nx: number, ny: number): boolean => {
    if (nx < 0 || ny < 0 || nx + piece.w > BOARD_COLS || ny + piece.h > BOARD_ROWS) return false;
    for (let dy = 0; dy < piece.h; dy++) {
      for (let dx = 0; dx < piece.w; dx++) {
        if (grid[(ny + dy) * BOARD_COLS + (nx + dx)] !== -1) return false;
      }
    }
    return true;
  };

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    for (const [dx, dy] of DIRS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const key = ny * BOARD_COLS + nx;
      if (visited.has(key)) continue;
      if (!canFit(nx, ny)) continue;
      visited.add(key);
      const nextPath = [...cur.path, { x: nx, y: ny }];
      results.push({
        pieceId: piece.id,
        fromX: piece.x,
        fromY: piece.y,
        toX: nx,
        toY: ny,
        path: nextPath,
      });
      queue.push({ x: nx, y: ny, path: nextPath });
    }
  }

  return results;
}

export function applyMove(pieces: HuarongPiece[], pieceId: string, toX: number, toY: number): HuarongPiece[] {
  return pieces.map((p) => (p.id === pieceId ? { ...p, x: toX, y: toY } : { ...p }));
}

const GENERAL_VERTICAL_NAMES = ["张飞", "赵云", "马超", "黄忠", "关羽", "魏延", "姜维", "严颜"];
const GENERAL_HORIZONTAL_NAMES = ["关羽", "马超", "黄忠", "张飞", "赵云", "魏延", "姜维", "严颜"];

export function createNextCustomPiece(
  existing: HuarongPiece[],
  kind: PieceKind,
  x: number,
  y: number,
): HuarongPiece {
  const { w, h } = getPieceDimensions(kind);
  const usedLabels = new Set(existing.map((p) => p.label));
  let label = "卒";

  if (kind === "caocao") {
    label = "曹操";
  } else if (kind === "vertical") {
    label = GENERAL_VERTICAL_NAMES.find((n) => !usedLabels.has(n)) ?? `将${existing.length + 1}`;
  } else if (kind === "horizontal") {
    label = GENERAL_HORIZONTAL_NAMES.find((n) => !usedLabels.has(n)) ?? `将${existing.length + 1}`;
  }

  let seq = existing.length + 1;
  let id = `${kind}-${seq}`;
  while (existing.some((p) => p.id === id)) {
    seq++;
    id = `${kind}-${seq}`;
  }

  return { id, kind, label, x, y, w, h };
}

// ---------- Classic Presets ----------

function makePiece(id: string, kind: PieceKind, label: string, x: number, y: number): HuarongPiece {
  const { w, h } = getPieceDimensions(kind);
  return { id, kind, label, x, y, w, h };
}

export const HUARONG_PRESETS: HuarongPreset[] = [
  {
    id: "hengdaolima",
    nameKey: "game.huarongdao.preset.hengdaolima",
    difficulty: "hard",
    optimalSteps: 81,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("zy", "vertical", "赵云", 3, 0),
      makePiece("mc", "vertical", "马超", 0, 2),
      makePiece("gy", "horizontal", "关羽", 1, 2),
      makePiece("hz", "vertical", "黄忠", 3, 2),
      makePiece("s1", "soldier", "卒", 1, 3),
      makePiece("s2", "soldier", "卒", 2, 3),
      makePiece("s3", "soldier", "卒", 0, 4),
      makePiece("s4", "soldier", "卒", 3, 4),
    ],
  },
  {
    id: "binglincaoying",
    nameKey: "game.huarongdao.preset.binglincaoying",
    difficulty: "easy",
    optimalSteps: 32,
    pieces: [
      makePiece("s1", "soldier", "卒", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("s2", "soldier", "卒", 3, 0),
      makePiece("s3", "soldier", "卒", 0, 1),
      makePiece("s4", "soldier", "卒", 3, 1),
      makePiece("gy", "horizontal", "关羽", 1, 2),
      makePiece("zf", "vertical", "张飞", 0, 3),
      makePiece("zy", "vertical", "赵云", 1, 3),
      makePiece("mc", "vertical", "马超", 2, 3),
      makePiece("hz", "vertical", "黄忠", 3, 3),
    ],
  },
  {
    id: "yushengxili",
    nameKey: "game.huarongdao.preset.yushengxili",
    difficulty: "medium",
    optimalSteps: 55,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("s1", "soldier", "卒", 3, 0),
      makePiece("s2", "soldier", "卒", 3, 1),
      makePiece("zy", "vertical", "赵云", 0, 2),
      makePiece("gy", "horizontal", "关羽", 1, 2),
      makePiece("mc", "vertical", "马超", 3, 2),
      makePiece("hz", "vertical", "黄忠", 1, 3),
      makePiece("s3", "soldier", "卒", 2, 3),
      makePiece("s4", "soldier", "卒", 2, 4),
    ],
  },
  {
    id: "zuoyoububing",
    nameKey: "game.huarongdao.preset.zuoyoububing",
    difficulty: "medium",
    optimalSteps: 54,
    pieces: [
      makePiece("s1", "soldier", "卒", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("s2", "soldier", "卒", 3, 0),
      makePiece("s3", "soldier", "卒", 0, 1),
      makePiece("s4", "soldier", "卒", 3, 1),
      makePiece("zf", "vertical", "张飞", 0, 2),
      makePiece("zy", "vertical", "赵云", 1, 2),
      makePiece("mc", "vertical", "马超", 2, 2),
      makePiece("hz", "vertical", "黄忠", 3, 2),
      makePiece("gy", "horizontal", "关羽", 1, 4),
    ],
  },
  {
    id: "simianchuge",
    nameKey: "game.huarongdao.preset.simianchuge",
    difficulty: "hard",
    optimalSteps: 70,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("zy", "vertical", "赵云", 3, 0),
      makePiece("mc", "vertical", "马超", 0, 2),
      makePiece("s1", "soldier", "卒", 1, 2),
      makePiece("s2", "soldier", "卒", 2, 2),
      makePiece("hz", "vertical", "黄忠", 3, 2),
      makePiece("gy", "horizontal", "关羽", 1, 3),
      makePiece("s3", "soldier", "卒", 0, 4),
      makePiece("s4", "soldier", "卒", 3, 4),
    ],
  },
  {
    id: "yilujinjun",
    nameKey: "game.huarongdao.preset.yilujinjun",
    difficulty: "medium",
    optimalSteps: 58,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("s1", "soldier", "卒", 3, 0),
      makePiece("s2", "soldier", "卒", 3, 1),
      makePiece("zy", "vertical", "赵云", 0, 2),
      makePiece("mc", "vertical", "马超", 1, 2),
      makePiece("hz", "vertical", "黄忠", 2, 2),
      makePiece("s3", "soldier", "卒", 3, 2),
      makePiece("s4", "soldier", "卒", 3, 3),
      makePiece("gy", "horizontal", "关羽", 1, 4),
    ],
  },
  {
    id: "qitoubingjin",
    nameKey: "game.huarongdao.preset.qitoubingjin",
    difficulty: "medium",
    optimalSteps: 60,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("zy", "vertical", "赵云", 3, 0),
      makePiece("s1", "soldier", "卒", 0, 2),
      makePiece("s2", "soldier", "卒", 1, 2),
      makePiece("s3", "soldier", "卒", 2, 2),
      makePiece("s4", "soldier", "卒", 3, 2),
      makePiece("mc", "vertical", "马超", 0, 3),
      makePiece("gy", "horizontal", "关羽", 1, 3),
      makePiece("hz", "vertical", "黄忠", 3, 3),
    ],
  },
  {
    id: "zhihuiruoding",
    nameKey: "game.huarongdao.preset.zhihuiruoding",
    difficulty: "hard",
    optimalSteps: 70,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("zy", "vertical", "赵云", 3, 0),
      makePiece("s1", "soldier", "卒", 0, 2),
      makePiece("gy", "horizontal", "关羽", 1, 2),
      makePiece("s2", "soldier", "卒", 3, 2),
      makePiece("mc", "vertical", "马超", 0, 3),
      makePiece("s3", "soldier", "卒", 1, 3),
      makePiece("s4", "soldier", "卒", 2, 3),
      makePiece("hz", "vertical", "黄忠", 3, 3),
    ],
  },
  {
    id: "taohuayuanzhong",
    nameKey: "game.huarongdao.preset.taohuayuanzhong",
    difficulty: "hard",
    optimalSteps: 70,
    pieces: [
      makePiece("s1", "soldier", "卒", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("s2", "soldier", "卒", 3, 0),
      makePiece("zf", "vertical", "张飞", 0, 1),
      makePiece("zy", "vertical", "赵云", 3, 1),
      makePiece("mc", "vertical", "马超", 1, 2),
      makePiece("hz", "vertical", "黄忠", 2, 2),
      makePiece("s3", "soldier", "卒", 0, 3),
      makePiece("s4", "soldier", "卒", 3, 3),
      makePiece("gy", "horizontal", "关羽", 1, 4),
    ],
  },
  {
    id: "bingfensanlu",
    nameKey: "game.huarongdao.preset.bingfensanlu",
    difficulty: "hard",
    optimalSteps: 72,
    pieces: [
      makePiece("s1", "soldier", "卒", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("s2", "soldier", "卒", 3, 0),
      makePiece("zf", "vertical", "张飞", 0, 1),
      makePiece("zy", "vertical", "赵云", 3, 1),
      makePiece("gy", "horizontal", "关羽", 1, 2),
      makePiece("mc", "vertical", "马超", 0, 3),
      makePiece("s3", "soldier", "卒", 1, 3),
      makePiece("s4", "soldier", "卒", 2, 3),
      makePiece("hz", "vertical", "黄忠", 3, 3),
    ],
  },
  {
    id: "jiangyongcaoying",
    nameKey: "game.huarongdao.preset.jiangyongcaoying",
    difficulty: "medium",
    optimalSteps: 63,
    pieces: [
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("zf", "vertical", "张飞", 0, 1),
      makePiece("zy", "vertical", "赵云", 3, 1),
      makePiece("mc", "vertical", "马超", 1, 2),
      makePiece("hz", "vertical", "黄忠", 2, 2),
      makePiece("s1", "soldier", "卒", 0, 3),
      makePiece("s2", "soldier", "卒", 3, 3),
      makePiece("s3", "soldier", "卒", 0, 4),
      makePiece("gy", "horizontal", "关羽", 1, 4),
      makePiece("s4", "soldier", "卒", 3, 4),
    ],
  },
  {
    id: "cengcengshefang",
    nameKey: "game.huarongdao.preset.cengcengshefang",
    difficulty: "master",
    optimalSteps: 102,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("zy", "vertical", "赵云", 3, 0),
      makePiece("s1", "soldier", "卒", 0, 2),
      makePiece("gy", "horizontal", "关羽", 1, 2),
      makePiece("s2", "soldier", "卒", 3, 2),
      makePiece("s3", "soldier", "卒", 0, 3),
      makePiece("mc", "horizontal", "马超", 1, 3),
      makePiece("s4", "soldier", "卒", 3, 3),
      makePiece("hz", "horizontal", "黄忠", 1, 4),
    ],
  },
  {
    id: "shuixiebutong",
    nameKey: "game.huarongdao.preset.shuixiebutong",
    difficulty: "hard",
    optimalSteps: 79,
    pieces: [
      makePiece("zf", "vertical", "张飞", 0, 0),
      makePiece("cc", "caocao", "曹操", 1, 0),
      makePiece("s1", "soldier", "卒", 3, 0),
      makePiece("s2", "soldier", "卒", 3, 1),
      makePiece("gy", "horizontal", "关羽", 0, 2),
      makePiece("zy", "horizontal", "赵云", 2, 2),
      makePiece("mc", "horizontal", "马超", 0, 3),
      makePiece("hz", "horizontal", "黄忠", 2, 3),
      makePiece("s3", "soldier", "卒", 0, 4),
      makePiece("s4", "soldier", "卒", 3, 4),
    ],
  },
  {
    id: "jinzaizhichi",
    nameKey: "game.huarongdao.preset.jinzaizhichi",
    difficulty: "easy",
    optimalSteps: 40,
    pieces: [
      makePiece("s1", "soldier", "卒", 0, 0),
      makePiece("zf", "vertical", "张飞", 1, 0),
      makePiece("zy", "vertical", "赵云", 2, 0),
      makePiece("s2", "soldier", "卒", 3, 0),
      makePiece("s3", "soldier", "卒", 0, 1),
      makePiece("s4", "soldier", "卒", 3, 1),
      makePiece("gy", "horizontal", "关羽", 0, 2),
      makePiece("mc", "horizontal", "马超", 2, 2),
      makePiece("cc", "caocao", "曹操", 0, 3),
      makePiece("hz", "horizontal", "黄忠", 2, 3),
    ],
  },
  {
    id: "fenghuiluzhuan",
    nameKey: "game.huarongdao.preset.fenghuiluzhuan",
    difficulty: "master",
    optimalSteps: 137,
    pieces: [
      makePiece("s1", "soldier", "卒", 0, 0),
      makePiece("s2", "soldier", "卒", 1, 0),
      makePiece("s3", "soldier", "卒", 2, 0),
      makePiece("zf", "vertical", "张飞", 3, 0),
      makePiece("cc", "caocao", "曹操", 0, 1),
      makePiece("gy", "vertical", "关羽", 2, 1),
      makePiece("zy", "vertical", "赵云", 3, 2),
      makePiece("s4", "soldier", "卒", 0, 3),
      makePiece("mc", "horizontal", "马超", 1, 3),
      makePiece("hz", "horizontal", "黄忠", 1, 4),
    ],
  },
];

export function getPresetById(id: string): HuarongPreset | undefined {
  return HUARONG_PRESETS.find((p) => p.id === id);
}

export function createPresetGame(presetId = "hengdaolima"): HuarongState {
  const preset = getPresetById(presetId) ?? HUARONG_PRESETS[0];
  const initialPieces = clonePieces(preset.pieces);
  return {
    presetId: preset.id,
    customMode: false,
    initialPieces,
    pieces: clonePieces(initialPieces),
    moves: 0,
    elapsedSeconds: 0,
    won: isWinState(initialPieces),
    history: [],
  };
}

export function createBlankCustomGame(): HuarongState {
  return {
    presetId: "custom",
    customMode: true,
    initialPieces: [],
    pieces: [],
    moves: 0,
    elapsedSeconds: 0,
    won: false,
    history: [],
  };
}

export function isValidHuarongState(raw: unknown): raw is HuarongState {
  if (!raw || typeof raw !== "object") return false;
  const s = raw as Partial<HuarongState>;
  if (typeof s.presetId !== "string") return false;
  if (typeof s.customMode !== "boolean") return false;
  if (!Array.isArray(s.pieces) || !Array.isArray(s.initialPieces)) return false;
  if (typeof s.moves !== "number" || typeof s.elapsedSeconds !== "number") return false;
  if (typeof s.won !== "boolean" || !Array.isArray(s.history)) return false;
  return true;
}

// ---------- Optimal BFS AI Solver ----------

/**
 * Encodes a 4x5 board into a 60-bit BigInt canonical key where identical shapes
 * (1x1, 1x2, 2x1, 2x2) are treated as indistinguishable for BFS pruning.
 * Cell codes (3 bits each):
 *   0 = empty
 *   1 = 1x1 soldier
 *   2 = 1x2 top, 3 = 1x2 bottom
 *   4 = 2x1 left, 5 = 2x1 right
 *   6 = 2x2 caocao
 */
function encodeCanonicalKey(
  xs: Uint8Array,
  ys: Uint8Array,
  kinds: Uint8Array,
  n: number,
  cellsBuf: Uint8Array,
): bigint {
  cellsBuf.fill(0);
  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    const base = y * 4 + x;
    const k = kinds[i];
    if (k === 0) {
      // caocao 2x2
      cellsBuf[base] = 6;
      cellsBuf[base + 1] = 6;
      cellsBuf[base + 4] = 6;
      cellsBuf[base + 5] = 6;
    } else if (k === 1) {
      // vertical 1x2
      cellsBuf[base] = 2;
      cellsBuf[base + 4] = 3;
    } else if (k === 2) {
      // horizontal 2x1
      cellsBuf[base] = 4;
      cellsBuf[base + 1] = 5;
    } else {
      // soldier 1x1
      cellsBuf[base] = 1;
    }
  }

  let lo = 0;
  for (let i = 0; i < 10; i++) {
    lo |= cellsBuf[i] << (i * 3);
  }
  let hi = 0;
  for (let i = 0; i < 10; i++) {
    hi |= cellsBuf[i + 10] << (i * 3);
  }
  return (BigInt(hi) << 30n) | BigInt(lo);
}

/**
 * Finds a shortest-step solution (where one continuous multi-cell slide of a single
 * piece counts as 1 step, matching classic Huarong Dao / Klotski conventions).
 */
export function solveHuarongDao(pieces: HuarongPiece[], maxStates = 180000): SolveResult {
  const validation = validateLayout(pieces);
  if (!validation.valid) {
    return { solvable: false, moves: [], visitedStates: 0, limitReached: false };
  }
  if (isWinState(pieces)) {
    return { solvable: true, moves: [], visitedStates: 1, limitReached: false };
  }

  const n = pieces.length;
  const caocaoIdx = pieces.findIndex((p) => p.kind === "caocao");
  const kinds = new Uint8Array(n);
  const ws = new Uint8Array(n);
  const hs = new Uint8Array(n);
  const startXs = new Uint8Array(n);
  const startYs = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const p = pieces[i];
    kinds[i] = p.kind === "caocao" ? 0 : p.kind === "vertical" ? 1 : p.kind === "horizontal" ? 2 : 3;
    ws[i] = p.w;
    hs[i] = p.h;
    startXs[i] = p.x;
    startYs[i] = p.y;
  }

  const cellsBuf = new Uint8Array(20);
  const startKey = encodeCanonicalKey(startXs, startYs, kinds, n, cellsBuf);
  const visited = new Set<bigint>([startKey]);

  // Flat BFS storage
  const stateXs: Uint8Array[] = [startXs];
  const stateYs: Uint8Array[] = [startYs];
  const parentIdx: number[] = [-1];
  const movedPieceIdx: number[] = [-1];
  const movedFromX: number[] = [0];
  const movedFromY: number[] = [0];
  const movedToX: number[] = [0];
  const movedToY: number[] = [0];

  const occ = new Int8Array(20);
  const miniVisited = new Uint8Array(20);
  const miniQueueX = new Uint8Array(20);
  const miniQueueY = new Uint8Array(20);
  const workXs = new Uint8Array(n);
  const workYs = new Uint8Array(n);

  let head = 0;
  let goalNode = -1;
  let limitReached = false;

  while (head < stateXs.length) {
    const curIdx = head++;
    const cxs = stateXs[curIdx];
    const cys = stateYs[curIdx];

    // Build occupancy grid for current state
    occ.fill(-1);
    for (let i = 0; i < n; i++) {
      const px = cxs[i];
      const py = cys[i];
      const pw = ws[i];
      const ph = hs[i];
      for (let dy = 0; dy < ph; dy++) {
        const rowOff = (py + dy) * 4 + px;
        for (let dx = 0; dx < pw; dx++) {
          occ[rowOff + dx] = i;
        }
      }
    }

    // Try moving each piece to all cells reachable in 1 continuous turn
    for (let i = 0; i < n; i++) {
      const ox = cxs[i];
      const oy = cys[i];
      const pw = ws[i];
      const ph = hs[i];

      miniVisited.fill(0);
      miniVisited[oy * 4 + ox] = 1;
      miniQueueX[0] = ox;
      miniQueueY[0] = oy;
      let mHead = 0;
      let mTail = 1;

      while (mHead < mTail) {
        const mx = miniQueueX[mHead];
        const my = miniQueueY[mHead];
        mHead++;

        for (let d = 0; d < 4; d++) {
          const nx = mx + DIRS[d][0];
          const ny = my + DIRS[d][1];
          if (nx < 0 || ny < 0 || nx + pw > 4 || ny + ph > 5) continue;
          const posIdx = ny * 4 + nx;
          if (miniVisited[posIdx]) continue;

          // Check collision against all OTHER pieces
          let blocked = false;
          for (let dy = 0; dy < ph && !blocked; dy++) {
            const rowOff = (ny + dy) * 4 + nx;
            for (let dx = 0; dx < pw; dx++) {
              const cell = occ[rowOff + dx];
              if (cell !== -1 && cell !== i) {
                blocked = true;
                break;
              }
            }
          }
          if (blocked) continue;

          miniVisited[posIdx] = 1;
          miniQueueX[mTail] = nx;
          miniQueueY[mTail] = ny;
          mTail++;

          // Test canonical key for this candidate state
          workXs.set(cxs);
          workYs.set(cys);
          workXs[i] = nx;
          workYs[i] = ny;

          const key = encodeCanonicalKey(workXs, workYs, kinds, n, cellsBuf);
          if (visited.has(key)) continue;
          visited.add(key);

          const nextXs = new Uint8Array(workXs);
          const nextYs = new Uint8Array(workYs);
          const nextIdx = stateXs.length;
          stateXs.push(nextXs);
          stateYs.push(nextYs);
          parentIdx.push(curIdx);
          movedPieceIdx.push(i);
          movedFromX.push(ox);
          movedFromY.push(oy);
          movedToX.push(nx);
          movedToY.push(ny);

          if (i === caocaoIdx && nx === 1 && ny === 3) {
            goalNode = nextIdx;
            break;
          }

          if (visited.size >= maxStates) {
            limitReached = true;
            break;
          }
        }
        if (goalNode !== -1 || limitReached) break;
      }
      if (goalNode !== -1 || limitReached) break;
    }
    if (goalNode !== -1 || limitReached) break;
  }

  if (goalNode === -1) {
    return { solvable: false, moves: [], visitedStates: visited.size, limitReached };
  }

  // Reconstruct move list with exact step paths
  const rawMoves: Array<{ pieceIdx: number; fromX: number; fromY: number; toX: number; toY: number }> = [];
  let node = goalNode;
  while (parentIdx[node] !== -1) {
    rawMoves.push({
      pieceIdx: movedPieceIdx[node],
      fromX: movedFromX[node],
      fromY: movedFromY[node],
      toX: movedToX[node],
      toY: movedToY[node],
    });
    node = parentIdx[node];
  }
  rawMoves.reverse();

  let simPieces = clonePieces(pieces);
  const moves: HuarongMove[] = [];
  for (const rm of rawMoves) {
    const piece = simPieces[rm.pieceIdx];
    const targets = getReachableTargets(simPieces, piece.id);
    const matched = targets.find((m) => m.toX === rm.toX && m.toY === rm.toY);
    moves.push(
      matched ?? {
        pieceId: piece.id,
        fromX: rm.fromX,
        fromY: rm.fromY,
        toX: rm.toX,
        toY: rm.toY,
        path: [{ x: rm.toX, y: rm.toY }],
      },
    );
    simPieces = applyMove(simPieces, piece.id, rm.toX, rm.toY);
  }

  return {
    solvable: true,
    moves,
    visitedStates: visited.size,
    limitReached: false,
  };
}

// Pure-TypeScript browser-side single-character handwriting recognition engine.
// Supports:
// - Full 9,507 CJK characters via on-demand cached mmah.json (substroke DP alignment)
// - Built-in Japanese Hiragana & Katakana (143 chars, stroke-order-tolerant geometric matcher)
// - Built-in Latin A-Z, a-z, 0-9 & basic symbols (stroke-order-tolerant geometric matcher)
// - Built-in CJK starter fallback when offline before first mmah.json download

import { getLoadedHwCjkData, type LoadedHwCjkData } from "./handwriting-data";
import {
  BUILTIN_CJK_STARTER_TEMPLATES,
  BUILTIN_KANA_TEMPLATES,
  BUILTIN_LATIN_TEMPLATES,
  type HwScriptKind,
  type RawStrokeTemplate,
} from "./handwriting-templates";

export type HwPoint = [number, number];
export type HwStroke = HwPoint[];
export type HwFilterMode = "auto" | "cjk" | "kana" | "latin";

export interface HwCandidate {
  char: string;
  score: number;
  script: HwScriptKind;
}

const RESAMPLE_N = 16;

interface PreparedStroke {
  /** Interleaved x, y coordinates in [0..1] (length = RESAMPLE_N * 2) */
  pts: Float32Array;
  /** Interleaved unit tangent dx, dy at each segment (length = (RESAMPLE_N - 1) * 2) */
  dirs: Float32Array;
}

interface PreparedTemplate {
  char: string;
  script: HwScriptKind;
  strokes: PreparedStroke[];
  aspect: number; // width / height
  aspectHint?: "narrow" | "wide";
}

interface SubstrokeFeature {
  dir: number; // 0..255 (0 = right, 64 = up, 128 = left, 192 = down)
  len: number; // 0..255 (normalized by bounding-square diagonal)
  cx: number; // 0..15 (left=0, right=15)
  cy: number; // 0..15 (top=0, bottom=15)
}

// ============================================================================
// Geometry helpers
// ============================================================================

function computeBounds(strokes: HwStroke[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  w: number;
  h: number;
  size: number;
  sqLeft: number;
  sqTop: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const pt of stroke) {
      if (pt[0] < minX) minX = pt[0];
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[1] < minY) minY = pt[1];
      if (pt[1] > maxY) maxY = pt[1];
    }
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, maxX: 1, minY: 0, maxY: 1, w: 1, h: 1, size: 1, sqLeft: 0, sqTop: 0 };
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const size = Math.max(w, h, 1e-4);
  const sqLeft = (minX + maxX) / 2 - size / 2;
  const sqTop = (minY + maxY) / 2 - size / 2;
  return { minX, maxX, minY, maxY, w, h, size, sqLeft, sqTop };
}

function resampleStroke(
  stroke: HwStroke,
  sqLeft: number,
  sqTop: number,
  size: number
): PreparedStroke {
  const pts = new Float32Array(RESAMPLE_N * 2);
  const dirs = new Float32Array((RESAMPLE_N - 1) * 2);

  if (stroke.length === 0) {
    return { pts, dirs };
  }

  // Normalize points to [0..1] inside centered bounding square
  const normX = new Float32Array(stroke.length);
  const normY = new Float32Array(stroke.length);
  for (let i = 0; i < stroke.length; i++) {
    normX[i] = (stroke[i][0] - sqLeft) / size;
    normY[i] = (stroke[i][1] - sqTop) / size;
  }

  // Cumulative arc length
  const cumLen = new Float32Array(stroke.length);
  let totalLen = 0;
  for (let i = 1; i < stroke.length; i++) {
    totalLen += Math.hypot(normX[i] - normX[i - 1], normY[i] - normY[i - 1]);
    cumLen[i] = totalLen;
  }

  if (totalLen < 1e-5) {
    for (let k = 0; k < RESAMPLE_N; k++) {
      pts[k * 2] = normX[0];
      pts[k * 2 + 1] = normY[0];
    }
    return { pts, dirs };
  }

  let segIdx = 0;
  for (let k = 0; k < RESAMPLE_N; k++) {
    const target = (k / (RESAMPLE_N - 1)) * totalLen;
    while (segIdx < stroke.length - 2 && cumLen[segIdx + 1] < target) {
      segIdx++;
    }
    const segStart = cumLen[segIdx];
    const segEnd = cumLen[segIdx + 1];
    const span = segEnd - segStart;
    const t = span > 1e-7 ? (target - segStart) / span : 0;
    pts[k * 2] = normX[segIdx] + (normX[segIdx + 1] - normX[segIdx]) * t;
    pts[k * 2 + 1] = normY[segIdx] + (normY[segIdx + 1] - normY[segIdx]) * t;
  }

  for (let k = 0; k < RESAMPLE_N - 1; k++) {
    const dx = pts[(k + 1) * 2] - pts[k * 2];
    const dy = pts[(k + 1) * 2 + 1] - pts[k * 2 + 1];
    const d = Math.hypot(dx, dy);
    if (d > 1e-6) {
      dirs[k * 2] = dx / d;
      dirs[k * 2 + 1] = dy / d;
    }
  }

  return { pts, dirs };
}

function prepareRawTemplates(rawList: RawStrokeTemplate[]): PreparedTemplate[] {
  return rawList.map((raw) => {
    const strokes: HwStroke[] = raw.strokes.map((flat) => {
      const s: HwStroke = [];
      for (let i = 0; i < flat.length; i += 2) {
        s.push([flat[i], flat[i + 1]]);
      }
      return s;
    });
    const b = computeBounds(strokes);
    const preparedStrokes = strokes.map((s) => resampleStroke(s, b.sqLeft, b.sqTop, b.size));
    const aspect = b.h > 1e-3 ? b.w / b.h : 10;
    return {
      char: raw.char,
      script: raw.script,
      strokes: preparedStrokes,
      aspect,
      aspectHint: raw.aspectHint,
    };
  });
}

let preparedLatin: PreparedTemplate[] | null = null;
let preparedKana: PreparedTemplate[] | null = null;
let preparedCjkStarter: PreparedTemplate[] | null = null;

function getPreparedTemplates(kind: HwScriptKind): PreparedTemplate[] {
  if (kind === "latin") {
    if (!preparedLatin) preparedLatin = prepareRawTemplates(BUILTIN_LATIN_TEMPLATES);
    return preparedLatin;
  }
  if (kind === "kana") {
    if (!preparedKana) preparedKana = prepareRawTemplates(BUILTIN_KANA_TEMPLATES);
    return preparedKana;
  }
  if (!preparedCjkStarter) preparedCjkStarter = prepareRawTemplates(BUILTIN_CJK_STARTER_TEMPLATES);
  return preparedCjkStarter;
}

// ============================================================================
// Geometric Template Matcher (Latin, Kana, Starter CJK)
// ============================================================================

function strokePairCost(a: PreparedStroke, b: PreparedStroke): number {
  let posFwd = 0;
  let posRev = 0;
  for (let k = 0; k < RESAMPLE_N; k++) {
    const ax = a.pts[k * 2];
    const ay = a.pts[k * 2 + 1];
    const bx = b.pts[k * 2];
    const by = b.pts[k * 2 + 1];
    posFwd += Math.hypot(ax - bx, ay - by);

    const rk = RESAMPLE_N - 1 - k;
    const rbx = b.pts[rk * 2];
    const rby = b.pts[rk * 2 + 1];
    posRev += Math.hypot(ax - rbx, ay - rby);
  }
  posFwd /= RESAMPLE_N;
  posRev /= RESAMPLE_N;

  let dirFwd = 0;
  let dirRev = 0;
  const segs = RESAMPLE_N - 1;
  for (let k = 0; k < segs; k++) {
    const adx = a.dirs[k * 2];
    const ady = a.dirs[k * 2 + 1];
    const bdx = b.dirs[k * 2];
    const bdy = b.dirs[k * 2 + 1];
    dirFwd += 1 - (adx * bdx + ady * bdy);

    const rk = segs - 1 - k;
    const rbdx = -b.dirs[rk * 2];
    const rbdy = -b.dirs[rk * 2 + 1];
    dirRev += 1 - (adx * rbdx + ady * rbdy);
  }
  dirFwd /= segs * 2; // normalize to [0..1]
  dirRev /= segs * 2;

  const fwd = 0.72 * posFwd + 0.28 * dirFwd;
  const rev = 0.72 * posRev + 0.28 * dirRev + 0.14;
  return fwd <= rev ? fwd : rev;
}

function bestAssignmentCost(costMatrix: Float32Array, rows: number, cols: number): number {
  const n = Math.min(rows, cols);
  if (n === 0) return 1;
  if (n === 1) {
    let best = Infinity;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = costMatrix[r * cols + c];
        if (v < best) best = v;
      }
    }
    return best;
  }

  // Exact branch-and-bound for small stroke counts (<= 5)
  if (rows === cols && rows <= 5) {
    let best = Infinity;
    const used = new Uint8Array(cols);
    const dfs = (r: number, acc: number) => {
      if (acc >= best) return;
      if (r === rows) {
        best = acc;
        return;
      }
      for (let c = 0; c < cols; c++) {
        if (!used[c]) {
          used[c] = 1;
          dfs(r + 1, acc + costMatrix[r * cols + c]);
          used[c] = 0;
        }
      }
    };
    dfs(0, 0);
    return best / rows;
  }

  // Greedy minimum-pair assignment for larger or unequal counts
  const usedR = new Uint8Array(rows);
  const usedC = new Uint8Array(cols);
  let sum = 0;
  for (let step = 0; step < n; step++) {
    let bestVal = Infinity;
    let bestR = -1;
    let bestC = -1;
    for (let r = 0; r < rows; r++) {
      if (usedR[r]) continue;
      for (let c = 0; c < cols; c++) {
        if (usedC[c]) continue;
        const v = costMatrix[r * cols + c];
        if (v < bestVal) {
          bestVal = v;
          bestR = r;
          bestC = c;
        }
      }
    }
    if (bestR === -1) break;
    usedR[bestR] = 1;
    usedC[bestC] = 1;
    sum += bestVal;
  }
  return sum / n;
}

function matchGeometricTemplates(
  inputStrokes: PreparedStroke[],
  inputAspect: number,
  templates: PreparedTemplate[],
  limit: number
): HwCandidate[] {
  const inK = inputStrokes.length;
  const bestByChar = new Map<string, HwCandidate>();

  for (const tpl of templates) {
    const tplK = tpl.strokes.length;
    const diffK = Math.abs(inK - tplK);
    if (diffK > 1) continue;

    const matrix = new Float32Array(inK * tplK);
    for (let i = 0; i < inK; i++) {
      for (let j = 0; j < tplK; j++) {
        matrix[i * tplK + j] = strokePairCost(inputStrokes[i], tpl.strokes[j]);
      }
    }

    let cost: number;
    if (diffK === 0) {
      let inOrder = 0;
      for (let i = 0; i < inK; i++) {
        inOrder += matrix[i * tplK + i];
      }
      inOrder /= inK;
      const unordered = bestAssignmentCost(matrix, inK, tplK) + 0.04;
      cost = inOrder <= unordered ? inOrder : unordered;
    } else {
      cost = bestAssignmentCost(matrix, inK, tplK) + 0.19;
    }

    // Aspect ratio disambiguation for narrow/wide characters (1, I, l, -, ー, へ)
    if (tpl.aspectHint === "narrow") {
      if (inputAspect > 0.75) cost += 0.25;
      else if (inputAspect < 0.42) cost -= 0.03;
    } else if (tpl.aspectHint === "wide") {
      if (inputAspect < 1.35) cost += 0.25;
      else if (inputAspect > 2.2) cost -= 0.03;
    } else {
      // Penalize matching a very narrow or very wide stroke against a square template
      if (inputAspect < 0.22 || inputAspect > 4.5) {
        cost += 0.14;
      }
    }

    const score = Math.max(0, Math.min(1, 1 - cost / 0.56));
    if (score <= 0.12) continue;

    const prev = bestByChar.get(tpl.char);
    if (!prev || score > prev.score) {
      bestByChar.set(tpl.char, { char: tpl.char, score, script: tpl.script });
    }
  }

  return Array.from(bestByChar.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ============================================================================
// CJK mmah.json Substroke Extraction & DP Sequence Matcher (9,507 CJK chars)
// ============================================================================

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-10) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function rdpSimplify(pts: HwPoint[], epsilon: number): HwPoint[] {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i][0], pts[i][1], first[0], first[1], last[0], last[1]);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, maxIdx + 1), epsilon);
    const right = rdpSimplify(pts.slice(maxIdx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function extractSubstrokes(strokes: HwStroke[]): SubstrokeFeature[] {
  const b = computeBounds(strokes);
  const features: SubstrokeFeature[] = [];

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    const norm: HwPoint[] = stroke.map((pt) => [
      (pt[0] - b.sqLeft) / b.size,
      (pt[1] - b.sqTop) / b.size,
    ]);

    if (norm.length === 1) {
      features.push({
        dir: 219, // default dot down-right
        len: 12,
        cx: Math.min(15, Math.max(0, Math.round(norm[0][0] * 15))),
        cy: Math.min(15, Math.max(0, Math.round(norm[0][1] * 15))),
      });
      continue;
    }

    const simplified = rdpSimplify(norm, 0.048);

    // Emit substrokes for each simplified segment
    let emittedForStroke = 0;
    for (let i = 0; i < simplified.length - 1; i++) {
      const p0 = simplified[i];
      const p1 = simplified[i + 1];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const segLen = Math.hypot(dx, dy);
      if (segLen < 0.018 && simplified.length > 2) continue;

      let angle = Math.atan2(-dy, dx);
      if (angle < 0) angle += Math.PI * 2;
      const dir = Math.round((angle / (Math.PI * 2)) * 256) & 255;
      const len = Math.min(255, Math.round((segLen / Math.SQRT2) * 255));
      const cx = Math.min(15, Math.max(0, Math.round(((p0[0] + p1[0]) / 2) * 15)));
      const cy = Math.min(15, Math.max(0, Math.round(((p0[1] + p1[1]) / 2) * 15)));
      features.push({ dir, len, cx, cy });
      emittedForStroke++;
    }

    if (emittedForStroke === 0) {
      const p0 = norm[0];
      const p1 = norm[norm.length - 1];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      let angle = Math.atan2(-dy, dx);
      if (angle < 0) angle += Math.PI * 2;
      features.push({
        dir: dx === 0 && dy === 0 ? 219 : Math.round((angle / (Math.PI * 2)) * 256) & 255,
        len: Math.max(8, Math.min(255, Math.round((Math.hypot(dx, dy) / Math.SQRT2) * 255))),
        cx: Math.min(15, Math.max(0, Math.round(((p0[0] + p1[0]) / 2) * 15))),
        cy: Math.min(15, Math.max(0, Math.round(((p0[1] + p1[1]) / 2) * 15))),
      });
    }
  }

  return features;
}

// Reusable flat DP buffer (avoids allocations across 9,507 candidates)
let dpBuffer = new Float32Array(64 * 64);

function ensureDpBuffer(size: number): Float32Array {
  if (dpBuffer.length < size) {
    dpBuffer = new Float32Array(size);
  }
  return dpBuffer;
}

function matchMmahDataset(
  strokes: HwStroke[],
  data: LoadedHwCjkData,
  limit: number
): HwCandidate[] {
  const inputSubs = extractSubstrokes(strokes);
  const M = inputSubs.length;
  if (M === 0) return [];

  const inStrokeCount = strokes.length;
  const looseness = Math.max(1, Math.min(3, Math.round(inStrokeCount * 0.25)));
  const minStrokes = Math.max(1, inStrokeCount - looseness);
  const maxStrokes = inStrokeCount + looseness;
  const bytes = data.substrokes;

  // Keep a small sorted top-K array
  const top: HwCandidate[] = [];
  let minTopScore = 0.15;

  const SKIP_PENALTY = 0.22;

  for (let sc = minStrokes; sc <= maxStrokes; sc++) {
    const bucket = data.byStrokeCount.get(sc);
    if (!bucket) continue;

    const strokeFactor = 1 - 0.065 * Math.abs(sc - inStrokeCount);

    for (let bi = 0; bi < bucket.length; bi++) {
      const entry = bucket[bi];
      const N = entry.substrokeCount;
      if (N === 0) continue;

      // Fast prune wildly mismatched substroke counts
      if (N > M * 2 + 4 || M > N * 2 + 4) continue;

      const cols = N + 1;
      const dp = ensureDpBuffer((M + 1) * cols);

      dp[0] = 0;
      for (let j = 1; j <= N; j++) {
        dp[j] = -j * SKIP_PENALTY;
      }

      const baseOff = entry.offset;

      for (let i = 1; i <= M; i++) {
        const rowOff = i * cols;
        const prevRowOff = (i - 1) * cols;
        dp[rowOff] = -i * SKIP_PENALTY;

        const sub = inputSubs[i - 1];
        const aDir = sub.dir;
        const aLen = sub.len;
        const aCx = sub.cx;
        const aCy = sub.cy;

        for (let j = 1; j <= N; j++) {
          const bIdx = baseOff + (j - 1) * 3;
          const bDir = bytes[bIdx];
          const bLen = bytes[bIdx + 1];
          const bCenter = bytes[bIdx + 2];
          const bCx = bCenter >> 4;
          const bCy = bCenter & 15;

          // Circular direction difference 0..128
          let dDir = aDir - bDir;
          if (dDir < 0) dDir = -dDir;
          if (dDir > 128) dDir = 256 - dDir;

          // Direction similarity (0..1)
          const dirSim = dDir >= 76 ? -0.35 : 1 - dDir / 76;

          // Length similarity (0..1)
          let dLen = aLen - bLen;
          if (dLen < 0) dLen = -dLen;
          const lenSim = Math.max(0, 1 - dLen / 190);

          // Center position similarity (0..1)
          const dxC = aCx - bCx;
          const dyC = aCy - bCy;
          const posDist = Math.sqrt(dxC * dxC + dyC * dyC);
          const posSim = Math.max(0, 1 - posDist / 13.5);

          const sim = 0.52 * dirSim + 0.18 * lenSim + 0.30 * posSim;

          const diag = dp[prevRowOff + (j - 1)] + sim;
          const skipIn = dp[prevRowOff + j] - SKIP_PENALTY;
          const skipTpl = dp[rowOff + (j - 1)] - SKIP_PENALTY;

          dp[rowOff + j] = diag >= skipIn ? (diag >= skipTpl ? diag : skipTpl) : (skipIn >= skipTpl ? skipIn : skipTpl);
        }
      }

      const rawScore = dp[M * cols + N] / Math.max(M, N);
      const finalScore = rawScore * strokeFactor;

      if (finalScore > minTopScore) {
        if (top.length < limit) {
          top.push({ char: entry.char, score: finalScore, script: "cjk" });
          if (top.length === limit) {
            top.sort((a, b) => b.score - a.score);
            minTopScore = top[top.length - 1].score;
          }
        } else {
          // Insert in sorted descending order
          let pos = top.length - 1;
          while (pos > 0 && top[pos - 1].score < finalScore) {
            top[pos] = top[pos - 1];
            pos--;
          }
          top[pos] = { char: entry.char, score: finalScore, script: "cjk" };
          minTopScore = top[top.length - 1].score;
        }
      }
    }
  }

  top.sort((a, b) => b.score - a.score);
  return top;
}

// ============================================================================
// Public Recognition API
// ============================================================================

export function recognizeHandwriting(
  strokes: HwStroke[],
  filter: HwFilterMode = "auto",
  limit = 12,
  explicitCjkData?: LoadedHwCjkData | null
): HwCandidate[] {
  const nonEmpty = strokes.filter((s) => s.length > 0);
  if (nonEmpty.length === 0) return [];

  const cjkData = explicitCjkData !== undefined ? explicitCjkData : getLoadedHwCjkData();

  const b = computeBounds(nonEmpty);
  const inputAspect = b.h > 1e-3 ? b.w / b.h : 10;
  let preparedInput: PreparedStroke[] | null = null;
  const getPreparedInput = () => {
    if (!preparedInput) {
      preparedInput = nonEmpty.map((s) => resampleStroke(s, b.sqLeft, b.sqTop, b.size));
    }
    return preparedInput;
  };

  if (filter === "latin") {
    return matchGeometricTemplates(getPreparedInput(), inputAspect, getPreparedTemplates("latin"), limit);
  }

  if (filter === "kana") {
    return matchGeometricTemplates(getPreparedInput(), inputAspect, getPreparedTemplates("kana"), limit);
  }

  if (filter === "cjk") {
    if (cjkData) {
      return matchMmahDataset(nonEmpty, cjkData, limit);
    }
    return matchGeometricTemplates(getPreparedInput(), inputAspect, getPreparedTemplates("cjk"), limit);
  }

  // "auto" mode: merge CJK + Kana + Latin with calibrated ranking
  const cjkCands = cjkData
    ? matchMmahDataset(nonEmpty, cjkData, limit)
    : matchGeometricTemplates(getPreparedInput(), inputAspect, getPreparedTemplates("cjk"), limit);

  // For > 6 strokes, Latin/Kana templates don't exist (max kana strokes = 6 with dakuten), skip them
  const kanaCands =
    nonEmpty.length <= 7
      ? matchGeometricTemplates(getPreparedInput(), inputAspect, getPreparedTemplates("kana"), 8)
      : [];
  const latinCands =
    nonEmpty.length <= 5
      ? matchGeometricTemplates(getPreparedInput(), inputAspect, getPreparedTemplates("latin"), 8)
      : [];

  const merged = new Map<string, HwCandidate>();
  for (const list of [cjkCands, kanaCands, latinCands]) {
    for (const c of list) {
      const prev = merged.get(c.char);
      if (!prev || c.score > prev.score) {
        merged.set(c.char, c);
      }
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

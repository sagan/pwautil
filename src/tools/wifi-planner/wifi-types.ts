import {
  BAND_WIDTHS,
  computeOccupiedRange,
  computeOverlapMhz,
  getAllowedChannels,
  getBandChannels,
  getCountryReg,
  type ChannelWidth,
  type CountryRegDomain,
  type OccupiedRange,
  type WifiBand,
} from "./wifi-data";

export type UiMode = "list" | "canvas" | "split";

export interface BandRadioConfig {
  enabled: boolean;
  channel: number;
  width: ChannelWidth;
  /** Coverage radius in meters on the freeform topology canvas */
  radiusM: number;
}

export interface WifiAP {
  id: string;
  name: string;
  color: string;
  /** X position in meters */
  x: number;
  /** Y position in meters */
  y: number;
  radios: Record<WifiBand, BandRadioConfig>;
  notes?: string;
}

export interface CanvasSettings {
  showGrid: boolean;
  snapToGrid: boolean;
  showInterference: boolean;
  showRings: boolean;
}

export interface WifiProfilePayload {
  version: 1;
  country: string;
  activeBand: WifiBand;
  uiMode: UiMode;
  avoidDfs: boolean;
  aps: WifiAP[];
  canvas: CanvasSettings;
}

export interface WifiExportFile {
  format: "pwautil-wifi-planner";
  version: 1;
  name: string;
  exportedAt: string;
  profile: WifiProfilePayload;
}

export interface APConflict {
  apAId: string;
  apBId: string;
  apAName: string;
  apBName: string;
  band: WifiBand;
  overlapMhz: number;
  samePrimary: boolean;
  spatialOverlap: boolean;
  distanceM: number;
  severity: "high" | "medium";
}

export const AP_COLORS = [
  "#2563eb", // Blue
  "#16a34a", // Green
  "#9333ea", // Purple
  "#ea580c", // Orange
  "#0891b2", // Cyan
  "#db2777", // Pink
  "#ca8a04", // Yellow-amber
  "#4f46e5", // Indigo
  "#0d9488", // Teal
  "#dc2626", // Red
];

export function generateApId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `ap-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `ap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createDefaultAp(
  index: number,
  country: CountryRegDomain,
  locale: string,
  pos?: { x: number; y: number },
): WifiAP {
  const ch24Defaults = [1, 6, 11];
  const ch5Candidates = country.ch5.filter((c) => !country.dfs5.includes(c));
  const ch5Defaults = ch5Candidates.length > 0 ? ch5Candidates : country.ch5;
  const ch6Psc = [5, 21, 37, 53, 69, 85].filter((c) => country.ch6.includes(c));
  const ch6Enabled = country.ch6.length > 0;

  const ch24 = ch24Defaults[index % ch24Defaults.length] ?? 1;
  const ch5 = ch5Defaults[(index * 4) % Math.max(1, ch5Defaults.length)] ?? 36;
  const ch6 = ch6Psc[index % Math.max(1, ch6Psc.length)] ?? (country.ch6[0] ?? 5);

  const defaultName = locale === "zh-CN" ? `AP ${index + 1}` : `AP ${index + 1}`;
  const x = pos?.x ?? 6 + (index % 3) * 10;
  const y = pos?.y ?? 6 + Math.floor(index / 3) * 9;

  return {
    id: generateApId(),
    name: defaultName,
    color: AP_COLORS[index % AP_COLORS.length],
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    radios: {
      "2.4g": { enabled: true, channel: ch24, width: 20, radiusM: 11 },
      "5g": { enabled: true, channel: ch5, width: 80, radiusM: 8 },
      "6g": { enabled: ch6Enabled, channel: ch6, width: 160, radiusM: 5.5 },
    },
  };
}

export function createDefaultProfile(locale: string): WifiProfilePayload {
  const isZh = locale === "zh-CN";
  const countryCode = isZh ? "CN" : "US";
  const country = getCountryReg(countryCode);
  const ch6Enabled = country.ch6.length > 0;

  const aps: WifiAP[] = [
    {
      id: generateApId(),
      name: isZh ? "客厅 AP" : "Living Room AP",
      color: AP_COLORS[0],
      x: 8,
      y: 7,
      radios: {
        "2.4g": { enabled: true, channel: 1, width: 20, radiusM: 11 },
        "5g": { enabled: true, channel: 36, width: 80, radiusM: 8 },
        "6g": { enabled: ch6Enabled, channel: 5, width: 160, radiusM: 5.5 },
      },
    },
    {
      id: generateApId(),
      name: isZh ? "主卧 AP" : "Master Bedroom AP",
      color: AP_COLORS[1],
      x: 19,
      y: 7,
      radios: {
        "2.4g": { enabled: true, channel: 6, width: 20, radiusM: 10 },
        "5g": { enabled: true, channel: 149, width: 80, radiusM: 7.5 },
        "6g": { enabled: ch6Enabled, channel: 37, width: 160, radiusM: 5.5 },
      },
    },
    {
      id: generateApId(),
      name: isZh ? "书房 AP" : "Study Room AP",
      color: AP_COLORS[2],
      x: 13.5,
      y: 15,
      radios: {
        "2.4g": { enabled: true, channel: 11, width: 20, radiusM: 10 },
        "5g": { enabled: true, channel: 52, width: 80, radiusM: 7.5 },
        "6g": { enabled: ch6Enabled, channel: 69, width: 160, radiusM: 5.5 },
      },
    },
  ];

  return {
    version: 1,
    country: countryCode,
    activeBand: "5g",
    uiMode: "list",
    avoidDfs: false,
    aps,
    canvas: {
      showGrid: true,
      snapToGrid: false,
      showInterference: true,
      showRings: true,
    },
  };
}

/**
 * Analyze pairwise frequency and spatial conflicts for all enabled APs on a given band.
 */
export function analyzeConflicts(
  aps: WifiAP[],
  country: CountryRegDomain,
  band: WifiBand,
): {
  ranges: Map<string, OccupiedRange>;
  conflicts: APConflict[];
  invalidApIds: Set<string>;
  dfsApIds: Set<string>;
} {
  const ranges = new Map<string, OccupiedRange>();
  const invalidApIds = new Set<string>();
  const dfsApIds = new Set<string>();
  const enabledAps: WifiAP[] = [];

  for (const ap of aps) {
    const radio = ap.radios[band];
    if (!radio?.enabled) continue;
    const range = computeOccupiedRange(country, band, radio.channel, radio.width);
    ranges.set(ap.id, range);
    enabledAps.push(ap);
    if (!range.isAllowed) invalidApIds.add(ap.id);
    if (range.usesDfs) dfsApIds.add(ap.id);
  }

  const conflicts: APConflict[] = [];
  for (let i = 0; i < enabledAps.length; i++) {
    for (let j = i + 1; j < enabledAps.length; j++) {
      const a = enabledAps[i];
      const b = enabledAps[j];
      const rA = ranges.get(a.id)!;
      const rB = ranges.get(b.id)!;
      const overlapMhz = computeOverlapMhz(rA, rB);
      if (overlapMhz <= 0) continue;

      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const distanceM = Math.hypot(dx, dy);
      const spatialOverlap = distanceM < a.radios[band].radiusM + b.radios[band].radiusM;

      conflicts.push({
        apAId: a.id,
        apBId: b.id,
        apAName: a.name,
        apBName: b.name,
        band,
        overlapMhz,
        samePrimary: a.radios[band].channel === b.radios[band].channel,
        spatialOverlap,
        distanceM: Math.round(distanceM * 10) / 10,
        severity: spatialOverlap ? "high" : "medium",
      });
    }
  }

  conflicts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "high" ? -1 : 1;
    return b.overlapMhz - a.overlapMhz;
  });

  return { ranges, conflicts, invalidApIds, dfsApIds };
}

/**
 * Automatically assign optimal channels for all enabled APs on a given band,
 * minimizing spatial+spectral interference while respecting country regulations and DFS preference.
 */
export function autoOptimizeBand(
  aps: WifiAP[],
  country: CountryRegDomain,
  band: WifiBand,
  avoidDfs: boolean,
): WifiAP[] {
  const allowed = getAllowedChannels(country, band);
  if (allowed.size === 0) return aps;

  const enabledIndices = aps
    .map((ap, idx) => (ap.radios[band].enabled ? idx : -1))
    .filter((idx) => idx >= 0);

  if (enabledIndices.length === 0) return aps;

  // Build spatial proximity weights between enabled APs
  const weightMatrix = new Map<string, number>();
  const degree = new Map<number, number>();
  for (const i of enabledIndices) {
    degree.set(i, 0);
  }

  for (let a = 0; a < enabledIndices.length; a++) {
    for (let b = a + 1; b < enabledIndices.length; b++) {
      const idxA = enabledIndices[a];
      const idxB = enabledIndices[b];
      const apA = aps[idxA];
      const apB = aps[idxB];
      const dist = Math.hypot(apA.x - apB.x, apA.y - apB.y);
      const sumR = apA.radios[band].radiusM + apB.radios[band].radiusM;
      // Overlapping coverage circles get strong weight; distant APs still get small weight so we prefer non-overlapping when available
      const w = dist < sumR ? 100 + (sumR - dist) * 10 : Math.max(1, 20 / (1 + dist - sumR));
      weightMatrix.set(`${idxA}:${idxB}`, w);
      weightMatrix.set(`${idxB}:${idxA}`, w);
      degree.set(idxA, (degree.get(idxA) ?? 0) + w);
      degree.set(idxB, (degree.get(idxB) ?? 0) + w);
    }
  }

  // Sort by highest spatial degree first (most constrained APs assigned first)
  const order = [...enabledIndices].sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0));

  const nextAps = aps.map((ap) => ({
    ...ap,
    radios: {
      ...ap.radios,
      [band]: { ...ap.radios[band] },
    },
  }));

  const assignedRanges = new Map<number, OccupiedRange>();

  // Build candidate primary channels for a given width
  function getCandidates(width: ChannelWidth): { channel: number; range: OccupiedRange }[] {
    const allChs = getBandChannels(band).map((c) => c.channel);
    let baseList: number[];
    if (band === "2.4g") {
      if (width === 20) {
        // Prefer classic non-overlapping channels first
        const preferred = allowed.has(13) && enabledIndices.length >= 4 ? [1, 5, 9, 13] : [1, 6, 11];
        const rest = allChs.filter((c) => allowed.has(c) && c !== 14 && !preferred.includes(c));
        baseList = [...preferred.filter((c) => allowed.has(c)), ...rest];
      } else {
        baseList = [1, 6, 11, 2, 3, 4, 5, 7, 8, 9, 10, 12, 13].filter((c) => allowed.has(c));
      }
    } else {
      // Deduplicate by bonding block start so we pick one canonical primary per block
      // For 6 GHz, prefer PSC channels inside each block
      const seenBlockKey = new Set<string>();
      baseList = [];
      for (const ch of allChs) {
        if (!allowed.has(ch)) continue;
        const r = computeOccupiedRange(country, band, ch, width);
        if (!r.isAllowed) continue;
        const key = `${r.startMhz}-${r.endMhz}`;
        if (seenBlockKey.has(key)) continue;
        seenBlockKey.add(key);
        // For 6 GHz, prefer a PSC channel inside the block if present
        if (band === "6g") {
          const pscInBlock = getBandChannels("6g").find((c) => c.isPsc && r.channels.includes(c.channel));
          baseList.push(pscInBlock ? pscInBlock.channel : ch);
        } else {
          baseList.push(ch);
        }
      }
    }

    const candidates = baseList
      .map((ch) => ({ channel: ch, range: computeOccupiedRange(country, band, ch, width) }))
      .filter((c) => c.range.isAllowed);

    if (avoidDfs) {
      const nonDfs = candidates.filter((c) => !c.range.usesDfs);
      if (nonDfs.length > 0) return nonDfs;
    }
    return candidates;
  }

  for (const idx of order) {
    const radio = nextAps[idx].radios[band];
    let candidates = getCandidates(radio.width);
    // If requested width has no valid blocks in this country, try narrowing width
    if (candidates.length === 0) {
      const widths = [...BAND_WIDTHS[band]].reverse().filter((w) => w < radio.width);
      for (const w of widths) {
        candidates = getCandidates(w);
        if (candidates.length > 0) {
          radio.width = w;
          break;
        }
      }
    }
    if (candidates.length === 0) continue;

    let bestCandidate = candidates[0];
    let bestScore = Infinity;

    for (const cand of candidates) {
      let score = 0;
      // Small penalty for DFS even when allowed, and larger penalty for weather radar
      if (cand.range.usesDfs) score += 15;
      if (cand.range.usesWeatherRadar) score += 25;

      for (const [otherIdx, otherRange] of assignedRanges.entries()) {
        const overlap = computeOverlapMhz(cand.range, otherRange);
        if (overlap > 0) {
          const w = weightMatrix.get(`${idx}:${otherIdx}`) ?? 1;
          score += overlap * w;
        }
      }

      if (score < bestScore) {
        bestScore = score;
        bestCandidate = cand;
      }
    }

    radio.channel = bestCandidate.channel;
    assignedRanges.set(idx, bestCandidate.range);
  }

  return nextAps;
}

export function serializeProfileExport(name: string, profile: WifiProfilePayload): string {
  const file: WifiExportFile = {
    format: "pwautil-wifi-planner",
    version: 1,
    name: name.trim() || "WiFi Plan",
    exportedAt: new Date().toISOString(),
    profile,
  };
  return JSON.stringify(file, null, 2);
}

function sanitizeRadio(raw: unknown, band: WifiBand): BandRadioConfig {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const validWidths = BAND_WIDTHS[band];
  const rawWidth = Number(obj.width);
  const width: ChannelWidth = validWidths.includes(rawWidth as ChannelWidth)
    ? (rawWidth as ChannelWidth)
    : band === "2.4g"
      ? 20
      : 80;
  const allCh = getBandChannels(band).map((c) => c.channel);
  const rawCh = Number(obj.channel);
  const channel = allCh.includes(rawCh) ? rawCh : allCh[0];
  const defaultRadius = band === "2.4g" ? 11 : band === "5g" ? 8 : 5.5;
  const rawRadius = Number(obj.radiusM);
  const radiusM = Number.isFinite(rawRadius) && rawRadius >= 1 && rawRadius <= 100 ? rawRadius : defaultRadius;

  return {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : band !== "6g",
    channel,
    width,
    radiusM,
  };
}

export function parseImportedProfile(jsonText: string): { name: string; profile: WifiProfilePayload } | null {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;

    // Accept either wrapped WifiExportFile or raw WifiProfilePayload
    const rawProfile = (
      parsed.profile && typeof parsed.profile === "object" ? parsed.profile : parsed
    ) as Record<string, unknown>;

    if (!Array.isArray(rawProfile.aps)) return null;

    const country = getCountryReg(typeof rawProfile.country === "string" ? rawProfile.country : "CN").code;
    const activeBand: WifiBand =
      rawProfile.activeBand === "2.4g" || rawProfile.activeBand === "5g" || rawProfile.activeBand === "6g"
        ? rawProfile.activeBand
        : "5g";
    const uiMode: UiMode =
      rawProfile.uiMode === "list" || rawProfile.uiMode === "canvas" || rawProfile.uiMode === "split"
        ? rawProfile.uiMode
        : "list";

    const aps: WifiAP[] = rawProfile.aps.map((item, idx) => {
      const a = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const radios = (a.radios && typeof a.radios === "object" ? a.radios : {}) as Record<string, unknown>;
      return {
        id: typeof a.id === "string" && a.id.trim() ? a.id : generateApId(),
        name: typeof a.name === "string" && a.name.trim() ? a.name.trim() : `AP ${idx + 1}`,
        color: typeof a.color === "string" && /^#[0-9a-fA-F]{6}$/.test(a.color) ? a.color : AP_COLORS[idx % AP_COLORS.length],
        x: Number.isFinite(Number(a.x)) ? Number(a.x) : 6 + (idx % 3) * 10,
        y: Number.isFinite(Number(a.y)) ? Number(a.y) : 6 + Math.floor(idx / 3) * 9,
        radios: {
          "2.4g": sanitizeRadio(radios["2.4g"], "2.4g"),
          "5g": sanitizeRadio(radios["5g"], "5g"),
          "6g": sanitizeRadio(radios["6g"], "6g"),
        },
        notes: typeof a.notes === "string" ? a.notes : undefined,
      };
    });

    const rawCanvas = (rawProfile.canvas && typeof rawProfile.canvas === "object" ? rawProfile.canvas : {}) as Record<string, unknown>;

    const profile: WifiProfilePayload = {
      version: 1,
      country,
      activeBand,
      uiMode,
      avoidDfs: Boolean(rawProfile.avoidDfs),
      aps,
      canvas: {
        showGrid: typeof rawCanvas.showGrid === "boolean" ? rawCanvas.showGrid : true,
        snapToGrid: typeof rawCanvas.snapToGrid === "boolean" ? rawCanvas.snapToGrid : false,
        showInterference: typeof rawCanvas.showInterference === "boolean" ? rawCanvas.showInterference : true,
        showRings: typeof rawCanvas.showRings === "boolean" ? rawCanvas.showRings : true,
      },
    };

    const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "Imported Plan";
    return { name, profile };
  } catch {
    return null;
  }
}

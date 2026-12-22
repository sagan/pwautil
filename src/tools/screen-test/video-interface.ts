export type ChromaSubsampling = "4:4:4" | "4:2:2" | "4:2:0";
export type TimingStandard = "cvt-rbv2" | "cvt-rb" | "active";

export interface VideoSpec {
  id: string;
  name: string;
  widthPx: number;
  heightPx: number;
  refreshHz: number;
  bpc: 8 | 10 | 12;
  chroma: ChromaSubsampling;
  timing: TimingStandard;
  isPreset?: boolean;
}

export interface InterfaceMatch {
  /** Minimum version that supports the stream WITHOUT DSC (null if none exists) */
  uncompressed: string | null;
  /** Minimum version when DSC (~3:1 visually lossless compression) is allowed */
  withDsc: string | null;
  /** Primary display label (prefers uncompressed if reasonable, notes DSC if needed) */
  recommended: string;
  /** True if even the latest common version requires DSC */
  requiresDsc: boolean;
  /** True if exceeds all listed standards even with DSC */
  exceedsAll: boolean;
}

export interface VideoBandwidthResult {
  bitsPerPixel: number;
  hTotal: number;
  vTotal: number;
  pixelClockMHz: number;
  /** Pure active pixel payload (Gbps) */
  activeGbps: number;
  /** Actual link video data rate including timing blanking (Gbps) */
  dataRateGbps: number;
  /** Approximate bandwidth with DSC 3:1 compression (+~2.4% FEC overhead) */
  dscDataRateGbps: number;
  hdmi: InterfaceMatch;
  dp: InterfaceMatch;
  usbc: InterfaceMatch;
  /** Whether 2-lane USB-C DP 1.4 Alt Mode (keeping USB 3.x data) can carry this stream */
  usbc2LaneNote: "dp12" | "dp14" | "dp14-dsc" | "dp21-uhbr20" | "unsupported";
}

export interface ProtocolTier {
  name: string;
  rawGbps: number;
  effectiveGbps: number;
  dscMaxGbps: number | null;
  encoding: string;
  noteZh: string;
  noteEn: string;
}

export const VIDEO_STORAGE_KEY = "pwautil:screen-test:video-specs:v1";

export const HDMI_TIERS: ProtocolTier[] = [
  {
    name: "HDMI 1.2",
    rawGbps: 4.95,
    effectiveGbps: 3.96,
    dscMaxGbps: null,
    encoding: "TMDS 8b/10b",
    noteZh: "1080P 60Hz 8bit",
    noteEn: "1080P 60Hz 8-bit",
  },
  {
    name: "HDMI 1.4",
    rawGbps: 10.2,
    effectiveGbps: 8.16,
    dscMaxGbps: null,
    encoding: "TMDS 8b/10b",
    noteZh: "1080P 144Hz / 4K 30Hz",
    noteEn: "1080P 144Hz / 4K 30Hz",
  },
  {
    name: "HDMI 2.0",
    rawGbps: 18.0,
    effectiveGbps: 14.4,
    dscMaxGbps: null,
    encoding: "TMDS 8b/10b",
    noteZh: "4K 60Hz 8bit / 2K 144Hz",
    noteEn: "4K 60Hz 8-bit / 1440p 144Hz",
  },
  {
    name: "HDMI 2.1 (48G)",
    rawGbps: 48.0,
    effectiveGbps: 42.0,
    dscMaxGbps: 120.0,
    encoding: "FRL 16b/18b",
    noteZh: "4K 144Hz 无损 / 4K 240Hz (DSC)",
    noteEn: "4K 144Hz uncompressed / 4K 240Hz (DSC)",
  },
  {
    name: "HDMI 2.2 (96G)",
    rawGbps: 96.0,
    effectiveGbps: 84.0,
    dscMaxGbps: 240.0,
    encoding: "Ultra96 FRL",
    noteZh: "4K 240Hz / 8K 60Hz 无损",
    noteEn: "4K 240Hz / 8K 60Hz uncompressed",
  },
];

export const DP_TIERS: ProtocolTier[] = [
  {
    name: "DP 1.1 (HBR)",
    rawGbps: 10.8,
    effectiveGbps: 8.64,
    dscMaxGbps: null,
    encoding: "8b/10b",
    noteZh: "1080P 144Hz / 2K 60Hz",
    noteEn: "1080P 144Hz / 1440p 60Hz",
  },
  {
    name: "DP 1.2 (HBR2)",
    rawGbps: 21.6,
    effectiveGbps: 17.28,
    dscMaxGbps: null,
    encoding: "8b/10b",
    noteZh: "4K 60Hz 10bit / 2K 165Hz",
    noteEn: "4K 60Hz 10-bit / 1440p 165Hz",
  },
  {
    name: "DP 1.4 (HBR3)",
    rawGbps: 32.4,
    effectiveGbps: 25.92,
    dscMaxGbps: 75.0,
    encoding: "8b/10b + FEC",
    noteZh: "4K 98Hz 无损 / 4K 240Hz (DSC)",
    noteEn: "4K 98Hz uncompressed / 4K 240Hz (DSC)",
  },
  {
    name: "DP 2.1 (UHBR10)",
    rawGbps: 40.0,
    effectiveGbps: 38.69,
    dscMaxGbps: 112.0,
    encoding: "128b/132b",
    noteZh: "4K 144Hz 10bit 无损",
    noteEn: "4K 144Hz 10-bit uncompressed",
  },
  {
    name: "DP 2.1 (UHBR13.5)",
    rawGbps: 54.0,
    effectiveGbps: 52.22,
    dscMaxGbps: 152.0,
    encoding: "128b/132b",
    noteZh: "4K 180Hz / 5K 120Hz 无损",
    noteEn: "4K 180Hz / 5K 120Hz uncompressed",
  },
  {
    name: "DP 2.1 (UHBR20)",
    rawGbps: 80.0,
    effectiveGbps: 77.37,
    dscMaxGbps: 225.0,
    encoding: "128b/132b",
    noteZh: "4K 240Hz / 8K 60Hz 无损",
    noteEn: "4K 240Hz / 8K 60Hz uncompressed",
  },
];

export const USBC_TIERS: ProtocolTier[] = [
  {
    name: "USB-C (DP 1.2)",
    rawGbps: 21.6,
    effectiveGbps: 17.28,
    dscMaxGbps: null,
    encoding: "DP Alt 4-Lane HBR2",
    noteZh: "4K 60Hz 10bit",
    noteEn: "4K 60Hz 10-bit",
  },
  {
    name: "USB-C (DP 1.4) / TB3-4",
    rawGbps: 32.4,
    effectiveGbps: 25.92,
    dscMaxGbps: 75.0,
    encoding: "DP Alt 4-Lane HBR3",
    noteZh: "雷电 3/4 · USB4 (40G)",
    noteEn: "TB3/4 · USB4 (40G)",
  },
  {
    name: "USB-C (DP 2.1 UHBR10)",
    rawGbps: 40.0,
    effectiveGbps: 38.69,
    dscMaxGbps: 112.0,
    encoding: "DP Alt 4-Lane UHBR10",
    noteZh: "USB4 / 全功能 Type-C 40G",
    noteEn: "USB4 / Full-featured USB-C 40G",
  },
  {
    name: "USB-C (DP 2.1 UHBR13.5)",
    rawGbps: 54.0,
    effectiveGbps: 52.22,
    dscMaxGbps: 152.0,
    encoding: "DP Alt 4-Lane UHBR13.5",
    noteZh: "高带宽 DP 2.1 Alt Mode",
    noteEn: "High-bandwidth DP 2.1 Alt Mode",
  },
  {
    name: "TB5 / USB4 v2 (UHBR20)",
    rawGbps: 80.0,
    effectiveGbps: 77.37,
    dscMaxGbps: 225.0,
    encoding: "DP 2.1 UHBR20 / 120G",
    noteZh: "雷电 5 · USB4 v2 (80G/120G)",
    noteEn: "Thunderbolt 5 · USB4 v2 (80G/120G)",
  },
];

export const VIDEO_RES_PRESETS: { label: string; w: number; h: number }[] = [
  { label: "1080P", w: 1920, h: 1080 },
  { label: "2K QHD", w: 2560, h: 1440 },
  { label: "2.5K 16:10", w: 2560, h: 1600 },
  { label: "21:9 WQHD", w: 3440, h: 1440 },
  { label: "4K UHD", w: 3840, h: 2160 },
  { label: "32:9 DQHD", w: 5120, h: 1440 },
  { label: "5K", w: 5120, h: 2880 },
  { label: "6K", w: 6016, h: 3384 },
  { label: "32:9 DUHD", w: 7680, h: 2160 },
  { label: "8K UHD", w: 7680, h: 4320 },
];

export const VIDEO_HZ_PRESETS = [60, 75, 100, 120, 144, 165, 180, 240, 360, 480];

function chromaMultiplier(chroma: ChromaSubsampling): number {
  if (chroma === "4:2:2") return 2;
  if (chroma === "4:2:0") return 1.5;
  return 3;
}

function matchProtocol(dataRateGbps: number, tiers: ProtocolTier[]): InterfaceMatch {
  const uncompTier = tiers.find((t) => dataRateGbps <= t.effectiveGbps) ?? null;
  const dscTier =
    tiers.find((t) => dataRateGbps <= t.effectiveGbps || (t.dscMaxGbps !== null && dataRateGbps <= t.dscMaxGbps)) ?? null;

  if (!uncompTier && !dscTier) {
    return {
      uncompressed: null,
      withDsc: null,
      recommended: "> Max",
      requiresDsc: false,
      exceedsAll: true,
    };
  }

  const dscNeededForMin = dscTier !== null && dataRateGbps > dscTier.effectiveGbps;
  const dscLabel = dscTier ? (dscNeededForMin ? `${dscTier.name} (DSC)` : dscTier.name) : null;

  // If an uncompressed tier exists AND a lower tier can do it with DSC, still show uncompressed clearly
  // When no uncompressed tier exists, we must use DSC
  const recommended = uncompTier ? uncompTier.name : (dscLabel ?? "> Max");

  return {
    uncompressed: uncompTier ? uncompTier.name : null,
    withDsc: dscLabel,
    recommended,
    requiresDsc: !uncompTier && Boolean(dscTier),
    exceedsAll: false,
  };
}

export function calculateVideoBandwidth(
  spec: Pick<VideoSpec, "widthPx" | "heightPx" | "refreshHz" | "bpc" | "chroma" | "timing">,
): VideoBandwidthResult {
  const w = Math.max(1, Math.round(Number(spec.widthPx) || 1));
  const h = Math.max(1, Math.round(Number(spec.heightPx) || 1));
  const hz = Math.max(1, Number(spec.refreshHz) || 60);
  const bpc = spec.bpc || 8;
  const bitsPerPixel = bpc * chromaMultiplier(spec.chroma);

  let hTotal = w;
  let vTotal = h;

  if (spec.timing === "cvt-rbv2") {
    // VESA CVT-RBv2: 80px H-blank, min 460µs V-blank (at least 12 lines)
    hTotal = w + 80;
    const minVbiSec = 0.00046;
    const hPeriodEst = (1 / hz - minVbiSec) / h;
    const vbiLines = hPeriodEst > 0 ? Math.max(12, Math.floor(minVbiSec / hPeriodEst) + 1) : 12;
    vTotal = h + vbiLines;
  } else if (spec.timing === "cvt-rb") {
    // VESA CVT-RB v1: 160px H-blank, min 460µs V-blank (at least 15 lines)
    hTotal = w + 160;
    const minVbiSec = 0.00046;
    const hPeriodEst = (1 / hz - minVbiSec) / h;
    const vbiLines = hPeriodEst > 0 ? Math.max(15, Math.floor(minVbiSec / hPeriodEst) + 1) : 15;
    vTotal = h + vbiLines;
  }

  const pixelClockHz = hTotal * vTotal * hz;
  const pixelClockMHz = pixelClockHz / 1e6;
  const activeGbps = (w * h * hz * bitsPerPixel) / 1e9;
  const dataRateGbps = (pixelClockHz * bitsPerPixel) / 1e9;
  // DSC ~3:1 compression + ~2.4% FEC overhead
  const dscDataRateGbps = (dataRateGbps / 3) * 1.024;

  const hdmi = matchProtocol(dataRateGbps, HDMI_TIERS);
  const dp = matchProtocol(dataRateGbps, DP_TIERS);
  const usbc = matchProtocol(dataRateGbps, USBC_TIERS);

  // 2-lane USB-C Alt Mode (leaving 2 lanes for USB 3.x 5G/10G data) = half bandwidth of 4-lane
  let usbc2LaneNote: VideoBandwidthResult["usbc2LaneNote"] = "unsupported";
  if (dataRateGbps <= 8.64) usbc2LaneNote = "dp12";
  else if (dataRateGbps <= 12.96) usbc2LaneNote = "dp14";
  else if (dataRateGbps <= 37.5) usbc2LaneNote = "dp14-dsc";
  else if (dataRateGbps <= 38.69) usbc2LaneNote = "dp21-uhbr20";

  return {
    bitsPerPixel,
    hTotal,
    vTotal,
    pixelClockMHz,
    activeGbps,
    dataRateGbps,
    dscDataRateGbps,
    hdmi,
    dp,
    usbc,
    usbc2LaneNote,
  };
}

export function createPresetVideoSpecs(): VideoSpec[] {
  return [
    { id: "v-1080p-60-8", name: "1080P 60Hz 8bit", widthPx: 1920, heightPx: 1080, refreshHz: 60, bpc: 8, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-1080p-144-8", name: "1080P 144Hz 8bit", widthPx: 1920, heightPx: 1080, refreshHz: 144, bpc: 8, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-1080p-240-8", name: "1080P 240Hz 8bit", widthPx: 1920, heightPx: 1080, refreshHz: 240, bpc: 8, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-1080p-360-8", name: "1080P 360Hz 8bit", widthPx: 1920, heightPx: 1080, refreshHz: 360, bpc: 8, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-2k-60-8", name: "2K QHD 60Hz 8bit", widthPx: 2560, heightPx: 1440, refreshHz: 60, bpc: 8, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-2k-144-8", name: "2K QHD 144Hz 8bit", widthPx: 2560, heightPx: 1440, refreshHz: 144, bpc: 8, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-2k-165-10", name: "2K QHD 165Hz 10bit", widthPx: 2560, heightPx: 1440, refreshHz: 165, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-2k-240-10", name: "2K QHD 240Hz 10bit", widthPx: 2560, heightPx: 1440, refreshHz: 240, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-2k-360-10", name: "2K QHD 360Hz 10bit", widthPx: 2560, heightPx: 1440, refreshHz: 360, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-2k-480-10", name: "2K QHD 480Hz 10bit OLED", widthPx: 2560, heightPx: 1440, refreshHz: 480, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-wqhd-144-10", name: "21:9 WQHD 144Hz 10bit", widthPx: 3440, heightPx: 1440, refreshHz: 144, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-wqhd-240-10", name: "21:9 WQHD 240Hz 10bit", widthPx: 3440, heightPx: 1440, refreshHz: 240, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-4k-60-8", name: "4K UHD 60Hz 8bit", widthPx: 3840, heightPx: 2160, refreshHz: 60, bpc: 8, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-4k-60-10", name: "4K UHD 60Hz 10bit HDR", widthPx: 3840, heightPx: 2160, refreshHz: 60, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-4k-120-10", name: "4K UHD 120Hz 10bit HDR", widthPx: 3840, heightPx: 2160, refreshHz: 120, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-4k-144-10", name: "4K UHD 144Hz 10bit HDR", widthPx: 3840, heightPx: 2160, refreshHz: 144, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-4k-240-10", name: "4K UHD 240Hz 10bit OLED", widthPx: 3840, heightPx: 2160, refreshHz: 240, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-dqhd-240-10", name: "32:9 DQHD 240Hz 10bit", widthPx: 5120, heightPx: 1440, refreshHz: 240, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-5k-60-10", name: "5K 60Hz 10bit", widthPx: 5120, heightPx: 2880, refreshHz: 60, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-5k-120-10", name: "5K 120Hz 10bit", widthPx: 5120, heightPx: 2880, refreshHz: 120, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-6k-60-10", name: "6K 60Hz 10bit (Pro Display)", widthPx: 6016, heightPx: 3384, refreshHz: 60, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-duhd-240-10", name: "32:9 双4K DUHD 240Hz 10bit", widthPx: 7680, heightPx: 2160, refreshHz: 240, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-8k-60-10", name: "8K UHD 60Hz 10bit", widthPx: 7680, heightPx: 4320, refreshHz: 60, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
    { id: "v-8k-120-10", name: "8K UHD 120Hz 10bit", widthPx: 7680, heightPx: 4320, refreshHz: 120, bpc: 10, chroma: "4:4:4", timing: "cvt-rbv2", isPreset: true },
  ];
}

export function generateVideoSpecId(): string {
  return `vcustom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadSavedVideoSpecs(): VideoSpec[] {
  if (typeof window === "undefined") return createPresetVideoSpecs();
  try {
    const raw = localStorage.getItem(VIDEO_STORAGE_KEY);
    if (!raw) return createPresetVideoSpecs();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return createPresetVideoSpecs();
    const valid = parsed.filter((item): item is VideoSpec => isValidVideoSpec(item));
    return valid.length > 0 ? valid : createPresetVideoSpecs();
  } catch {
    return createPresetVideoSpecs();
  }
}

export function saveVideoSpecs(specs: VideoSpec[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(VIDEO_STORAGE_KEY, JSON.stringify(specs));
  } catch {
    // ignore
  }
}

function isValidVideoSpec(item: unknown): item is VideoSpec {
  if (!item || typeof item !== "object") return false;
  const o = item as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.name === "string" &&
    typeof o.widthPx === "number" &&
    o.widthPx > 0 &&
    typeof o.heightPx === "number" &&
    o.heightPx > 0 &&
    typeof o.refreshHz === "number" &&
    o.refreshHz > 0 &&
    (o.bpc === 8 || o.bpc === 10 || o.bpc === 12)
  );
}

export function exportVideoSpecsToMarkdown(specs: VideoSpec[], locale: string): string {
  const isZh = locale === "zh-CN";
  const headers = isZh
    ? ["规格名称", "分辨率", "刷新率", "位深/采样", "传输带宽 (Gbps)", "HDMI 最低版本", "DisplayPort 最低版本", "USB-C / 雷电 最低版本"]
    : ["Spec Name", "Resolution", "Refresh", "Depth / Chroma", "Data Rate (Gbps)", "Min HDMI", "Min DisplayPort", "Min USB-C / TB"];

  const sep = headers.map((_, i) => (i === 0 ? "---" : "---:"));
  const fmtMatch = (m: InterfaceMatch) => {
    if (m.exceedsAll) return "> Max";
    if (m.withDsc && m.uncompressed && m.withDsc !== m.uncompressed) {
      return `${m.uncompressed} / ${m.withDsc}`;
    }
    return m.recommended;
  };

  const rows = specs.map((s) => {
    const r = calculateVideoBandwidth(s);
    const safeName = s.name.replace(/\|/g, "\\|");
    return [
      safeName,
      `${s.widthPx}×${s.heightPx}`,
      `${s.refreshHz} Hz`,
      `${s.bpc}bpc ${s.chroma}`,
      r.dataRateGbps.toFixed(2),
      fmtMatch(r.hdmi),
      fmtMatch(r.dp),
      fmtMatch(r.usbc),
    ];
  });

  return [
    `| ${headers.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");
}

export function exportVideoSpecsToJson(specs: VideoSpec[]): string {
  const payload = specs.map((s) => {
    const r = calculateVideoBandwidth(s);
    return {
      ...s,
      bandwidth: {
        dataRateGbps: Number(r.dataRateGbps.toFixed(2)),
        activeGbps: Number(r.activeGbps.toFixed(2)),
        dscDataRateGbps: Number(r.dscDataRateGbps.toFixed(2)),
        pixelClockMHz: Number(r.pixelClockMHz.toFixed(2)),
        hdmi: r.hdmi.recommended,
        hdmiWithDsc: r.hdmi.withDsc,
        dp: r.dp.recommended,
        dpWithDsc: r.dp.withDsc,
        usbc: r.usbc.recommended,
        usbcWithDsc: r.usbc.withDsc,
      },
    };
  });
  return JSON.stringify(payload, null, 2);
}

export function exportVideoSpecsToCsv(specs: VideoSpec[]): string {
  const headers = [
    "Name",
    "Width(px)",
    "Height(px)",
    "Refresh(Hz)",
    "BitDepth(bpc)",
    "Chroma",
    "Timing",
    "DataRate(Gbps)",
    "Active(Gbps)",
    "HDMI",
    "HDMI(DSC)",
    "DisplayPort",
    "DisplayPort(DSC)",
    "USB-C/TB",
    "USB-C/TB(DSC)",
  ];
  const esc = (v: string | number | null) => {
    const str = String(v ?? "");
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const lines = [headers.join(",")];
  for (const s of specs) {
    const r = calculateVideoBandwidth(s);
    lines.push(
      [
        s.name,
        s.widthPx,
        s.heightPx,
        s.refreshHz,
        s.bpc,
        s.chroma,
        s.timing,
        r.dataRateGbps.toFixed(2),
        r.activeGbps.toFixed(2),
        r.hdmi.uncompressed ?? "Requires DSC",
        r.hdmi.withDsc ?? "> Max",
        r.dp.uncompressed ?? "Requires DSC",
        r.dp.withDsc ?? "> Max",
        r.usbc.uncompressed ?? "Requires DSC",
        r.usbc.withDsc ?? "> Max",
      ]
        .map(esc)
        .join(","),
    );
  }
  return "\uFEFF" + lines.join("\n");
}

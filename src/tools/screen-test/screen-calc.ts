export type ScreenCategory = "phone" | "tablet" | "laptop" | "monitor" | "tv" | "custom";

export interface ScreenSpec {
  id: string;
  name: string;
  category: ScreenCategory;
  diagonalInch: number;
  widthPx: number;
  heightPx: number;
  /** Optional explicit aspect ratio override when pixels are non-square or custom */
  aspectW?: number;
  aspectH?: number;
  visible: boolean;
  color: string;
  isPreset?: boolean;
}

export interface ScreenMetrics {
  aspectRatio: number;
  aspectLabel: string;
  widthInch: number;
  heightInch: number;
  widthCm: number;
  heightCm: number;
  widthMm: number;
  heightMm: number;
  areaSqInch: number;
  areaSqCm: number;
  ppi: number;
  dotPitchMm: number;
  totalPixels: number;
  megapixels: number;
  /** Minimum viewing distance at which individual pixels become indistinguishable (1 arcminute) */
  retinaDistInch: number;
  retinaDistCm: number;
  /** Maximum effective area when playing 16:9 video in landscape fullscreen */
  video16x9WidthCm: number;
  video16x9HeightCm: number;
  video16x9AreaSqCm: number;
  video16x9AreaSqInch: number;
  video16x9DiagonalInch: number;
  video16x9Utilization: number;
}

export interface AspectRatioPreset {
  label: string;
  w: number;
  h: number;
}

export interface ResolutionPreset {
  label: string;
  w: number;
  h: number;
  ratioLabel: string;
}

export const STORAGE_KEY = "pwautil:screen-test:specs:v1";

export const INCH_TO_CM = 2.54;
export const INCH_TO_MM = 25.4;

/**
 * 1 / (2 * tan(0.5 arcminute)) = 1 / (2 * tan(π / 21600)) ≈ 3437.74677
 * At distance D (inches) = 3437.74677 / PPI, one pixel subtends 1 arcminute (20/20 vision limit).
 */
const RETINA_CONSTANT_INCH = 1 / (2 * Math.tan(Math.PI / 21600));

export const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = [
  { label: "16:9", w: 16, h: 9 },
  { label: "16:10", w: 16, h: 10 },
  { label: "3:2", w: 3, h: 2 },
  { label: "4:3", w: 4, h: 3 },
  { label: "21:9", w: 21, h: 9 },
  { label: "32:9", w: 32, h: 9 },
  { label: "19.5:9", w: 19.5, h: 9 },
  { label: "20:9", w: 20, h: 9 },
  { label: "1:1", w: 1, h: 1 },
];

export const RESOLUTION_PRESETS: ResolutionPreset[] = [
  { label: "1080P FHD", w: 1920, h: 1080, ratioLabel: "16:9" },
  { label: "2K QHD", w: 2560, h: 1440, ratioLabel: "16:9" },
  { label: "2.5K 16:10", w: 2560, h: 1600, ratioLabel: "16:10" },
  { label: "3K 3:2", w: 3000, h: 2000, ratioLabel: "3:2" },
  { label: "4K UHD", w: 3840, h: 2160, ratioLabel: "16:9" },
  { label: "5K", w: 5120, h: 2880, ratioLabel: "16:9" },
  { label: "6K", w: 6016, h: 3384, ratioLabel: "16:9" },
  { label: "21:9 WQHD", w: 3440, h: 1440, ratioLabel: "21:9" },
  { label: "32:9 DQHD", w: 5120, h: 1440, ratioLabel: "32:9" },
  { label: "6.3\" Pro", w: 2622, h: 1206, ratioLabel: "19.5:9" },
];

export const PALETTE_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#14b8a6",
  "#6366f1",
  "#84cc16",
  "#e11d48",
];

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

const KNOWN_RATIOS: { label: string; value: number }[] = [
  { label: "1:1", value: 1 },
  { label: "5:4", value: 5 / 4 },
  { label: "4:3", value: 4 / 3 },
  { label: "3:2", value: 3 / 2 },
  { label: "16:10", value: 16 / 10 },
  { label: "16:9", value: 16 / 9 },
  { label: "18:9", value: 2 },
  { label: "19:9", value: 19 / 9 },
  { label: "19.5:9", value: 19.5 / 9 },
  { label: "20:9", value: 20 / 9 },
  { label: "21:9", value: 21 / 9 },
  { label: "32:9", value: 32 / 9 },
];

export function formatAspectRatio(w: number, h: number): string {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return "-";
  const isPortrait = h > w;
  const major = isPortrait ? h : w;
  const minor = isPortrait ? w : h;
  const ratio = major / minor;

  for (const known of KNOWN_RATIOS) {
    if (Math.abs(ratio - known.value) / known.value < 0.015) {
      if (!isPortrait) return known.label;
      const [a, b] = known.label.split(":");
      return `${b}:${a}`;
    }
  }

  const g = gcd(w, h);
  const rw = Math.round(w / g);
  const rh = Math.round(h / g);
  if (rw <= 40 && rh <= 40) {
    return `${rw}:${rh}`;
  }
  return isPortrait ? `1:${(h / w).toFixed(2)}` : `${(w / h).toFixed(2)}:1`;
}

export function calculateScreenMetrics(spec: Pick<ScreenSpec, "diagonalInch" | "widthPx" | "heightPx" | "aspectW" | "aspectH">): ScreenMetrics {
  const diag = Math.max(0.1, Number(spec.diagonalInch) || 0.1);
  const wPx = Math.max(1, Math.round(Number(spec.widthPx) || 1));
  const hPx = Math.max(1, Math.round(Number(spec.heightPx) || 1));

  const useCustomAspect =
    typeof spec.aspectW === "number" &&
    typeof spec.aspectH === "number" &&
    spec.aspectW > 0 &&
    spec.aspectH > 0;

  const rW = useCustomAspect ? spec.aspectW! : wPx;
  const rH = useCustomAspect ? spec.aspectH! : hPx;

  const aspectRatio = rW / rH;
  const aspectLabel = formatAspectRatio(rW, rH);

  const hyp = Math.hypot(rW, rH);
  const widthInch = diag * (rW / hyp);
  const heightInch = diag * (rH / hyp);
  const widthCm = widthInch * INCH_TO_CM;
  const heightCm = heightInch * INCH_TO_CM;
  const widthMm = widthInch * INCH_TO_MM;
  const heightMm = heightInch * INCH_TO_MM;

  const areaSqInch = widthInch * heightInch;
  const areaSqCm = widthCm * heightCm;

  const diagPx = Math.hypot(wPx, hPx);
  const ppi = diagPx / diag;
  const dotPitchMm = INCH_TO_MM / ppi;

  const totalPixels = wPx * hPx;
  const megapixels = totalPixels / 1_000_000;

  const retinaDistInch = RETINA_CONSTANT_INCH / ppi;
  const retinaDistCm = retinaDistInch * INCH_TO_CM;

  // Landscape fullscreen 16:9 video effective area
  const longSideCm = Math.max(widthCm, heightCm);
  const shortSideCm = Math.min(widthCm, heightCm);
  const targetRatio = 16 / 9;
  let video16x9WidthCm: number;
  let video16x9HeightCm: number;
  if (longSideCm / shortSideCm >= targetRatio) {
    // Wider than 16:9 (pillarboxed left/right)
    video16x9HeightCm = shortSideCm;
    video16x9WidthCm = shortSideCm * targetRatio;
  } else {
    // Taller than 16:9 (letterboxed top/bottom)
    video16x9WidthCm = longSideCm;
    video16x9HeightCm = longSideCm / targetRatio;
  }
  const video16x9AreaSqCm = video16x9WidthCm * video16x9HeightCm;
  const video16x9AreaSqInch = video16x9AreaSqCm / (INCH_TO_CM * INCH_TO_CM);
  const video16x9DiagonalInch = Math.hypot(video16x9WidthCm, video16x9HeightCm) / INCH_TO_CM;
  const video16x9Utilization = areaSqCm > 0 ? video16x9AreaSqCm / areaSqCm : 0;

  return {
    aspectRatio,
    aspectLabel,
    widthInch,
    heightInch,
    widthCm,
    heightCm,
    widthMm,
    heightMm,
    areaSqInch,
    areaSqCm,
    ppi,
    dotPitchMm,
    totalPixels,
    megapixels,
    retinaDistInch,
    retinaDistCm,
    video16x9WidthCm,
    video16x9HeightCm,
    video16x9AreaSqCm,
    video16x9AreaSqInch,
    video16x9DiagonalInch,
    video16x9Utilization,
  };
}

export function createPresetScreens(): ScreenSpec[] {
  return [
    // Phones
    {
      id: "preset-phone-6.1-fhd",
      name: "iPhone 16 / 6.1\" OLED",
      category: "phone",
      diagonalInch: 6.1,
      widthPx: 2556,
      heightPx: 1179,
      visible: false,
      color: "#ec4899",
      isPreset: true,
    },
    {
      id: "preset-phone-6.3-pro",
      name: "6.3\" 旗舰手机 (iPhone 16 Pro)",
      category: "phone",
      diagonalInch: 6.3,
      widthPx: 2622,
      heightPx: 1206,
      visible: true,
      color: "#f43f5e",
      isPreset: true,
    },
    {
      id: "preset-phone-6.7-1.5k",
      name: "6.7\" 1.5K 安卓旗舰",
      category: "phone",
      diagonalInch: 6.7,
      widthPx: 2712,
      heightPx: 1220,
      visible: false,
      color: "#f97316",
      isPreset: true,
    },
    {
      id: "preset-phone-6.9-max",
      name: "6.9\" Pro Max",
      category: "phone",
      diagonalInch: 6.9,
      widthPx: 2868,
      heightPx: 1320,
      visible: false,
      color: "#d946ef",
      isPreset: true,
    },
    // Tablets
    {
      id: "preset-tablet-8.3-mini",
      name: "8.3\" 平板 (iPad mini)",
      category: "tablet",
      diagonalInch: 8.3,
      widthPx: 2266,
      heightPx: 1488,
      visible: false,
      color: "#a855f7",
      isPreset: true,
    },
    {
      id: "preset-tablet-11",
      name: "11\" 平板 (iPad Pro 11)",
      category: "tablet",
      diagonalInch: 11,
      widthPx: 2420,
      heightPx: 1668,
      visible: false,
      color: "#8b5cf6",
      isPreset: true,
    },
    {
      id: "preset-tablet-13",
      name: "13\" 平板 (iPad Pro 13)",
      category: "tablet",
      diagonalInch: 13,
      widthPx: 2752,
      heightPx: 2064,
      visible: false,
      color: "#6366f1",
      isPreset: true,
    },
    // Laptops
    {
      id: "preset-laptop-13.3-2.5k",
      name: "13.3\" 笔记本 2.5K 16:10",
      category: "laptop",
      diagonalInch: 13.3,
      widthPx: 2560,
      heightPx: 1600,
      visible: false,
      color: "#0ea5e9",
      isPreset: true,
    },
    {
      id: "preset-laptop-14-1080p",
      name: "14\" 笔记本 1080P (16:9)",
      category: "laptop",
      diagonalInch: 14,
      widthPx: 1920,
      heightPx: 1080,
      visible: true,
      color: "#06b6d4",
      isPreset: true,
    },
    {
      id: "preset-laptop-14-2.5k",
      name: "14\" 笔记本 2.5K (16:10)",
      category: "laptop",
      diagonalInch: 14,
      widthPx: 2560,
      heightPx: 1600,
      visible: true,
      color: "#10b981",
      isPreset: true,
    },
    {
      id: "preset-laptop-14.2-mbp",
      name: "14.2\" MacBook Pro",
      category: "laptop",
      diagonalInch: 14.2,
      widthPx: 3024,
      heightPx: 1964,
      visible: false,
      color: "#14b8a6",
      isPreset: true,
    },
    {
      id: "preset-laptop-15.6-1080p",
      name: "15.6\" 笔记本 1080P",
      category: "laptop",
      diagonalInch: 15.6,
      widthPx: 1920,
      heightPx: 1080,
      visible: false,
      color: "#22c55e",
      isPreset: true,
    },
    {
      id: "preset-laptop-16-2.5k",
      name: "16\" 笔记本 2.5K (16:10)",
      category: "laptop",
      diagonalInch: 16,
      widthPx: 2560,
      heightPx: 1600,
      visible: false,
      color: "#84cc16",
      isPreset: true,
    },
    // Monitors
    {
      id: "preset-monitor-24-1080p",
      name: "24\" 显示器 1080P (23.8\")",
      category: "monitor",
      diagonalInch: 23.8,
      widthPx: 1920,
      heightPx: 1080,
      visible: false,
      color: "#eab308",
      isPreset: true,
    },
    {
      id: "preset-monitor-27-2k",
      name: "27\" 显示器 2K QHD",
      category: "monitor",
      diagonalInch: 27,
      widthPx: 2560,
      heightPx: 1440,
      visible: false,
      color: "#f59e0b",
      isPreset: true,
    },
    {
      id: "preset-monitor-27-4k",
      name: "27\" 显示器 4K UHD",
      category: "monitor",
      diagonalInch: 27,
      widthPx: 3840,
      heightPx: 2160,
      visible: true,
      color: "#3b82f6",
      isPreset: true,
    },
    {
      id: "preset-monitor-27-5k",
      name: "27\" 显示器 5K (Studio Display)",
      category: "monitor",
      diagonalInch: 27,
      widthPx: 5120,
      heightPx: 2880,
      visible: false,
      color: "#2563eb",
      isPreset: true,
    },
    {
      id: "preset-monitor-32-4k",
      name: "32\" 显示器 4K (31.5\")",
      category: "monitor",
      diagonalInch: 31.5,
      widthPx: 3840,
      heightPx: 2160,
      visible: true,
      color: "#f97316",
      isPreset: true,
    },
    {
      id: "preset-monitor-34-uwqhd",
      name: "34\" 带鱼屏 21:9 WQHD",
      category: "monitor",
      diagonalInch: 34,
      widthPx: 3440,
      heightPx: 1440,
      visible: false,
      color: "#8b5cf6",
      isPreset: true,
    },
    {
      id: "preset-monitor-49-dqhd",
      name: "49\" 超宽屏 32:9 DQHD",
      category: "monitor",
      diagonalInch: 49,
      widthPx: 5120,
      heightPx: 1440,
      visible: false,
      color: "#ec4899",
      isPreset: true,
    },
    // TVs
    {
      id: "preset-tv-55-4k",
      name: "55\" 4K 电视",
      category: "tv",
      diagonalInch: 55,
      widthPx: 3840,
      heightPx: 2160,
      visible: false,
      color: "#14b8a6",
      isPreset: true,
    },
    {
      id: "preset-tv-65-4k",
      name: "65\" 4K 电视",
      category: "tv",
      diagonalInch: 65,
      widthPx: 3840,
      heightPx: 2160,
      visible: false,
      color: "#0ea5e9",
      isPreset: true,
    },
    {
      id: "preset-tv-75-4k",
      name: "75\" 4K 电视",
      category: "tv",
      diagonalInch: 75,
      widthPx: 3840,
      heightPx: 2160,
      visible: false,
      color: "#6366f1",
      isPreset: true,
    },
    {
      id: "preset-tv-85-4k",
      name: "85\" 4K 电视",
      category: "tv",
      diagonalInch: 85,
      widthPx: 3840,
      heightPx: 2160,
      visible: false,
      color: "#ef4444",
      isPreset: true,
    },
  ];
}

export function loadSavedScreens(): ScreenSpec[] {
  if (typeof window === "undefined") return createPresetScreens();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createPresetScreens();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return createPresetScreens();
    return parsed
      .filter((item): item is ScreenSpec => isValidScreenSpec(item))
      .map((item, idx) => ({
        ...item,
        color: item.color || PALETTE_COLORS[idx % PALETTE_COLORS.length],
        visible: typeof item.visible === "boolean" ? item.visible : true,
      }));
  } catch {
    return createPresetScreens();
  }
}

export function saveScreens(specs: ScreenSpec[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(specs));
  } catch {
    // ignore quota errors
  }
}

export function isValidScreenSpec(item: unknown): item is ScreenSpec {
  if (!item || typeof item !== "object") return false;
  const o = item as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.name === "string" &&
    typeof o.diagonalInch === "number" &&
    o.diagonalInch > 0 &&
    typeof o.widthPx === "number" &&
    o.widthPx > 0 &&
    typeof o.heightPx === "number" &&
    o.heightPx > 0
  );
}

export function generateScreenId(): string {
  return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function exportScreensToMarkdown(specs: ScreenSpec[], locale: string): string {
  const isZh = locale === "zh-CN";
  const headers = isZh
    ? ["名称", "分类", "尺寸 (英寸)", "比例", "分辨率", "宽 × 高 (cm)", "面积 (cm²)", "面积 (in²)", "16:9 有效面积 (cm²)", "16:9 利用率", "PPI", "点距 (mm)", "视网膜距离 (cm)"]
    : ["Name", "Category", "Size (in)", "Aspect", "Resolution", "W × H (cm)", "Area (cm²)", "Area (in²)", "16:9 Media Area (cm²)", "16:9 Util.", "PPI", "Dot Pitch (mm)", "Retina Dist (cm)"];

  const sep = headers.map((_, idx) => (idx <= 1 ? "---" : "---:"));
  const rows = specs.map((s) => {
    const m = calculateScreenMetrics(s);
    const safeName = s.name.replace(/\|/g, "\\|");
    return [
      safeName,
      s.category,
      `${s.diagonalInch}"`,
      m.aspectLabel,
      `${s.widthPx}×${s.heightPx}`,
      `${m.widthCm.toFixed(1)} × ${m.heightCm.toFixed(1)}`,
      m.areaSqCm.toFixed(1),
      m.areaSqInch.toFixed(1),
      m.video16x9AreaSqCm.toFixed(1),
      `${(m.video16x9Utilization * 100).toFixed(1)}%`,
      m.ppi.toFixed(1),
      m.dotPitchMm.toFixed(4),
      m.retinaDistCm.toFixed(1),
    ];
  });

  return [
    `| ${headers.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ].join("\n");
}

export function exportScreensToJson(specs: ScreenSpec[]): string {
  const payload = specs.map((s) => {
    const m = calculateScreenMetrics(s);
    return {
      id: s.id,
      name: s.name,
      category: s.category,
      diagonalInch: s.diagonalInch,
      widthPx: s.widthPx,
      heightPx: s.heightPx,
      ...(s.aspectW && s.aspectH ? { aspectW: s.aspectW, aspectH: s.aspectH } : {}),
      metrics: {
        aspectLabel: m.aspectLabel,
        widthCm: Number(m.widthCm.toFixed(2)),
        heightCm: Number(m.heightCm.toFixed(2)),
        areaSqCm: Number(m.areaSqCm.toFixed(2)),
        areaSqInch: Number(m.areaSqInch.toFixed(2)),
        video16x9AreaSqCm: Number(m.video16x9AreaSqCm.toFixed(2)),
        video16x9AreaSqInch: Number(m.video16x9AreaSqInch.toFixed(2)),
        video16x9DiagonalInch: Number(m.video16x9DiagonalInch.toFixed(2)),
        video16x9UtilizationPct: Number((m.video16x9Utilization * 100).toFixed(1)),
        ppi: Number(m.ppi.toFixed(2)),
        dotPitchMm: Number(m.dotPitchMm.toFixed(4)),
        megapixels: Number(m.megapixels.toFixed(2)),
        retinaDistCm: Number(m.retinaDistCm.toFixed(2)),
        retinaDistInch: Number(m.retinaDistInch.toFixed(2)),
      },
    };
  });
  return JSON.stringify(payload, null, 2);
}

export function exportScreensToCsv(specs: ScreenSpec[]): string {
  const headers = [
    "Name",
    "Category",
    "Diagonal(in)",
    "Aspect",
    "Width(px)",
    "Height(px)",
    "Width(cm)",
    "Height(cm)",
    "Area(cm2)",
    "Area(in2)",
    "Video16x9Area(cm2)",
    "Video16x9Util(%)",
    "PPI",
    "DotPitch(mm)",
    "RetinaDist(cm)",
  ];
  const escapeCsv = (v: string | number) => {
    const str = String(v);
    if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };
  const lines = [headers.join(",")];
  for (const s of specs) {
    const m = calculateScreenMetrics(s);
    lines.push(
      [
        s.name,
        s.category,
        s.diagonalInch,
        m.aspectLabel,
        s.widthPx,
        s.heightPx,
        m.widthCm.toFixed(2),
        m.heightCm.toFixed(2),
        m.areaSqCm.toFixed(2),
        m.areaSqInch.toFixed(2),
        m.video16x9AreaSqCm.toFixed(2),
        (m.video16x9Utilization * 100).toFixed(1),
        m.ppi.toFixed(2),
        m.dotPitchMm.toFixed(4),
        m.retinaDistCm.toFixed(2),
      ]
        .map(escapeCsv)
        .join(","),
    );
  }
  return "\uFEFF" + lines.join("\n");
}

export function parseImportedScreens(raw: string): ScreenSpec[] {
  const parsed = JSON.parse(raw);
  const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.screens) ? parsed.screens : null;
  if (!arr) throw new Error("Invalid JSON format: expected an array of screen specs.");

  const valid: ScreenSpec[] = [];
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const diagonalInch = Number(o.diagonalInch);
    const widthPx = Math.round(Number(o.widthPx));
    const heightPx = Math.round(Number(o.heightPx));
    if (!Number.isFinite(diagonalInch) || diagonalInch <= 0) continue;
    if (!Number.isFinite(widthPx) || widthPx <= 0) continue;
    if (!Number.isFinite(heightPx) || heightPx <= 0) continue;

    const validCats: ScreenCategory[] = ["phone", "tablet", "laptop", "monitor", "tv", "custom"];
    const category: ScreenCategory = validCats.includes(o.category as ScreenCategory)
      ? (o.category as ScreenCategory)
      : "custom";

    valid.push({
      id: typeof o.id === "string" && o.id ? o.id : generateScreenId(),
      name: typeof o.name === "string" && o.name.trim() ? o.name.trim() : `${diagonalInch}" ${widthPx}×${heightPx}`,
      category,
      diagonalInch,
      widthPx,
      heightPx,
      ...(typeof o.aspectW === "number" && o.aspectW > 0 && typeof o.aspectH === "number" && o.aspectH > 0
        ? { aspectW: o.aspectW, aspectH: o.aspectH }
        : {}),
      visible: typeof o.visible === "boolean" ? o.visible : true,
      color: typeof o.color === "string" && o.color ? o.color : PALETTE_COLORS[i % PALETTE_COLORS.length],
    });
  }
  if (valid.length === 0) throw new Error("No valid screen specifications found in JSON.");
  return valid;
}
